// Klärungsweg P5b: Bericht, Entscheidung je Zeile (Vertrag v7: docs/plattformbericht-vertrag-v7.md, Konzept: docs/klaerung-p5b-konzept.md).
// Echter Bericht-Import (regelPlattformbericht buchen, zeile_vorschau, zeile_entscheiden, zeilen_ausnehmen, zurueckziehen), echter Kern, In-Memory-Firestore. Alles erfunden, kein Netz.
// Ausgangslage vor dem Bau: Die Aktionen gibt es nicht (AKTION_UNBEKANNT); diese Tests sind zuerst rot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { berichtBelegPruefen } from '../regel/beleg-echtheit.js';
import { belegSigPruefen } from '../regel/plattformbericht-signatur.js';
import { planBilden } from '../regel/plattformbericht-plan.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId, belegIdOrakel } from './integr-s3-b9-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };
const OPT = kernOptionenFuer(CONFIG);
const IMP = importIdOrakel({});
const IMP_PP = importIdOrakel({ profil_id: 'paypal_aktivitaet' });
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', ...extra });
const ERFASST = (betrag, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag, betrag_netto: betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'Kunde', createdAt: '2026-10-14T09:00:00.000Z', ...extra });
const BEST = (summe, wert = 'UNKLAR', extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const sha32 = (t) => createHash('sha256').update(t, 'utf8').digest('hex').slice(0, 32);

const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_p5b'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, ...o });
const entscheide = (fs, z, entscheidung, o = {}) => post(fs, basis('zeile_entscheiden', { z, entscheidung, ...(o.bestaetigungen ? { bestaetigungen: o.bestaetigungen } : {}), ...(o.extra || {}) }), o);
const vorschau = (fs, z, entscheidung, o = {}) => post(fs, basis('zeile_vorschau', { z, ...(entscheidung ? { entscheidung } : {}), ...(o.bestaetigungen ? { bestaetigungen: o.bestaetigungen } : {}) }), o);
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const berichtBelege = (fs) => belegDocs(fs).filter((b) => b.id.startsWith('beleg_pb_'));
const wirkungen = (fs, profil = PROFIL_REGEL) => K.alleWirkungen(K.belegeFuerKern(belegDocs(fs), profil, OPT).belege, profil, OPT);
const kz = (ws, nr) => ws.filter((w) => w.welt === 'ust' && w.kz === nr && w.status === 'berechnet');
function auswertung(fs, profil = PROFIL_REGEL) {
  const bs = K.belegeFuerKern(belegDocs(fs), profil, OPT);
  const a = K.auswertungFuerJahr(bs.belege, profil, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen });
}

// Zeilen wie der Parser sie sendet
const unbekannt = (o = {}) => zeile({ ref: 'txn_TEST_0201', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT', ...o });
const einnahmeUnbekannt = (o = {}) => zeile({ ref: 'txn_TEST_0202', brutto: 2000, gebuehr: -60, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT', ...o });
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0301', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const erstattungOhneRef = (o = {}) => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT', ...o });

// Import, der die Zeilen unter „Prüfen“ stehen lässt (Index p), ohne Belege
async function importMit(zeilen, { plattform = 'stripe', steuerart = 'UNKLAR', webhook = null, webhook2 = null, config = CONFIG, profil = PROFIL_REGEL } = {}) {
  const fs = welt({ config, profil, steuerart, plattform });
  if (webhook) fs.setze(P.beleg('beleg_webhook_TEST_0001'), webhook);
  if (webhook2) fs.setze(P.beleg('beleg_webhook_TEST_0002'), webhook2);
  const r = await post(fs, anfrage('buchen', zeilen, { plattform }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.belege.length, 0, 'Ausgangslage: nichts gebucht');
  return { fs, imp: plattform === 'paypal' ? IMP_PP : IMP };
}
const indexZ = (fs, z, plattform = 'stripe') => fs.lies(P.index(plattform)).zeilen[z.slice(0, 16)];

// ── Schalter, Rückfall, Form ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Rückfall: ohne Schalter bericht_zeilen_entscheiden sind die drei Aktionen unbekannt (400, nichts gelesen außer der Konfiguration), mit Schalter aber ohne bericht_import 503 FEATURE_AUS', async () => {
  const z = unbekannt();
  const { fs } = await importMit([z], { config: CONFIG_AN });
  const vor = abbild(fs);
  for (const a of ['zeile_vorschau', 'zeile_entscheiden', 'zeilen_ausnehmen']) {
    const r = await post(fs, basis(a, { z: z.z, entscheidung: { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true } }));
    assert.equal(r.status, 400, a); assert.equal(r.j.fehler[0].code, 'AKTION_UNBEKANNT', a);
  }
  assert.equal(abbild(fs), vor);
  const aus = welt({ config: { ...CONFIG, features: { ...CONFIG.features, bericht_import: 'aus' } } });
  const r = await post(aus, basis('zeile_vorschau', { z: z.z }));
  assert.equal(r.status, 503); assert.equal(r.j.fehler[0].grund, 'FEATURE_AUS');
});

test('Rückfall: Schalter an ändert den Import nicht (gleicher Zustand wie mit Schalter aus, Protokoll ohne neue Felder)', async () => {
  const zeilen = [unbekannt(), zeile({ ref: 'txn_TEST_0900', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001' })];
  const lauf = async (config) => { const fs = welt({ config, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG()); const r = await post(fs, anfrage('buchen', zeilen, { bestaetigungen: BEST(1190), anfrage_id: 'TEST_rueckfall_01' })); assert.equal(r.status, 200, JSON.stringify(r.j)); return fs; };
  const an = await lauf(CONFIG); const aus = await lauf(CONFIG_AN);
  const ohneKonfig = (fs) => JSON.stringify([...fs.docs.entries()].filter(([k]) => k !== 'config/features').sort(([a], [b]) => (a < b ? -1 : 1)));
  assert.equal(ohneKonfig(an), ohneKonfig(aus));
  assert.equal('entscheidungen' in an.lies(P.protokoll(IMP)), false); assert.equal('zeilen_ausgenommen' in an.lies(P.protokoll(IMP)), false);
});

test('Rückfall des Plans: ein leeres oder fehlendes kontext.entscheidungen ergibt dieselbe Planausgabe (byte-gleich)', async () => {
  const mk = (extra) => ({
    uid: UID, plattform: 'stripe', konto_ref: 'standard', tag: TAG, teil: 1, teile: 1, profil_id: 'stripe_payout_itemized', profil_version: 1, datei_sha256: 'a'.repeat(64), auszahlungen: [], bestaetigungen: {},
    zeilen: [unbekannt(), verkauf()], summen_app: undefined,
    kontext: { steuerstatus: 'regel', regeln: {}, deckung: {}, gebuehr_altbestand: [], index: { zeilen: {}, pakete_anzahl: 0 }, festschreibung: { festgeschrieben: false }, korrektur: {}, einstellungen: {}, ...extra },
  });
  const a = mk({}); a.summen_app = {};
  for (const x of a.zeilen) { const k = `${x.art}|${x.waehrung}`; const e = (a.summen_app[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); e.n++; e.brutto_cent += x.brutto_cent; e.gebuehr_cent += x.gebuehr_cent; e.netto_cent += x.netto_cent; }
  const b = { ...mk({ entscheidungen: {} }), summen_app: a.summen_app };
  assert.equal(JSON.stringify(await planBilden(a)), JSON.stringify(await planBilden(b)));
});

test('Form: unbekannte Schlüssel (auch in entscheidung), fehlende Pflichtfelder, falsche Typen: abgelehnt, nichts geschrieben', async () => {
  const z = unbekannt(); const { fs } = await importMit([z]); const vor = abbild(fs);
  const gut = { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, einnahme_ausnehmen_bestaetigt: false };
  const faelle = [
    [basis('zeile_entscheiden', { z: z.z, entscheidung: gut, extra: 1 }), 'SCHLUESSEL_UNBEKANNT'],
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { ...gut, ziel_x: 1 } }), 'SCHLUESSEL_UNBEKANNT'],
    [basis('zeile_entscheiden', { z: z.z }), 'FORM'],
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'nicht_buchen', grund: 'fremde_zeile', einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true } }), 'FORM'], // bestaetigt fehlt
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'nicht_buchen', grund: 'sonstiges', bestaetigt: true } }), 'FORM'], // Text fehlt
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'zaubern', bestaetigt: true } }), 'FORM'],
    [basis('zeile_entscheiden', { z: 'xyz', entscheidung: gut }), 'FORM'],
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'schon_erfasst', beleg_ids: [], bestaetigt: true } }), 'FORM'],
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'schon_erfasst', beleg_ids: ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => `beleg_${x}_0001`), bestaetigt: true } }), 'FORM'],
    [basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'buchen_als', ziel: 'auszahlung', bestaetigt: true } }), 'FORM'],
  ];
  for (const [b, code] of faelle) { const r = await post(fs, b); assert.equal(r.status, 400, JSON.stringify([b.entscheidung, r.j])); assert.equal(r.j.fehler[0].code, code, JSON.stringify([b.entscheidung, r.j])); }
  assert.equal(abbild(fs), vor);
});

