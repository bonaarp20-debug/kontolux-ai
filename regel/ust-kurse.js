// regel/ust-kurse.js: Integrationen Stufe 2b-II, W1 (Bauplan Y Abschnitt 5). Kurstabelle der BMF-Umsatzsteuer-Umrechnungskurse (Monatskurse, § 16 Abs. 6 S. 1 und 2 UStG).
//
// Quelle: BMF-Datenportal, CSV je Jahr ("monatlich fortgeschrieben", ISO-8859-1, Semikolon, Dezimalkomma, Zellen wie "1,1202 USD", Kopf mit Fußnotenmarken wie "Januar[1]").
// Der Link mit Versionsparameter (v=13) ändert sich und wird bei jedem Lauf von der Portalseite gelesen. Lizenz: Datenlizenz Deutschland, Namensnennung, Version 2.0.
// Das CSV-Format ist nach der Beschreibung in docs/integrationen-analyse/J3 nachgebaut (die Datei war im Entwicklungslauf nicht abrufbar): der Parser prüft den Kopf und
// jede Zelle streng und bricht bei jeder Abweichung mit Alarm ab. Er rät nie.
//
// Ablage: Firestore config/ust_kurse_<JJJJ> (nur der Worker schreibt, Clients lesen config außer features nicht). Form:
//   { jahr, lizenz, quelle_text, monate: { 'JJJJ-MM': { kurse: { USD: '1.1202', … }, gz, datum_schreiben, url, version_param, abruf, sha256, pruefung: { ezb_max_abweichung_bp, ezb_werte } } }, ausgesetzt: ['RUB'] }
// Kurs als Text, Komma durch Punkt ersetzt, nie gerundet. Ein gespeicherter Monat wird NIE überschrieben; eine abweichende Neuabfrage löst nur einen Alarm aus.
// Der App-Weg ist POST /ust-kurs { monat, waehrung } (Muster /ezb-kurs) mit KV-Zwischenspeicher ustkurs:v1:<JJJJ-MM>:<W> (veröffentlichte Monate ändern sich nie).
//
// Tageslauf (Cron 0 3 * * *, Feature ust_kurse): holt fehlende Monate (Januar bis Vormonat, erster Lauf auch rückwirkend), prüft jeden Monat gegen das Monatsmittel der
// EZB-Tageskurse (eine Mehrwährungs-Abfrage je Monat; über 0,5 % Abweichung: nicht übernehmen, Alarm; EZB nicht erreichbar: nichts übernehmen, nächster Lauf),
// und alarmiert, wenn der Vormonat am fünften Werktag noch fehlt. Alarmweg (O5): Log (console.error ust_kurse_alarm) und Admin-Protokoll, keine Mail (deps.alarm).
import { antwort, fehlerAntwort, featureAusAntwort, grundpruefung, nurSchluessel, CONFIG_PFAD, configBereinigen, featureAktiv, schichtFuer, regelFehler, sha256Hex } from './gemeinsam.js';
import { schreibe, vorbedingungAus, erzeugeSchicht } from './firestore.js';
import { istObjekt, configFuerKonto } from './gemeinsam.js'; // Phase-1-Nachtrag H3: Kontenliste für den Endpunkt

export const FEATURE = 'ust_kurse';
export const LIZENZ = 'DL-DE-BY-2.0';
export const QUELLE_TEXT = 'Umrechnungskurse: Bundesministerium der Finanzen, Datenlizenz Deutschland – Namensnennung – Version 2.0 (https://www.govdata.de/dl-de/by-2-0)';
export const PORTAL_URL = 'https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/umsatzsteuer-umrechnungskurse.html';
const BMF_HOST = 'www.bundesfinanzministerium.de';
// 29 Währungen der BMF-Liste (J3); RUB ist seit 02.03.2022 ausgesetzt
export const BMF_WAEHRUNGEN = Object.freeze(['AUD', 'BRL', 'CNY', 'DKK', 'GBP', 'HKD', 'INR', 'IDR', 'ISK', 'ILS', 'JPY', 'CAD', 'KRW', 'MYR', 'MXN', 'NZD', 'NOK', 'PHP', 'PLN', 'RON', 'SEK', 'CHF', 'SGD', 'ZAR', 'THB', 'CZK', 'TRY', 'HUF', 'USD']);
export const AUSGESETZT = Object.freeze(['RUB']);
export const EZB_MAX_ABWEICHUNG_BP = 50; // 0,5 %
const MONATS_MUSTER = Object.freeze([/^jan/i, /^feb/i, /^m.{1,2}rz/i, /^apr/i, /^mai/i, /^jun/i, /^jul/i, /^aug/i, /^sep/i, /^okt/i, /^nov/i, /^dez/i]);
const ZELLE = /^(\d{1,6}(?:,\d{1,6})?)\s+([A-Z]{3})$/;
const KURS_TEXT = /^\d{1,6}(\.\d{1,6})?$/;
const KV_TTL_S = 2 * 365 * 24 * 3600;
const MIN_WAEHRUNGEN = 20;
const ZEITLIMIT_MS = 8000;
export const ustKursPfad = (jahr) => `config/ust_kurse_${jahr}`;
const MONAT = /^(\d{4})-(0[1-9]|1[0-2])$/;

