// Phase 2, Paket W9 (K7 Worker; CK L2 4.1–4.4, Kern -30 K1.4): beleg_klaeren mit „Ware ins Ausland“ (ig. Lieferung Kz 41, Ausfuhr Kz 43), Schalter ausland_ware (fehlt = aus).
// Pflichtbestätigungen: Nachweis (Gelangens- bzw. Ausfuhrnachweis) und bei ig. Lieferung die Zusammenfassende Meldung; Pflichtangaben prüft der Kern (auslandWareFehlt). Nur Regelbesteuerung.
// Global-e: Beleg mit Marke verdacht ist so klärbar (schließt den Handweg „dann änderst du den Beleg“). DATEV: Konten 41/43 nicht geraten, Warnung mit Weg. Chat: Warenrechnung statt Abbruch.
// Echter Kern -30, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, regelGlobalEEntscheiden, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerAuslandWare0000001';
const PROFIL = (status = 'regel') => ({ version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status, grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] });
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung an eine Firma im Ausland, offen (Satz offen)
const BELEG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 100, betrag_netto: 100, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:7001',
  rechnungsnr: '#7001', buchungstext: 'Shopify-Bestellung #7001', createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const GE_HINWEIS = 'Diese Bestellung lief vermutlich über Global-e. Dann ist Global-e dein Käufer, nicht der Endkunde. Bitte bestätige „Kein Global-e“ oder „Ja, Global-e“.';
