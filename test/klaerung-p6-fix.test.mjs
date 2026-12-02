// Klärungsweg P6, Fixrunde nach der Gegenlesung BT: M3 (kurs_automatisch nur, wenn der Tageslauf wirklich schreibt), S1 (Rücknahme vertraut keiner gefälschten Marke, auch P2),
// S2 (eigener Kurs gegen den später veröffentlichten Tabellenkurs) und S6 (Kursmonat ändert sich nach der Klärung): Klärliste statt stillem Ausschluss, Klärliste wird beim Klären und Zurücknehmen bereinigt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegFremdKlaeren, regelBelegFremdKlaerungZuruecknehmen, FREMD_KLAEREN_AKTION, FREMD_ZURUECK_AKTION } from '../regel/fremd-klaeren.js';
import { regelBelegKlaerungZuruecknehmen } from '../regel/beleg-klaeren.js';
import { kursNachtragFuerKonto, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { TEST_ENV } from './plattform-signatur-hilfe.mjs';

const UID = 'nutzerFremdFix0000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const IST = { ...PROFIL, versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist', grundlage: 'nr1', genehmigung: { datum: '2020-01-01', aktenzeichen: 'AZ' }, bestaetigte_jahre: [2026, 2027] }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const MONAT = (kurs) => ({ kurse: { USD: kurs }, gz: 'g', datum_schreiben: 'd', url: 'u', version_param: '1', abruf: 'a', sha256: 'ab'.repeat(32) });
const TABELLE = { jahr: 2026, ausgesetzt: ['RUB'], monate: { '2026-09': MONAT('1.1513'), '2026-10': MONAT('1.1202') } };
const fremd = (x = {}) => ({ version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt', plattform: { euro_brutto_cent: 5100 }, ...x });
const BELEG = (x = {}, fx = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook',
  buchungstext: 'tr_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', createdAt: '2026-10-15T09:00:00.000Z', fremd: fremd(fx), ...x });
let n = 0;
function umgebung(belege, { profil = PROFIL, tabelle = TABELLE } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (tabelle) fs.setze('config/ust_kurse_2026', tabelle);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (id, angaben, extra = {}) => { const r = await regelBelegFremdKlaeren({ userId: UID, aktion: FREMD_KLAEREN_AKTION, anfrage_id: `fx-${String(++n).padStart(6, '0')}`, beleg_id: id, angaben, bestaetigt: true, kurs_bestaetigt: true, ...extra }, TEST_ENV, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async (id) => { const r = await regelBelegFremdKlaerungZuruecknehmen({ userId: UID, aktion: FREMD_ZURUECK_AKTION, anfrage_id: `fz-${String(++n).padStart(6, '0')}`, beleg_id: id, bestaetigt: true }, TEST_ENV, {}, deps); return { status: r.status, json: await r.json() }; };
  const tageslauf = (nurId = null) => kursNachtragFuerKonto({ uid: UID, deps: { token: 't', fetchFn: fs.fetchFn, jetzt: '2026-12-01T03:00:00.000Z' }, mitEndgueltig: true, ...(nurId ? { nurId } : {}) });
  return { fs, rufe, zurueck, tageslauf };
}

test('M3: Shop-Satz „keine“ (satz_bp 0) bei Regelbesteuerung, Monat in der Tabelle: mit Beträgen je Satz wird mit dem Tabellenkurs geklärt (keine Sackgasse kurs_automatisch)', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG({}, { satz_bp: 0 }) });
  const r = await rufe('b1', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 5950 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.deepEqual([d.fremd.status, d.fremd.kurs, d.fremd.kurs_beleg.quelle, d.betrag], ['endgueltig', '1.1202', 'tabelle', 53.12]);
});
test('M3: falscher Shop-Satz (7 statt 19 %) lässt sich vor dem Tageslauf richtigstellen; ohne Beträge und mit schreibendem Tageslauf bleibt kurs_automatisch', async () => {
  const a = umgebung({ b1: BELEG({}, { satz_bp: 700 }) });
  assert.equal((await a.rufe('b1', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 5950 }] })).status, 200);
  assert.equal(a.fs.lies(P('b1')).mwst_satz, '19');
  const b = umgebung({ b1: BELEG() });
  assert.equal((await b.rufe('b1', { rechnungsdatum: '2026-10-15' })).json.grund, 'kurs_automatisch');
});

test('M3: Kleinunternehmer mit Shop-Satz 19 %: der Tageslauf rechnet nie um (Satz passt nicht zum Status), also klärt dieser Weg mit dem Tabellenkurs als Kleinunternehmer-Einnahme', async () => {
  const KUP = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
  const { fs, rufe } = umgebung({ b1: BELEG() }, { profil: KUP });
  assert.equal((await rufe('b1', { rechnungsdatum: '2026-10-15' })).json.grund, 'ku_warnung_bestaetigung_fehlt', 'Nachlesung BW, N4: Plattform hat 19 % berechnet, also Pflichtbestätigung § 14c');
  const r = await rufe('b1', { rechnungsdatum: '2026-10-15' }, { ku_warnung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.fremd.kurs_beleg.quelle, d.betrag], ['A_KU', 'tabelle', 53.12]);
});