// ---------------------------------------------------------------------------------------------
// Parser (rein)
// ---------------------------------------------------------------------------------------------
const kopfZelle = (z) => String(z || '').replace(/\[[^\]]*\]/g, '').replace(/[0-9()*¹²³⁴⁵⁶⁷⁸⁹⁰]/g, '').trim();

// CSV-Text (schon decodiert) -> { ok, monate: { 'JJJJ-MM': { USD: '1.1202', … } }, waehrungen, ausgesetzt } oder { ok: false, fehler }
export function bmfCsvLesen(text, jahr) {
  const zeilen = String(text || '').split(/\r?\n/);
  let kopf = -1;
  let c0 = -1;
  for (let i = 0; i < zeilen.length && kopf < 0; i += 1) {
    const z = zeilen[i].split(';').map(kopfZelle);
    for (let c = 0; c + 12 <= z.length; c += 1) {
      if (MONATS_MUSTER.every((m, k) => m.test(z[c + k]))) { kopf = i; c0 = c; break; }
    }
  }
  if (kopf < 0) return { ok: false, fehler: 'KOPF_UNBEKANNT' };
  const monate = {};
  const waehrungen = new Set();
  for (let i = kopf + 1; i < zeilen.length; i += 1) {
    const cells = zeilen[i].split(';').map((x) => x.trim());
    if (cells.length < c0 + 12) continue;
    let w = null;
    const werte = [];
    for (let k = 0; k < 12; k += 1) {
      const c = cells[c0 + k];
      if (!c) continue;
      const m = ZELLE.exec(c);
      if (!m) {
        if (/\d/.test(c)) return { ok: false, fehler: `ZELLE_UNGUELTIG zeile ${i + 1}` }; // Ziffern in fremdem Format: das Format hat sich geändert
        continue; // Text ohne Ziffern ("ausgesetzt", "–") bedeutet keinen Kurs
      }
      if (w !== null && w !== m[2]) return { ok: false, fehler: `ZELLE_WAEHRUNG zeile ${i + 1}` };
      w = m[2];
      const kurs = m[1].replace(',', '.');
      if (!KURS_TEXT.test(kurs) || !(Number(kurs) > 0)) return { ok: false, fehler: `ZELLE_KURS zeile ${i + 1}` };
      werte.push([k, kurs]);
    }
    if (w === null) continue;
    waehrungen.add(w);
    for (const [k, kurs] of werte) {
      const monat = `${jahr}-${String(k + 1).padStart(2, '0')}`;
      (monate[monat] = monate[monat] || {})[w] = kurs;
    }
  }
  if (waehrungen.size < MIN_WAEHRUNGEN) return { ok: false, fehler: 'ZU_WENIG_WAEHRUNGEN' };
  return { ok: true, monate, waehrungen: [...waehrungen].sort(), ausgesetzt: [...AUSGESETZT] };
}

// Link zur CSV des Jahres von der Portalseite; nur Host bundesfinanzministerium.de (https), &amp; wird aufgelöst. null = nicht gefunden oder fremd.
export function csvLinkAusSeite(html, jahr) {
  const re = new RegExp(`href\\s*=\\s*"([^"]*uu-kurse-${jahr}-csv\\.csv[^"]*)"`, 'gi');
  let m;
  while ((m = re.exec(String(html || '')))) {
    const roh = m[1].replace(/&amp;/g, '&');
    let u;
    try { u = new URL(roh, `https://${BMF_HOST}/`); } catch { continue; }
    if (u.protocol !== 'https:' || u.hostname !== BMF_HOST || u.username || u.password || (u.port && u.port !== '443')) continue;
    return { url: u.href, version_param: u.searchParams.get('v') || null };
  }
  return null;
}