// ── zeile_vorschau ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('zeile_vorschau: schreibt nichts, nennt Zeile, Prüfen-Code und die erlaubten Entscheidungen je Code', async () => {
  const einn = einnahmeUnbekannt(); const { fs } = await importMit([unbekannt(), einn, erstattungOhneRef()], { webhook: ORIG() });
  const vor = abbild(fs);
  const r = await vorschau(fs, einn.z);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.pruefen_code, 'ART_UNBEKANNT'); assert.equal(r.j.index, 'p');
  assert.deepEqual(r.j.erlaubt.slice().sort(), ['buchen_als', 'nicht_buchen', 'schon_erfasst']);
  assert.deepEqual([r.j.zeile.brutto_cent, r.j.zeile.gebuehr_cent, r.j.zeile.art_roh], [2000, -60, 'xyz_in']);
  const e = await vorschau(fs, erstattungOhneRef().z);
  assert.equal(e.j.pruefen_code, 'OBJEKT_REF_FEHLT');
  assert.deepEqual(e.j.erlaubt.slice().sort(), ['nicht_buchen', 'objekt_ref_angeben', 'schon_erfasst']);
  assert.equal(abbild(fs), vor, 'Vorschau schreibt nichts');
});

test('zeile_vorschau mit Entscheidung: zeigt die geplanten Belege und was noch fehlt (Bestätigung), schreibt nichts', async () => {
  const einn = einnahmeUnbekannt(); const { fs } = await importMit([einn]); const vor = abbild(fs);
  const r = await vorschau(fs, einn.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.wirkung.ergebnis, 'wartet');
  assert.deepEqual(r.j.wirkung.belege_geplant.map((b) => [b.bericht_art, b.summe_cent, b.buchbar]).sort(), [['einnahme', 2000, false], ['gebuehr', 60, false]]);
  const r2 = await vorschau(fs, einn.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, { bestaetigungen: BEST(60, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r2.j.wirkung.ergebnis, 'bucht');
  assert.equal(abbild(fs), vor);
});

test('Unbekannte Zeile 404, nicht offene Zeile (normal gebucht) 409 ZEILE_NICHT_OFFEN, falscher Import 404', async () => {
  const gut = verkauf({ ref: 'txn_TEST_0777', bezug_ref: 'pi_TEST_0001' }); const p = unbekannt();
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG());
  const r0 = await post(fs, anfrage('buchen', [gut, p], { bestaetigungen: BEST(1190) })); assert.equal(r0.status, 200, JSON.stringify(r0.j));
  assert.equal(indexZ(fs, gut.z).endsWith(':g'), true);
  const ok = { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true };
  const a = await entscheide(fs, gut.z, ok); assert.equal(a.status, 409); assert.equal(a.j.fehler[0].code, 'ZEILE_NICHT_OFFEN');
  const b = await entscheide(fs, 'f'.repeat(32), ok); assert.equal(b.status, 404); assert.equal(b.j.fehler[0].code, 'ZEILE_UNBEKANNT');
  const c = await post(fs, basis('zeile_entscheiden', { z: p.z, entscheidung: ok, import_id: 'e'.repeat(32) })); assert.equal(c.status, 404); assert.equal(c.j.fehler[0].code, 'IMPORT_UNBEKANNT');
});

test('Entscheidung, die der Code nicht erlaubt: 409 ENTSCHEIDUNG_NICHT_ERLAUBT mit erlaubt und pruefen_code, nichts geschrieben', async () => {
  const z = erstattungOhneRef(); const { fs } = await importMit([z], { webhook: ORIG() }); const vor = abbild(fs);
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'erstattung', bestaetigt: true });
  assert.equal(r.status, 409); assert.equal(r.j.fehler[0].code, 'ENTSCHEIDUNG_NICHT_ERLAUBT');
  assert.equal(r.j.pruefen_code, 'OBJEKT_REF_FEHLT'); assert.deepEqual(r.j.erlaubt.slice().sort(), ['nicht_buchen', 'objekt_ref_angeben', 'schon_erfasst']);
  assert.equal(abbild(fs), vor);
});

