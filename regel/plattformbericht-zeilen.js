// regel/plattformbericht-zeilen.js: Klärungsweg P5b: Entscheidung je Zeile unter "Prüfen" (Vertrag v7, docs/plattformbericht-vertrag-v7.md, Konzept docs/klaerung-p5b-konzept.md).
// Aktionen von POST /plattformbericht: zeile_vorschau (schreibt nichts), zeile_entscheiden (EIN :commit) und zeilen_ausnehmen (vermerkt Zeilen, die die App nie senden konnte).
// Leitgedanke: Der Browser sagt nur, WAS entschieden wird. Die Zeile liest der Worker aus dem signierten Tagespaket (Prüfsumme und Signatur werden geprüft), er plant sie mit derselben
// Plan- und Beleglogik wie `buchen` (planBilden, standardBeleg, korrekturErmitteln, belegFertig) und schreibt sie in einem Commit. Es gibt keinen zweiten Buchungsweg und keine neue Steuerlogik;
// der Kern bleibt unverändert. Die Entscheidung ersetzt genau EINE Eingabe des Plans (Hilfsregel für diese Zeile, Deckungsergebnis, Objektkennung, Zusatzbetrag geklärt) oder setzt die Zeile
// auf "erledigt ohne Buchung". Alles hinter dem Schalter bericht_zeilen_entscheiden (Standard aus; ohne Schalter kennt der Endpunkt die Aktionen nicht, Rückfall wie v6).
// Keine Beträge, Kundendaten oder Zeileninhalte in Logs und Audit (nur IDs, Tage, Zähler, Codes).
import { antwort, fehlerAntwort, istObjekt, sha256Hex } from './gemeinsam.js';
import { schreibe, zeitstempel } from './firestore.js';
import { auditKette } from './audit.js';
import { PF } from './plattformbericht-daten.js';
import { importId as importIdBilden, regelId, ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL, PARSER_CODES } from './plattformbericht-plan.js';
import { paketPruefen, GRUENDE } from './plattformbericht-signatur.js';
import { entscheidungNormal, EINZELN_RUECKNEHMBAR, FEATURE_TIP } from './plattformbericht-zeilen-form.js';
import { featureAktiv } from './gemeinsam.js';

export const ENTSCHEIDUNGEN_MAX = 1000; // je Protokoll (Dokumentgröße); darüber ENTSCHEIDUNGEN_GRENZE
export const AUSNAHMEN_MAX = 400;
const WORKER_FELDER = ['klasse', 'beleg_id', 'gebuehr_beleg_id', 'herkunft', 'entscheidung', 'entscheidung_belege'];
const OHNE_EINNAHME_ARTEN = ['auszahlung', 'auszahlung_zurueck', 'umrechnung'];
export const OBJEKT_REF_FORM = Object.freeze({
  stripe: Object.freeze({ erstattung: /^(re|pyr)_[A-Za-z0-9_]{1,60}$/, rueckbuchung: /^(dp|du)_[A-Za-z0-9_]{1,60}$/ }),
  paypal: Object.freeze({ erstattung: /^[0-9A-Z]{17}$/, rueckbuchung: /^[0-9A-Z]{17}$/ }),
  mollie: Object.freeze({ erstattung: /^re_[A-Za-z0-9_]{1,60}$/, rueckbuchung: /^chb_[A-Za-z0-9_]{1,60}$/ }), // Nachlesung BS Hinweis 2: Profil mollie_abrechnung (Erstattung re_…, Rückbuchung chb_…)
});
// Kennung ohne Zeichen außerhalb von refBereinigen (regel/plattform.js), damit „#1001“ und „1001“ gleich sind (Shopify-Bestellnummer, Nachlesung BS Muss B)
const refNorm = (r) => String(r).replace(/[^A-Za-z0-9_.:\-]/g, '');
const KORREKTUR_ARTEN = ['erstattung', 'rueckbuchung'];
const BETRAG_TEXT = /^-?[0-9]{1,12}([.][0-9]{1,6})?$/;
const NULL_TEXT = /^-?0+([.]0+)?$/;
const fehl = (c, status, code, extra = {}) => ({ antwort: fehlerAntwort(status, code, c.cors, extra) });
const protokollRoh = (k) => (k.protokollDok && istObjekt(k.protokollDok.daten) ? k.protokollDok.daten : null);
const vorzeichenRegel = (netto) => (netto > 0 ? '+' : netto < 0 ? '-' : '0');
const sha32 = async (t) => (await sha256Hex(t)).slice(0, 32);

// PHASE2-L2 Punkt 4: Trinkgeld der Zeile in Cent (Spalte tip als Dezimaltext mit Punkt) oder null
export function tipCent(z) {
  const t = istObjekt(z.zusatz) ? z.zusatz.tip : undefined;
  if (typeof t !== 'string' || !BETRAG_TEXT.test(t)) return null;
  const [g, n = ''] = t.replace('-', '').split('.');
  if (n.length > 2 && /[1-9]/.test(n.slice(2))) return null;
  const c = Number(g) * 100 + Number((n + '00').slice(0, 2));
  return Number.isSafeInteger(c) ? (t.startsWith('-') ? -c : c) : null;
}

