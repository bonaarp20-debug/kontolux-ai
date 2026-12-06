// Welle A, H1 (Endspurt 06.12.2026): Vermerk „abweichend von den Angaben der Plattform“ im Buchungstext nur bei echter Abweichung, wie die App (regel/klaerungsdialog-logik.js
// echteAbweichungen): Eine 0-%-Position der Plattform, die der Nutzer als eigenen 0-%-Teil in genau dieser Höhe bucht, ist keine Abweichung. Bei echter Abweichung nennt der Vermerk
// das Brutto je Satz (Plattform und dein Wert). Die Daten (klaerung.abweichungen, Vorschau, Audit) bleiben unverändert. Echter Kern, In-Memory-Firestore, alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelBelegKlaeren, BELEG_KLAEREN_AKTION, echteAbweichungen } from '../regel/beleg-klaeren.js';
import { plattformDatenSignieren } from '../regel/plattform-signatur.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerWelleAH10000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const ENV = { PLATTFORM_DATEN_HMAC_KEY: 'k'.repeat(40) };
const BELEG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99102',
  rechnungsnr: '#4102', buchungstext: 'Shopify-Bestellung #4102', createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const PD = (pos) => ({ version: 1, plattform: 'shopify', fall: 'inland', plattform_steuer: { quelle: 'shopify', positionen: pos } });
const POS19 = { satz_bp: 1900, brutto_cent: 2380, netto_cent: 2000, ust_cent: 380 };
const POS0 = { satz_bp: 0, brutto_cent: 5000, netto_cent: 5000, ust_cent: 0 };
let n = 0;
async function welt(pos) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an', k3_null_teil: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  const pd = PD(pos);
  fs.setze(P('b1'), BELEG({ plattform_daten: pd, plattform_daten_sig: await plattformDatenSignieren(ENV, UID, 'b1', pd) }));
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `h1-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, ENV, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren };
}
const ANG = (pos19 = 2380, null_cent = 5000) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: pos19, ust_cent: Math.round(pos19 * 19 / 119) }], null_teil: { art: 'gutschein_mehrzweck', brutto_cent: null_cent } });
const BEST = { mehrzweck_bestaetigt: true };

test('H1 Logik: echteAbweichungen wie in der App (0-%-Teil gleicher Höhe, gleiche Beträge, kaputte Liste)', () => {
  const a0 = { satz_bp: 0, plattform_brutto_cent: 1070, nutzer_brutto_cent: null, plattform_ust_cent: 0, nutzer_ust_cent: 0 };
  assert.deepEqual(echteAbweichungen([a0], { brutto_cent: 1070 }), []);
  assert.equal(echteAbweichungen([a0], { brutto_cent: 1000 }).length, 1);
  assert.equal(echteAbweichungen([a0], null).length, 1);
  assert.deepEqual(echteAbweichungen([{ satz_bp: 1900, plattform_brutto_cent: 2380, nutzer_brutto_cent: 2380, plattform_ust_cent: 380, nutzer_ust_cent: 380 }], null), []);
  assert.equal(echteAbweichungen([{ satz_bp: 1900, plattform_brutto_cent: 2380, nutzer_brutto_cent: 2300, plattform_ust_cent: 380, nutzer_ust_cent: 367 }], null).length, 1);
  assert.deepEqual(echteAbweichungen('kaputt', null), []);
});

test('H1: 0-%-Position der Plattform als eigener 0-%-Teil in gleicher Höhe: kein Vermerk „abweichend“, Daten bleiben vollständig', async () => {
  const { fs, klaeren } = await welt([POS19, POS0]);
  const r = await klaeren(ANG(), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.ok(!d.buchungstext.includes('abweichend'), d.buchungstext);
  assert.match(d.buchungstext, /0-%-Teil 50,00 € als eigener Beleg/);
  // Daten unverändert: die 0-%-Position steht weiter in klaerung.abweichungen (die App filtert selbst)
  assert.deepEqual(d.steuer.migration.klaerung.abweichungen.map((a) => [a.satz_bp, a.plattform_brutto_cent, a.nutzer_brutto_cent]), [[0, 5000, null]]);
});

test('H1: echte Abweichung (19 % anders, 0-%-Teil anders als die Plattform) mit Brutto im Vermerk', async () => {
  const { fs, klaeren } = await welt([POS19, { ...POS0, brutto_cent: 4900, netto_cent: 4900 }, { satz_bp: 700, brutto_cent: 100, netto_cent: 93, ust_cent: 7 }]);
  const r = await klaeren(ANG(), { ...BEST, abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const t = fs.lies(P('b1')).buchungstext;
  assert.match(t, /abweichend von den Angaben der Plattform \(0 %: Brutto laut Plattform 49,00 €, dein Wert 0,00 €; 7 %: Brutto laut Plattform 1,00 €, dein Wert 0,00 €\)/, t);
});

test('H1: Nutzerwert ohne Plattformsatz: „keine Angabe“; reine 19-%-Abweichung nennt beide Brutto', async () => {
  const { fs, klaeren } = await welt([{ satz_bp: 700, brutto_cent: 7380, netto_cent: 6897, ust_cent: 483 }]);
  const r = await klaeren({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 7380, ust_cent: 1178 }] }, { abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const t = fs.lies(P('b1')).buchungstext;
  assert.match(t, /abweichend von den Angaben der Plattform \(19 %: Brutto laut Plattform keine Angabe, dein Wert 73,80 €; 7 %: Brutto laut Plattform 73,80 €, dein Wert 0,00 €\)/, t);
});