test('Zeile mit offener Rückbuchung (Index o) lässt sich nicht entscheiden (nachtrag ist der Weg); Protokoll, dessen Kennung nicht zu seinen Daten passt: 404 IMPORT_UNBEKANNT', async () => {
  const rb = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z' });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG());
  const r0 = await post(fs, anfrage('buchen', [rb], { bestaetigungen: BEST(1500) })); assert.equal(r0.status, 200, JSON.stringify(r0.j));
  assert.ok(indexZ(fs, rb.z).endsWith(':o'));
  const r = await entscheide(fs, rb.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(r.status, 409); assert.equal(r.j.fehler[0].code, 'ZEILE_NICHT_OFFEN');
  const z = unbekannt(); const w = await importMit([z]);
  w.fs.setze(P.protokoll(IMP), { ...w.fs.lies(P.protokoll(IMP)), datei_sha256: 'b'.repeat(64) });
  const r2 = await entscheide(w.fs, z.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true }); assert.equal(r2.status, 404); assert.equal(r2.j.fehler[0].code, 'IMPORT_UNBEKANNT');
});

// ── ART_UNBEKANNT ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('ART_UNBEKANNT, buchen_als gebuehr: ein Gebührenbeleg nur für diese Zeile, Index g, Protokoll entscheidungen, Tagesbewegung, Audit ohne Beträge, Zähler; keine Regel gespeichert; Beleg echt', async () => {
  const z = unbekannt(); const { fs } = await importMit([z], { steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(indexZ(fs, z.z).endsWith(':p'), true);
  fs.log.commits = 0;
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500, 'DE_UST_AUSGEWIESEN') });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht'); assert.equal(fs.log.commits, 1, 'ein Commit');
  assert.equal(r.j.belege.length, 1);
  const id = r.j.belege[0].beleg_id; assert.equal(r.j.belege[0].bericht_art, 'gebuehr'); assert.equal(r.j.belege[0].summe_cent, 500);
  assert.equal(id, belegIdOrakel({ bericht_art: 'gebuehr', steuerschluessel: 'gebuehr/DE_UST_AUSGEWIESEN/sonstige/-', zs: [z.z] }));
  const d = fs.lies(P.beleg(id));
  assert.equal(d.gesperrt, true); assert.equal(d.bericht_art, 'gebuehr'); assert.equal(d.betrag, 5);
  assert.equal((await berichtBelegPruefen({ id, daten: d, protokollBelegIds: fs.lies(P.protokoll(IMP)).beleg_ids, sigPruefen: ({ id: i, daten }) => belegSigPruefen(ENV, UID, { id: i, daten }) })).echt, true);
  assert.ok(indexZ(fs, z.z).endsWith(':g'));
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual(Object.keys(p.entscheidungen), [z.z.slice(0, 16)]);
  assert.equal(p.entscheidungen[z.z.slice(0, 16)].art, 'buchen_als'); assert.equal(p.entscheidungen[z.z.slice(0, 16)].ziel, 'gebuehr');
  assert.deepEqual(p.regeln_angewandt, [], 'keine Regel gespeichert und im Protokoll als angewandt geführt');
  assert.equal(fs.lies(P.status('stripe')).regeln, undefined);
  assert.equal(fs.lies(P.tb(id)).richtung, 'ausgabe');
  assert.equal(fs.lies(P.zaehler('2026-11')) ?? null, null, 'kein Belegzähler (02.12.2026)');
  const eintraege = [...fs.docs.keys()].filter((k) => /\/audit_v2\/e\d+$/.test(k)).map((k) => fs.lies(k));
  const ae = eintraege.find((x) => x.aktion === 'bericht_zeile_entscheidung');
  assert.ok(ae, 'Audit-Aktion');
  assert.deepEqual(Object.keys(ae.details).sort(), ['ausgenommen', 'belege', 'entscheidung', 'import_id', 'pakete', 'plattform', 'regeln', 'tag', 'z', 'zeilen'], 'nur IDs, Tage, Zähler');
  // Zusammenspiel Kern: Vorsteuer Kz 66 aus der ausgewiesenen Umsatzsteuer
  const q4 = K.auswertungFuerJahr(K.belegeFuerKern(belegDocs(fs), PROFIL_REGEL, OPT).belege, PROFIL_REGEL, 2026, OPT).ustva.find((u) => u.periode === '2026-Q4');
  assert.equal(q4.kennzahlen['66'], 80, 'Vorsteuer aus 5,00 € brutto (19 %) steht in Kz 66');
  const paket = [...fs.docs.keys()].filter((k) => k.includes('/plattformpakete/')).sort();
  assert.equal(paket.length, 2, 'altes Paket bleibt, neues Paket für die Entscheidung');
});

test('ART_UNBEKANNT, buchen_als verkauf: Einnahme-Sammelbeleg (UNBEKANNT) und Gebührenbeleg; ohne einnahme_fehlt oder Steuerart wartet die Zeile: 409 BESTAETIGUNG_FEHLT, nichts geschrieben', async () => {
  const z = einnahmeUnbekannt(); const { fs } = await importMit([z]); const vor = abbild(fs);
  const r0 = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, { bestaetigungen: BEST(60) });
  assert.equal(r0.status, 409, JSON.stringify(r0.j)); assert.equal(r0.j.fehler[0].code, 'BESTAETIGUNG_FEHLT');
  assert.equal(abbild(fs), vor);
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, { bestaetigungen: BEST(60, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((b) => [b.bericht_art, b.summe_cent]).sort(), [['einnahme', 2000], ['gebuehr', 60]]);
  const e = fs.lies(P.beleg(r.j.belege.find((b) => b.bericht_art === 'einnahme').beleg_id));
  assert.equal(e.steuer.steuerfall, 'UNBEKANNT'); assert.equal(e.gesperrt, true);
  assert.equal(fs.lies(P.tb(r.j.belege.find((b) => b.bericht_art === 'einnahme').beleg_id)).richtung, 'einnahme');
});

test('buchen_als: falsches Vorzeichen (Einnahme als Gebühr) bleibt offen: 409 ZEILE_BLEIBT_OFFEN mit REGEL_VORZEICHEN, nichts geschrieben', async () => {
  const z = einnahmeUnbekannt(); const { fs } = await importMit([z]); const vor = abbild(fs);
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(0) });
  assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.fehler[0].code, 'ZEILE_BLEIBT_OFFEN'); assert.equal(r.j.pruefen_code, 'REGEL_VORZEICHEN');
  assert.equal(abbild(fs), vor);
});