/** Zusatzspalten der Zeile mit Wert ungleich 0 oder unlesbar (wie der Plan: vorsichtig), sortiert. */
export function zusatzSpaltenNichtNull(z, profilId) {
  const spalten = ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL[profilId] || [];
  if (!spalten.length || !istObjekt(z.zusatz)) return [];
  return spalten.filter((k) => Object.hasOwn(z.zusatz, k) && !(typeof z.zusatz[k] === 'string' && BETRAG_TEXT.test(z.zusatz[k]) && NULL_TEXT.test(z.zusatz[k]))).sort();
}

/** Welche Entscheidungen dieser Prüfen-Code erlaubt (Vertrag v7, Abschnitt 4). Der Worker entscheidet, die App zeigt nur an. */
export function erlaubteArten(code) {
  if (code === null || code === 'ZEITRAUM_FESTGESCHRIEBEN') return [];
  const a = ['schon_erfasst', 'nicht_buchen'];
  if (code === 'ART_UNBEKANNT') a.push('buchen_als');
  // BETRAG_WEICHT_AB gehört bewusst nicht dazu (Opus M1): Es gibt schon einen Beleg mit anderem Betrag; ein zweiter Beleg wäre eine Doppelbuchung, bei Erstattungen mit zu niedriger Umsatzsteuer. Weg: schon_erfasst (mit dem Beleg) oder nicht_buchen.
  if (code === 'MOEGLICHERWEISE_GEDECKT' || code === 'DECKUNG_FEHLT') a.push('fehlt_buchen');
  if (code === 'OBJEKT_REF_FEHLT') a.push('objekt_ref_angeben');
  if (code === 'ZEILE_MEHRDEUTIG') a.push('variante_waehlen');
  if (code === 'ZUSATZBETRAG') a.push('zusatz_geklaert');
  return a;
}