const GE_BELEG = () => BELEG({ mwst_satz: '19', betrag_netto: 84.03, ust_unklar: true, buchungstext: `Shopify-Bestellung #7001 · ${GE_HINWEIS}`, global_e: { status: 'verdacht', quelle: 'shopify', betrag_shop_cent: 10000 } });
const IG = (extra = {}) => ({ rechnungsdatum: '2026-10-26', ausland_ware: { art: 'ig_lieferung', land: 'FR', kunde_ust_id: 'FR12345678901', eigene_ust_id: 'DE123456789', ...extra } });
const AUS = (extra = {}) => ({ rechnungsdatum: '2026-10-26', ausland_ware: { art: 'ausfuhr', land: 'CH', ...extra } });
const BEST_IG = { nachweis_bestaetigt: true, zm_bestaetigt: true };
const BEST_AUS = { nachweis_bestaetigt: true };
let n = 0;
function welt({ features = { klaerungsdialog: 'an', ausland_ware: 'an' }, status = 'regel', beleg = BELEG(), fest = [] } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL(status));
  fs.setze(P('b1'), beleg);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `aw-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `az-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const ge = async (extra) => { const r = await regelGlobalEEntscheiden({ userId: UID, aktion: 'global_e_entscheiden', anfrage_id: `ag-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck, ge };
}
const wirk = (fs, status = 'regel') => K.alleWirkungen([K.belegFuerKern({ ...fs.lies(P('b1')), id: 'b1' }, PROFIL(status)).beleg], PROFIL(status), {});
const ust = (ws) => ws.filter((w) => w.welt === 'ust').map((w) => [w.kz, w.status]);

test('W9 Rückfall: ohne Schalter ausland_ware wie heute (ausland_ware: 400 ANGABEN_UNGUELTIG, Bestätigungsfeld: 400 SCHLUESSEL_UNBEKANNT)', async () => {
  const w = welt({ features: { klaerungsdialog: 'an' } });
  assert.deepEqual([(await w.klaeren(IG())).json.fehler[0].code, (await w.klaeren(IG(), BEST_IG)).json.fehler[0].code], ['ANGABEN_UNGUELTIG', 'SCHLUESSEL_UNBEKANNT']);
  assert.deepEqual(w.fs.lies(P('b1')), BELEG());
});

test('W9 ig. Lieferung: Pflichtbestätigungen (Nachweis, ZM) und Pflichtangaben des Kerns; ohne sie nichts geschrieben; Vorschau nennt die Pflichten', async () => {
  const w = welt();
  assert.equal((await w.klaeren(IG())).json.grund, 'nachweis_bestaetigung_fehlt');
  assert.equal((await w.klaeren(IG(), { nachweis_bestaetigt: true })).json.grund, 'zm_bestaetigung_fehlt');
  assert.equal((await w.klaeren(IG(), { zm_bestaetigt: true })).json.grund, 'nachweis_bestaetigung_fehlt');
  assert.equal((await w.klaeren(IG({ kunde_ust_id: undefined }), BEST_IG)).json.grund, 'ausland_ware_ust_id_fehlt');
  assert.equal((await w.klaeren(IG({ kunde_ust_id: 'DE999999999' }), BEST_IG)).json.grund, 'ausland_ware_ust_id_deutsch');
  assert.equal((await w.klaeren(IG({ eigene_ust_id: undefined }), BEST_IG)).json.grund, 'ausland_ware_eigene_ust_id_fehlt');
  assert.equal((await w.klaeren(IG({ land: 'CH' }), BEST_IG)).json.grund, 'ausland_ware_land_nicht_eu');
  assert.equal((await w.klaeren(IG({ land: 'DE' }), BEST_IG)).json.grund, 'ausland_ware_land_nicht_eu');
  const v = await w.klaeren(IG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.deepEqual([v.json.vorschau.steuerfall, v.json.vorschau.ausland_ware.kz, v.json.vorschau.ausland_ware.bestaetigungen_noetig], ['A_IG_LIEFERUNG', 41, ['nachweis_bestaetigt', 'zm_bestaetigt']]);
  assert.deepEqual(w.fs.lies(P('b1')), BELEG());
});

test('W9 ig. Lieferung gebucht: Kz 41 berechnet, Bestätigung und eigene USt-IdNr. am Dokument, USt-IdNr. des Kunden im Steuerteil, Wächter ok; Rücknahme stellt her', async () => {
  const w = welt();
  const r = await w.klaeren(IG(), BEST_IG);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.bestaetigung.gelangensnachweis, d.bestaetigung.datum, d.eigene_ust_id, d.steuer.gegenpartei.land, d.steuer.gegenpartei.ust_id], ['A_IG_LIEFERUNG', true, '2026-11-30', 'DE123456789', 'FR', 'FR12345678901']);
  assert.equal(K.driftStatus({ ...d, id: 'b1' }), 'ok');
  assert.deepEqual(ust(wirk(w.fs)), [[41, 'berechnet']]);
  assert.match(d.buchungstext, /Lieferung in ein anderes EU-Land/);
  assert.equal((await w.zurueck()).status, 200);
  const z = w.fs.lies(P('b1'));
  assert.deepEqual([z.steuer, z.bestaetigung, z.eigene_ust_id, z.mwst_satz, z.buchungstext], [undefined, undefined, undefined, 'gemischt', 'Shopify-Bestellung #7001']);
});

test('W9 Ausfuhr: Nachweis Pflicht, Land außerhalb der EU; gebucht Kz 43', async () => {
  const w = welt();
  assert.equal((await w.klaeren(AUS())).json.grund, 'nachweis_bestaetigung_fehlt');
  assert.equal((await w.klaeren(AUS({ land: 'AT' }), BEST_AUS)).json.grund, 'ausland_ware_land_nicht_drittland');
  assert.equal((await w.klaeren(AUS({ kunde_ust_id: 'CHE123' }), BEST_AUS)).status, 200);
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.bestaetigung.ausfuhrnachweis, d.eigene_ust_id], ['A_AUSFUHR', true, undefined]);
  assert.deepEqual(ust(wirk(w.fs)), [[43, 'berechnet']]);
});

test('W9: Kleinunternehmer nie (status_kleinunternehmer); unbekannte Art 400; Fremdwährung bleibt beim eigenen Weg', async () => {
  assert.equal((await welt({ status: 'ku' }).klaeren(IG(), BEST_IG)).json.grund, 'status_kleinunternehmer');
  const w = welt();
  assert.equal((await w.klaeren({ rechnungsdatum: '2026-10-26', ausland_ware: { art: 'dreieck', land: 'FR' } }, BEST_IG)).status, 400);
  assert.equal((await w.klaeren(IG({ betrag_cent: 5000 }), BEST_IG)).json.grund, 'betrag_nur_bei_global_e');
  const f = welt({ beleg: BELEG({ fremd: { version: 1, waehrung: 'USD', betrag_cent: 10000, art: 'brutto', kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt' } }) });
  assert.equal((await f.klaeren(AUS(), BEST_AUS)).json.grund, 'fremdwaehrung_oder_unklar');
});

test('W9 Global-e: Beleg mit Marke verdacht als Ausfuhr an Global-e klärbar (Betrag, den Global-e zahlt), Marke ausland_ware; Rücknahme stellt verdacht her; „Ja“-Text nennt den Weg', async () => {
  const w = welt({ beleg: GE_BELEG() });
  // CU S-1: steuerfrei an Global-e nur mit eigener ausdrücklicher Bestätigung (Vertrag: Käufer Global-e, Versand/Nachweis, bei EU USt-IdNr. von Global-e), nie aus dem Nachweis allein
  assert.equal((await w.klaeren(AUS({ betrag_cent: 9000 }), BEST_AUS)).json.grund, 'global_e_bestaetigung_fehlt');
  const r = await w.klaeren(AUS({ betrag_cent: 9000 }), { ...BEST_AUS, global_e_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  let d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.betrag, d.global_e.status, d.ust_unklar], ['A_AUSFUHR', 90, 'ausland_ware', undefined]);
  assert.doesNotMatch(d.buchungstext, /vermutlich über Global-e/);
  assert.equal((await w.zurueck()).status, 200);
  d = w.fs.lies(P('b1'));
  assert.deepEqual([d.betrag, d.global_e.status, d.ust_unklar, d.buchungstext], [100, 'verdacht', true, GE_BELEG().buchungstext]);
  // „Ja, Global-e“: mit Schalter nennt der Text den Weg in Kontolux, ohne Schalter wie bisher
  const ja = welt({ beleg: GE_BELEG(), features: { global_e: 'an', ausland_ware: 'an' } });
  assert.equal((await ja.ge({ entscheidung: 'ja' })).status, 200);
  assert.match(ja.fs.lies(P('b1')).buchungstext, /Entscheidung zurücknehmen und den Beleg als „Ware ins Ausland“ klären/);
  assert.match(ja.fs.lies(P('b1')).buchungstext, /hängt von deinem Vertrag mit Global-e ab/); // CU S-1
  const alt = welt({ beleg: GE_BELEG(), features: { global_e: 'an' } });
  assert.equal((await alt.ge({ entscheidung: 'ja' })).status, 200);
  assert.match(alt.fs.lies(P('b1')).buchungstext, /dann änderst du den Beleg\./);
});

test('W9 Festschreibung: Zeitraum festgeschrieben → nichts geschrieben', async () => {
  const w = welt({ fest: ['ust-2026-Q4'] });
  const r = await w.klaeren(IG(), BEST_IG);
  assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'GESPERRT'], JSON.stringify(r.json));
  assert.deepEqual(w.fs.lies(P('b1')), BELEG());
});

test('CU H-5: eigene USt-IdNr. muss deutsch sein, Kunden-USt-IdNr. aus einem anderen EU-Land (Griechenland: EL, nicht GR); anderes EU-Land als das Ziel ist erlaubt', async () => {
  const w = welt();
  assert.equal((await w.klaeren(IG({ eigene_ust_id: 'AT123456789' }), BEST_IG)).json.grund, 'ausland_ware_eigene_ust_id_nicht_deutsch');
  assert.equal((await w.klaeren(IG({ kunde_ust_id: 'US12345678901' }), BEST_IG)).json.grund, 'ausland_ware_ust_id_land');
  assert.equal((await w.klaeren(IG({ land: 'GR', kunde_ust_id: 'GR123456789' }), BEST_IG)).json.grund, 'ausland_ware_ust_id_land');
  assert.equal((await w.klaeren(IG({ land: 'GR', kunde_ust_id: 'EL123456789' }), BEST_IG)).status, 200);
  assert.equal((await welt().klaeren(IG({ kunde_ust_id: 'NL123456789B01' }), BEST_IG)).status, 200, 'USt-IdNr. aus einem anderen EU-Land als dem Ziel');
});

test('Integration CS S-1/H-9: Format der USt-IdNr. prüft der Worker schon vor dem Kern, auch in der Vorschau (Grund wie der Kern-Hinweis)', async () => {
  const w = welt();
  for (const [x, grund] of [[{ kunde_ust_id: 'FRABC' }, 'ausland_ware_ust_id_ungueltig'], [{ kunde_ust_id: 'FR1234567890123' }, 'ausland_ware_ust_id_ungueltig'], [{ eigene_ust_id: 'DE12345' }, 'ausland_ware_eigene_ust_id_ungueltig']]) {
    const v = await w.klaeren(IG(x), { modus: 'vorschau', bestaetigt: undefined });
    assert.deepEqual([v.status, v.json.grund], [409, grund], JSON.stringify(x));
  }
});
test('Integration: Format-Muster der USt-IdNr. gleich dem Kern (wirkung.js UST_ID_EU)', async () => {
  const { readFileSync } = await import('node:fs');
  const re = (datei, name) => readFileSync(new URL(datei, import.meta.url), 'utf8').match(new RegExp(`const ${name} = (/.*?/);`))[1];
  assert.equal(re('../regel/beleg-klaeren.js', 'UST_ID_EU_FORMAT'), re('../steuerkern/wirkung.js', 'UST_ID_EU'));
});
