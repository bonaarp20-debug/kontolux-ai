// Phase 2, Global-e (CR-global-e-zweitpruefung.md, Variante K, Jona 04.12.): Schalter global_e (fehlt = aus). Erkennung bei JEDER Shopify-Bestellung (Euro und Fremdwährung, Inland
// und Ausland) über istManagedMarkets; nichts automatisch buchen: Beleg bleibt offen mit eigenem Hinweis (Global-e ist dann dein Käufer). Ausweg (Aktion global_e_entscheiden):
// „Kein Global-e“ (normaler Weg wie ohne Erkennung) oder „Ja, Global-e“ (vorsichtig: 19 % bzw. 7 % der Ware in Deutschland, Kleinunternehmer ohne USt, Betrag = was Global-e zahlt,
// änderbar). Rücknahme über beleg_klaerung_zuruecknehmen. Ohne Schalter byte-gleich. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { regelGlobalEEntscheiden, regelBelegKlaerungZuruecknehmen } from '../regel/beleg-klaeren.js';
import { zuruecksetzen, config, post, S, shopifySigniert, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const SH = 'shopify_secret_test';
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const bestellung = (id, extra = {}) => ({ id, name: `#${id}`, total_price: '50.00', currency: 'EUR', presentment_currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }],
  payment_gateway_names: ['Global-e'], shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' }, ...extra });
function bereit(features) {
  zuruecksetzen(); plattformCacheLeeren();
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  config('shopify', { webhook_secret: S(SH) }, '19');
}
async function shopify(obj) {
  const o = shopifySigniert('orders/paid', obj, SH);
  const r = await post('shopify', o.body, o.headers);
  assert.equal(r.status, 200, r.text);
  const l = [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.quelle?.stringValue === 'shopify_webhook').map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
  assert.equal(l.length, 1);
  return l[0];
}

test('Global-e Rückfall: ohne Schalter global_e bleibt eine Global-e-Bestellung wie heute (kein Feld, kein Hinweis)', async () => {
  bereit(['plattform']);
  const mit = (await shopify(bestellung(8001))).d;
  bereit(['plattform']);
  const ohne = (await shopify(bestellung(8001, { payment_gateway_names: ['shopify_payments'] }))).d;
  assert.equal(mit.global_e, undefined);
  for (const k of ['betrag', 'mwst_satz', 'ust_unklar', 'buchungstext', 'kategorie']) assert.deepEqual(mit[k], ohne[k], k);
});

test('Global-e Erkennung mit Schalter: Euro und Inland, Euro und Auslandskunde, Fremdwährung: Feld global_e verdacht, Beleg offen, eigener Hinweis (Global-e ist Käufer), kein „Managed Markets“', async () => {
  for (const extra of [{}, { shipping_address: { country_code: 'US' }, billing_address: { country_code: 'US' } }, { currency: 'USD', presentment_currency: 'USD' }]) {
    bereit(['plattform', 'global_e']);
    const d = (await shopify(bestellung(8002, extra))).d;
    const fremd = extra.currency === 'USD'; // CU M-1: kein Shop-Betrag in Fremdwährung (wäre USD als Euro)
    assert.deepEqual([d.global_e && d.global_e.status, d.global_e && d.global_e.betrag_shop_cent, d.global_e && d.global_e.fremdwaehrung], ['verdacht', fremd ? undefined : 5000, fremd ? true : undefined], JSON.stringify(extra));
    assert.equal(d.ust_unklar, true);
    assert.match(d.buchungstext, /vermutlich über Global-e/);
    assert.doesNotMatch(d.buchungstext, /Managed Markets/i);
  }
  bereit(['plattform', 'global_e']);
  assert.equal((await shopify(bestellung(8003, { payment_gateway_names: ['shopify_payments'] }))).d.global_e, undefined, 'ohne Global-e keine Marke');
});

// Aktion gegen einen In-Memory-Firestore
const UID = 'nutzerGlobalE00000000001';
const P = (id) => `users/${UID}/dokumente/${id}`;
const PROFIL2 = (status = 'regel') => ({ version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status, grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] });
const HINWEIS = 'Diese Bestellung lief vermutlich über Global-e. Dann ist Global-e dein Käufer, nicht der Endkunde. Bitte bestätige „Kein Global-e“ oder „Ja, Global-e“.';
const BELEG = (satz = '19') => ({ typ: 'rechnung_ausgehend', betrag: 50, betrag_netto: 42.02, mwst_satz: satz, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'shopify_webhook', plattform_ref: 'shopify:8002', rechnungsnr: '#8002',
  buchungstext: `Shopify-Bestellung #8002 · ${HINWEIS}`, ust_unklar: true, global_e: { status: 'verdacht', quelle: 'shopify', betrag_shop_cent: 5000 }, createdAt: '2026-10-15T10:00:00.000Z' });
