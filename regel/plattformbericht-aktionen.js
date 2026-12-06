// regel/plattformbericht-aktionen.js: Stufe 3, B9: die Aktionen nachtrag, zurueckziehen, auszahlung_bank, monat_vollstaendig und einstellungen von POST /plattformbericht
// (Datenvertrag Version 5, Abschnitte 6.3, 7.4 bis 7.7). Jede Aktion liefert { antwort } (nichts geschrieben) oder { writes, erfolg(), warteMs? } für EINEN :commit mit Vorbedingungen
// (updateTime, exists=false); bei Konflikt wiederholt der Aufrufer die ganze Prüfung (höchstens 3 Mal). Keine Beträge, Adressen oder Zeileninhalte in Logs und Audit (nur IDs, Tage, Zähler,
// Feldnamen). Der Aufrufer (regel/plattformbericht.js) reicht die gemeinsamen Werkzeuge als Parameter w herein (kein Importkreis).
import * as Steuerkern from '../steuerkern/index.js';
import { antwort, fehlerAntwort, istObjekt, sha256Hex, featureAktiv } from './gemeinsam.js';
import { schreibe, zeitstempel, kodiereWert, dekodiereWert } from './firestore.js';
import { auditKette, kopfPfad } from './audit.js';
import { legacyHash, steuerGueltig } from './drift.js';
import { wirkPerioden } from './schreibweg-v2.js';
import { belegIdBilden, stornoBelegId, stornoRechnungsnr, regelId } from './plattformbericht-plan.js';
import { belegSignieren, belegSigPruefen } from './plattformbericht-signatur.js';
import { berichtBelegPruefen } from './beleg-echtheit.js';
import { PF, PLATTFORM_NAMEN, indexSchreiben, tagesbewegungSchreiben, protokollStatus, auszahlungsStatus } from './plattformbericht-daten.js';
import { ERINNERUNG_FASSUNGEN, PLATTFORM_FELDER_EINSTELLUNGEN, PLATTFORMEN_ALLE } from './plattformbericht-form.js';
import { PROFILE_UNGEPRUEFT as PROFILE_V6 } from './plattformbericht-profile-etsy-daten.js'; // Zweig etsy (Vertrag v9): v6-Profile + Etsy

const WIDERRUF_FELDER = ['userId', 'token', 'anfrage_id', 'aktion', 'erinnerung_mail', 'erinnerung_hinweis_version', 'erinnerung_hinweis_gesehen'];
// Ein reiner Widerruf der Erinnerungsmail (erinnerung_mail: false, sonst höchstens die Fassung und "gesehen") hängt nie an Schalter, Steuerprofil, AGB-Fassung oder bestätigter Adresse.
export const istWiderruf = (b) => istObjekt(b) && b.aktion === 'einstellungen' && b.erinnerung_mail === false && Object.keys(b).every((k) => WIDERRUF_FELDER.includes(k));
export const FASSUNGEN = ERINNERUNG_FASSUNGEN;

const FORMAL = /^PF_(SCHEMA|STEUER|CENT|SUMME|BETRAG_ZU_GROSS|DATUM_FORMAT|SATZ|POSITIONEN|BELEG_ART|RICHTUNG|STEUERFALL)/;
const datumDe = (tag) => `${tag.slice(8, 10)}.${tag.slice(5, 7)}.${tag.slice(0, 4)}`;
const mengeMit = (alt, neu) => [...new Set([...(Array.isArray(alt) ? alt : []), ...neu])];
const wieGespeichert = (x) => dekodiereWert(kodiereWert(x));
const fehl = (c, status, code, extra = {}) => ({ antwort: fehlerAntwort(status, code, c.cors, extra) });
const festAntwort = (c, k) => fehl(c, 409, 'FESTGESCHRIEBEN', { zeitraum: k.fest.zeitraum, weg: 'entsperren', wege: ['entsperren', 'ausnehmen'] });
const sha24 = async (t) => (await sha256Hex(t)).slice(0, 24);
const wartMs = (k, zeit) => { const ut = k.settingsDok && k.settingsDok.updateTime ? Date.parse(k.settingsDok.updateTime) : NaN; const rest = 1000 - (Date.parse(zeit) - ut); return Number.isFinite(ut) && rest > 0 && rest <= 1000 ? Math.ceil(rest) : 0; };
const protokollRoh = (k) => (k.protokollDok && istObjekt(k.protokollDok.daten) ? k.protokollDok.daten : null);