test('buchen_als verkauf bei möglicher Doppelzählung: bleibt offen (MOEGLICHERWEISE_GEDECKT), mit deckung_bestaetigt wird gebucht; ohne mögliche Doppelzählung ändert das Feld nichts', async () => {
  const z = einnahmeUnbekannt({ bezug_ref: 'pi_TEST_0001' }); const { fs } = await importMit([z], { webhook: ORIG({ betrag: 100 }), webhook2: ORIG({ betrag: 100 }) });
  const e = { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }; const best = BEST(60, 'UNKLAR', { einnahme_fehlt: true });
  const vor = abbild(fs);
  const r0 = await entscheide(fs, z.z, e, { bestaetigungen: { einnahme_fehlt: true } });
  assert.equal(r0.status, 409, JSON.stringify(r0.j)); assert.equal(r0.j.fehler[0].code, 'ZEILE_BLEIBT_OFFEN'); assert.equal(r0.j.pruefen_code, 'MOEGLICHERWEISE_GEDECKT'); assert.equal(abbild(fs), vor);
  const r = await entscheide(fs, z.z, { ...e, deckung_bestaetigt: true }, { bestaetigungen: best });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 2000], ['gebuehr', 60]]);
  assert.equal(fs.lies(P.protokoll(IMP)).entscheidungen[z.z.slice(0, 16)].deckung_bestaetigt, true);
  const ohne = einnahmeUnbekannt({ ref: 'txn_TEST_0777' }); const w = await importMit([ohne]);
  const r2 = await entscheide(w.fs, ohne.z, { ...e, deckung_bestaetigt: true }, { bestaetigungen: best }); assert.equal(r2.status, 200, JSON.stringify(r2.j));
  const f = await entscheide(w.fs, einnahmeUnbekannt().z, { art: 'buchen_als', ziel: 'verkauf', deckung_bestaetigt: 'ja', bestaetigt: true }); assert.equal(f.status, 400);
});

