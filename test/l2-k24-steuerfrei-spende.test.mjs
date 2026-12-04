// PHASE2-L2 K2.4 (CK L5): Klärung einer Bestellung mit 0-%-Teil als steuerfreier Umsatz nach § 4 Nr. 8 bis 29 (Geschwister A_STEUERFREI_4_8_29, Kz 48, Nummer und Bestätigung
// am Dokument) oder als durchlaufende Spende (kein Beleg, Original gekürzt, nur mit beiden Bestätigungen nach UStAE 10.4 Abs. 2 S. 1). Schalter steuerfrei_spende zusätzlich zu
// k3_null_teil (fehlt = aus). Echter Kern, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { FEATURES_PHASE2 } from '../regel/gemeinsam.js';

const UID = 'nutzerSteuerfrei00000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const BELEG = () => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99003',
  rechnungsnr: '#4003', buchungstext: 'Shopify-Bestellung #4003 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z' });
const ANG = (art, extra = {}) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_teil: { art, brutto_cent: 5000, ...extra } });
const AN = { klaerungsdialog: 'an', k3_null_teil: 'an', steuerfrei_spende: 'an' };
let n = 0;
function welt(features = AN) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('b1'), BELEG());
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `sf-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `sz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck };
}
const kern = (fs, ids) => K.alleWirkungen(ids.map((id) => K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL).beleg), PROFIL, {});

test('K2.4 Schalter steuerfrei_spende in FEATURES_PHASE2; ohne Schalter: Art unzulässig bzw. Felder 400', async () => {
  assert.ok(FEATURES_PHASE2.includes('steuerfrei_spende'));
  const w = welt({ klaerungsdialog: 'an', k3_null_teil: 'an' });
  assert.equal((await w.klaeren(ANG('steuerfrei_4_8_29', { nummer: '14' }))).json.fehler[0].code, 'ANGABEN_UNGUELTIG'); // nummer-Feld unbekannt
  assert.equal((await w.klaeren(ANG('steuerfrei_4_8_29'))).json.grund, 'null_art_unzulaessig');
  assert.equal((await w.klaeren(ANG('spende_durchlaufend'))).json.grund, 'null_art_unzulaessig');
  assert.equal((await w.klaeren(ANG('spende_durchlaufend'), { spende_name_betrag_bekannt: true })).json.fehler[0].code, 'SCHLUESSEL_UNBEKANNT');
});

test('K2.4 steuerfrei: Nummer fehlt/ungültig → steuerfrei_nummer_fehlt; ohne Bestätigung → steuerfrei_bestaetigung_fehlt; nichts geschrieben', async () => {
  const { klaeren, fs } = welt();
  assert.equal((await klaeren(ANG('steuerfrei_4_8_29'), { steuerfrei_bestaetigt: true })).json.grund, 'steuerfrei_nummer_fehlt');
  assert.equal((await klaeren(ANG('steuerfrei_4_8_29', { nummer: '30' }), { steuerfrei_bestaetigt: true })).json.grund, 'steuerfrei_nummer_fehlt');
  assert.equal((await klaeren(ANG('steuerfrei_4_8_29', { nummer: '14' }))).json.grund, 'steuerfrei_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('gutschein_mehrzweck', { nummer: '14' }), { mehrzweck_bestaetigt: true })).json.grund, 'null_art_unzulaessig');
  assert.equal(fs.lies(P('b1_n0')), null); assert.equal(fs.lies(P('b1')).steuer, undefined);
});

test('K2.4 steuerfrei: Erfolg, Geschwister A_STEUERFREI_4_8_29 mit Nummer und Bestätigung am Dokument, Kern Kz 48 = 50 €; Rücknahme stellt her', async () => {
  const w = welt();
  const v = await w.klaeren(ANG('steuerfrei_4_8_29', { nummer: '14A' }), { modus: 'vorschau', bestaetigt: undefined });
  assert.deepEqual([v.json.vorschau.null_teil.wirkung, v.json.vorschau.null_teil.nummer, v.json.vorschau.null_teil.bestaetigungen_noetig], ['kz_48', '14a', ['steuerfrei_bestaetigt']]);
  const r = await w.klaeren(ANG('steuerfrei_4_8_29', { nummer: '14A' }), { steuerfrei_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const g = w.fs.lies(P('b1_n0'));
  assert.deepEqual([g.steuer.steuerfall, g.steuerfrei_nummer, g.bestaetigung.steuerfrei_4_8_29, g.klaerung_gruppe.art], ['A_STEUERFREI_4_8_29', '14a', true, 'steuerfrei_4_8_29']);
  const ws = kern(w.fs, ['b1', 'b1_n0']);
  assert.deepEqual(ws.filter((x) => x.welt === 'ust' && x.kz === 48 && x.status === 'berechnet').map((x) => x.netto_cent), [5000]);
  assert.ok(!ws.some((x) => x.status === 'ausgeschlossen'));
  const z = await w.zurueck();
  assert.equal(z.status, 200, JSON.stringify(z.json));
  assert.equal(w.fs.lies(P('b1_n0')), null);
});

test('K2.4 Spende: ohne beide Bestätigungen spende_bestaetigung_fehlt (Prüfen); ganze Bestellung → spende_ganze_bestellung', async () => {
  const { klaeren, fs } = welt();
  assert.equal((await klaeren(ANG('spende_durchlaufend'))).json.grund, 'spende_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('spende_durchlaufend'), { spende_name_betrag_bekannt: true })).json.grund, 'spende_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('spende_durchlaufend'), { spende_kein_eigener_anspruch: true })).json.grund, 'spende_bestaetigung_fehlt');
  assert.equal((await klaeren({ rechnungsdatum: '2026-10-26', positionen: [], null_teil: { art: 'spende_durchlaufend', brutto_cent: 7380 } }, { spende_name_betrag_bekannt: true, spende_kein_eigener_anspruch: true })).json.grund, 'spende_ganze_bestellung');
  assert.equal(fs.lies(P('b1')).steuer, undefined);
});

test('K2.4 Spende mit beiden Bestätigungen: kein Geschwister, Original 23,80 € A_INLAND_19, Spende am Dokument, zählt nicht; Rücknahme stellt 73,80 € her', async () => {
  const w = welt();
  const r = await w.klaeren(ANG('spende_durchlaufend'), { spende_name_betrag_bekannt: true, spende_kein_eigener_anspruch: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.fs.lies(P('b1_n0')), null);
  const o = w.fs.lies(P('b1'));
  assert.deepEqual([o.betrag, o.steuer.steuerfall, o.spende_durchlaufend.brutto_cent, o.spende_durchlaufend.gesamt_cent, o.klaerung_gruppe], [23.8, 'A_INLAND_19', 5000, 7380, undefined]);
  assert.match(o.buchungstext, /durchlaufende Spende/);
  assert.equal(K.driftStatus({ ...o, id: 'b1' }), 'ok');
  const ws = kern(w.fs, ['b1']);
  assert.deepEqual(ws.filter((x) => x.welt === 'euer').map((x) => x.betrag_cent).reduce((a, b) => a + b, 0), 2380);
  const z = await w.zurueck();
  assert.equal(z.status, 200, JSON.stringify(z.json));
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.betrag, d.spende_durchlaufend, d.steuer], [73.8, undefined, undefined]);
});