// ── nachtrag (Vertrag 7.4) ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function aktionNachtrag(c, w) {
  const { fs, uid, body: a, zeit } = c;
  const k = await w.kontextLesen(c, a.import_id);
  const alt = protokollRoh(k);
  if (!alt || alt.plattform !== a.plattform) return fehl(c, 404, 'IMPORT_UNBEKANNT');
  const z16 = a.z.slice(0, 16);
  const m = /^(\d+):([gopfw])$/.exec(k.ix.zeilen[z16] || '');
  if (!m || m[2] === 'p' || m[2] === 'f' || m[2] === 'w') return fehl(c, 400, 'FORM', { feld: 'z' });
  if (m[2] === 'g') return { antwort: antwort({ ok: true, ergebnis: 'nichts_zu_buchen', z: a.z, protokoll: { status: alt.status } }, 200, c.cors) };
  const paketEintrag = k.ix.pakete[Number(m[1])];
  if (!paketEintrag || paketEintrag.quelle_ref !== a.import_id) return fehl(c, 400, 'FORM', { feld: 'z' });
  const paketDok = await fs.get(PF.paket(uid, paketEintrag.id));
  const zeilen = paketDok && istObjekt(paketDok.daten) && typeof paketDok.daten.zeilen === 'string' ? paketDok.daten.zeilen.split('\n').filter(Boolean).map((t) => { try { return JSON.parse(t); } catch { return null; } }) : [];
  const z = zeilen.find((x) => istObjekt(x) && x.z === a.z);
  if (!z || z.art !== 'rueckbuchung') return fehl(c, 400, 'FORM', { feld: 'z' });
  if (k.fest.festgeschrieben) return festAntwort(c, k);
  const name = PLATTFORM_NAMEN[a.plattform];
  const id = await belegIdBilden({ uid, plattform: a.plattform, konto_ref: a.konto_ref, tag: a.tag, bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', land: '-', waehrung: 'EUR', zs: [a.z], generation: k.ix.zurueckgezogen_pakete.length });
  const cent = Math.abs(z.brutto_cent);
  const b = {
    beleg_id: id, bericht_art: 'korrektur', buchungstext: `${name} Rückbuchung ${datumDe(a.tag)}`, aufbewahrung_bis: `${Number(a.tag.slice(0, 4)) + 10}-12-31`,
    rechnungsnr: `PB-${a.tag.replace(/-/g, '')}-${a.import_id.slice(0, 6)}-${id.slice(9, 21)}`, summe_cent: cent,
    bericht: { import_id: a.import_id, paket_ids: [paketEintrag.id], zeilen_anzahl: 1, sha256: await sha256Hex(a.z), z: a.z },
    korrektur: { art: 'rueckbuchung', cent, tag: a.tag, bezug_ref: z.bezug_ref ?? null, objekt_ref: z.objekt_ref ?? null, plattform_ref: `${a.plattform}:${z.objekt_ref}`, bezug_plattform_ref: z.bezug_ref ? `${a.plattform}:${z.bezug_ref}` : null, bestritten: a.bestritten,
      basis: { erstattung: true, korrektur_art: 'rueckbuchung', plattform_ref: `${a.plattform}:${z.objekt_ref}`, datum: a.tag } },
  };
  const kr = await w.korrekturErmitteln(c, k, b);
  if (kr.grund) return fehl(c, 400, 'FORM', { feld: 'z', grund: `KORREKTUR_${kr.grund.toUpperCase()}` }); // Original nicht auffindbar o. Ä.: nichts geschrieben, die Zeile bleibt offen
  const f = await w.belegFertig(c, k, b, w.korrekturDokument(b, kr));
  if (f.antwort) return { antwort: f.antwort };
  if ((await fs.get(PF.beleg(uid, id)))) return fehl(c, 409, 'BELEG_VORHANDEN', { beleg_id: id });
  const writes = [
    schreibe.anlegen(PF.beleg(uid, id), f.dok),
    ...indexSchreiben({ ix: k.ix, uid, plattform: a.plattform, konto_ref: a.konto_ref, tag: a.tag, neueEintraege: { [z16]: `${m[1]}:g` }, zeit }),
    ...tagesbewegungSchreiben({ uid, tag: a.tag, eintraege: [{ beleg_id: id, richtung: 'ausgabe', cent, beschreibung: b.buchungstext }], tagesdatenDok: k.tagesdatenDok, settingsDok: k.settingsDok, beschreibung: `${name} Berichtsimport` }),
  ];
  const p = { ...alt, nachtraege: [...(Array.isArray(alt.nachtraege) ? alt.nachtraege : []), { z: a.z, am: zeit, bestritten: a.bestritten }], offene_rueckbuchungen: (Array.isArray(alt.offene_rueckbuchungen) ? alt.offene_rueckbuchungen : []).filter((x) => x !== a.z), beleg_ids: mengeMit(alt.beleg_ids, [id]), aktualisiert_am: zeitstempel(zeit) };
  p.status = protokollStatus(p);
  writes.push(schreibe.setzen(PF.protokoll(uid, a.import_id), p, { updateTime: k.protokollDok.updateTime }));
  writes.push(...(await auditKette(uid, k.kopfDok, [{ aktion: 'bericht_nachtrag', ziel: `plattformimporte/${a.import_id}`, details: { import_id: a.import_id, tag: a.tag, z: a.z, beleg_id: id, bestritten: a.bestritten } }], zeit)).writes);
  return { writes, warteMs: wartMs(k, zeit), erfolg: () => antwort({ ok: true, ergebnis: 'gebucht', beleg_id: id, z: a.z, protokoll: { status: p.status } }, 200, c.cors) };
}

// ── zurueckziehen (Vertrag 7.7, O9, BD-M1, Paket Bericht-Storno) ──────────────────────────────────────────────────────────────────────────
// Storno-Gegenbeleg mit gespiegelten Positionen (Kern-Eingabe wie kassenStornoEingabe, ohne Kassenpräfix). Seit Kern 2026.11.28-29 behandelt der Kern ein Paar aus Berichtbeleg (beleg_pb_) und
// Gegenbeleg (beleg_pbs_) als wirkungslos (steuerkern/wirkung.js berichtStornoNeutralisieren): das Paar hat in Kennzahlen, EÜR und "nicht berücksichtigt" keine Wirkung, in jedem Steuerfall.
// Ob das für DIESES Paar wirklich gilt, entscheidet die Gegenprobe (gegenprobeRueckzug) zur Laufzeit: Sie rechnet Originale und Gegenbelege durch Steuerkern.alleWirkungen; bleibt irgendeine
// Wirkung übrig, wird nichts geschrieben (409 NICHT_ZURUECKZIEHBAR, grund kern_kann_nicht_spiegeln). Es gibt keine Liste "spiegelbarer" Steuerfälle mehr, die man falsch annehmen könnte.
// Tag, den der Kern für die Paarbildung des Originals nimmt (berichtStornoPaare: Leistungstag, sonst Rechnungsdatum, sonst Wirkdatum). Der Gegenbeleg trägt ihn als Wirkdatum; für alle bisherigen
// Berichtbelege (Leistungstag = Tag des Imports) ist das derselbe Tag wie bisher, nur ein geklärter Sammelbeleg mit anderem Leistungstag (P5a Teil 2) unterscheidet sich. Sonst der Tag des Imports.
function paarTag(os, tag) {
  const g = (t) => (typeof t === 'string' && Steuerkern.istDatum(t) ? t : null);
  return g(istObjekt(os.leistung) ? os.leistung.bis : null) || g(os.rechnungsdatum) || g(os.wirkdatum) || tag;
}
function stornoSteuer(os, { originalId, tag, heute }) {
  const positionen = os.positionen.map((p, i) => ({
    bez: typeof p.bez === 'string' && p.bez ? p.bez : `Position ${i + 1}`, netto_cent: 0 - p.netto_cent, satz_bp: p.satz_bp === undefined ? null : p.satz_bp, ust_cent: 0 - p.ust_cent,
    ...(typeof p.kategorie === 'string' && p.kategorie ? { kategorie: p.kategorie } : {}), ...(Number.isSafeInteger(p.vorsteuer_abziehbar_cent) ? { vorsteuer_abziehbar_cent: 0 - p.vorsteuer_abziehbar_cent } : {}),
  }));
  let netto = 0; let ust = 0; for (const p of positionen) { netto += p.netto_cent; ust += p.ust_cent; }
  const s = {
    richtung: os.richtung, beleg_art: 'storno', steuerfall: os.steuerfall, steuerfall_herkunft: 'abgeleitet', positionen, summe: { netto_cent: netto, ust_cent: ust, brutto_cent: netto + ust }, waehrung: 'EUR',
    rechnungsdatum: null, leistung: null, leistung_flags: [], rechnung_erhalt_am: null, zahlungen: [], gegenpartei: null, bezug: { storniert_beleg_id: originalId }, kennzeichen: [],
    ausschluss: istObjekt(os.ausschluss) ? { ...os.ausschluss } : null, sperrgrund: null, unbekannt_grund: null, kleinbetrag: false, version: 1,
    herkunft: { weg: 'plattformbericht', erfasst_am: heute, erfasst_von: 'nutzer', kern_version: Steuerkern.KERN_VERSION }, wirkdatum: paarTag(os, tag), korrektur_grund: 'rueckabwicklung',
  };
  if (os.steuerfall === 'UNBEKANNT') { s.unbekannt_grund = os.unbekannt_grund ?? null; if (os.unbekannt_detail !== undefined) s.unbekannt_detail = os.unbekannt_detail; if (Array.isArray(os.entwurf_blocker)) s.entwurf_blocker = os.entwurf_blocker; }
  if (typeof os.kategorie === 'string' && os.kategorie) s.kategorie = os.kategorie;
  return s;
}

// Meldung für den Nutzer, wenn die Gegenprobe den Rückzug ablehnt (nichts geschrieben); die App zeigt sie unverändert (Feld meldung, Vertrag v6)
export const ZURUECKZIEHEN_NICHT_MOEGLICH_MELDUNG = 'Dieser Import lässt sich nicht automatisch zurückziehen: Die Umsatzsteuer- und EÜR-Werte würden dabei nicht sicher aufgehoben. Es wurde nichts geändert.';
// Gegenprobe: Rechnet der Kern Originale und Gegenbelege zusammen auf null? Rein, ohne Lesen und Schreiben. originale/stornos: [{ id, daten }] (gespeicherte Belegdokumente, v2). weitere: [{ id, daten }]
// aus dem Gesamtbestand, die auf Originale oder Gegenbelege zeigen (Korrekturen der App): der Kern lässt ein Paar stehen, sobald eine andere lebende Korrektur darauf zeigt (berichtStornoPaare), also
// rechnen sie mit. Ergebnis { ok, uebrig, uebrigIds } mit der Zahl der Wirkungen, die für die Belege des Paars übrig bleiben. Fehler im Kern (Ausnahme) zählen als nicht bestanden.
export function gegenprobeRueckzug({ originale, stornos, profil, kernOpt, weitere = [] }) {
  try {
    const paar = [...originale, ...stornos];
    // KERN-30 (K1.1): der Kern lässt das Paar nicht mehr stehen, wenn eine Korrektur darauf zeigt, sondern macht die Korrektur UNBEKANNT. Damit eine Korrektur VOR dem
    // Rückzug weiter 409 korrektur_vorhanden auslöst, zählen auch die Wirkungen der weiteren Belege (gelöschte/stornierte haben keine).
    const ids = new Set([...paar.map((b) => b.id), ...weitere.map((w) => w.id)]);
    const belege = paar.map((b) => ({ schema_version: 2, id: b.id, steuer: b.daten.steuer }));
    if (weitere.length) belege.push(...Steuerkern.belegeFuerKern(weitere.map((w) => ({ id: w.id, ...w.daten })), profil, kernOpt).belege);
    const ws = Steuerkern.alleWirkungen(belege, profil, kernOpt).filter((w) => ids.has(w.beleg_id));
    return { ok: ws.length === 0, uebrig: ws.length, uebrigIds: [...new Set(ws.map((w) => w.beleg_id))].sort() };
  } catch { return { ok: false, uebrig: -1, uebrigIds: [] }; }
}
// Dokumente des Gesamtbestands, deren Steuerteil auf eine der IDs zeigt (storniert_beleg_id oder korrigiert_beleg_id). Höchstens 30 Werte je in-Abfrage; Lesefehler brechen den Rückzug ab (503 über die Schicht).
async function referenzierendeBelege(fs, uid, ids) {
  const out = new Map();
  for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id']) {
    for (let i = 0; i < ids.length; i += 30) {
      const werte = ids.slice(i, i + 30).map((v) => ({ stringValue: v }));
      const z = await fs.runQuery(`users/${uid}`, { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'IN', value: { arrayValue: { values: werte } } } }, limit: 300 });
      for (const d of z) if (String(d.pfad).startsWith(`users/${uid}/dokumente/`) && istObjekt(d.daten) && istObjekt(d.daten.steuer)) out.set(String(d.pfad).split('/').pop(), { id: String(d.pfad).split('/').pop(), daten: d.daten });
    }
  }
  return [...out.values()];
}
export const ZURUECKZIEHEN_KORREKTUR_MELDUNG = 'Zu diesem Import gibt es schon eine Korrektur oder einen Storno in deinen Belegen, deshalb lässt er sich nicht zurückziehen. Die Korrektur zuerst löschen, danach geht der Rückzug. Liegt sie in einem festgeschriebenen Monat, den Monat zuerst entsperren; ist das nicht möglich, bleibt der Import dauerhaft nicht zurückziehbar. Es wurde nichts geändert.';
// Phase 2 W4 (Schalter korrektur_gefuehrt, fehlt = aus; Kontenliste): je Korrektur die Zeiträume, in die sie wirkt, und die festgeschriebenen davon. Weg für den geführten Rückzug (A2):
// 'entsperren' (zuerst den Zeitraum entsperren, dann löschen) oder 'loeschen'. Ohne Schalter kein Feld (Antwort byte-gleich). Wirft nie.
export function korrekturZeitraeume(c, k, referenzen) {
  try {
    if (featureAktiv(c.config, 'korrektur_gefuehrt') !== true) return {};
    const fest = Array.isArray(k.festPerioden) ? k.festPerioden : [];
    const liste = [...referenzen].sort((a, b) => (a.id < b.id ? -1 : 1)).map((x) => {
      const zeitraeume = wirkPerioden({ id: x.id, schema_version: 2, steuer: x.daten.steuer }, c.profil, k.kernOpt);
      const festgeschrieben = zeitraeume.filter((p) => fest.includes(p));
      return { id: x.id, zeitraeume, festgeschrieben, weg: festgeschrieben.length ? 'entsperren' : 'loeschen' };
    });
    return { korrektur_zeitraeume: liste };
  } catch { return {}; }
}
export async function aktionZurueckziehen(c, w) {
  const { fs, uid, body: a, zeit, env } = c;
  const k = await w.kontextLesen(c, a.import_id);
  const alt = protokollRoh(k);
  if (!alt || alt.plattform !== a.plattform) return fehl(c, 404, 'IMPORT_UNBEKANNT');
  // B15 Reste M-A/M-B: ob ein Tag zurückziehbar ist, hängt an den nicht zurückgezogenen Paketen dieses Imports am Tag, nicht an tage_gebucht oder tage_zurueckgezogen: ein halb gebuchter Tag (Teil 1 von 2) ist zurückziehbar, ein nach einem Rückzug neu gebuchter Tag ebenso.
  const meine = k.ix.pakete.map((p, i) => ({ ...p, i })).filter((p) => p.quelle_ref === a.import_id && !k.ix.zurueckgezogen_pakete.includes(p.id));
  if (!meine.length && (alt.tage_zurueckgezogen || []).includes(a.tag)) return { antwort: antwort({ ok: true, import_id: a.import_id, tag: a.tag, ergebnis: 'nichts_zu_tun', storno_belege: [], protokoll: { status: alt.status, tage_zurueckgezogen: alt.tage_zurueckgezogen.length } }, 200, c.cors) };
  if (!meine.length && !(alt.tage_gebucht || []).includes(a.tag) && !(alt.tage_ausgenommen || []).includes(a.tag)) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'nicht_gebucht' });
  if (k.fest.festgeschrieben) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'festgeschrieben', zeitraum: k.fest.zeitraum, weg: 'entsperren' });
  // Pakete dieses Imports am Tag, ihre Belege und Zeilen
  const paketDocs = meine.length ? await fs.batchGet(meine.map((p) => PF.paket(uid, p.id))) : new Map();
  const belegIds = new Set(); const zeilenAlle = [];
  for (const p of meine) {
    const d = paketDocs.get(PF.paket(uid, p.id));
    if (!d || !istObjekt(d.daten)) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'paket_fehlt' });
    for (const id of Array.isArray(d.daten.beleg_ids) ? d.daten.beleg_ids : []) belegIds.add(id);
    for (const t of String(d.daten.zeilen || '').split('\n').filter(Boolean)) { try { zeilenAlle.push(JSON.parse(t)); } catch { /* unlesbare Zeile: keine Summe */ } }
  }
  // BI M2: Korrekturbelege aus nachtrag stehen in keinem Paket, nur im Protokoll (beleg_ids). Belege des Tages = Pakete dieses Tages plus Belege des Protokolls mit diesem Import und diesem Tag.
  // Ein im Protokoll genannter, aber fehlender oder unlesbarer Beleg kann dem Tag nicht zugeordnet werden: sicher ist 409 beleg_fehlt (nichts geschrieben).
  const weitere = (Array.isArray(alt.beleg_ids) ? alt.beleg_ids : []).filter((id) => typeof id === 'string' && !belegIds.has(id));
  if (weitere.length) {
    const wd = await fs.batchGet(weitere.map((id) => PF.beleg(uid, id)));
    // B15 M1: Belege einer früheren Generation (schon zurückgezogen, Storno vorhanden) gehören nicht mehr zum Tag
    const schonStorno = new Set(); const sids = await Promise.all(weitere.map((id) => stornoBelegId({ uid, beleg_id: id }))); const sd = await fs.batchGet(sids.map((i) => PF.beleg(uid, i)));
    weitere.forEach((id, n) => { const g = sd.get(PF.beleg(uid, sids[n])); if (g && !(istObjekt(g.daten) && g.daten.deleted === true)) schonStorno.add(id); }); // ein als gelöscht markierter Gegenbeleg zählt nicht
    for (const id of weitere) {
      if (schonStorno.has(id)) continue;
      const d = wd.get(PF.beleg(uid, id));
      if (!d || !istObjekt(d.daten)) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'beleg_fehlt' });
      if (d.daten.bezahlt_am === a.tag && istObjekt(d.daten.bericht) && d.daten.bericht.import_id === a.import_id && d.daten.bericht_art !== 'storno') belegIds.add(id);
    }
  }
  const ids = [...belegIds].sort();
  const belegDocs = ids.length ? await fs.batchGet(ids.map((id) => PF.beleg(uid, id))) : new Map();
  const stornos = [];
  for (const id of ids) {
    const d = belegDocs.get(PF.beleg(uid, id));
    if (!d || !istObjekt(d.daten)) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'beleg_fehlt' });
    const echt = await berichtBelegPruefen({ id, daten: d.daten, protokollBelegIds: alt.beleg_ids, sigPruefen: ({ id: i, daten }) => belegSigPruefen(env, uid, { id: i, daten }) });
    if (!echt.echt || d.daten.bezahlt_am !== a.tag) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'beleg_unecht' });
    stornos.push({ id, daten: d.daten });
  }
  // Vorabprüfung der Gestalt (Positionen vorhanden); ob der Kern das Paar aufhebt, entscheidet die Gegenprobe unten, nachdem die Gegenbelege gebildet sind
  if (!stornos.every((s) => istObjekt(s.daten.steuer) && Array.isArray(s.daten.steuer.positionen))) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'kern_kann_nicht_spiegeln', meldung: ZURUECKZIEHEN_NICHT_MOEGLICH_MELDUNG, steuerfaelle: [], belege: stornos.length });
  const name = PLATTFORM_NAMEN[a.plattform]; const quelle = `plattformbericht_${a.plattform}`;
  const stornoIds = await Promise.all(stornos.map((s) => stornoBelegId({ uid, beleg_id: s.id })));
  const schonDa = stornoIds.length ? await fs.batchGet(stornoIds.map((sid) => PF.beleg(uid, sid))) : new Map();
  const vorhanden = stornoIds.find((sid) => schonDa.get(PF.beleg(uid, sid)));
  if (vorhanden) return fehl(c, 409, 'BELEG_VORHANDEN', { beleg_id: vorhanden });
  const writes = []; const eintraege = []; const gebildet = []; const alleUstPerioden = new Set();
  // P5b, Gegenlesung BQ Muss 3 / Hinweis 1: Merker der Zuordnungen (schon_erfasst) dieses Imports an diesem Tag freigeben; nur eigene (Import, Tag) werden gelöscht
  const zuordnungen = []; for (const v of Object.values(istObjekt(alt.entscheidungen) ? alt.entscheidungen : {})) if (istObjekt(v) && v.tag === a.tag && v.art === 'schon_erfasst' && Array.isArray(v.beleg_ids)) for (const id of v.beleg_ids) if (typeof id === 'string') zuordnungen.push(PF.zuordnung(uid, id));
  if (zuordnungen.length) { const md = await fs.batchGet(zuordnungen); for (const pf of zuordnungen) { const d = md.get(pf); if (d && istObjekt(d.daten) && d.daten.import_id === a.import_id && d.daten.tag === a.tag) writes.push(schreibe.loeschen(pf, { updateTime: d.updateTime })); } }
  for (let i = 0; i < stornos.length; i++) {
    const o = stornos[i]; const sid = stornoIds[i];
    const steuer = stornoSteuer(o.daten.steuer, { originalId: o.id, tag: a.tag, heute: c.heute });
    const kandidat = { schema_version: 2, id: sid, steuer };
    const v = Steuerkern.validiereBeleg(kandidat, { modus: 'streng', stichtag: c.heute });
    const blocker = ((v && v.blocker) || []).map((x) => x && x.code).filter((x) => typeof x === 'string' && FORMAL.test(x));
    if (blocker.length) { console.error('plattformbericht_storno_ungueltig'); return fehl(c, 500, 'PLAN_INKONSISTENT'); }
    const lf = Steuerkern.legacyFelder(kandidat);
    const kategorie = typeof steuer.kategorie === 'string' ? steuer.kategorie : null;
    const legacy = { typ: lf.typ, betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am, ...(kategorie ? { kategorie } : {}), ...(lf.ust_unklar === true ? { ust_unklar: true } : {}), quelle, createdAt: zeit };
    steuer.migration = { flags: [], hinweise: [], legacy_hash: legacyHash(legacy) };
    // Version 6: der Storno-Gegenbeleg erbt die Kennzeichnung des Originals (ungeprüftes Profil: pruefstufe, zu_pruefen)
    const bericht = { import_id: a.import_id, storno_von: o.id, paket_ids: [], zeilen_anzahl: o.daten.bericht.zeilen_anzahl, sha256: o.daten.bericht.sha256, ...(o.daten.bericht.pruefstufe === 'ungeprueft' ? { pruefstufe: 'ungeprueft', zu_pruefen: true } : {}) };
    const sig = await belegSignieren(env, uid, sid, bericht);
    if (!sig) return fehl(c, 503, 'SCHLUESSEL_FEHLT');
    const dok = {
      quelle, manuell: false, typ: lf.typ, name, absender: name, rechnungsnr: stornoRechnungsnr({ storno_beleg_id: sid, datum: a.tag }), datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am,
      betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, ...(kategorie ? { kategorie } : {}), ...(lf.ust_unklar === true ? { ust_unklar: true } : {}),
      buchungstext: `${name} Storno ${datumDe(a.tag)}`, createdAt: zeitstempel(zeit), schema_version: 2, steuer, storno_von: o.id, storno_am: zeitstempel(zeit), ...(typeof a.grund === 'string' ? { storno_grund: a.grund.trim() } : {}), bericht_art: 'storno', bericht, bericht_sig: sig,
      gesperrt: true, gesperrt_durch: ['plattformbericht'], aufbewahrung_bis: o.daten.aufbewahrung_bis,
    };
    let gueltig = false;
    try { gueltig = steuerGueltig(wieGespeichert(dok), sid, c.profil, k.kernOpt).gueltig === true; } catch { gueltig = false; }
    if (!gueltig) { console.error('plattformbericht_storno_drift'); return fehl(c, 500, 'PLAN_INKONSISTENT'); }
    // der Storno wirkt im Zeitraum des Originals (wirkdatum = Tag des Originalbelegs): festgeschriebene Zeiträume sperren ihn
    // Das Paar hebt die Wirkung des ORIGINALS auf (Kern 2026.11.28-29), und die kann in einem anderen Zeitraum liegen als der Tag (zum Beispiel die § 13b-Entstehung im Folgemonat): auch dessen Zeiträume zählen
    const perioden = [...new Set([...wirkPerioden({ id: sid, schema_version: 2, steuer }, c.profil, k.kernOpt), ...wirkPerioden({ id: o.id, schema_version: 2, steuer: o.daten.steuer }, c.profil, k.kernOpt)])].filter((p) => k.festPerioden.includes(p));
    if (perioden.length) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'festgeschrieben', zeitraum: perioden.sort()[0], weg: 'entsperren' });
    gebildet.push({ id: sid, daten: wieGespeichert(dok) });
    for (const p of [...wirkPerioden({ id: sid, schema_version: 2, steuer }, c.profil, k.kernOpt), ...wirkPerioden({ id: o.id, schema_version: 2, steuer: o.daten.steuer }, c.profil, k.kernOpt)]) if (p.startsWith('ust-')) alleUstPerioden.add(p);
    writes.push(schreibe.anlegen(PF.beleg(uid, sid), dok));
    eintraege.push({ beleg_id: sid, richtung: o.daten.bericht_art === 'einnahme' ? 'einnahme' : 'ausgabe', cent: 0 - Math.abs(o.daten.steuer.summe.brutto_cent), beschreibung: dok.buchungstext });
  }
  // Gegenprobe: Der Kern muss Originale und Gegenbelege zusammen auf null rechnen, sonst bliebe die Gesamtauswertung falsch (BI H1). Dazu der Gesamtbestand (M1): eine andere Korrektur (der App) auf Original oder
  // Gegenbeleg ließe das Paar im Kern stehen. Nichts geschrieben, kein Commit.
  const referenzen = await referenzierendeBelege(fs, uid, stornos.map((s) => s.id));
  const probe = gegenprobeRueckzug({ originale: stornos, stornos: gebildet, profil: c.profil, kernOpt: k.kernOpt, weitere: referenzen });
  if (!probe.ok) {
    // Der Grund heißt korrektur_vorhanden nur, wenn es OHNE die Korrekturen der App gegangen wäre (sonst nennt die Meldung den falschen Weg)
    const ohneKorrekturen = referenzen.length ? gegenprobeRueckzug({ originale: stornos, stornos: gebildet, profil: c.profil, kernOpt: k.kernOpt }) : null;
    if (referenzen.length && ohneKorrekturen.ok) return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'korrektur_vorhanden', meldung: ZURUECKZIEHEN_KORREKTUR_MELDUNG, belege: referenzen.length, korrekturen: referenzen.map((x) => x.id).sort(), ...korrekturZeitraeume(c, k, referenzen) });
    const offen = stornos.filter((s, i) => probe.uebrigIds.includes(s.id) || probe.uebrigIds.includes(gebildet[i].id));
    return fehl(c, 409, 'NICHT_ZURUECKZIEHBAR', { grund: 'kern_kann_nicht_spiegeln', meldung: ZURUECKZIEHEN_NICHT_MOEGLICH_MELDUNG, steuerfaelle: [...new Set(offen.map((s) => (s.daten.bericht_art === 'korrektur' ? 'KORREKTUR' : String(s.daten.steuer && s.daten.steuer.steuerfall))))].sort(), belege: offen.length });
  }
  // Index: Einträge der Pakete dieses Imports entfernen (gleich welchen Status), Pakete bleiben, Vermerk zurueckgezogen_pakete
  const meineIdx = new Set(meine.map((p) => p.i));
  const entfernen = Object.entries(k.ix.zeilen).filter(([, v]) => meineIdx.has(Number(String(v).split(':')[0]))).map(([z16]) => z16);
  writes.push(...indexSchreiben({ ix: k.ix, uid, plattform: a.plattform, konto_ref: a.konto_ref, tag: a.tag, entfernen, zurueckgezogenPakete: meine.map((p) => p.id), zeit }));
  writes.push(...tagesbewegungSchreiben({ uid, tag: a.tag, eintraege, tagesdatenDok: k.tagesdatenDok, settingsDok: k.settingsDok, beschreibung: `${name} Berichtsimport` }));
  // Auszahlungen: die Summe der Zeilen dieses Imports geht zurück (Zeilen der Auszahlung selbst zählen nie mit)
  const entf = new Set(entfernen); const minus = new Map();
  for (const z of zeilenAlle) if (istObjekt(z) && typeof z.z === 'string' && entf.has(z.z.slice(0, 16)) && z.auszahlung_ref && z.art !== 'auszahlung' && z.art !== 'auszahlung_zurueck' && Number.isSafeInteger(z.netto_cent)) minus.set(z.auszahlung_ref, (minus.get(z.auszahlung_ref) || 0) + z.netto_cent);
  if (minus.size) {
    const refs = [...minus.keys()]; const hashes = await Promise.all(refs.map(sha24));
    const docs = await fs.batchGet(refs.map((r, i) => PF.auszahlung(uid, a.plattform, hashes[i])));
    refs.forEach((r, i) => {
      const pfad = PF.auszahlung(uid, a.plattform, hashes[i]); const d = docs.get(pfad);
      if (!d || !istObjekt(d.daten)) return;
      const summe = (Number.isSafeInteger(d.daten.summe_netto_bericht_cent) ? d.daten.summe_netto_bericht_cent : 0) - minus.get(r);
      const diff = Number.isSafeInteger(d.daten.betrag_cent) ? d.daten.betrag_cent - summe : null;
      writes.push(schreibe.setzen(pfad, { ...d.daten, summe_netto_bericht_cent: summe, differenz_cent: diff, status: auszahlungsStatus({ waehrung: d.daten.waehrung, differenz: diff, hatBank: Boolean(d.daten.bank), alt: d.daten.status }), aktualisiert_am: zeitstempel(zeit) }, { updateTime: d.updateTime }));
    });
  }
  const teileOhneTag = { ...(istObjekt(alt.teile_gebucht) ? alt.teile_gebucht : {}) }; delete teileOhneTag[a.tag]; // B15 S4: der Tag zählt nach einem Rückzug neu
  const p = { ...alt, teile_gebucht: teileOhneTag, tage_gebucht: (Array.isArray(alt.tage_gebucht) ? alt.tage_gebucht : []).filter((t) => t !== a.tag), tage_zurueckgezogen: mengeMit(alt.tage_zurueckgezogen, [a.tag]).sort(), offene_rueckbuchungen: (Array.isArray(alt.offene_rueckbuchungen) ? alt.offene_rueckbuchungen : []).filter((z) => !entf.has(String(z).slice(0, 16))), aktualisiert_am: zeitstempel(zeit) };
  p.status = protokollStatus(p);
  writes.push(schreibe.setzen(PF.protokoll(uid, a.import_id), p, { updateTime: k.protokollDok.updateTime }));
  writes.push(...(await auditKette(uid, k.kopfDok, [{ aktion: 'bericht_zurueckziehen', ziel: `plattformimporte/${a.import_id}`, details: { import_id: a.import_id, tag: a.tag, storno_belege: stornos.length, pakete: meine.length, zeilen: entfernen.length } }], zeit)).writes);
  // M3: Zeiträume der Umsatzsteuer, die schon vorbei und nicht festgeschrieben sind: die App kann "Voranmeldung für diesen Zeitraum ggf. berichtigen" anzeigen (Text in der App, Paket 4)
  const vergangen = [...alleUstPerioden].filter((p) => { try { return Steuerkern.periodenEnde(p.slice(4)) < c.heute; } catch { return false; } }).sort();
  return { writes, warteMs: wartMs(k, zeit), erfolg: () => antwort({ ok: true, import_id: a.import_id, tag: a.tag, ergebnis: 'zurueckgezogen', storno_belege: stornoIds, protokoll: { status: p.status, tage_zurueckgezogen: p.tage_zurueckgezogen.length }, ...(vergangen.length ? { hinweis: 'voranmeldung_berichtigen', zeitraeume: vergangen } : {}) }, 200, c.cors) };
}