// Zeilen wie der Plan sie braucht: Felder des Workers entfernt, Prüfen-Code nur, wenn der Parser ihn setzt (alle anderen berechnet der Plan neu)
function wiederherstellen(x) {
  const o = { ...x };
  for (const f of WORKER_FELDER) delete o[f];
  if (o.pruefen !== undefined && !PARSER_CODES.includes(o.pruefen)) delete o.pruefen;
  return o;
}
function summenAus(zeilen) {
  const m = {};
  for (const z of zeilen) { const k = `${z.art}|${z.waehrung}`; const s = (m[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); s.n += 1; s.brutto_cent += z.brutto_cent; s.gebuehr_cent += z.gebuehr_cent; s.netto_cent += z.netto_cent; }
  return m;
}
const ohneZeit = (w) => { const { am, tag, verworfen, einnahme_ausgenommen, gebuehr_ausgenommen, betrag_abweichung_bestaetigt, ...rest } = w; void am; void tag; void verworfen; void einnahme_ausgenommen; void gebuehr_ausgenommen; void betrag_abweichung_bestaetigt; return rest; };
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Gemeinsame Vorbereitung von zeile_vorschau und zeile_entscheiden. Ergebnis { antwort } oder { k, alt, z16, zustand, rows, text, code, erlaubt, vorhanden, c2 }
async function vorbereiten(c, w, { auchGebucht = false } = {}) {
  const { fs, uid, body: a, env } = c;
  const k = await w.kontextLesen(c, a.import_id);
  const alt = protokollRoh(k);
  if (!alt || alt.plattform !== a.plattform || alt.konto_ref !== a.konto_ref) return fehl(c, 404, 'IMPORT_UNBEKANNT');
  const iid = await importIdBilden({ uid, datei_sha256: alt.datei_sha256, profil_id: alt.profil_id, profil_version: alt.profil_version });
  if (iid !== a.import_id) return fehl(c, 404, 'IMPORT_UNBEKANNT');
  const z16 = a.z.slice(0, 16);
  const m = /^(\d+):([gopfw])$/.exec(k.ix.zeilen[z16] || '');
  if (!m) return fehl(c, 404, 'ZEILE_UNBEKANNT');
  // S5: Entscheidungen eines Tages, dessen Zeile nicht mehr im Index steht (Tag zurückgezogen), sind überholt: sie zählen nicht mehr (Belegzuordnung, Grenze) und werden beim nächsten Schreiben entfernt
  const alle = istObjekt(alt.entscheidungen) ? alt.entscheidungen : {}; const ents = {}; const ueberholt = [];
  for (const [k16, v] of Object.entries(alle)) { if (istObjekt(v) && v.tag === a.tag && !/^\d+:[go]$/.test(k.ix.zeilen[k16] || '')) ueberholt.push(k16); else ents[k16] = v; }
  const vorhanden = Object.hasOwn(ents, z16) && istObjekt(ents[z16]) ? ents[z16] : null;
  const zustand = m[2];
  if (zustand === 'o') return fehl(c, 409, 'ZEILE_NICHT_OFFEN');
  if (zustand === 'g' && !auchGebucht) return { zustand, k, alt, z16, vorhanden, ents, ueberholt };
  const paketEintrag = k.ix.pakete[Number(m[1])];
  if (!paketEintrag || paketEintrag.quelle_ref !== a.import_id || paketEintrag.herkunft !== 'bericht') return fehl(c, 404, 'ZEILE_UNBEKANNT');
  const paketDok = await fs.get(PF.paket(uid, paketEintrag.id));
  const pd = paketDok && istObjekt(paketDok.daten) ? paketDok.daten : null;
  if (!pd || typeof pd.zeilen !== 'string' || typeof pd.sha256 !== 'string') return fehl(c, 409, 'PAKET_UNECHT', { grund: 'paket_fehlt' });
  if ((await sha256Hex(pd.zeilen)) !== pd.sha256) return fehl(c, 409, 'PAKET_UNECHT', { grund: 'pruefsumme' });
  const sig = await paketPruefen(env, uid, paketEintrag.id, pd.sha256, pd.sig);
  if (!sig.ok) return sig.grund === GRUENDE.SCHLUESSEL_FEHLT ? fehl(c, 503, 'SCHLUESSEL_FEHLT') : fehl(c, 409, 'PAKET_UNECHT', { grund: 'signatur' });
  const gelesen = [];
  for (const t of pd.zeilen.split('\n').filter(Boolean)) { let x = null; try { x = JSON.parse(t); } catch { x = null; } if (istObjekt(x) && x.z === a.z) gelesen.push({ text: t, zeile: x }); }
  if (!gelesen.length || gelesen.some((g) => g.zeile.tag !== a.tag)) return fehl(c, 404, 'ZEILE_UNBEKANNT');
  const code = typeof gelesen[0].zeile.pruefen === 'string' ? gelesen[0].zeile.pruefen : null;
  const varianten = await Promise.all(gelesen.map(async (g) => ({ variante_sha: await sha32(g.text), zeile: g.zeile })));
  return { zustand, k, alt, z16, vorhanden, ents, ueberholt, rows: varianten, code, erlaubt: erlaubteArten(code) };
}

// Prüfung der Entscheidung gegen die Zeile; ergänzt p.zusatz um die Planeingaben. Ergebnis { antwort } oder { zeilenEnt, replay }
async function entscheidungAufbauen(c, p) {
  const { fs, uid, body: a } = c; const e = a.entscheidung;
  if (!p.erlaubt.includes(e.art)) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code });
  const alle = p.rows.map((r) => wiederherstellen(r.zeile));
  const normal = entscheidungNormal(e);
  const wert = { ...normal, am: c.zeit, tag: a.tag };
  const plan = { art: e.art };
  const regeln = {}; const regelIds = []; let replay = alle; const deckung = []; const merker = [];
  const profilId = p.alt.profil_id;
  switch (e.art) {
    case 'schon_erfasst': {
      // Nachlesung BS Muss A: bei einer mehrdeutigen Zeile zählt nur die gewählte Variante (Gebühr, Betrag, Richtung, Kennungen); die anderen sind verworfen wie bei variante_waehlen
      let basisZeilen = alle;
      if (p.rows.length > 1 || e.variante_sha !== undefined) {
        if (e.variante_sha === undefined) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'variante_fehlt' });
        const gewaehlt = p.rows.find((r) => r.variante_sha === e.variante_sha);
        if (!gewaehlt) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'variante_unbekannt' });
        const x = wiederherstellen(gewaehlt.zeile); if (x.pruefen === 'ZEILE_MEHRDEUTIG') delete x.pruefen;
        basisZeilen = [x]; replay = [x];
        if (p.rows.length > 1) wert.verworfen = p.rows.filter((r) => r.variante_sha !== e.variante_sha).map((r) => r.variante_sha).sort();
      }
      const richtungen = new Set(basisZeilen.filter((x) => !OHNE_EINNAHME_ARTEN.includes(x.art) && x.brutto_cent !== 0).map((x) => (x.brutto_cent < 0 ? 'rechnung_eingehend' : 'rechnung_ausgehend')));
      for (const id of e.beleg_ids) if (/^beleg_pbs?_/.test(id)) return fehl(c, 409, 'BELEG_UNBEKANNT', { beleg_id: id });
      const docs = await fs.batchGet([...e.beleg_ids.map((id) => PF.beleg(uid, id)), ...e.beleg_ids.map((id) => PF.zuordnung(uid, id))]);
      // Gegenlesung BQ Muss 3: ein Webhook-Beleg (plattform_ref) gehört zu genau der Zahlung seiner Kennung; er darf nur einer Zeile mit dieser Kennung zugeordnet werden.
      // Nachlesung BS Muss B: die zweite Kennung des Belegs (plattform_ref_alt, Shopify: Bestellnummer) zählt mit. Soll D: ein Korrekturbeleg, dessen Original (ursprung_id) der Verkauf dieser
      // Erstattungs- oder Rückbuchungszeile ist (Kennung bezug_ref), gehört zu ihr, auch wenn die Zeile keine eigene Erstattungskennung hat.
      const eigeneRefs = new Set(); for (const x of basisZeilen) for (const r of [x.bezug_ref, x.objekt_ref, x.ref]) if (typeof r === 'string' && r) eigeneRefs.add(refNorm(`${c.body.plattform}:${r}`));
      const passt = (r) => typeof r === 'string' && r !== '' && eigeneRefs.has(refNorm(r));
      const originalRefs = new Set(basisZeilen.filter((x) => KORREKTUR_ARTEN.includes(x.art) && typeof x.bezug_ref === 'string' && x.bezug_ref).map((x) => refNorm(`${c.body.plattform}:${x.bezug_ref}`)));
      const fremd = [];
      let ist = 0;
      // Fixrunde BV, Muss B′: Version-6-Profile (Shopify u. a.): die Kennung der Berichtszeile passt oft nicht zur plattform_ref des Webhook-Belegs, und plattform_ref_alt fehlt ohne Schalter klaerungsdialog
      // und an Altbelegen. Dann gilt genau EIN Beleg dieser Plattform ohne zweite Kennung als Beleg der Zeile, wenn Richtung und Betrag (Euro, auf den Cent, ohne Überstimmung) passen; der Merker sichert die Einmaligkeit.
      const sollEurCent = basisZeilen.length && basisZeilen.every((x) => x.waehrung === 'EUR') ? basisZeilen.reduce((s, x) => s + Math.abs(x.brutto_cent), 0) : null;
      // Schlussfixrunde CD-1: nur Shopify-Webhook-Belege (bei Mollie passt die Kennung aus Prinzip; ein mollie:-Beleg gleicher Höhe gehört dann zu einer ANDEREN Zahlung) und nie Korrekturbelege
      // (die gehen über den Abgleich mit dem Original, Soll D). Geprüft erst nach Soll D (unten).
      const v6OhneAlt = (dd) => Boolean(c.profilV6) && c.body.plattform === 'shopify' && dd.quelle === 'shopify_webhook' && dd.erstattung !== true && e.beleg_ids.length === 1 && sollEurCent !== null && dd.plattform_ref.startsWith(`${c.body.plattform}:`)
        && (dd.plattform_ref_alt === undefined || dd.plattform_ref_alt === null || dd.plattform_ref_alt === '')
        && richtungen.size === 1 && richtungen.has(dd.typ) && Number.isFinite(Number(dd.betrag)) && Math.abs(Math.round(Number(dd.betrag) * 100)) === sollEurCent;
      for (const id of e.beleg_ids) {
        const d = docs.get(PF.beleg(uid, id));
        if (!d || !istObjekt(d.daten) || d.daten.deleted === true || d.daten.storniert === true) return fehl(c, 409, 'BELEG_UNBEKANNT', { beleg_id: id });
        const m = docs.get(PF.zuordnung(uid, id));
        if (m) { const md = istObjekt(m.daten) ? m.daten : {}; return fehl(c, 409, 'BELEG_SCHON_ZUGEORDNET', { beleg_id: id, ...(typeof md.tag === 'string' ? { halter_tag: md.tag } : {}), ...(typeof md.plattform === 'string' ? { halter_plattform: md.plattform } : {}) }); } // schon einer anderen Zeile zugeordnet (Merker), in diesem oder einem anderen Import; Hinweis 4: Tag und Anbieter der anderen Zeile
        if (typeof d.daten.plattform_ref === 'string' && d.daten.plattform_ref && !passt(d.daten.plattform_ref) && !passt(d.daten.plattform_ref_alt)) {
          if (originalRefs.size && d.daten.typ === 'rechnung_eingehend' && d.daten.erstattung === true && typeof d.daten.ursprung_id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(d.daten.ursprung_id)) fremd.push({ id, ursprung: d.daten.ursprung_id });
          else if (!v6OhneAlt(d.daten)) return fehl(c, 409, 'BELEG_SCHON_ZUGEORDNET', { beleg_id: id, grund: 'plattform_ref' });
        }
        if (richtungen.size === 1 && (d.daten.typ === 'rechnung_eingehend' || d.daten.typ === 'rechnung_ausgehend') && !richtungen.has(d.daten.typ)) return fehl(c, 409, 'BELEG_RICHTUNG', { beleg_id: id }); // S1: Erstattung oder Gebühr gehört auf einen Ausgaben-Beleg, eine Einnahme auf einen Einnahme-Beleg
        const b = Number(d.daten.betrag);
        ist += Number.isFinite(b) ? Math.abs(Math.round(b * 100)) : 0;
      }
      if (fremd.length) { // Soll D: das Original des Korrekturbelegs muss der Verkauf dieser Zeile sein
        const od = await fs.batchGet([...new Set(fremd.map((f) => PF.beleg(uid, f.ursprung)))]);
        for (const f of fremd) {
          const o = od.get(PF.beleg(uid, f.ursprung)); const oo = o && istObjekt(o.daten) ? o.daten : null;
          if (!oo || oo.deleted === true || oo.storniert === true || oo.typ !== 'rechnung_ausgehend' || typeof oo.plattform_ref !== 'string' || !originalRefs.has(refNorm(oo.plattform_ref))) return fehl(c, 409, 'BELEG_SCHON_ZUGEORDNET', { beleg_id: f.id, grund: 'plattform_ref' });
        }
      }
      // (bis 02.12.2026 prüfte hier nur das Protokoll desselben Imports; der Merker gilt über Importe und Tage und wird beim Rückzug des Tages gelöscht, Hinweis 1)
      if (basisZeilen.every((x) => x.waehrung === 'EUR')) {
        const soll = basisZeilen.reduce((s, x) => s + Math.abs(x.brutto_cent), 0);
        if (soll !== ist) {
          if (e.betrag_abweichung_bestaetigt !== true) return fehl(c, 409, 'BELEG_BETRAG_ABWEICHUNG', { soll_cent: soll, ist_cent: ist });
          wert.betrag_abweichung_bestaetigt = true;
        }
      }
      plan.beleg_ids = [...normal.beleg_ids];
      merker.push(...normal.beleg_ids.map((id) => ({ pfad: PF.zuordnung(uid, id), daten: { beleg_id: id, import_id: a.import_id, plattform: a.plattform, tag: a.tag, z16: p.z16, am: c.zeit } })));
      break;
    }
    case 'nicht_buchen': {
      const einnahme = alle.some((x) => (x.brutto_cent > 0 || x.netto_cent > 0) && !OHNE_EINNAHME_ARTEN.includes(x.art));
      if (einnahme) { if (e.einnahme_ausnehmen_bestaetigt !== true) return fehl(c, 400, 'FORM', { feld: 'einnahme_ausnehmen_bestaetigt' }); wert.einnahme_ausgenommen = true; }
      const gebuehr = alle.some((x) => x.art === 'gebuehr' || x.gebuehr_cent !== 0 || (x.netto_cent < 0 && !OHNE_EINNAHME_ARTEN.includes(x.art)));
      const gebuehrOffen = gebuehr && p.zustand !== 'f'; // Hinweis 3 der Gegenlesung BQ: bei Index f ist die Gebühr schon gebucht, es fehlt nichts
      if (gebuehrOffen && e.gebuehr_ausnehmen_bestaetigt !== true) return fehl(c, 400, 'FORM', { feld: 'gebuehr_ausnehmen_bestaetigt' }); // S2: fehlende Gebühr = fehlende Betriebsausgabe und Vorsteuer
      if (gebuehrOffen) wert.gebuehr_ausgenommen = true;
      break;
    }
    case 'buchen_als': {
      const x = alle[0]; replay = [x];
      const id = await regelId({ plattform: c.body.plattform, profil_id: profilId, profil_version: x.profil_version, art_roh: x.art_roh, netto_cent: x.netto_cent });
      regeln[id] = { ziel: e.ziel, profil_id: profilId, profil_version: x.profil_version, art_roh: x.art_roh, vorzeichen: vorzeichenRegel(x.netto_cent), angelegt_am: null, geaendert_am: null };
      regelIds.push(id);
      if (e.deckung_bestaetigt === true) deckung.push(a.z); // der Nutzer sagt: die Zahlung steht noch in keinem Beleg (nur für diese Zeile, wie fehlt_buchen)
      break;
    }
    case 'fehlt_buchen': { replay = [alle[0]]; deckung.push(a.z); break; }
    case 'objekt_ref_angeben': {
      // Gegenlesung BQ Muss 2: Form der Kennung je Plattform (Stripe: Erstattung re_/pyr_, Rückbuchung dp_/du_; PayPal: Transaktionskennung aus 17 Zeichen); andere Profile ohne belegte Form
      const form = OBJEKT_REF_FORM[c.body.plattform] ? OBJEKT_REF_FORM[c.body.plattform][alle[0].art] : null;
      if (form && !form.test(e.objekt_ref)) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'kennung_form' });
      const x = { ...alle[0], objekt_ref: e.objekt_ref };
      if (x.pruefen === 'OBJEKT_REF_FEHLT') delete x.pruefen;
      replay = [x];
      if (e.deckung_bestaetigt === true) plan.deckung_bestaetigt = true; // Nachlesung BS Soll E: „eine weitere Erstattung“; wirkt nur auf den Fund erstattung_vorhanden (regel/plattformbericht.js deckungErmitteln)
      break;
    }
    case 'variante_waehlen': {
      const gewaehlt = p.rows.find((r) => r.variante_sha === e.variante_sha);
      if (!gewaehlt) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'variante_unbekannt' });
      const x = wiederherstellen(gewaehlt.zeile); if (x.pruefen === 'ZEILE_MEHRDEUTIG') delete x.pruefen;
      replay = [x];
      wert.verworfen = p.rows.filter((r) => r.variante_sha !== e.variante_sha).map((r) => r.variante_sha).sort();
      break;
    }
    case 'zusatz_geklaert': {
      const erwartet = zusatzSpaltenNichtNull(alle[0], profilId);
      if (!gleich(erwartet, [...e.spalten].sort())) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'spalten_weichen_ab', zusatz_spalten: erwartet });
      replay = [alle[0]];
      if (e.tip_als_umsatz !== undefined) { // PHASE2-L2 Punkt 4: nur Schalter p5b_tip, nur die Spalte tip, nur ein Verkauf mit positivem Trinkgeld
        const tip = tipCent(alle[0]);
        if (featureAktiv(c.config, FEATURE_TIP) !== true || !gleich(erwartet, ['tip']) || tip === null || tip <= 0 || !(alle[0].brutto_cent > 0)) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'tip_nicht_moeglich' });
        if (e.tip_als_umsatz === 'zusaetzlich') replay = [{ ...alle[0], brutto_cent: alle[0].brutto_cent + tip, netto_cent: alle[0].netto_cent + tip }];
        wert.tip_cent = tip;
      }
      break;
    }
    default: return fehl(c, 400, 'FORM', { feld: 'art' });
  }
  return { zeilenEnt: { regeln, regel_ids: regelIds, plan: { [a.z]: plan }, deckung_ueberschreiben: deckung, protokoll: { z16: p.z16, wert, entfernen: p.ueberholt }, merker }, replay };
}

