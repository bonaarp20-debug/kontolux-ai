// Phase 2, Paket W7 (K3-E Worker; BP-k3 3.10, Kern K2.1 Kanal gutschein_einloesung): Bestellung, die der Kunde teils mit einem schon als Mehrzweck-Verkauf gebuchten Gutschein
// bezahlt hat. Der Nutzer gibt den Betrag im Klärungsdialog an (angaben.einloesung_cent, nie geraten, Schalter k3_null_teil). Die Zahlung wird geteilt: Rest mit dem Plattform-Kanal,
// der Gutschein-Teil mit Kanal gutschein_einloesung: Umsatzsteuer auf die ganze Bestellung, EÜR-Zufluss nur der Rest (§ 3 Abs. 15 UStG, Q:ustg-3-abs-13-15.md; § 11 Abs. 1 EStG,
// Q:estg-11.md). Ohne Schalter wie bisher. Echter Kern, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerEinloesung00000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const BELEG = () => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99003',
  rechnungsnr: '#4003', buchungstext: 'Shopify-Bestellung #4003 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z' });
const ANG = (einl) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 7380 }], ...(einl === undefined ? {} : { einloesung_cent: einl }) });
let n = 0;
// Integration (Kern-Wunsch CS S-7): ein schon gebuchter Mehrzweck-Gutschein-Verkauf über 100,00 € (Einlösungen höchstens verkaufte Gutscheine)
const VERKAUF = () => ({ typ: 'rechnung_ausgehend', betrag: 100, betrag_netto: 100, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-09-01', schema_version: 2, steuer: { steuerfall: 'A_GUTSCHEIN_MEHRZWECK' } });
function welt(features = { klaerungsdialog: 'an', k3_null_teil: 'an' }, verkauf = true) {
  const fs = fakeFirestore();
  if (verkauf) fs.setze(P('g1'), VERKAUF());
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('b1'), BELEG());
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `ge-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `gz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck };
}
const summe = (ws, welt, kzs, feld) => ws.filter((w) => w.welt === welt && kzs.includes(w.kz) && w.status === 'berechnet').reduce((a, w) => a + w[feld], 0);

test('W7 Rückfall: ohne Schalter ist einloesung_cent unbekannt (400 ANGABEN_UNGUELTIG); Klärung ohne Einlösung unverändert (eine Zahlung)', async () => {
  const w = welt({ klaerungsdialog: 'an' });
  assert.deepEqual([(await w.klaeren(ANG(5000))).status, (await w.klaeren(ANG(5000))).json.fehler[0].code], [400, 'ANGABEN_UNGUELTIG']);
  assert.equal((await w.klaeren(ANG())).status, 200);
  assert.equal(w.fs.lies(P('b1')).steuer.zahlungen.length, 1);
});

test('W7: 50,00 mit schon gebuchtem Gutschein bezahlt: zwei Zahlungen (23,80 Plattform, 50,00 gutschein_einloesung); USt auf 73,80, EÜR-Zufluss nur 23,80; Wächter gültig; Rücknahme stellt her', async () => {
  const w = welt();
  const r = await w.klaeren(ANG(5000));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = w.fs.lies(P('b1'));
  assert.deepEqual(d.steuer.zahlungen.map((z) => [z.betrag_cent, z.kanal === 'gutschein_einloesung']).sort((a, b) => a[0] - b[0]), [[2380, false], [5000, true]]);
  assert.match(d.buchungstext, /50,00 € mit einem schon gebuchten Gutschein bezahlt/);
  assert.equal(K.driftStatus({ ...d, id: 'b1' }), 'ok');
  const ws = K.alleWirkungen([K.belegFuerKern({ ...d, id: 'b1' }, PROFIL).beleg], PROFIL, {});
  assert.equal(summe(ws, 'ust', [81], 'netto_cent'), 6202, 'Umsatzsteuer auf die ganze Bestellung');
  assert.equal(summe(ws, 'euer', [112, 140], 'betrag_cent'), 2380, 'EÜR nur der bar bezahlte Rest (der Gutschein war schon Einnahme)');
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).steuer, undefined);
});

test('W7: Einlösung über dem Betrag → einloesung_zu_hoch; nur null_teil mit Einlösung → einloesung_unzulaessig; ganze Bestellung mit Gutschein bezahlt → nur Einlösungs-Zahlung', async () => {
  let w = welt();
  assert.equal((await w.klaeren(ANG(7381))).json.grund, 'einloesung_zu_hoch');
  assert.equal((await w.klaeren({ rechnungsdatum: '2026-10-26', positionen: [], null_teil: { art: 'gutschein_mehrzweck', brutto_cent: 7380 }, einloesung_cent: 100 }, { mehrzweck_bestaetigt: true })).json.grund, 'einloesung_unzulaessig');
  w = welt();
  assert.equal((await w.klaeren(ANG(7380))).status, 200);
  assert.deepEqual(w.fs.lies(P('b1')).steuer.zahlungen.map((z) => [z.betrag_cent, z.kanal]), [[7380, 'gutschein_einloesung']]);
});

test('W7 drift.js: ein schon umgestellter Beleg (herkunft migration) mit Einlösung bleibt für den Drift-Wächter gültig (Zahlungstage-Fingerabdruck gilt nur für Legacy-Wege)', async () => {
  const w = welt();
  const plan = K.migrationsPlan([{ ...BELEG(), id: 'b1' }], PROFIL, { kern_version: K.KERN_VERSION });
  const e = plan.plan.eintraege[0];
  assert.equal(e.aktion, 'schreiben');
  w.fs.setze(P('b1'), { ...BELEG(), ...e.schreibe });
  assert.equal(w.fs.lies(P('b1')).steuer.herkunft.weg, 'migration');
  const r = await w.klaeren(ANG(5000));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = w.fs.lies(P('b1'));
  assert.equal(K.driftStatus({ ...d, id: 'b1' }), 'ok', 'Wächter gültig');
  assert.equal(d.steuer.herkunft.weg, 'klaerungsdialog');
});

test('Integration CS S-7: Einlösungen höchstens verkaufte Gutscheine: ohne gebuchten Verkauf 409 einloesung_ueber_verkauf (mit Beträgen), mit Bestätigung (außerhalb verkauft) gespeichert; Markierung am Beleg, Rücknahme entfernt sie', async () => {
  const w = welt(undefined, false);
  const r = await w.klaeren(ANG(5000));
  assert.deepEqual([r.status, r.json.grund, r.json.verkauft_cent, r.json.eingeloest_cent], [409, 'einloesung_ueber_verkauf', 0, 0]);
  assert.equal(w.fs.lies(P('b1')).steuer, undefined);
  const ok = await w.klaeren(ANG(5000), { einloesung_ueber_verkauf_bestaetigt: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(w.fs.lies(P('b1')).gutschein_einloesung, true);
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).gutschein_einloesung, undefined);
  const w2 = welt();
  assert.equal((await w2.klaeren(ANG(5000))).status, 200, 'Verkauf 100,00 deckt 50,00');
});