// ── schon_erfasst und nicht_buchen ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('schon_erfasst: Index g, kein Beleg, keine Tagesbewegung, Paket klasse gedeckt mit Beleg, Protokoll; Betrag der Belege muss passen; Beleg nur einer Zeile', async () => {
  const z = einnahmeUnbekannt(); const z2 = unbekannt({ ref: 'txn_TEST_0203', brutto: 2000, art_roh: 'xyz_in2' }); const { fs } = await importMit([z, z2]);
  fs.setze(P.beleg('beleg_manuell_0001'), ERFASST(20)); fs.setze(P.beleg('beleg_manuell_0002'), ERFASST(33));
  const ok = { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0001'], bestaetigt: true };
  const vor0 = abbild(fs);
  const u = await entscheide(fs, z.z, { ...ok, beleg_ids: ['beleg_nicht_da_01'] }); assert.equal(u.status, 409); assert.equal(u.j.fehler[0].code, 'BELEG_UNBEKANNT');
  const w = await entscheide(fs, z.z, { ...ok, beleg_ids: ['beleg_manuell_0002'] }); assert.equal(w.status, 409); assert.equal(w.j.fehler[0].code, 'BELEG_BETRAG_ABWEICHUNG'); assert.deepEqual([w.j.soll_cent, w.j.ist_cent], [2000, 3300]);
  assert.equal(abbild(fs), vor0);
  const berichtVorher = berichtBelege(fs).length; const tbVorher = [...fs.docs.keys()].filter((k) => k.includes('/tagesbuchungen/')).length;
  const r = await entscheide(fs, z.z, ok);
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.ergebnis, 'erledigt'); assert.deepEqual(r.j.belege, []);
  assert.equal(berichtBelege(fs).length, berichtVorher); assert.equal([...fs.docs.keys()].filter((k) => k.includes('/tagesbuchungen/')).length, tbVorher);
  assert.ok(indexZ(fs, z.z).endsWith(':g'));
  const pk = [...fs.docs.keys()].filter((k) => k.includes('/plattformpakete/')).map((k) => fs.lies(k).zeilen).join('');
  const zeilenNeu = pk.split('\n').filter(Boolean).map((t) => JSON.parse(t)).filter((x) => x.z === z.z && x.klasse === 'gedeckt');
  assert.equal(zeilenNeu.length, 1); assert.equal(zeilenNeu[0].beleg_id, 'beleg_manuell_0001'); assert.equal(zeilenNeu[0].entscheidung, 'schon_erfasst');
  // dasselbe noch einmal: idempotent; ein anderer Beleg für dieselbe Zeile: ZEILE_SCHON_ENTSCHIEDEN; derselbe Beleg für eine zweite Zeile: BELEG_SCHON_ZUGEORDNET
  const nochmal = await entscheide(fs, z.z, ok); assert.equal(nochmal.status, 200); assert.equal(nochmal.j.ergebnis, 'nichts_zu_buchen'); assert.equal(nochmal.j.grund, 'SCHON_ENTSCHIEDEN');
  const anders = await entscheide(fs, z.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true }); assert.equal(anders.status, 409); assert.equal(anders.j.fehler[0].code, 'ZEILE_SCHON_ENTSCHIEDEN');
  fs.setze(P.beleg('beleg_manuell_0003'), ERFASST(20));
  const doppelt = await entscheide(fs, z2.z, { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0001'], bestaetigt: true, betrag_abweichung_bestaetigt: true });
  assert.equal(doppelt.status, 409); assert.equal(doppelt.j.fehler[0].code, 'BELEG_SCHON_ZUGEORDNET');
  const mit = await entscheide(fs, z2.z, { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0003'], bestaetigt: true, betrag_abweichung_bestaetigt: true });
  assert.equal(mit.status, 200, JSON.stringify(mit.j));
});

test('schon_erfasst: gelöschter oder stornierter Beleg und Bericht-Gegenbeleg zählen nicht', async () => {
  const z = einnahmeUnbekannt(); const { fs } = await importMit([z]);
  fs.setze(P.beleg('beleg_geloescht_01'), ERFASST(20, { deleted: true })); fs.setze(P.beleg('beleg_storno_000001'), ERFASST(20, { storniert: true })); fs.setze(P.beleg('beleg_pbs_' + 'a'.repeat(32)), ERFASST(20));
  for (const id of ['beleg_geloescht_01', 'beleg_storno_000001', 'beleg_pbs_' + 'a'.repeat(32)]) {
    const r = await entscheide(fs, z.z, { art: 'schon_erfasst', beleg_ids: [id], bestaetigt: true }); assert.equal(r.status, 409, id); assert.equal(r.j.fehler[0].code, 'BELEG_UNBEKANNT', id);
  }
});

test('nicht_buchen: Zeile ohne Einnahme mit Grund genügt; Zeile mit positivem Betrag braucht die zweite Bestätigung; Index g, kein Beleg, Protokoll mit Grund (ohne Text im Audit)', async () => {
  const gebuehr = unbekannt(); const einn = einnahmeUnbekannt(); const { fs } = await importMit([gebuehr, einn]);
  const vor = abbild(fs);
  const o1 = await entscheide(fs, einn.z, { art: 'nicht_buchen', grund: 'nicht_betrieblich', bestaetigt: true });
  assert.equal(o1.status, 400, JSON.stringify(o1.j)); assert.equal(o1.j.fehler[0].code, 'FORM'); assert.equal(o1.j.feld, 'einnahme_ausnehmen_bestaetigt');
  assert.equal(abbild(fs), vor);
  const r = await entscheide(fs, gebuehr.z, { art: 'nicht_buchen', grund: 'sonstiges', grund_text: 'Zeile gehört zu einem privaten Konto', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.ergebnis, 'erledigt'); assert.ok(indexZ(fs, gebuehr.z).endsWith(':g'));
  assert.equal(berichtBelege(fs).length, 0);
  const e = fs.lies(P.protokoll(IMP)).entscheidungen[gebuehr.z.slice(0, 16)];
  assert.deepEqual([e.art, e.grund, e.grund_text], ['nicht_buchen', 'sonstiges', 'Zeile gehört zu einem privaten Konto']);
  const audit = [...fs.docs.keys()].filter((k) => k.includes('/audit_v2/')).map((k) => JSON.stringify(fs.lies(k))).join('\n');
  assert.ok(!audit.includes('privaten Konto'), 'kein Freitext im Audit');
  const r2 = await entscheide(fs, einn.z, { art: 'nicht_buchen', grund: 'nicht_betrieblich', bestaetigt: true, einnahme_ausnehmen_bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
});

// ── ZEILE_MEHRDEUTIG ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('ZEILE_MEHRDEUTIG: zeile_vorschau nennt die Varianten, variante_waehlen bucht nur die gewählte, die anderen stehen als verworfen im Protokoll; falsche Variante abgelehnt', async () => {
  const a = verkauf({ ref: 'txn_TEST_0401', brutto: 1000, gebuehr: -30, bezug_ref: undefined, auszahlung_ref: undefined, pruefen: 'ZEILE_MEHRDEUTIG' });
  const b = verkauf({ ref: 'txn_TEST_0401', brutto: 1500, gebuehr: -30, bezug_ref: undefined, auszahlung_ref: undefined, zeit: '2026-10-14T10:00:00Z', pruefen: 'ZEILE_MEHRDEUTIG' });
  assert.equal(a.z, b.z);
  const { fs } = await importMit([a, b]);
  const v = await vorschau(fs, a.z);
  assert.equal(v.status, 200, JSON.stringify(v.j)); assert.equal(v.j.pruefen_code, 'ZEILE_MEHRDEUTIG');
  assert.deepEqual(v.j.erlaubt.slice().sort(), ['nicht_buchen', 'schon_erfasst', 'variante_waehlen']);
  assert.equal(v.j.varianten.length, 2);
  const var2 = v.j.varianten.find((x) => x.brutto_cent === 1500);
  const zeilenText = fs.lies([...fs.docs.keys()].find((k) => k.includes('/plattformpakete/'))).zeilen.split('\n').filter(Boolean);
  assert.ok(zeilenText.some((t) => sha32(t) === var2.variante_sha), 'variante_sha ist sha256 der gespeicherten Paketzeile');
  const falsch = await entscheide(fs, a.z, { art: 'variante_waehlen', variante_sha: 'd'.repeat(32), bestaetigt: true }, { bestaetigungen: BEST(30, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(falsch.status, 409); assert.equal(falsch.j.fehler[0].code, 'ENTSCHEIDUNG_NICHT_ERLAUBT');
  const r = await entscheide(fs, a.z, { art: 'variante_waehlen', variante_sha: var2.variante_sha, bestaetigt: true }, { bestaetigungen: BEST(30, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 1500], ['gebuehr', 30]]);
  const e = fs.lies(P.protokoll(IMP)).entscheidungen[a.z.slice(0, 16)];
  assert.equal(e.art, 'variante_waehlen'); assert.deepEqual(e.verworfen.length, 1);
  assert.ok(indexZ(fs, a.z).endsWith(':g'));
});

// ── ZUSATZBETRAG (PayPal) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('ZUSATZBETRAG: ohne die genaue Spaltenliste abgelehnt; mit ihr wird die Zeile gebucht wie ohne Zusatzbetrag, der Zusatzbetrag selbst wird nicht gebucht', async () => {
  const pp = zeile({ ref: 'PAYPAL_TEST_0501', brutto: 1000, gebuehr: -50, zusatz: { 'sales tax': '1.00', tip: '0.00' }, bezug_ref: 'PAYPAL_TEST_0501' }, 'paypal');
  const { fs } = await importMit([pp], { plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  const v = await post(fs, basis('zeile_vorschau', { plattform: 'paypal', import_id: IMP_PP, z: pp.z }));
  assert.equal(v.status, 200, JSON.stringify(v.j)); assert.equal(v.j.pruefen_code, 'ZUSATZBETRAG'); assert.deepEqual(v.j.zusatz_spalten, ['sales tax']); assert.deepEqual(v.j.zusatz_werte, { 'sales tax': '1.00' }); assert.ok(v.j.erlaubt.includes('zusatz_geklaert'));
  const bp = (o) => basis('zeile_entscheiden', { plattform: 'paypal', import_id: IMP_PP, z: pp.z, ...o });
  const best = { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 50 }, einnahme_fehlt: true };
  const falsch = await post(fs, bp({ entscheidung: { art: 'zusatz_geklaert', spalten: ['tip'], bestaetigt: true }, bestaetigungen: best }));
  assert.equal(falsch.status, 409); assert.equal(falsch.j.fehler[0].code, 'ENTSCHEIDUNG_NICHT_ERLAUBT');
  const r = await post(fs, bp({ entscheidung: { art: 'zusatz_geklaert', spalten: ['sales tax'], bestaetigt: true }, bestaetigungen: best }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 1000], ['gebuehr', 50]]);
  assert.ok(fs.lies(P.index('paypal')).zeilen[pp.z.slice(0, 16)].endsWith(':g'));
});

// ── Deckung, OBJEKT_REF ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('MOEGLICHERWEISE_GEDECKT: fehlt_buchen rechnet die Deckung neu und bucht Einnahme und Gebühr; ist die Zahlung inzwischen gedeckt, bleibt es bei g ohne Beleg (inzwischen_gedeckt)', async () => {
  const v1 = verkauf(); const { fs } = await importMit([v1], { webhook: ORIG({ betrag: 100 }), webhook2: ORIG({ betrag: 100 }) });
  assert.equal((await vorschau(fs, v1.z)).j.pruefen_code, 'MOEGLICHERWEISE_GEDECKT');
  assert.ok((await vorschau(fs, v1.z)).j.erlaubt.includes('fehlt_buchen'));
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ betrag: 119 })); fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ deleted: true })); // inzwischen gibt es nur noch einen Webhook-Beleg, mit passendem Betrag
  const r = await entscheide(fs, v1.z, { art: 'fehlt_buchen', bestaetigt: true }, { bestaetigungen: BEST(1190, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.grund, 'INZWISCHEN_GEDECKT');
  assert.deepEqual(r.j.belege.map((x) => x.bericht_art), ['gebuehr'], 'die Einnahme ist gedeckt, die Gebühr wird wie im Import gebucht');
  const v2 = verkauf({ ref: 'txn_TEST_0302' }); const w = await importMit([v2], { webhook: ORIG({ betrag: 100 }), webhook2: ORIG({ betrag: 100 }) });
  const r2 = await entscheide(w.fs, v2.z, { art: 'fehlt_buchen', bestaetigt: true }, { bestaetigungen: BEST(1190, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.deepEqual(r2.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 11900], ['gebuehr', 1190]]);
});

test('OBJEKT_REF_FEHLT: objekt_ref_angeben plant die Erstattung mit der eingetragenen Kennung neu; Korrekturbeleg zum Webhook-Original; ohne Original bleibt die Zeile offen (KORREKTUR_*), nichts geschrieben', async () => {
  const z = erstattungOhneRef(); const { fs } = await importMit([z], { webhook: ORIG() });
  const r = await entscheide(fs, z.z, { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_0009', bestaetigt: true }, { bestaetigungen: { erstattung_tag: true } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((x) => [x.bericht_art, x.summe_cent]), [['korrektur', 11900]]);
  const d = fs.lies(P.beleg(r.j.belege[0].beleg_id)); assert.equal(d.plattform_ref, 'stripe:re_TEST_0009'); assert.equal(d.erstattung, true);
  const z2 = erstattungOhneRef({ ref: 'txn_TEST_0005', bezug_ref: 'pi_TEST_9999' }); const w = await importMit([z2], { webhook: ORIG() }); const vor = abbild(w.fs);
  const r2 = await entscheide(w.fs, z2.z, { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_0010', bestaetigt: true }, { bestaetigungen: { erstattung_tag: true } });
  assert.equal(r2.status, 409, JSON.stringify(r2.j)); assert.equal(r2.j.fehler[0].code, 'ZEILE_BLEIBT_OFFEN'); assert.match(r2.j.pruefen_code, /^KORREKTUR_/);
  assert.equal(abbild(w.fs), vor);
});

// ── Festschreibung, Echtheit, Wettlauf ───────────────────────────────────────────────────────────────────────────────────────────────────

test('Festschreibung des Zeitraums: 409 FESTGESCHRIEBEN, nichts geschrieben', async () => {
  const z = unbekannt(); const { fs } = await importMit([z]);
  fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
  const vor = abbild(fs);
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500) });
  assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.fehler[0].code, 'FESTGESCHRIEBEN');
  assert.equal(abbild(fs), vor);
});

test('Echtheit: ein verändertes Paket (Prüfsumme) oder eine falsche Signatur wird nicht gebucht: 409 PAKET_UNECHT; ohne Schlüssel 503 SCHLUESSEL_FEHLT', async () => {
  const z = unbekannt(); const { fs } = await importMit([z]);
  const pk = [...fs.docs.keys()].find((k) => k.includes('/plattformpakete/')); const alt = structuredClone(fs.lies(pk));
  fs.setze(pk, { ...alt, sig: { ...alt.sig, mac: 'x'.repeat(43) } });
  const vor = abbild(fs);
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500) });
  assert.equal(r.status, 409); assert.equal(r.j.fehler[0].code, 'PAKET_UNECHT'); assert.equal(abbild(fs), vor);
  fs.setze(pk, { ...alt, zeilen: alt.zeilen.replace('-500', '-900') });
  const r2 = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500) });
  assert.equal(r2.status, 409); assert.equal(r2.j.fehler[0].code, 'PAKET_UNECHT');
  fs.setze(pk, alt);
  const r3 = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500), env: { ...ENV, PLATTFORMBERICHT_HMAC_KEY: '' } });
  assert.equal(r3.status, 503); assert.equal(r3.j.fehler[0].code, 'SCHLUESSEL_FEHLT');
});