test('S1: Rücknahme mit gefälschter Marke (vorher_steuer wirkungslos oder gesperrt) wird abgelehnt; P2 ebenso', async () => {
  for (const feld of ['wirkungslos', 'gesperrt']) {
    const d = { typ: 'rechnung_ausgehend', betrag: 50, betrag_netto: 42.02, mwst_satz: '19', bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook', createdAt: '2026-10-15T09:00:00.000Z', schema_version: 2,
      fremd: fremd({ status: 'endgueltig', kurs: '1.1', kurs_monat: '2026-10' }) };
    const vorher = { steuerfall: 'A_INLAND_19', [feld]: true };
    const fremdMarke = { ...d, steuer: { steuerfall: 'A_INLAND_19', migration: { legacy_hash: K.legacyHash(d), klaerung: { art: 'klaerung_fremd', kurs: '1.1', kurs_monat: '2026-10', legacy_vorher: { betrag: 50 }, vorher_steuer: vorher, vorher_schema_version: 2 } } } };
    const u = umgebung({ b1: fremdMarke });
    const r = await u.zurueck('b1');
    assert.equal(r.status, 409, feld);
    assert.equal(r.json.grund, 'marke_ungueltig', feld);
    assert.equal(u.fs.lies(P('b1')).steuer.wirkungslos, undefined);
    const p2 = { ...d, steuer: { steuerfall: 'A_INLAND_19', migration: { legacy_hash: K.legacyHash(d), klaerung: { art: 'klaerungsdialog', legacy_vorher: { mwst_satz: '19' }, vorher_steuer: vorher, vorher_schema_version: 2 } } } };
    const v = umgebung({ b2: p2 });
    const r2 = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id: `p2-${feld}-000001`, beleg_id: 'b2', bestaetigt: true }, TEST_ENV, {}, { fetchFn: v.fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' });
    assert.equal(r2.status, 409, 'P2 ' + feld);
    assert.equal((await r2.json()).grund, 'marke_ungueltig');
  }
});

test('S2: eigener Kurs, später veröffentlichter Tabellenkurs weicht ab: der Tageslauf überschreibt nicht, sondern legt einen Klärlisten-Eintrag an; gleicher Kurs: kein Eintrag', async () => {
  const beleg = BELEG({ bezahlt_am: '2026-08-10', createdAt: '2026-08-10T09:00:00.000Z' });
  const u = umgebung({ b1: beleg }, { tabelle: null });
  const r = await u.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const nachKlaerung = JSON.stringify(u.fs.lies(P('b1')));
  u.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-08': MONAT('1.1593') } });
  const tl = await u.tageslauf();
  assert.ok(!tl.aus && !tl.fehler, JSON.stringify(tl));
  assert.equal(JSON.stringify(u.fs.lies(P('b1'))), nachKlaerung, 'Beleg unverändert');
  const k = u.fs.lies(KLAERLISTE(UID, 'b1'));
  assert.ok(k, 'Klärliste');
  assert.equal(k.grund, 'nutzerkurs_abweichend');
  assert.equal(k.kurs_monat, '2026-08');
  // Rücknahme räumt den Eintrag ab
  assert.equal((await u.zurueck('b1')).status, 200);
  assert.equal(u.fs.lies(KLAERLISTE(UID, 'b1')), null);
  const gleich = umgebung({ b1: beleg }, { tabelle: null });
  await gleich.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  gleich.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-08': MONAT('1.1593') } });
  await gleich.tageslauf();
  assert.equal(gleich.fs.lies(KLAERLISTE(UID, 'b1')), null);
});

test('S6: Kursmonat ändert sich nach der Klärung (Soll auf Ist): Mischsatz-Beleg bleibt unverändert und kommt in die Klärliste „neu klären“; Klären räumt einen alten Eintrag ab', async () => {
  const beleg = BELEG({}, { status: 'mischsatz' });
  const u = umgebung({ b1: beleg });
  const r = await u.rufe('b1', { rechnungsdatum: '2026-09-28', positionen: [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }] }, { datum_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(u.fs.lies(P('b1')).fremd.kurs_monat, '2026-09');
  const stand = JSON.stringify(u.fs.lies(P('b1')));
  u.fs.setze(`users/${UID}/steuerprofil/aktuell`, IST);
  await u.tageslauf();
  assert.equal(JSON.stringify(u.fs.lies(P('b1'))), stand);
  const k = u.fs.lies(KLAERLISTE(UID, 'b1'));
  assert.equal(k && k.grund, 'kurs_monat_geaendert');
  // Rücknahme und neues Klären räumen auf
  assert.equal((await u.zurueck('b1')).status, 200);
  u.fs.setze(KLAERLISTE(UID, 'b1'), { beleg_id: 'b1', grund: 'zeitraum_festgeschrieben', perioden: [] });
  const r2 = await u.rufe('b1', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }] });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(u.fs.lies(KLAERLISTE(UID, 'b1')), null);
});