// Der Plan der einen Zeile über die Bausteine von `buchen` (Hilfsanfrage c2). Ergebnis { antwort } oder { c2, plan, zp, wirkung }
async function planEinerZeile(c, w, p, aufbau) {
  const { body: a } = c; const alt = p.alt;
  const body = {
    aktion: 'buchen', anfrage_id: a.anfrage_id, plattform: a.plattform, konto_ref: a.konto_ref, profil_id: alt.profil_id, profil_version: alt.profil_version, datei_sha256: alt.datei_sha256, datei_groesse: alt.dateigroesse,
    tag: a.tag, teil: 1, teile: 1, zusatz_version: alt.zusatz_version, spalten: alt.spalten, zeilen: aufbau.replay, summen_app: summenAus(aufbau.replay), auszahlungen: [],
    original: { modus: alt.original_archiv, original_sha256: alt.original_sha256, ...(alt.archiv_sha256 ? { archiv_sha256: alt.archiv_sha256, archiv_pfad: alt.archiv_pfad } : {}) },
    tage_erwartet: alt.tage_erwartet, zeitraum: alt.zeitraum, tage_ausnehmen: [], bestaetigungen: a.bestaetigungen || {}, zeilen_gesamt: aufbau.replay.length, app_version: alt.app_version, kern_version: alt.kern_version,
    ...(alt.zeitzone_datei ? { zeitzone_datei: alt.zeitzone_datei } : {}),
  };
  const c2 = { ...c, aktion: 'buchen', body, zeilenEnt: aufbau.zeilenEnt, nachgefiltert: 0 };
  const r = await w.planLaufen(c2);
  if (r.antwort) return { antwort: r.antwort };
  const plan = r.plan;
  if (plan.fehler.length) return { antwort: w.planFehlerAntwort(plan.fehler[0], c2, plan) };
  const zp = plan.zeilen_plan.filter((x) => x.z === a.z);
  const belegeGeplant = plan.belege_geplant.map((b) => ({ bericht_art: b.bericht_art, steuerschluessel: b.steuerschluessel, summe_cent: b.summe_cent, anzahl: b.anzahl, buchbar: b.buchbar, grund_offen: b.grund_offen }));
  const offen = zp.find((x) => x.offen_grund);
  const bleibt = zp.find((x) => x.klasse === 'pruefen');
  const e = a.entscheidung;
  let wirkung;
  if (offen) wirkung = { ergebnis: 'wartet', grund: offen.offen_grund, gebuehren_offen: plan.gebuehren_offen, belege_geplant: belegeGeplant };
  else if (bleibt) { const dz = istObjekt(r.deckung) && istObjekt(r.deckung[a.z]) ? r.deckung[a.z] : {}; wirkung = { ergebnis: 'bleibt_offen', pruefen_code: bleibt.pruefen, belege_geplant: belegeGeplant, ...(typeof dz.grund === 'string' ? { grund: dz.grund } : {}), ...(Array.isArray(dz.vorhanden) ? { vorhanden: dz.vorhanden } : {}) }; } // Nachlesung BS Soll E, Hinweis 3: warum die Zeile offen bleibt
  else wirkung = { ergebnis: plan.belege.length ? 'bucht' : 'erledigt', belege_geplant: belegeGeplant, ...(e.art === 'fehlt_buchen' && zp.some((x) => x.klasse_plan === 'gedeckt') ? { grund: 'INZWISCHEN_GEDECKT' } : {}) };
  return { c2, plan, zp, wirkung };
}