test('Idempotenz: ein Commit; derselbe Aufruf noch einmal ergibt nichts_zu_buchen und keinen zweiten Beleg', async () => {
  const z = unbekannt(); const { fs } = await importMit([z]);
  fs.log.commits = 0;
  const r = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500) });
  assert.equal(r.status, 200); assert.equal(fs.log.commits, 1);
  const noch = await entscheide(fs, z.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { bestaetigungen: BEST(500) });
  assert.equal(noch.j.ergebnis, 'nichts_zu_buchen'); assert.equal(berichtBelege(fs).length, 1);
});

// ── Zusammenspiel: Rückzug des Tages, Auswertung, P5a ─────────────────────────────────────────────────────────────────────────────────────

test('Entscheiden, dann den Tag zurückziehen: Storno-Gegenbelege auch für die Belege der Entscheidung, Gesamtauswertung gleich der ohne Import, Zeile wieder unter Prüfen', async () => {
  const einn = einnahmeUnbekannt(); const { fs } = await importMit([einn]);
  const ohne = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const r = await entscheide(fs, einn.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, { bestaetigungen: BEST(60, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(berichtBelege(fs).length, 2);
  const z = await post(fs, basis('zurueckziehen'));
  assert.equal(z.status, 200, JSON.stringify(z.j)); assert.equal(z.j.ergebnis, 'zurueckgezogen');
  assert.equal(z.j.storno_belege.length, 2);
  assert.equal(auswertung(fs), auswertung(ohne));
  assert.equal(fs.lies(P.index('stripe')).zeilen[einn.z.slice(0, 16)], undefined, 'Indexeintrag entfernt');
});

test('Einnahme aus buchen_als verkauf ist ein gewöhnlicher Sammelbeleg: schon_erfasst auf ihn funktioniert nicht (Bericht-Beleg), er bleibt gesperrt und echt', async () => {
  const einn = einnahmeUnbekannt(); const { fs } = await importMit([einn]);
  const r = await entscheide(fs, einn.z, { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, { bestaetigungen: BEST(60, 'UNKLAR', { einnahme_fehlt: true }) });
  const e = r.j.belege.find((b) => b.bericht_art === 'einnahme');
  const d = fs.lies(P.beleg(e.beleg_id));
  assert.equal(d.gesperrt, true); assert.deepEqual(d.gesperrt_durch, ['plattformbericht']); assert.equal(d.bericht.zeilen_anzahl, 1);
  assert.deepEqual(d.bericht.paket_ids.length, 1);
});

// ── zeilen_ausnehmen (lokale Zeilen) ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('zeilen_ausnehmen: vermerkt Ausnahmen im Protokoll (Tag, Zeilennummer, Code, Grund), Audit ohne Beträge; mit schon vorhandenem Vermerk idempotent; unbekannter Import 404; falsche Codes FORM', async () => {
  const z = unbekannt(); const { fs } = await importMit([z]);
  const a = (zeilen, o = {}) => post(fs, basis('zeilen_ausnehmen', { zeilen, ...o }));
  const gut = [{ zeile_nr: 7, code: 'SUMMENPROBE_ZEILE', grund: 'datei_fehlerhaft', bestaetigt: true }, { zeile_nr: 12, code: 'BETRAG_UNLESBAR', grund: 'sonstiges', grund_text: 'Zeile ist im Original leer', bestaetigt: true }];
  const r = await a(gut);
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.ergebnis, 'vermerkt'); assert.equal(r.j.anzahl, 2);
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual(p.zeilen_ausgenommen.map((x) => [x.tag, x.zeile_nr, x.code, x.grund]), [[TAG, 7, 'SUMMENPROBE_ZEILE', 'datei_fehlerhaft'], [TAG, 12, 'BETRAG_UNLESBAR', 'sonstiges']]);
  const r2 = await a(gut); assert.equal(r2.status, 200); assert.equal(r2.j.ergebnis, 'nichts_zu_buchen'); assert.equal(fs.lies(P.protokoll(IMP)).zeilen_ausgenommen.length, 2);
  const audit = [...fs.docs.keys()].filter((k) => k.includes('/audit_v2/')).map((k) => JSON.stringify(fs.lies(k))).join('\n');
  assert.ok(audit.includes('bericht_zeilen_ausgenommen')); assert.ok(!audit.includes('im Original leer'));
  assert.equal((await a(gut, { import_id: 'c'.repeat(32) })).status, 404);
  const fremderTag = await a(gut, { tag: '2026-10-20' }); assert.equal(fremderTag.status, 400); assert.equal(fremderTag.j.feld, 'tag');
  for (const schlecht of [[{ zeile_nr: 0, code: 'SUMMENPROBE_ZEILE', grund: 'datei_fehlerhaft', bestaetigt: true }], [{ zeile_nr: 3, code: 'VERKAUF', grund: 'datei_fehlerhaft', bestaetigt: true }], [{ zeile_nr: 3, code: 'SUMMENPROBE_ZEILE', grund: 'datei_fehlerhaft' }], [{ zeile_nr: 3, code: 'SUMMENPROBE_ZEILE', grund: 'nicht_betrieblich', bestaetigt: true }], []]) {
    const x = await a(schlecht); assert.equal(x.status, 400, JSON.stringify(schlecht)); assert.equal(x.j.fehler[0].code, 'FORM');
  }
});

test('Notaus bericht_import_paypal gilt auch für zeile_vorschau und zeile_entscheiden (PayPal): 403 PAYPAL_NUR_LESEN, nichts geschrieben', async () => {
  const pp = zeile({ ref: 'PAYPAL_TEST_0601', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz', pruefen: 'ART_UNBEKANNT' }, 'paypal');
  const { fs } = await importMit([pp], { plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  const aus = { ...CONFIG, features: { ...CONFIG.features, bericht_import_paypal: 'aus' } };
  fs.setze('config/features', aus); const vor = abbild(fs);
  for (const a of ['zeile_vorschau', 'zeile_entscheiden']) {
    const r = await post(fs, basis(a, { plattform: 'paypal', import_id: IMP_PP, z: pp.z, entscheidung: { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true } }));
    assert.equal(r.status, 403, a); assert.equal(r.j.fehler[0].code, 'PAYPAL_NUR_LESEN', a);
  }
  assert.equal(abbild(fs), vor);
});

test('M1: BETRAG_WEICHT_AB (Betrag weicht vom vorhandenen Beleg ab) wird nie mit fehlt_buchen oder deckung_bestaetigt überschrieben: kein zweiter Beleg, Erstattung und Einnahme; Weg bleibt schon_erfasst oder nicht_buchen', async () => {
  const v1 = verkauf(); const { fs } = await importMit([v1], { webhook: ORIG({ betrag: 100 }) });
  const v = await vorschau(fs, v1.z); assert.equal(v.j.pruefen_code, 'BETRAG_WEICHT_AB');
  assert.deepEqual(v.j.erlaubt.slice().sort(), ['nicht_buchen', 'schon_erfasst']);
  const vor = abbild(fs);
  const a = await entscheide(fs, v1.z, { art: 'fehlt_buchen', bestaetigt: true }, { bestaetigungen: BEST(1190, 'UNKLAR', { einnahme_fehlt: true }) });
  assert.equal(a.status, 409); assert.equal(a.j.fehler[0].code, 'ENTSCHEIDUNG_NICHT_ERLAUBT');
  const z2 = einnahmeUnbekannt({ bezug_ref: 'pi_TEST_0001' }); const w = await importMit([z2], { webhook: ORIG({ betrag: 100 }) }); const vor2 = abbild(w.fs);
  const b = await entscheide(w.fs, z2.z, { art: 'buchen_als', ziel: 'verkauf', deckung_bestaetigt: true, bestaetigt: true }, { bestaetigungen: { einnahme_fehlt: true } });
  assert.equal(b.status, 409, JSON.stringify(b.j)); assert.equal(b.j.fehler[0].code, 'ZEILE_BLEIBT_OFFEN'); assert.equal(b.j.pruefen_code, 'BETRAG_WEICHT_AB');
  const r0 = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: 0, art: 'erstattung', art_roh: 'refund', objekt_ref: 're_TEST_0004', bezug_ref: 'pi_TEST_0001' });
  const e = await importMit([r0], { webhook: ORIG() });
  e.fs.setze(P.beleg('beleg_webhook_TEST_0003'), { typ: 'rechnung_eingehend', betrag: 50, betrag_netto: 50, mwst_satz: 'keine', erstattung: true, bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', absender: 'Kunde', createdAt: '2026-10-14T09:00:00.000Z', plattform_ref: 'stripe:re_TEST_0004' });
  const ev = await vorschau(e.fs, r0.z);
  if (ev.j.pruefen_code === 'BETRAG_WEICHT_AB') assert.ok(!ev.j.erlaubt.includes('fehlt_buchen'));
  assert.equal(abbild(fs), vor); assert.equal(abbild(w.fs), vor2);
});

test('M3: Entscheiden, Tag zurückziehen, neu importieren, noch einmal entscheiden: neuer Beleg mit anderer ID (Generation des Tages), kein BELEG_VORHANDEN; Rückzug nimmt auch ihn mit', async () => {
  const z = unbekannt(); const { fs } = await importMit([z], { steuerart: 'DE_UST_AUSGEWIESEN' });
  const e = { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }; const best = BEST(500, 'DE_UST_AUSGEWIESEN');
  const r1 = await entscheide(fs, z.z, e, { bestaetigungen: best }); assert.equal(r1.status, 200, JSON.stringify(r1.j));
  assert.equal((await post(fs, basis('zurueckziehen'))).status, 200);
  const neu = await post(fs, anfrage('buchen', [z], { anfrage_id: 'TEST_p5b_neu_0001' })); assert.equal(neu.status, 200, JSON.stringify(neu.j));
  assert.ok(indexZ(fs, z.z).endsWith(':p'), 'Zeile steht wieder unter Prüfen');
  const r2 = await entscheide(fs, z.z, e, { bestaetigungen: best });
  assert.equal(r2.status, 200, JSON.stringify(r2.j)); assert.notEqual(r2.j.belege[0].beleg_id, r1.j.belege[0].beleg_id);
  const zz = await post(fs, basis('zurueckziehen')); assert.equal(zz.status, 200, JSON.stringify(zz.j)); assert.equal(zz.j.storno_belege.length, 1);
});

test('S5: Entscheidungen eines zurückgezogenen Tages sind überholt: ein Beleg darf danach wieder verwendet werden, die Einträge verschwinden beim nächsten Schreiben', async () => {
  const z = einnahmeUnbekannt(); const z2 = einnahmeUnbekannt({ ref: 'txn_TEST_0204', art_roh: 'xyz_in3' }); const { fs } = await importMit([z, z2]);
  fs.setze(P.beleg('beleg_manuell_0001'), ERFASST(20));
  const ok = { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0001'], bestaetigt: true };
  assert.equal((await entscheide(fs, z.z, ok)).status, 200);
  assert.equal((await post(fs, basis('zurueckziehen'))).status, 200);
  assert.equal((await post(fs, anfrage('buchen', [z, z2], { anfrage_id: 'TEST_p5b_neu_0002' }))).status, 200);
  const w = fs.lies(P.protokoll(IMP)); assert.ok(w.entscheidungen[z.z.slice(0, 16)], 'noch da, aber überholt');
  const r = await entscheide(fs, z2.z, { ...ok, betrag_abweichung_bestaetigt: true }); // gleicher Beleg, andere Zeile: erlaubt, weil die erste Entscheidung mit dem Tag zurückgezogen wurde
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(Object.keys(fs.lies(P.protokoll(IMP)).entscheidungen), [z2.z.slice(0, 16)]);
});

test('S2: nicht_buchen bei einer Gebühr (oder Zeile mit Gebührenanteil) braucht gebuehr_ausnehmen_bestaetigt; ohne sie 400 FORM, nichts geschrieben', async () => {
  const g = unbekannt(); const { fs } = await importMit([g]); const vor = abbild(fs);
  const r = await entscheide(fs, g.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true });
  assert.equal(r.status, 400); assert.equal(r.j.fehler[0].code, 'FORM'); assert.equal(r.j.feld, 'gebuehr_ausnehmen_bestaetigt'); assert.equal(abbild(fs), vor);
  const ok = await entscheide(fs, g.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  const n = await entscheide(fs, g.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true }); assert.equal(n.j.grund, 'SCHON_ENTSCHIEDEN');
});

test('S1: schon_erfasst prüft die Richtung: eine Erstattung oder Gebühr gehört auf einen Ausgaben-Beleg, eine Einnahme auf einen Einnahme-Beleg (409 BELEG_RICHTUNG, nichts geschrieben)', async () => {
  const einn = zeile({ ref: 'txn_TEST_0801', brutto: 2000, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const erst = unbekannt({ ref: 'txn_TEST_0802', brutto: -2000, art_roh: 'xyz_out' });
  const { fs } = await importMit([einn, erst]);
  fs.setze(P.beleg('beleg_ausgang_0001'), ERFASST(20)); fs.setze(P.beleg('beleg_eingang_0001'), { ...ERFASST(20), typ: 'rechnung_eingehend' });
  const vor = abbild(fs);
  const a = await entscheide(fs, erst.z, { art: 'schon_erfasst', beleg_ids: ['beleg_ausgang_0001'], bestaetigt: true });
  assert.equal(a.status, 409); assert.equal(a.j.fehler[0].code, 'BELEG_RICHTUNG');
  const b = await entscheide(fs, einn.z, { art: 'schon_erfasst', beleg_ids: ['beleg_eingang_0001'], bestaetigt: true });
  assert.equal(b.status, 409); assert.equal(b.j.fehler[0].code, 'BELEG_RICHTUNG'); assert.equal(abbild(fs), vor);
  assert.equal((await entscheide(fs, erst.z, { art: 'schon_erfasst', beleg_ids: ['beleg_eingang_0001'], bestaetigt: true })).status, 200);
  assert.equal((await entscheide(fs, einn.z, { art: 'schon_erfasst', beleg_ids: ['beleg_ausgang_0001'], bestaetigt: true })).status, 200);
});

test('S8: Zeile mit Index f (EUR-Zeile mit Fremdwährung, Gebühr schon gebucht) meldet gebuehr_schon_gebucht; schon_erfasst darauf bucht die Gebühr nicht noch einmal', async () => {
  const f = zeile({ ref: 'txn_TEST_0950', brutto: 5000, gebuehr: -150, bezug_ref: 'pi_TEST_0950', fremd: { waehrung: 'USD', betrag_cent: 5400 } });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const r0 = await post(fs, anfrage('buchen', [f], { bestaetigungen: BEST(150) })); assert.equal(r0.status, 200, JSON.stringify(r0.j));
  assert.deepEqual(r0.j.belege.map((b) => b.bericht_art), ['gebuehr']); assert.ok(indexZ(fs, f.z).endsWith(':f'));
  const v = await vorschau(fs, f.z); assert.equal(v.j.gebuehr_schon_gebucht, true); assert.equal(v.j.pruefen_code, 'FREMDWAEHRUNG'); assert.deepEqual(v.j.erlaubt.slice().sort(), ['nicht_buchen', 'schon_erfasst']);
  fs.setze(P.beleg('beleg_manuell_0950'), ERFASST(50));
  const n0 = berichtBelege(fs).length;
  const r = await entscheide(fs, f.z, { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0950'], bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.deepEqual(r.j.belege, []); assert.equal(berichtBelege(fs).length, n0, 'keine zweite Gebühr');
  assert.ok(indexZ(fs, f.z).endsWith(':g'));
});