let n = 0;
function welt({ features = { global_e: 'an' }, status = 'regel', beleg = BELEG() } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL2(status));
  fs.setze(P('b1'), beleg);
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (extra) => { const r = await regelGlobalEEntscheiden({ userId: UID, aktion: 'global_e_entscheiden', anfrage_id: (extra && extra.anfrage_id) || `ge-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id: `gz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, rufe, zurueck };
}

test('Global-e „Kein Global-e“: normaler Weg wie ohne Erkennung (Hinweis und offen-Marke weg, global_e nein); ohne Schalter 503', async () => {
  const w = welt();
  const r = await w.rufe({ entscheidung: 'kein' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.global_e.status, d.ust_unklar, d.buchungstext, d.mwst_satz, d.betrag], ['nein', undefined, 'Shopify-Bestellung #8002', '19', 50]);
  assert.equal((await welt({ features: {} }).rufe({ entscheidung: 'kein' })).status, 503);
});

test('Global-e „Ja“: vorsichtig 19 % in Deutschland auf den Betrag, den Global-e zahlt (geändert 45,00); 7 % bei Ware zu 7 %; Kleinunternehmer ohne USt; Wächter gültig; Rücknahme stellt her', async () => {
  let w = welt();
  let r = await w.rufe({ entscheidung: 'ja', betrag_cent: 4500 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  let d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.betrag, d.global_e.status, d.ust_unklar, d.global_e.betrag_shop_cent], ['A_INLAND_19', 45, 'ja', undefined, 5000]);
  assert.equal(K.driftStatus({ ...d, id: 'b1' }), 'ok');
  assert.doesNotMatch(d.buchungstext, /vermutlich über Global-e/);
  assert.equal((await w.zurueck()).status, 200);
  d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer, d.betrag, d.global_e.status, d.ust_unklar, d.buchungstext], [undefined, 50, 'verdacht', true, BELEG().buchungstext]);
  w = welt({ beleg: BELEG('7') });
  assert.equal((await w.rufe({ entscheidung: 'ja' })).status, 200);
  assert.deepEqual([w.fs.lies(P('b1')).steuer.steuerfall, w.fs.lies(P('b1')).betrag], ['A_INLAND_7', 50]);
  w = welt({ status: 'ku' });
  assert.equal((await w.rufe({ entscheidung: 'ja' })).status, 200);
  assert.equal(w.fs.lies(P('b1')).steuer.steuerfall, 'A_KU');
});

test('Global-e: nur an Belegen mit Marke verdacht (sonst 409 kein_global_e_verdacht); ungültige Eingaben 400', async () => {
  const w = welt({ beleg: { ...BELEG(), global_e: undefined } });
  assert.equal((await w.rufe({ entscheidung: 'ja' })).json.grund, 'kein_global_e_verdacht');
  for (const x of [{ entscheidung: 'vielleicht' }, { entscheidung: 'ja', betrag_cent: 0 }, { entscheidung: 'kein', betrag_cent: 100 }, { entscheidung: 'ja', x: 1 }]) assert.equal((await w.rufe(x)).status, 400, JSON.stringify(x));
});