const zeileAnzeige = (x) => ({ art: x.art, art_roh: x.art_roh, zeit_utc: x.zeit_utc, brutto_cent: x.brutto_cent, gebuehr_cent: x.gebuehr_cent, netto_cent: x.netto_cent, waehrung: x.waehrung, ...(x.objekt_ref ? { objekt_ref: x.objekt_ref } : {}), ...(x.bezug_ref ? { bezug_ref: x.bezug_ref } : {}) });

// ── zeile_vorschau (Vertrag v7 Abschnitt 5) ──────────────────────────────────────────────────────────────────────────────────────────────
export async function aktionZeileVorschau(c, w) {
  const { body: a } = c;
  const p = await vorbereiten(c, w);
  if (p.antwort) return p;
  const basis = { ok: true, import_id: a.import_id, tag: a.tag, z: a.z, index: p.zustand };
  if (p.zustand === 'g') return { antwort: antwort({ ...basis, pruefen_code: null, erlaubt: [], entscheidung_vorhanden: p.vorhanden ? ohneZeit(p.vorhanden) : null }, 200, c.cors) };
  const zeigen = [...p.rows].sort((x, y) => (x.variante_sha < y.variante_sha ? -1 : 1));
  const zusatz = zusatzSpaltenNichtNull(p.rows[0].zeile, p.alt.profil_id);
  const kopf = {
    ...basis, pruefen_code: p.code, erlaubt: p.erlaubt, zeile: zeileAnzeige(zeigen[0].zeile),
    ...(p.rows.length > 1 ? { varianten: zeigen.map((r) => ({ variante_sha: r.variante_sha, ...zeileAnzeige(r.zeile) })) } : {}),
    ...(zusatz.length ? { zusatz_spalten: zusatz, zusatz_werte: Object.fromEntries(zusatz.map((n) => [n, String(p.rows[0].zeile.zusatz[n]).slice(0, 40)])) } : {}),
    ...(p.zustand === 'f' ? { gebuehr_schon_gebucht: true } : {}), entscheidung_vorhanden: null,
  };
  if (!a.entscheidung) return { antwort: antwort(kopf, 200, c.cors) };
  const aufbau = await entscheidungAufbauen(c, p);
  if (aufbau.antwort) return aufbau;
  const e = await planEinerZeile(c, w, p, aufbau);
  if (e.antwort) return e;
  return { antwort: antwort({ ...kopf, wirkung: e.wirkung }, 200, c.cors) };
}

