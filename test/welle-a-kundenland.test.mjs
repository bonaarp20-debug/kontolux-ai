// Welle A (06.12.2026): DF Fund 3 + B2. Fremdwährungs-Beleg mit signierten Plattformdaten ohne Kundenland (fall 'land_fehlt', Stripe-Normalfall): Grund 'kundenland_fehlt' statt 'ausland'
// (falscher Text „Kunde im Ausland“). Neuer Klärweg „Kundenland angeben“ (angaben.kundenland, Bestätigung kundenland_bestaetigt): DE → normaler Inland-Weg, anderes EU-Land / Drittland → bleibt
// offen mit eigenem Grund, nie geraten. Schnittstelle docs/roadmap-endspurt/13-schnittstelle-kundenland.md. Echter Kern, In-Memory-Firestore, alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelBelegFremdKlaeren, regelBelegFremdKlaerungZuruecknehmen, FREMD_KLAEREN_AKTION, FREMD_ZURUECK_AKTION } from '../regel/fremd-klaeren.js';
import { kundenlandLage, LAENDER } from '../regel/kundenland.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { signiert, TEST_ENV } from './plattform-signatur-hilfe.mjs';

const UID = 'nutzerKundenland00000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU_PROFIL = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const TABELLE = { jahr: 2026, lizenz: 'DL-DE-BY-2.0', ausgesetzt: ['RUB'], monate: {
  '2026-10': { kurse: { USD: '1.1202' }, gz: 'III C 3 - 143', datum_schreiben: '2026-11-02', url: 'https://www.bundesfinanzministerium.de/x.csv?__blob=publicationFile&v=13', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'cd'.repeat(32) },
} };
const fremd = (extra = {}) => ({ version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'mischsatz', ...extra });
const BELEG = (pd, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'stripe_webhook',
  plattform_ref: 'stripe:pi_1', buchungstext: 'pi_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', createdAt: '2026-10-15T09:00:00.000Z', fremd: fremd(), ...(pd ? { plattform_daten: pd } : {}), ...extra });
const PD_FEHLT = { plattform: 'stripe', fall: 'land_fehlt', hinweise: ['land_fehlt'] };
const POS = [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }];
const ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-15', positionen: POS, ...extra });
const BEST = { kurs_bestaetigt: true };
let n = 0;