// EZB-Mehrwährungs-CSV (Spalten CURRENCY, TIME_PERIOD, OBS_VALUE) -> { USD: Mittelwert, … }. Fehler oder Leere = {}.
export function ezbMonatsmittel(text) {
  const zeilen = String(text || '').split(/\r?\n/).filter((z) => z.trim());
  if (!zeilen.length) return {};
  const kopf = zeilen[0].split(',').map((s) => s.trim());
  const iW = kopf.indexOf('CURRENCY');
  const iV = kopf.indexOf('OBS_VALUE');
  if (iW < 0 || iV < 0) return {};
  const summe = {};
  for (const z of zeilen.slice(1)) {
    const f = z.split(',');
    const w = (f[iW] || '').trim();
    const v = Number((f[iV] || '').trim());
    if (!/^[A-Z]{3}$/.test(w) || !Number.isFinite(v) || !(v > 0)) continue;
    const s = (summe[w] = summe[w] || { s: 0, n: 0 });
    s.s += v; s.n += 1;
  }
  return Object.fromEntries(Object.entries(summe).map(([w, s]) => [w, s.s / s.n]));
}
export function abweichungBp(kursText, mittel) {
  const k = Number(kursText);
  if (!Number.isFinite(k) || !Number.isFinite(mittel) || !(mittel > 0)) return Infinity;
  return Math.abs(k - mittel) / mittel * 10000;
}

// Fünfter Werktag (Montag bis Freitag ohne feste Feiertage) eines Monats als 'JJJJ-MM-TT'
// Jahreswechsel (11.12.2026): feste bundeseinheitliche Feiertage zählen nicht als Werktag (vorher galt Neujahr als Werktag: Januar 2027 ergab den 07.01. statt 08.01.,
// der Alarm kurs_fehlt_5_werktag für Dezember 2026 käme einen Tag zu früh). Bewegliche Feiertage (Ostern, Himmelfahrt, Pfingsten) sind hier nicht berücksichtigt.
const FESTE_FEIERTAGE = ['01-01', '05-01', '10-03', '12-25', '12-26'];
export function fuenfterWerktag(jahr, monat) {
  let n = 0;
  for (let t = 1; t <= 31; t += 1) {
    const d = new Date(Date.UTC(jahr, monat - 1, t));
    if (d.getUTCMonth() !== monat - 1) break;
    const wt = d.getUTCDay();
    if (wt !== 0 && wt !== 6 && !FESTE_FEIERTAGE.includes(`${String(monat).padStart(2, '0')}-${String(t).padStart(2, '0')}`)) n += 1;
    if (n === 5) return `${jahr}-${String(monat).padStart(2, '0')}-${String(t).padStart(2, '0')}`;
  }
  return null;
}
const vormonatVon = (heute) => { const j = Number(heute.slice(0, 4)); const m = Number(heute.slice(5, 7)); return m === 1 ? `${j - 1}-12` : `${j}-${String(m - 1).padStart(2, '0')}`; };
const letzterTagVon = (monat) => { const j = Number(monat.slice(0, 4)); const m = Number(monat.slice(5, 7)); return `${monat}-${String(new Date(Date.UTC(j, m, 0)).getUTCDate()).padStart(2, '0')}`; };

// ---------------------------------------------------------------------------------------------
// Lesen der Tabelle
// ---------------------------------------------------------------------------------------------
// { kurs, beleg: { gz, datum_schreiben, url, version_param, abruf, sha256 }, monat } | { ausgesetzt: true } | null
export async function kursLesen(deps, monat, waehrung, { fs: schicht } = {}) {
  const m = MONAT.exec(String(monat));
  if (!m || !/^[A-Z]{3}$/.test(String(waehrung))) return null;
  const fs = schicht || await schichtFuer({ ...deps, budget: 2 });
  const d = await fs.get(ustKursPfad(m[1]));
  if (!d || !istObjekt(d.daten)) return null;
  if (Array.isArray(d.daten.ausgesetzt) && d.daten.ausgesetzt.includes(waehrung)) return { ausgesetzt: true };
  const e = istObjekt(d.daten.monate) ? d.daten.monate[monat] : null;
  const kurs = e && istObjekt(e.kurse) ? e.kurse[waehrung] : null;
  if (typeof kurs !== 'string' || !KURS_TEXT.test(kurs)) return null;
  const { kurse, pruefung, ...beleg } = e;
  return { kurs, monat, beleg: { gz: beleg.gz ?? null, datum_schreiben: beleg.datum_schreiben ?? null, url: beleg.url ?? null, version_param: beleg.version_param ?? null, abruf: beleg.abruf ?? null, sha256: beleg.sha256 ?? null } };
}