// ── zeile_entscheiden (Vertrag v7 Abschnitt 6) ───────────────────────────────────────────────────────────────────────────────────────────
export async function aktionZeileEntscheiden(c, w) {
  const { body: a } = c;
  const p = await vorbereiten(c, w);
  if (p.antwort) return p;
  const normal = entscheidungNormal(a.entscheidung);
  if (p.zustand === 'g') {
    if (!p.vorhanden) return fehl(c, 409, 'ZEILE_NICHT_OFFEN');
    if (!gleich(ohneZeit(p.vorhanden), normal)) return fehl(c, 409, 'ZEILE_SCHON_ENTSCHIEDEN');
    return { antwort: antwort({ ok: true, ergebnis: 'nichts_zu_buchen', grund: 'SCHON_ENTSCHIEDEN', import_id: a.import_id, tag: a.tag, z: a.z, entscheidung: a.entscheidung.art, belege: [] }, 200, c.cors) };
  }
  if (Object.keys(p.ents).length >= ENTSCHEIDUNGEN_MAX) return fehl(c, 409, 'ENTSCHEIDUNGEN_GRENZE');
  const aufbau = await entscheidungAufbauen(c, p);
  if (aufbau.antwort) return aufbau;
  const e = await planEinerZeile(c, w, p, aufbau);
  if (e.antwort) return e;
  if (e.wirkung.ergebnis === 'wartet') return fehl(c, 409, 'BESTAETIGUNG_FEHLT', { grund: e.wirkung.grund, gebuehren_offen: e.wirkung.gebuehren_offen });
  if (e.wirkung.ergebnis === 'bleibt_offen') return fehl(c, 409, 'ZEILE_BLEIBT_OFFEN', { pruefen_code: e.wirkung.pruefen_code, ...(e.wirkung.grund ? { grund: e.wirkung.grund } : {}), ...(e.wirkung.vorhanden ? { vorhanden: e.wirkung.vorhanden } : {}) });
  const br = await w.buchen(e.c2);
  if (br.antwort) return br;
  const d = br.daten;
  return {
    writes: [...br.writes, ...aufbau.zeilenEnt.merker.map((m) => schreibe.setzen(m.pfad, m.daten, { exists: false }))], warteMs: br.warteMs, // Merker im selben Commit (exists=false: zwei gleichzeitige Zuordnungen desselben Belegs, nur eine gelingt)
    erfolg: () => antwort({
      ok: true, ergebnis: d.belege.length ? 'gebucht' : 'erledigt', ...(e.wirkung.grund ? { grund: e.wirkung.grund } : {}), import_id: a.import_id, tag: a.tag, z: a.z, entscheidung: a.entscheidung.art,
      belege: d.belege, pakete: d.pakete, protokoll: { status: d.protokoll_status },
    }, 200, c.cors),
  };
}