function umgebung(belege, { profil = PROFIL } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze('config/ust_kurse_2026', TABELLE);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), signiert(UID, id, d));
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (beleg_id, angaben, extra = {}) => {
    const r = await regelBelegFremdKlaeren({ userId: UID, aktion: FREMD_KLAEREN_AKTION, anfrage_id: `kl-${String(++n).padStart(6, '0')}`, beleg_id, angaben, bestaetigt: true, ...extra }, TEST_ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  const vorschau = (beleg_id, angaben, extra = {}) => rufe(beleg_id, angaben, { modus: 'vorschau', bestaetigt: undefined, ...extra });
  const zurueck = async (beleg_id) => {
    const r = await regelBelegFremdKlaerungZuruecknehmen({ userId: UID, aktion: FREMD_ZURUECK_AKTION, anfrage_id: `kz-${String(++n).padStart(6, '0')}`, beleg_id, bestaetigt: true }, TEST_ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe, vorschau, zurueck };
}
const grund = (r) => r.json.grund;

test('Länderliste: Lage inland/eu/drittland, unbekannte und Sondercodes null; MC = EU; XI, EL, UK nicht in der Liste', () => {
  assert.equal(kundenlandLage('DE'), 'inland');
  for (const c of ['FR', 'AT', 'GR', 'MC', 'CY', 'IE']) assert.equal(kundenlandLage(c), 'eu', c);
  for (const c of ['US', 'GB', 'CH', 'NO', 'XK', 'IC', 'AX', 'JP']) assert.equal(kundenlandLage(c), c === 'IC' ? null : 'drittland', c);
  for (const c of ['XI', 'EL', 'UK', 'ZZ', 'de', '', null, 'DEU']) assert.equal(kundenlandLage(c), null, String(c));
  assert.equal(LAENDER.length, 250, '249 ISO-Codes plus XK');
  assert.equal(new Set(LAENDER).size, LAENDER.length);
});

test('Fund 3: Kundenland fehlt → kundenland_fehlt (nicht mehr ausland), nichts geschrieben; Ausland und Firmenkunde unverändert', async () => {
  const { fs, rufe, vorschau } = umgebung({ b1: BELEG(PD_FEHLT), b2: BELEG({ plattform: 'stripe', fall: 'auslandskunde' }), b3: BELEG({ ...PD_FEHLT, gegenpartei: { ust_id: 'DE123456789' } }) });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  for (const r of [await rufe('b1', ANG(), BEST), await vorschau('b1', ANG())]) assert.deepEqual([r.status, grund(r)], [409, 'kundenland_fehlt']);
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
  assert.equal(grund(await rufe('b2', ANG(), BEST)), 'ausland');
  assert.equal(grund(await rufe('b3', ANG(), BEST)), 'firmenkunde_ust_id');
});

test('B2: Kundenland EU / Drittland → eigener Grund mit Land, nichts geschrieben (bleibt offen, nie geraten)', async () => {
  const { fs, rufe, vorschau } = umgebung({ b1: BELEG(PD_FEHLT) });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  for (const [land, g] of [['FR', 'kundenland_eu'], ['GR', 'kundenland_eu'], ['MC', 'kundenland_eu'], ['US', 'kundenland_drittland'], ['GB', 'kundenland_drittland'], ['CH', 'kundenland_drittland']]) {
    for (const r of [await rufe('b1', ANG({ kundenland: land }), { ...BEST, kundenland_bestaetigt: true }), await vorschau('b1', ANG({ kundenland: land }))]) {
      assert.deepEqual([r.status, grund(r), r.json.kundenland], [409, g, land], land);
    }
  }
  for (const land of ['ZZ', 'XI', 'EL', 'UK']) assert.equal(grund(await vorschau('b1', ANG({ kundenland: land }))), 'kundenland_ungueltig', land);
  for (const land of ['de', 'D', 'DEU', 1, '', null]) {
    const r = await vorschau('b1', ANG({ kundenland: land }));
    assert.deepEqual([r.status, r.json.fehler && r.json.fehler[0].code], [400, 'ANGABEN_UNGUELTIG'], String(land));
  }
  assert.equal((await rufe('b1', ANG({ kundenland: 'DE' }), { ...BEST, kundenland_bestaetigt: 'ja' })).status, 400);
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});

test('B2: Kundenland nur bei fehlendem Land: bei bekanntem Land (inland, Ausland) oder ohne signierte Plattformdaten → kundenland_nicht_noetig', async () => {
  const { rufe } = umgebung({ b1: BELEG({ plattform: 'stripe', fall: 'inland' }), b2: BELEG({ plattform: 'stripe', fall: 'auslandskunde' }), b3: BELEG(null) });
  for (const id of ['b1', 'b3']) assert.equal(grund(await rufe(id, ANG({ kundenland: 'DE' }), { ...BEST, kundenland_bestaetigt: true })), 'kundenland_nicht_noetig', id);
  assert.equal(grund(await rufe('b2', ANG({ kundenland: 'DE' }), { ...BEST, kundenland_bestaetigt: true })), 'ausland', 'Plattform sagt Ausland: die Angabe überstimmt nie');
  // ohne Angabe wie bisher
  assert.equal((await rufe('b1', ANG(), BEST)).status, 200);
  assert.equal((await rufe('b3', ANG(), BEST)).status, 200);
});

test('B2: Kundenland DE → Vorschau meldet Bestätigung; Buchen nur mit kundenland_bestaetigt; Vermerk, Klärungsdaten, Audit; Rücknahme stellt alles her', async () => {
  const { fs, rufe, vorschau, zurueck } = umgebung({ b1: BELEG(PD_FEHLT) });
  const vorher = fs.lies(P('b1'));
  const v = await vorschau('b1', ANG({ kundenland: 'DE' }));
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.deepEqual([v.json.vorschau.steuerfall, v.json.vorschau.kundenland, v.json.vorschau.kundenland_bestaetigung_noetig], ['A_INLAND_19', 'DE', true]);
  assert.equal(grund(await rufe('b1', ANG({ kundenland: 'DE' }), BEST)), 'kundenland_bestaetigung_fehlt');
  assert.equal(grund(await rufe('b1', ANG({ kundenland: 'DE' }), { kundenland_bestaetigt: true })), 'kurs_bestaetigung_fehlt', 'die bisherigen Bestätigungen gelten weiter');
  const r = await rufe('b1', ANG({ kundenland: 'DE' }), { ...BEST, kundenland_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.match(d.buchungstext, / · Kundenland Deutschland von dir angegeben$/);
  assert.deepEqual(d.steuer.migration.klaerung.kundenland, { land: 'DE', quelle: 'nutzer', bestaetigt: true });
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'beleg_fremd_klaeren');
  assert.equal(audit.details.kundenland, 'DE');
  const z = await zurueck('b1');
  assert.equal(z.status, 200, JSON.stringify(z.json));
  const nach = fs.lies(P('b1'));
  for (const f of ['buchungstext', 'betrag', 'mwst_satz', 'fremd']) assert.deepEqual(nach[f], vorher[f], f);
});

test('B2: Kleinunternehmer mit Kundenland DE → A_KU wie der Inland-Weg', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG(PD_FEHLT, { fremd: fremd({ status: 'vorlaeufig_kurs_fehlt' }) }) }, { profil: KU_PROFIL });
  assert.equal(grund(await rufe('b1', { rechnungsdatum: '2026-10-15' }, BEST)), 'kundenland_fehlt');
  const r = await rufe('b1', { rechnungsdatum: '2026-10-15', kundenland: 'DE' }, { ...BEST, kundenland_bestaetigt: true, ku_warnung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.lies(P('b1')).steuer.steuerfall, 'A_KU');
});