// ---------------------------------------------------------------------------------------------
// Abruf
// ---------------------------------------------------------------------------------------------
async function holen(f, url, init = {}) {
  const i = { method: 'GET', ...init };
  try { if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') i.signal = AbortSignal.timeout(ZEITLIMIT_MS); } catch { /* ohne Zeitlimit */ }
  const res = await f(url, i);
  if (!res || !res.ok) return null;
  return res;
}
export const ezbMonatsUrl = (monat) => `https://data-api.ecb.europa.eu/service/data/EXR/D.${BMF_WAEHRUNGEN.join('+')}.EUR.SP00.A?startPeriod=${monat}-01&endPeriod=${letzterTagVon(monat)}&format=csvdata&detail=dataonly`;
const latin1 = (buf) => { try { return new TextDecoder('windows-1252').decode(buf); } catch { return Buffer.from(buf).toString('latin1'); } };
const hexSha = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function alarmiere(deps, code, details) {
  try { console.error('ust_kurse_alarm ' + JSON.stringify({ code, ...details })); } catch { /* nichts */ }
  try { if (typeof deps.alarm === 'function') await deps.alarm(code, details); } catch { /* der Alarm darf den Lauf nie abbrechen */ }
}
// Alarm höchstens einmal je Tag und Art (KV); ohne KV jedes Mal
async function alarmEinmalJeTag(deps, schluessel, code, details, heute) {
  if (deps.kv) {
    try { const k = `ustkurs:v1:alarm:${schluessel}:${heute}`; if (await deps.kv.get(k)) return; await deps.kv.put(k, '1', { expirationTtl: 3 * 24 * 3600 }); } catch { /* weiter */ }
  }
  await alarmiere(deps, code, details);
}

// Tageslauf. Ergebnis { aus? , neu: [monate], uebersprungen: [monate], fehler? }. Wirft nie nach außen (Cron).
export async function ustKurseTagesLauf(deps) {
  try {
    const fs = await schichtFuer({ ...deps, budget: deps.budget || 30 });
    const cfg = await fs.get(CONFIG_PFAD);
    if (!featureAktiv(configBereinigen(cfg ? cfg.daten : null), FEATURE)) return { aus: true, neu: [], uebersprungen: [] };
    const heute = typeof deps.heute === 'function' ? deps.heute() : new Date().toISOString().slice(0, 10);
    const jetztIso = typeof deps.jetzt === 'function' ? deps.jetzt() : new Date().toISOString();
    const bmfFetch = deps.bmfFetch || globalThis.fetch;
    const ezbFetch = deps.ezbFetch || globalThis.fetch;
    const vormonat = vormonatVon(heute);
    const jahre = [...new Set([Number(heute.slice(0, 4)), Number(vormonat.slice(0, 4))])].sort();
    const neu = [];
    const uebersprungen = [];
    let seite = null; // Portalseite höchstens einmal je Lauf
    for (const jahr of jahre) {
      const bisMonat = jahr < Number(vormonat.slice(0, 4)) ? 12 : (jahr === Number(vormonat.slice(0, 4)) ? Number(vormonat.slice(5, 7)) : 0);
      if (bisMonat === 0) continue;
      const gesollt = Array.from({ length: bisMonat }, (_, i) => `${jahr}-${String(i + 1).padStart(2, '0')}`);
      let dok = await fs.get(ustKursPfad(jahr));
      const daten = dok && istObjekt(dok.daten) ? dok.daten : null;
      const vorhanden = daten && istObjekt(daten.monate) ? daten.monate : {};
      const fehlend = gesollt.filter((m) => !vorhanden[m]);
      // Hat der Lauf nichts zu holen, kein Abruf (spart Anfragen). Gespeicherte Monate werden nur mit geprüft, wenn ohnehin abgerufen wird.
      if (!fehlend.length) continue;
      if (seite === null) {
        const sr = await holen(bmfFetch, PORTAL_URL).catch(() => null);
        seite = sr ? await sr.text() : '';
      }
      const link = csvLinkAusSeite(seite, jahr);
      if (!link) { await alarmEinmalJeTag(deps, `link_${jahr}`, 'link_fehlt', { jahr, grund: seite ? 'kein_link' : 'seite_nicht_abrufbar' }, heute); if (!seite) return { neu, uebersprungen, fehler: 'abruf' }; continue; }
      const cr = await holen(bmfFetch, link.url).catch(() => null);
      if (!cr) return { neu, uebersprungen, fehler: 'abruf' };
      const roh = await cr.arrayBuffer();
      const geparst = bmfCsvLesen(latin1(roh), jahr);
      if (!geparst.ok) { await alarmEinmalJeTag(deps, `format_${jahr}`, 'format_geaendert', { jahr, grund: geparst.fehler }, heute); continue; }
      const sha = await hexSha(roh);
      // gespeicherte Monate nie überschreiben, Abweichung nur melden
      for (const [m, alt] of Object.entries(vorhanden)) {
        const frisch = geparst.monate[m];
        if (!frisch || !istObjekt(alt) || !istObjekt(alt.kurse)) continue;
        for (const [w, k] of Object.entries(alt.kurse)) if (frisch[w] !== undefined && frisch[w] !== k) await alarmEinmalJeTag(deps, `geaendert_${m}_${w}`, 'kurs_geaendert', { monat: m, waehrung: w, gespeichert: k, neu: frisch[w] }, heute);
      }
      const zuSchreiben = {};
      for (const m of fehlend) {
        const kurse = geparst.monate[m];
        if (!kurse || !Object.keys(kurse).length) {
          // BMF hat den Monat noch nicht veröffentlicht: nach dem fünften Werktag des Folgemonats ist das ein Alarm (nur für den Vormonat)
          const folge = m === `${jahr}-12` ? `${jahr + 1}-01` : `${jahr}-${String(Number(m.slice(5, 7)) + 1).padStart(2, '0')}`;
          const fw = fuenfterWerktag(Number(folge.slice(0, 4)), Number(folge.slice(5, 7)));
          if (m === vormonat && fw && heute >= fw) await alarmEinmalJeTag(deps, `fehlt_${m}`, 'kurs_fehlt_5_werktag', { monat: m }, heute);
          continue;
        }
        // EZB-Gegenprobe (eine Anfrage je Monat)
        const er = await holen(ezbFetch, ezbMonatsUrl(m), { headers: { Accept: 'text/csv' } }).catch(() => null);
        const mittel = er ? ezbMonatsmittel(await er.text()) : {};
        if (!Object.keys(mittel).length) { uebersprungen.push(m); continue; } // nie ungeprüft übernehmen: nächster Lauf
        let max = 0;
        let schlecht = null;
        const ezbWerte = {};
        // Gegenlesung AR N1: Jede Währung der BMF-Liste, die in der CSV steht, muss in der EZB-Antwort vorkommen (sonst bliebe ein Parserfehler genau dieser Währung unentdeckt).
        // Fehlt eine: der ganze Monat wird nicht übernommen (Alarm, nächster Lauf). Gespeichert werden nur geprüfte Währungen der Liste (RUB ist ausgesetzt und nicht in der Liste).
        const luecke = Object.keys(kurse).find((w) => BMF_WAEHRUNGEN.includes(w) && mittel[w] === undefined);
        if (luecke) { await alarmEinmalJeTag(deps, `ezbluecke_${m}`, 'ezb_luecke', { monat: m, waehrung: luecke }, heute); uebersprungen.push(m); continue; }
        for (const w of Object.keys(kurse)) if (!BMF_WAEHRUNGEN.includes(w) || mittel[w] === undefined) delete kurse[w];
        for (const [w, k] of Object.entries(kurse)) {
          if (mittel[w] === undefined) continue;
          const bp = abweichungBp(k, mittel[w]);
          ezbWerte[w] = String(Math.round(mittel[w] * 1e6) / 1e6);
          if (bp > max) max = bp;
          if (bp > EZB_MAX_ABWEICHUNG_BP && !schlecht) schlecht = { waehrung: w, bp: Math.round(bp * 10) / 10 };
        }
        if (schlecht) { await alarmEinmalJeTag(deps, `ezb_${m}`, 'ezb_abweichung', { monat: m, waehrung: schlecht.waehrung, abweichung_bp: schlecht.bp }, heute); uebersprungen.push(m); continue; }
        zuSchreiben[m] = {
          kurse, gz: null, datum_schreiben: null, url: link.url, version_param: link.version_param, abruf: jetztIso, sha256: sha,
          pruefung: { ezb_max_abweichung_bp: Math.round(max * 10) / 10 === 0 ? 0 : Math.round(max * 10) / 10, ezb_werte: ezbWerte },
        };
      }
      if (Object.keys(zuSchreiben).length) {
        const neuDok = { jahr, lizenz: LIZENZ, quelle_text: QUELLE_TEXT, monate: { ...vorhanden, ...zuSchreiben }, ausgesetzt: [...AUSGESETZT] };
        await fs.commit([schreibe.setzen(ustKursPfad(jahr), neuDok, vorbedingungAus(dok))]);
        neu.push(...Object.keys(zuSchreiben));
      }
    }
    return { neu: neu.sort(), uebersprungen };
  } catch (e) {
    console.error('ust_kurse_lauf_fehler ' + JSON.stringify({ art: String(e && e.name || 'Error').slice(0, 40) }));
    return { neu: [], uebersprungen: [], fehler: 'lauf' };
  }
}

// ---------------------------------------------------------------------------------------------
// Endpunkt POST /ust-kurs { monat, waehrung }
// ---------------------------------------------------------------------------------------------
const SCHLUESSEL = ['userId', 'token', 'monat', 'waehrung'];
export function eingabeFehler(body) {
  if (!nurSchluessel(body, SCHLUESSEL)) return 'SCHLUESSEL_UNBEKANNT';
  if (typeof body.monat !== 'string' || !MONAT.test(body.monat) || body.monat < '2020-01') return 'MONAT_UNGUELTIG';
  if (typeof body.waehrung !== 'string' || !(BMF_WAEHRUNGEN.includes(body.waehrung) || AUSGESETZT.includes(body.waehrung))) return 'WAEHRUNG_UNGUELTIG';
  return null;
}
const kursAntwort = (k, monat, waehrung, cors) => antwort({ ok: true, kurs: k.kurs, monat, waehrung, quelle: 'BMF', lizenz: LIZENZ, quelle_text: QUELLE_TEXT, beleg: k.beleg }, 200, cors);

export async function regelUstKurs(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: false });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  try {
    const fs = await schichtFuer({ ...deps, budget: 6 }); // AR N10: Config, Monat und bis zu drei Vormonate der Schätzung (5), eine Reserve
    const cfg = await fs.get(CONFIG_PFAD);
    if (!featureAktiv(configFuerKonto(configBereinigen(cfg ? cfg.daten : null), body.userId), FEATURE)) return featureAusAntwort(cors); // H3: Kontenliste; der Tageslauf (Tabelle für alle) bleibt global
    const fehler = eingabeFehler(body);
    if (fehler) return fehlerAntwort(400, fehler, cors);
    const { monat, waehrung } = body;
    if (AUSGESETZT.includes(waehrung)) return fehlerAntwort(404, 'WAEHRUNG_AUSGESETZT', cors);
    const kvSchluessel = `ustkurs:v1:${monat}:${waehrung}`;
    if (deps.kv) {
      try {
        const roh = await deps.kv.get(kvSchluessel);
        const k = roh ? JSON.parse(roh) : null;
        if (k && KURS_TEXT.test(String(k.kurs))) return kursAntwort(k, monat, waehrung, cors);
      } catch { /* Zwischenspeicher defekt: aus Firestore */ }
    }
    const k = await kursLesen(deps, monat, waehrung, { fs });
    if (k && k.ausgesetzt) return fehlerAntwort(404, 'WAEHRUNG_AUSGESETZT', cors);
    if (k) {
      if (deps.kv) { try { await deps.kv.put(kvSchluessel, JSON.stringify({ kurs: k.kurs, beleg: k.beleg }), { expirationTtl: KV_TTL_S }); } catch { /* ohne Zwischenspeicher weiter */ } }
      return kursAntwort(k, monat, waehrung, cors);
    }
    // Monat fehlt: Schätzung mit dem letzten vorhandenen früheren Monat (nur zur Anzeige, nie in einer Summe)
    let schaetzung = null;
    for (let i = 1; i <= 3 && !schaetzung; i += 1) {
      const j = Number(monat.slice(0, 4)); const mm = Number(monat.slice(5, 7)) - i;
      const frueher = mm >= 1 ? `${j}-${String(mm).padStart(2, '0')}` : `${j - 1}-${String(mm + 12).padStart(2, '0')}`;
      const kf = await kursLesen(deps, frueher, waehrung, { fs }).catch(() => null);
      if (kf && kf.kurs) schaetzung = { monat: frueher, kurs: kf.kurs, nur_schaetzung: true };
    }
    return fehlerAntwort(404, 'KURS_NICHT_VERFUEGBAR', cors, schaetzung ? { schaetzung } : {});
  } catch (e) {
    return regelFehler(e, 'ust_kurs', cors);
  }
}