// ── auszahlung_bank (Vertrag 7.5) ────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function aktionAuszahlungBank(c) {
  const { fs, uid, body: a, zeit } = c;
  const hash = await sha24(a.auszahlung_ref);
  const apfad = PF.auszahlung(uid, a.plattform, hash); const sperrPfad = PF.bank(uid, a.plattform, a.konto_ref, a.bank.fingerabdruck);
  const docs = await fs.batchGet([apfad, sperrPfad, kopfPfad(uid)]);
  const ad = docs.get(apfad);
  if (!ad || !istObjekt(ad.daten)) return fehl(c, 404, 'AUSZAHLUNG_UNBEKANNT');
  const sperre = docs.get(sperrPfad);
  if (sperre && istObjekt(sperre.daten)) {
    if (sperre.daten.auszahlung_ref !== a.auszahlung_ref) return fehl(c, 409, 'BANK_BEREITS_ZUGEORDNET', { seite: 'bankzeile' });
    const soll = Number.isSafeInteger(ad.daten.betrag_cent) ? ad.daten.betrag_cent : (ad.daten.summe_netto_bericht_cent ?? 0);
    return { antwort: antwort({ ok: true, auszahlung_ref: a.auszahlung_ref, status: ad.daten.status, differenz_cent: ad.daten.bank ? ad.daten.bank.betrag_cent - soll : 0 }, 200, c.cors) }; // Wiederholung derselben Zuordnung: idempotent
  }
  if (istObjekt(ad.daten.bank) && ad.daten.bank.fingerabdruck && ad.daten.bank.fingerabdruck !== a.bank.fingerabdruck) return fehl(c, 409, 'BANK_BEREITS_ZUGEORDNET', { seite: 'auszahlung' });
  const soll = Number.isSafeInteger(ad.daten.betrag_cent) ? ad.daten.betrag_cent : null;
  const referenz = soll !== null ? soll : (Number.isSafeInteger(ad.daten.summe_netto_bericht_cent) ? ad.daten.summe_netto_bericht_cent : 0);
  const differenz = a.bank.betrag_cent - referenz;
  const status = ad.daten.status === 'fremdwaehrung' ? 'fremdwaehrung' : (soll !== null && differenz === 0 && ad.daten.differenz_cent === 0 ? 'bank_zugeordnet' : 'differenz'); // gebucht wird dabei nichts (J2 6(d))
  const neu = { ...ad.daten, bank: { datum: a.bank.datum, betrag_cent: a.bank.betrag_cent, fingerabdruck: a.bank.fingerabdruck }, zugeordnet_am: zeitstempel(zeit), zugeordnet_durch: a.zugeordnet_durch, status, aktualisiert_am: zeitstempel(zeit) };
  const writes = [
    schreibe.anlegen(sperrPfad, { auszahlung_ref: a.auszahlung_ref, zugeordnet_am: zeitstempel(zeit) }),
    schreibe.setzen(apfad, neu, { updateTime: ad.updateTime }),
    ...(await auditKette(uid, docs.get(kopfPfad(uid)), [{ aktion: 'bericht_auszahlung_bank', ziel: `plattformauszahlungen/${a.plattform}_${hash}`, details: { plattform: a.plattform, auszahlung_ref: a.auszahlung_ref, durch: a.zugeordnet_durch, status } }], zeit)).writes,
  ];
  return { writes, erfolg: () => antwort({ ok: true, auszahlung_ref: a.auszahlung_ref, status, differenz_cent: differenz }, 200, c.cors) };
}