// ── zeile_zuruecknehmen (PHASE2-L2 Punkt 3, Schalter p5b_einzelruecknahme) ──────────────────────────────────────────────────────────────
// Nimmt EINE Entscheidung zurück, die selbst keinen Beleg angelegt hat (nicht_buchen, schon_erfasst): dieselbe Plan- und Buchungslogik wie zeile_entscheiden, nur ohne die Entscheidung
// (die Zeile wird wieder „Prüfen“), Eintrag im Protokoll entfernt, Zuordnungs-Merker (schon_erfasst) im selben Commit gelöscht. Hat die Zeile einen Beleg (beleg_id/gebuehr_beleg_id) oder ist
// die Art eine andere, bleibt es beim Weg über den Tag (RUECKNAHME_NUR_TAG). Ergebnis wie zeile_entscheiden mit ergebnis 'zurueckgenommen'.
export async function aktionZeileZuruecknehmen(c, w) {
  const { body: a, uid } = c;
  const p = await vorbereiten(c, w, { auchGebucht: true });
  if (p.antwort) return p;
  if (p.zustand !== 'g' || !p.vorhanden) return fehl(c, 409, 'KEINE_ENTSCHEIDUNG');
  const v = p.vorhanden;
  const pb = (x) => typeof x === 'string' && x.startsWith('beleg_pb'); // vom Bericht angelegte Belege (schon_erfasst nennt den eigenen Beleg des Nutzers, der bleibt)
  const mitBeleg = (p.rows || []).some((r) => istObjekt(r.zeile) && (pb(r.zeile.beleg_id) || pb(r.zeile.gebuehr_beleg_id) || (Array.isArray(r.zeile.entscheidung_belege) && r.zeile.entscheidung_belege.some(pb))));
  if (!EINZELN_RUECKNEHMBAR.includes(v.art) || mitBeleg) return fehl(c, 409, 'RUECKNAHME_NUR_TAG', { art: v.art });
  const replay = p.rows.map((r) => wiederherstellen(r.zeile));
  const aufbau = { replay, zeilenEnt: { regeln: {}, regel_ids: [], plan: {}, deckung_ueberschreiben: [], protokoll: { z16: p.z16, wert: null, entfernen: [p.z16, ...p.ueberholt] }, merker: [], ruecknahme: p.z16 } }; // ruecknahme: die Zeile gilt für den Plan als nicht erledigt (Index p statt g)
  const pc = { ...p, rows: p.rows };
  const e = await planEinerZeile({ ...c, body: { ...a, entscheidung: { art: v.art } } }, w, pc, aufbau);
  if (e.antwort) return e;
  if (e.plan.belege.length || e.wirkung.ergebnis !== 'bleibt_offen') return fehl(c, 409, 'RUECKNAHME_NUR_TAG', { art: v.art, grund: 'plan_bucht' }); // nie eine Buchung aus der Rücknahme
  const br = await w.buchen(e.c2);
  if (br.antwort) return br;
  const merkerWeg = v.art === 'schon_erfasst' && Array.isArray(v.beleg_ids) ? v.beleg_ids.filter((x) => typeof x === 'string').map((id) => schreibe.loeschen(PF.zuordnung(uid, id))) : [];
  return {
    writes: [...br.writes, ...merkerWeg], warteMs: br.warteMs,
    erfolg: () => antwort({ ok: true, ergebnis: 'zurueckgenommen', import_id: a.import_id, tag: a.tag, z: a.z, entscheidung: v.art, pruefen_code: e.wirkung.pruefen_code || null }, 200, c.cors),
  };
}