const FREMD_TEXT = 'Fremdwährung: 50,00 USD, nicht in Euro umgerechnet, bitte prüfen. · Einnahme in USD: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.';
const BELEG_USD = () => ({ ...BELEG(), mwst_satz: 'keine', buchungstext: `Shopify-Bestellung #8002 · ${FREMD_TEXT} · ${HINWEIS}`, global_e: { status: 'verdacht', quelle: 'shopify', fremdwaehrung: true } });

test('CU M-1: Global-e in Fremdwährung: „Ja“ nur mit Euro-Betrag vom Nutzer (sonst 409 fremdwaehrung_betrag_noetig), Fremdwährungshinweis danach weg; „Kein“ lässt ust_unklar stehen', async () => {
  let w = welt({ beleg: BELEG_USD() });
  assert.deepEqual([(await w.rufe({ entscheidung: 'ja' })).json.grund, w.fs.lies(P('b1')).steuer], ['fremdwaehrung_betrag_noetig', undefined]);
  const r = await w.rufe({ entscheidung: 'ja', betrag_cent: 4300 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.steuer.steuerfall, d.betrag], ['A_INLAND_19', 43]);
  assert.doesNotMatch(d.buchungstext, /nicht in Euro umgerechnet/);
  // auch ohne Marke fremdwaehrung: Text oder Feld fremd genügen
  w = welt({ beleg: { ...BELEG_USD(), global_e: { status: 'verdacht', quelle: 'shopify', betrag_shop_cent: 5000 } } });
  assert.equal((await w.rufe({ entscheidung: 'ja' })).json.grund, 'fremdwaehrung_betrag_noetig');
  w = welt({ beleg: BELEG_USD() });
  assert.equal((await w.rufe({ entscheidung: 'kein' })).status, 200);
  assert.deepEqual([w.fs.lies(P('b1')).ust_unklar, w.fs.lies(P('b1')).global_e.status], [true, 'nein']);
  assert.match(w.fs.lies(P('b1')).buchungstext, /nicht in Euro umgerechnet/);
});

test('CU H-1/H-2: nach „Kein“ (Fehlklick) geht „Ja“ noch; gleiche anfrage_id ein zweites Mal ergibt 200 bereits_entschieden ohne Schreiben', async () => {
  const w = welt();
  assert.equal((await w.rufe({ entscheidung: 'kein', anfrage_id: 'ge-wdh-000001' })).status, 200);
  const nachher = JSON.stringify(w.fs.lies(P('b1')));
  const r2 = await w.rufe({ entscheidung: 'kein', anfrage_id: 'ge-wdh-000001' });
  assert.deepEqual([r2.status, r2.json.code], [200, 'bereits_entschieden']);
  assert.equal(JSON.stringify(w.fs.lies(P('b1'))), nachher);
  const r3 = await w.rufe({ entscheidung: 'ja' });
  assert.equal(r3.status, 200, JSON.stringify(r3.json));
  assert.deepEqual([w.fs.lies(P('b1')).steuer.steuerfall, w.fs.lies(P('b1')).global_e.status], ['A_INLAND_19', 'ja']);
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).global_e.status, 'nein');
});

test('CU H-4: Global-e „Ja“ bucht auf das Rechnungsdatum, wenn bezahlt_am fehlt: liegt dieser Monat in einem alten festgeschriebenen Monatsabschluss, wird nichts geschrieben', async () => {
  const b = { ...BELEG(), bezahlt: false, bezahlt_am: undefined, rechnungsnr: '#8002' };
  delete b.bezahlt_am;
  const w = welt({ beleg: b });
  w.fs.setze(`users/${UID}/monatsabschluesse/Oktober-2026`, { festgeschrieben: true });
  const r = await w.rufe({ entscheidung: 'ja' });
  assert.notEqual(r.status, 200, JSON.stringify(r.json));
});