// ── monat_vollstaendig (Vertrag 7.6) ─────────────────────────────────────────────────────────────────────────────────────────────────────
const ersterTag = (monat) => `${monat}-01`;
const naechsterMonat = (monat) => { const j = Number(monat.slice(0, 4)); const m = Number(monat.slice(5, 7)); return m === 12 ? `${j + 1}-01-01` : `${j}-${String(m + 1).padStart(2, '0')}-01`; };
const letzterTag = (monat) => { const n = new Date(`${naechsterMonat(monat)}T12:00:00Z`); n.setUTCDate(0); return n.toISOString().slice(0, 10); };
function nextDay(tag) { const d = new Date(`${tag}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
export async function aktionMonatVollstaendig(c) {
  const { fs, uid, body: a, zeit } = c;
  const importe = a.import_ids.length ? await fs.batchGet(a.import_ids.map((id) => PF.protokoll(uid, id))) : new Map();
  const protokolle = [];
  for (const id of a.import_ids) { const d = importe.get(PF.protokoll(uid, id)); if (!d || !istObjekt(d.daten) || d.daten.plattform !== a.plattform) return fehl(c, 404, 'IMPORT_UNBEKANNT'); protokolle.push(d.daten); }
  const punkte = [];
  if (a.vollstaendig) {
    // die Berichte müssen die Tage des Monats abdecken (Zeiträume der Importe, lückenlos)
    const iv = protokolle.filter((p) => istObjekt(p.zeitraum)).map((p) => [p.zeitraum.von, p.zeitraum.bis]).sort();
    let bis = null; const von = ersterTag(a.monat); const ende = letzterTag(a.monat);
    for (const [v, b] of iv) { if (bis === null) { if (v <= von) bis = b; } else if (v <= nextDay(bis)) bis = b > bis ? b : bis; }
    if (bis === null || bis < ende) punkte.push('ZEITRAUM_NICHT_ABGEDECKT');
    // offene WIEDERGUTSCHRIFT (Index w) an einem Tag des Monats: Dokument-ID-Bereich der Tagesindizes (kein zusammengesetzter Index nötig)
    const basis = `projects/kontolux-ai/databases/(default)/documents/users/${uid}/plattformtage/${a.plattform}_${a.konto_ref}_`;
    const tage = await fs.runQuery(`users/${uid}`, { from: [{ collectionId: 'plattformtage' }], where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: '__name__' }, op: 'GREATER_THAN_OR_EQUAL', value: { referenceValue: `${basis}${ersterTag(a.monat)}` } } },
      { fieldFilter: { field: { fieldPath: '__name__' }, op: 'LESS_THAN', value: { referenceValue: `${basis}${naechsterMonat(a.monat)}` } } }] } }, orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: 500 });
    const offeneWg = tage.some((d) => istObjekt(d.daten) && istObjekt(d.daten.zeilen) && Object.values(d.daten.zeilen).some((v) => /:w$/.test(String(v))));
    if (offeneWg && a.offene_punkte_bestaetigt !== true) punkte.unshift('WIEDERGUTSCHRIFT');
  }
  if (punkte.length) return fehl(c, 409, 'OFFENE_PUNKTE', { punkte });
  const spfad = PF.status(uid, a.plattform);
  const sd = await fs.get(spfad);
  const bisher = sd && istObjekt(sd.daten) ? sd.daten : {};
  const monate = { ...(istObjekt(bisher.monate) ? bisher.monate : {}), [a.monat]: { vollstaendig: a.vollstaendig, markiert_am: zeit, import_ids: [...a.import_ids] } };
  const kopf = await fs.get(kopfPfad(uid));
  const write = sd ? schreibe.aendern(spfad, { monate, aktualisiert_am: zeitstempel(zeit) }, ['monate', 'aktualisiert_am'], { updateTime: sd.updateTime })
    : schreibe.setzen(spfad, { monate, konto_ref_liste: ['standard'], aktualisiert_am: zeitstempel(zeit) }, { exists: false });
  const writes = [write, ...(await auditKette(uid, kopf, [{ aktion: 'bericht_monat', ziel: `plattformbericht_status/${a.plattform}`, details: { plattform: a.plattform, monat: a.monat, vollstaendig: a.vollstaendig, importe: a.import_ids.length, ...(a.offene_punkte_bestaetigt === true ? { offene_punkte_bestaetigt: true } : {}) } }], zeit)).writes];
  return { writes, erfolg: () => antwort({ ok: true, monat: a.monat, vollstaendig: a.vollstaendig, markiert_am: zeit }, 200, c.cors) };
}

// ── einstellungen (Vertrag 6.1a und 6.3, AY B-M1, B-M2) ─────────────────────────────────────────────────────────────────────────────────
// Kontofelder (erinnerung_mail, erinnerung_hinweis_version, erinnerung_hinweis_gesehen) wirken immer auf plattformbericht_status/_konto, Plattformfelder auf plattformbericht_status/{plattform}.
// Pflichten der Einwilligung: (1) Zeitpunkte nur Server-Zeit, erinnerung_mail_zustimmung_am nur beim Übergang auf true (zusammen mit der Fassung des Nachweises; erneutes true ändert nichts);
// (2) nur Fassungen aus der festen Liste (Form); (3) Widerruf löscht den Zeitpunkt, Fassung und Merker bleiben; (4) true nur mit bestätigter Adresse (deps.emailBestaetigt, sonst 403
// EMAIL_NICHT_BESTAETIGT); (5) keine Vorbelegung: "gesehen" schreibt nur erinnerung_hinweis_gesehen_am; (6) Audit mit Weg (popup oder schalter, aus der Fassung), ohne Adresse und Beträge.
export const PROFIL_VERSIONEN = Object.freeze({ stripe_payout_itemized: 1, paypal_aktivitaet: 1 }); // aktuelle profil_version je Profil (Daten; eingefroren bis zum ersten Deploy, Vertrag 4.8 Nr. 4)
// Version 6: die Profilversion der fünf ungeprüften Profile steht in den Daten (Abschnitt 4.9); aktuelleProfilVersion fragt beide Tabellen.
const PROFIL_VERSIONEN_V6 = Object.freeze(Object.fromEntries(Object.values(PROFILE_V6).map((d) => [d.profil_id, d.profil_version])));
export const aktuelleProfilVersion = (plattform) => { const id = Object.hasOwn(PLATTFORMEN_ALLE, plattform) ? PLATTFORMEN_ALLE[plattform] : null; return id === null ? undefined : (PROFIL_VERSIONEN[id] ?? PROFIL_VERSIONEN_V6[id]); };
export const REGELN_MAX = 300;
const HILFSFELDER = ['plattform', 'hinweis_version', 'ku_13b_hinweis_version', 'ungeprueft_hinweis_version', 'erinnerung_hinweis_version'];
const vorzeichenNetto = { '+': 1, '-': -1, 0: 0, '0': 0 };

export async function aktionEinstellungen(c) {
  const { fs, uid, body: a, zeit, deps } = c;
  const hatKonto = a.erinnerung_mail !== undefined || a.erinnerung_hinweis_gesehen !== undefined;
  const hatPlattform = a.plattform !== undefined && PLATTFORM_FELDER_EINSTELLUNGEN.some((f) => a[f] !== undefined);
  if (a.erinnerung_mail === true && deps.emailBestaetigt !== true) return fehl(c, 403, 'EMAIL_NICHT_BESTAETIGT');
  const pfade = [kopfPfad(uid)]; if (hatKonto) pfade.push(PF.konto(uid)); if (hatPlattform) pfade.push(PF.status(uid, a.plattform));
  const docs = await fs.batchGet(pfade);
  const gesetzt = Object.keys(a).filter((k) => !['userId', 'token', 'anfrage_id', 'aktion', ...HILFSFELDER].includes(k) && a[k] !== undefined);
  const ts = zeitstempel(zeit);
  const writes = []; const eintraege = [];
  let kontoAntwort = {}; let statusAntwort;
  // Kontodokument
  if (hatKonto) {
    const kd = docs.get(PF.konto(uid)); const ka = kd && istObjekt(kd.daten) ? kd.daten : null;
    const felder = {}; const maske = []; let stufe = null; let weg = 'popup';
    if (a.erinnerung_mail === true) {
      const schonJa = ka && ka.erinnerung_mail === true && ka.erinnerung_mail_zustimmung_am !== undefined && ka.erinnerung_mail_zustimmung_am !== null && Object.hasOwn(FASSUNGEN, ka.erinnerung_hinweis_version);
      if (!schonJa) { Object.assign(felder, { erinnerung_mail: true, erinnerung_mail_zustimmung_am: ts, erinnerung_hinweis_version: a.erinnerung_hinweis_version }); maske.push('erinnerung_mail', 'erinnerung_mail_zustimmung_am', 'erinnerung_hinweis_version'); stufe = 'zugestimmt'; weg = FASSUNGEN[a.erinnerung_hinweis_version]; }
    } else if (a.erinnerung_mail === false) {
      if (ka && (ka.erinnerung_mail === true || ka.erinnerung_mail_zustimmung_am !== undefined)) { Object.assign(felder, { erinnerung_mail: false }); maske.push('erinnerung_mail', 'erinnerung_mail_zustimmung_am'); stufe = 'widerrufen'; weg = a.erinnerung_hinweis_version ? FASSUNGEN[a.erinnerung_hinweis_version] : 'schalter'; } // Widerruf löscht den Zeitpunkt
    }
    if (a.erinnerung_hinweis_gesehen === true) { Object.assign(felder, { erinnerung_hinweis_gesehen_am: ts }); maske.push('erinnerung_hinweis_gesehen_am'); stufe = stufe || 'gesehen'; }
    if (maske.length) {
      const daten = { ...felder, aktualisiert_am: ts }; const m = [...maske, 'aktualisiert_am'];
      writes.push(kd && ka ? schreibe.aendern(PF.konto(uid), daten, m, { updateTime: kd.updateTime }) : schreibe.setzen(PF.konto(uid), daten, { exists: false }));
      eintraege.push({ aktion: 'bericht_einwilligung', ziel: 'plattformbericht_status/_konto', details: { weg, stufe, ...(a.erinnerung_hinweis_gesehen === true && stufe !== 'gesehen' ? { gesehen: true } : {}) } });
    }
    const neu = { ...(ka || {}), ...Object.fromEntries(Object.entries(felder).map(([k, v]) => [k, v === ts ? zeit : v])) };
    if (stufe === 'widerrufen') delete neu.erinnerung_mail_zustimmung_am;
    kontoAntwort = {
      erinnerung_mail: neu.erinnerung_mail === true,
      ...(neu.erinnerung_hinweis_version !== undefined ? { erinnerung_hinweis_version: neu.erinnerung_hinweis_version } : {}),
      ...(neu.erinnerung_hinweis_gesehen_am !== undefined ? { erinnerung_hinweis_gesehen_am: String(neu.erinnerung_hinweis_gesehen_am) } : {}),
      ...(neu.erinnerung_mail_zustimmung_am !== undefined ? { erinnerung_mail_zustimmung_am: String(neu.erinnerung_mail_zustimmung_am) } : {}),
    };
  }
  // Plattformdokument
  if (hatPlattform) {
    const sd = docs.get(PF.status(uid, a.plattform)); const sa = sd && istObjekt(sd.daten) ? sd.daten : null;
    const felder = {}; const gesetztPlattform = [];
    if (a.original_archiv !== undefined) { Object.assign(felder, { original_archiv: a.original_archiv, original_archiv_gewaehlt_am: ts, original_archiv_hinweis_version: a.hinweis_version }); gesetztPlattform.push('original_archiv'); }
    if (a.ku_13b_hinweis_bestaetigt === true) { Object.assign(felder, { ku_13b_hinweis_bestaetigt_am: ts, ku_13b_hinweis_version: a.ku_13b_hinweis_version }); gesetztPlattform.push('ku_13b_hinweis_bestaetigt'); }
    if (a.ungeprueft_hinweis_bestaetigt === true) { Object.assign(felder, { ungeprueft_hinweis_bestaetigt_am: ts, ungeprueft_hinweis_version: a.ungeprueft_hinweis_version }); gesetztPlattform.push('ungeprueft_hinweis_bestaetigt'); } // Version 6: Opt-in für ungeprüfte Profile (Server-Zeit, Fassung aus der festen Liste)
    if (a.konto_ref_liste !== undefined) { felder.konto_ref_liste = [...a.konto_ref_liste]; gesetztPlattform.push('konto_ref_liste'); }
    let regelAudit = null;
    if (a.regeln_setzen !== undefined || a.regeln_loeschen !== undefined) {
      const aktuell = aktuelleProfilVersion(a.plattform);
      const regeln = {}; let entfernt = 0;
      for (const [id, r] of Object.entries(istObjekt(sa && sa.regeln) ? sa.regeln : {})) { if (istObjekt(r) && r.profil_version === aktuell) regeln[id] = r; else entfernt++; } // fremde profil_version: entfernen (mit Audit)
      const geloescht = [];
      for (const id of a.regeln_loeschen || []) if (id in regeln) { delete regeln[id]; geloescht.push(id); }
      const angelegt = [];
      for (const r of a.regeln_setzen || []) {
        if (r.profil_version !== aktuell) return fehl(c, 400, 'FORM', { feld: 'regeln_setzen' });
        const id = await regelId({ plattform: a.plattform, profil_id: r.profil_id, profil_version: r.profil_version, art_roh: r.art_roh, netto_cent: vorzeichenNetto[r.vorzeichen] });
        if (id !== r.regel_id) return fehl(c, 400, 'FORM', { feld: 'regeln_setzen' }); // der Worker rechnet regel_id nach
        const alt = regeln[id];
        regeln[id] = { ziel: r.ziel, profil_id: r.profil_id, profil_version: r.profil_version, art_roh: r.art_roh, vorzeichen: r.vorzeichen, angelegt_am: alt && alt.angelegt_am ? alt.angelegt_am : ts, geaendert_am: ts };
        angelegt.push(id);
      }
      if (Object.keys(regeln).length > REGELN_MAX) return fehl(c, 400, 'FORM', { feld: 'regeln_setzen' });
      felder.regeln = regeln; if (a.regeln_setzen !== undefined) gesetztPlattform.push('regeln_setzen'); if (a.regeln_loeschen !== undefined) gesetztPlattform.push('regeln_loeschen');
      regelAudit = { plattform: a.plattform, gesetzt: angelegt.slice(0, 50), geloescht: geloescht.slice(0, 50), entfernt_fremd: entfernt };
    }
    const daten = { ...felder, aktualisiert_am: ts };
    writes.push(sd && sa ? schreibe.aendern(PF.status(uid, a.plattform), daten, Object.keys(daten), { updateTime: sd.updateTime }) : schreibe.setzen(PF.status(uid, a.plattform), { konto_ref_liste: ['standard'], ...daten }, { exists: false }));
    eintraege.push({ aktion: 'bericht_einstellungen', ziel: `plattformbericht_status/${a.plattform}`, details: { plattform: a.plattform, felder: gesetztPlattform } });
    if (regelAudit) eintraege.push({ aktion: 'bericht_regel', ziel: `plattformbericht_status/${a.plattform}`, details: regelAudit });
    const { regeln: _ohne, ...rest } = { ...(sa || { konto_ref_liste: ['standard'] }), ...Object.fromEntries(Object.entries(felder).map(([k, v]) => [k, v === ts ? zeit : v])), aktualisiert_am: zeit };
    void _ohne;
    statusAntwort = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v]));
  }
  if (!writes.length) return { antwort: antwort({ ok: true, ...(a.plattform ? { plattform: a.plattform } : {}), gesetzt, ...(statusAntwort ? { status: statusAntwort } : {}), ...(hatKonto ? { konto: kontoAntwort } : {}) }, 200, c.cors) }; // nichts zu ändern
  writes.push(...(await auditKette(uid, docs.get(kopfPfad(uid)), eintraege, zeit)).writes);
  return {
    writes,
    erfolg: () => antwort({ ok: true, ...(hatPlattform ? { plattform: a.plattform } : {}), gesetzt, ...(statusAntwort ? { status: statusAntwort } : {}), ...(hatKonto ? { konto: kontoAntwort } : {}) }, 200, c.cors),
  };
}