// ── zeilen_ausnehmen (Vertrag v7 Abschnitt 7) ────────────────────────────────────────────────────────────────────────────────────────────
export async function aktionZeilenAusnehmen(c, w) {
  const { uid, body: a, zeit } = c;
  const k = await w.kontextLesen(c, a.import_id);
  const alt = protokollRoh(k);
  if (!alt || alt.plattform !== a.plattform || alt.konto_ref !== a.konto_ref) return fehl(c, 404, 'IMPORT_UNBEKANNT');
  if (!(Array.isArray(alt.tage_erwartet) ? alt.tage_erwartet : []).includes(a.tag)) return fehl(c, 400, 'FORM', { feld: 'tag' });
  const vorher = Array.isArray(alt.zeilen_ausgenommen) ? alt.zeilen_ausgenommen : [];
  const schluessel = (x) => `${x.tag}|${x.zeile_nr}|${x.code}`;
  const da = new Set(vorher.map(schluessel));
  const neu = []; const gesehen = new Set();
  for (const x of a.zeilen) {
    const eintrag = { tag: a.tag, zeile_nr: x.zeile_nr, code: x.code, grund: x.grund, ...(typeof x.grund_text === 'string' ? { grund_text: x.grund_text.trim() } : {}), am: zeit };
    const s = schluessel(eintrag);
    if (da.has(s) || gesehen.has(s)) continue;
    gesehen.add(s); neu.push(eintrag);
  }
  if (!neu.length) return { antwort: antwort({ ok: true, ergebnis: 'nichts_zu_buchen', import_id: a.import_id, tag: a.tag, anzahl: 0 }, 200, c.cors) };
  if (vorher.length + neu.length > AUSNAHMEN_MAX) return fehl(c, 409, 'ENTSCHEIDUNGEN_GRENZE');
  const p = { ...alt, zeilen_ausgenommen: [...vorher, ...neu], aktualisiert_am: zeitstempel(zeit) };
  const writes = [schreibe.setzen(PF.protokoll(uid, a.import_id), p, { updateTime: k.protokollDok.updateTime })];
  writes.push(...(await auditKette(uid, k.kopfDok, [{ aktion: 'bericht_zeilen_ausgenommen', ziel: `plattformimporte/${a.import_id}`, details: { import_id: a.import_id, tag: a.tag, anzahl: neu.length, codes: [...new Set(neu.map((x) => x.code))].sort() } }], zeit)).writes);
  return { writes, erfolg: () => antwort({ ok: true, ergebnis: 'vermerkt', import_id: a.import_id, tag: a.tag, anzahl: neu.length }, 200, c.cors) };
}
