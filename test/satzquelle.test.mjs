// F0 Fundament "Steuersatz je Buchung" (regel/satzquelle.js): reine Entscheidung je Plattformbeleg, noch ohne Einbau in worker.js.
// Plan: docs/roadmap-endspurt/03-reparaturen-steuersaetze.md Teil 1; Schnittstelle: docs/roadmap-endspurt/06-satzquelle-schnittstelle.md (App-Repo).
// Die Plattformdaten entstehen wie im Worker über plattformAuswerten (regel/plattform.js), damit die Tests die echte Positionsliste sehen. Keine Netzzugriffe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as SQ from '../regel/satzquelle.js';
import * as MB from '../regel/mischsatz-b.js';
import { plattformAuswerten } from '../regel/plattform.js';
import * as Steuerkern from '../steuerkern/index.js';

const TAG = '2026-10-26';
const DE = { shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' } };
const zeile = (id, sku, titel, preis, steuer, rate, extra = {}) => ({ id, sku, title: titel, price: preis, quantity: 1, tax_lines: steuer === null ? [] : [{ title: 'MwSt', price: steuer, rate }], ...extra });
const shopify = (extra = {}) => ({
  id: 5001, name: '#5001', currency: 'EUR', processed_at: '2026-10-26T10:15:00+02:00', ...DE, taxes_included: true, payment_gateway_names: ['shopify_payments'], shipping_lines: [], ...extra,
});
// 19 %: T-Shirt 23,80
const shop19 = (extra = {}) => shopify({ total_price: '23.80', total_tax: '3.80', line_items: [zeile(2, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)], tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }], ...extra });
// 7 %: Buch 10,70
const shop7 = (extra = {}) => shopify({ total_price: '10.70', total_tax: '0.70', line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.70', 0.07)], tax_lines: [{ title: 'MwSt', price: '0.70', rate: 0.07 }], ...extra });
// gemischt: Buch 10,70 (7 %) + T-Shirt 23,80 (19 %) = 34,50, Steuer 4,50
const shopMisch = (extra = {}) => shopify({
  total_price: '34.50', total_tax: '4.50',
  line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.70', 0.07), zeile(2, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)],
  tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }, { title: 'MwSt', price: '0.70', rate: 0.07 }], ...extra,
});
// wie worker.js handleShopifyWebhook: waehrungKunde aus presentment_currency
const datenShop = (payload, tag = TAG) => plattformAuswerten('shopify', payload, { ref: 'shopify:5001', waehrung: payload.currency || 'EUR', waehrungKunde: payload.presentment_currency || null, leistungDatum: tag, leistungHerkunft: 'bestelldatum' }).daten;
const cent = (s) => Math.round(Number(s) * 100);
const shopEnt = (payload, e = {}) => SQ.satzEntscheiden({ daten: datenShop(payload), bruttoCent: cent(payload.total_price), mwstSetting: '19', kuStatus: false, tag: TAG,
  zeilenJeSatz: MB.shopifyZeilenJeSatz(payload), ...e });

const mollieZeile = (rate, brutto, ust, type = 'physical') => ({ type, description: 'x', quantity: 1, vatRate: rate, totalAmount: { currency: 'EUR', value: brutto }, vatAmount: { currency: 'EUR', value: ust } });
const mollie = (lines, betrag, extra = {}) => ({ id: 'tr_1', amount: { currency: 'EUR', value: betrag }, countryCode: 'DE', billingAddress: { country: 'DE' }, ...(lines ? { lines } : {}), ...extra });
const datenMollie = (p) => plattformAuswerten('mollie', p, { ref: 'mollie:tr_1', waehrung: 'EUR', leistungDatum: TAG }).daten;
const mollieEnt = (p, e = {}) => SQ.satzEntscheiden({ daten: datenMollie(p), bruttoCent: cent(p.amount.value), mwstSetting: '19', kuStatus: false, tag: TAG, zeilenJeSatz: SQ.mollieZeilenJeSatz(p), ...e });

// Saetze C (08.12.2026): mit Schalter satz_plattform liest der Adapter tax_total so, dass 0,00 nicht mit "fehlt" verwechselt wird (satzPlattform: true wie im Worker)
const paypalDaten = (taxTotal) => plattformAuswerten('paypal', {}, { ref: 'paypal:1', waehrung: 'EUR', leistungDatum: TAG, satzPlattform: true,
  extra: taxTotal === undefined ? {} : { order: { purchase_units: [{ amount: { value: '23.80', breakdown: taxTotal === null ? {} : { tax_total: { value: taxTotal } } }, shipping: { address: { country_code: 'DE' } } }] } } }).daten;

// ── Bausteine ───────────────────────────────────────────────────────────────────────────────────
test('Satzliste nach Datum: dieselbe Funktion für mischsatz-b und satzquelle; tagPruefen verlangt 19/7', () => {
  assert.equal(MB.saetzeAm, SQ.saetzeAm, 'Weiterreichung, keine zweite Fassung');
  assert.deepEqual(SQ.saetzeAm('2026-10-26'), [1900, 700]);
  assert.deepEqual(SQ.saetzeAm('2020-08-01'), [1600, 500]);
  assert.equal(SQ.saetzeAm('2006-12-31'), null);
  assert.equal(SQ.tagPruefen('2026-10-26'), null);
  assert.equal(SQ.tagPruefen('2020-08-01'), 'satzliste_datum');
  assert.equal(SQ.tagPruefen('2006-05-01'), 'satzliste_datum');
  for (const t of [undefined, null, '', '26.10.2026', '2026-02-30', 20261026]) assert.equal(SQ.tagPruefen(t), 'datum_fehlt', String(t));
});

test('positionenPruefen: Summe auf den Cent, Nullzeilen zählen nicht, negativ, 0 %, fremde Sätze', () => {
  const p = (satz_bp, brutto_cent, ust_cent) => ({ satz_bp, brutto_cent, netto_cent: brutto_cent - ust_cent, ust_cent });
  assert.equal(SQ.positionenPruefen([p(1900, 2380, 380), p(0, 0, 0)], 2380).ok, true);
  assert.equal(SQ.positionenPruefen([p(1900, 2380, 380)], 2381).grund, 'summe', '1 Cent daneben ist daneben');
  assert.equal(SQ.positionenPruefen([p(1900, 2380, 380)], null).grund, 'summe');
  assert.equal(SQ.positionenPruefen([], 0).grund, 'summe');
  assert.equal(SQ.positionenPruefen('kaputt', 100).grund, 'summe');
  assert.equal(SQ.positionenPruefen([{ satz_bp: 1900, brutto_cent: 2380, netto_cent: 2100, ust_cent: 380 }], 2380).grund, 'summe', 'Netto + Steuer ungleich Brutto');
  assert.equal(SQ.positionenPruefen([p(1900, 2380, 380), p(700, -100, -7)], 2280).grund, 'negativ');
  assert.equal(SQ.positionenPruefen([p(1900, 2380, 380), p(0, 500, 0)], 2880).grund, 'null_prozent');
  assert.equal(SQ.positionenPruefen([p(2000, 1200, 200)], 1200).grund, 'saetze', '20 % (AT) ist kein deutscher Satz');
  assert.equal(SQ.positionenPruefen([p(2600, 1260, 260)], 1260).grund, 'saetze', 'zwei addierte Steuerzeilen');
  assert.equal(SQ.positionenPruefen([{ satz_bp: 1900, brutto_cent: 23.8, netto_cent: 20, ust_cent: 3.8 }], 23.8).grund, 'summe', 'nur ganze Cent');
});

test('rundungPruefen: Toleranz ceil(n/2) Cent je Satzgruppe, mindestens 1', () => {
  const pos = [{ satz_bp: 1900, brutto_cent: 597, netto_cent: 500, ust_cent: 97 }]; // Kern: 95, Unterschied 2 Cent
  assert.equal(Steuerkern.ustAusBrutto(597, 1900), 95);
  assert.equal(SQ.rundungPruefen(pos), 'rundung', 'ohne Zeilenangabe gilt 1 Cent');
  assert.equal(SQ.rundungPruefen(pos, { 1900: 3 }), null, 'drei Zeilen: 2 Cent erlaubt');
  assert.equal(SQ.rundungPruefen(pos, { 1900: 2 }), 'rundung');
  assert.equal(SQ.rundungPruefen([{ satz_bp: 1900, brutto_cent: 2380, netto_cent: 2379, ust_cent: 1 }], { 1900: 1 }), 'rundung', '19 % mit 1 Cent Steuer');
  assert.equal(SQ.rundungPruefen([{ satz_bp: 700, brutto_cent: 1070, netto_cent: 1000, ust_cent: 70 }]), null);
});

test('Zeilen je Satz: Shopify (Bestellung und Versand) und Mollie (vatRate-Text, Betrag 0 zählt nicht)', () => {
  assert.deepEqual(MB.shopifyZeilenJeSatz(shopMisch({ shipping_lines: [{ price: '4.90', tax_lines: [{ price: '0.78', rate: 0.19 }] }] })), { 700: 1, 1900: 2 });
  assert.deepEqual(SQ.mollieZeilenJeSatz(mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('19.00', '11.90', '1.90'), mollieZeile('7.00', '10.70', '0.70'), mollieZeile('7.00', '0.00', '0.00')], '46.40')), { 1900: 2, 700: 1 });
  assert.deepEqual(SQ.mollieZeilenJeSatz({}), {});
});

// ── Shopify ─────────────────────────────────────────────────────────────────────────────────────
test('Shopify einfach 19 % mit Einstellung 19: Satz laut Plattform, Positionen und Beträge von Shopify', () => {
  const r = shopEnt(shop19());
  assert.equal(r.art, 'plattform');
  assert.equal(r.grund, 'einzelsatz');
  assert.equal(r.mwst_satz, '19');
  assert.deepEqual(r.saetze, [1900]);
  assert.deepEqual(r.positionen, [{ bez: 'Umsatz 19 % (laut Shopify)', satz_bp: 1900, brutto_cent: 2380, netto_cent: 2000, ust_cent: 380 }]);
  assert.equal(r.netto_cent, 2000); assert.equal(r.ust_cent, 380); assert.equal(r.brutto_cent, 2380);
  assert.equal(r.kern_positionen, false, 'ein Satz geht über das Altfeld mwst_satz wie heute');
  assert.deepEqual(r.satz_quelle, { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [1900] });
  assert.equal(SQ.satzQuelleText(r, 'shopify'), 'Satz laut Shopify: 19 %.');
});

test('Shopify einfach 7 %: Einstellung 19 -> offen satz_abweichend; Einstellung "Plattformsatz übernehmen" oder 7 -> 7 % laut Shopify; "offen" oder fehlend -> offen keine_einstellung (Schritt 2)', () => {
  const ab = shopEnt(shop7());
  assert.equal(ab.art, 'offen'); assert.equal(ab.grund, 'satz_abweichend'); assert.equal(ab.mwst_satz, 'keine'); assert.deepEqual(ab.saetze, [700]);
  assert.match(SQ.satzQuelleText(ab, 'shopify'), /^Steuersatz offen: Shopify meldet 7 %/);
  for (const s of ['plattform', '7']) {
    const r = shopEnt(shop7(), { mwstSetting: s });
    assert.equal(r.art, 'plattform', String(s)); assert.equal(r.mwst_satz, '7'); assert.equal(r.ust_cent, 70);
  }
  for (const s of ['offen', undefined, 'quatsch']) {
    const r = shopEnt(shop7(), { mwstSetting: s });
    assert.equal(r.art, 'offen', String(s)); assert.equal(r.grund, 'keine_einstellung'); assert.deepEqual(r.saetze, [700]);
  }
});

test('Shopify gemischt 19 + 7: Mischsatz nur mit Kern und Profil; Ergebnis gleich Variante B (Golden)', () => {
  const p = shopMisch();
  const ohne = shopEnt(p);
  assert.equal(ohne.art, 'offen'); assert.equal(ohne.grund, 'gemischt_ohne_kern'); assert.equal(ohne.mwst_satz, 'gemischt');
  assert.equal(SQ.satzQuelleText(ohne, 'shopify'), null, 'Variante A behält ihren Text (MISCHSATZ_HINWEIS)');
  const r = shopEnt(p, { mischsatzMoeglich: true });
  assert.equal(r.art, 'plattform'); assert.equal(r.grund, 'mischsatz'); assert.equal(r.mwst_satz, 'gemischt'); assert.equal(r.kern_positionen, true);
  assert.deepEqual(r.saetze, [1900, 700]);
  const b = MB.mischsatzBEntscheiden({ payload: p, daten: datenShop(p), bezahltAm: TAG });
  assert.equal(b.b, true);
  assert.deepEqual(r.positionen.map(({ brutto_cent, ...x }) => x), b.positionen, 'gleiche Positionen wie Variante B');
  assert.equal(r.ust_cent, b.ust_cent); assert.equal(r.netto_cent, b.netto_cent); assert.equal(r.brutto_cent, b.brutto_cent);
  assert.equal(shopEnt(p, { mischsatzMoeglich: true, mwstSetting: '7' }).art, 'plattform', 'bei Mischung wird die Einstellung nicht gefragt (wie Variante B)');
  assert.match(SQ.satzQuelleText(r, 'shopify'), /Sätze laut Shopify: 19 % und 7 %/);
});

test('Shopify gemischt: Adapter-Sperre (Zahlart, Versand mit einem Satz) lässt offen; Sperren gelten nicht für Einzelsatz', () => {
  const rechnung = shopMisch({ payment_gateway_names: ['manual'] });
  assert.equal(MB.shopifyAdapterSperre(rechnung), 'zahlart');
  const r = shopEnt(rechnung, { mischsatzMoeglich: true, adapterSperre: MB.shopifyAdapterSperre(rechnung) });
  assert.equal(r.art, 'offen'); assert.equal(r.grund, 'sperre_zahlart'); assert.equal(r.mwst_satz, 'gemischt');
  assert.equal(shopEnt(rechnung, { mischsatzMoeglich: true, adapterSperre: 'etwas_neues' }).grund, 'adapter_sperre', 'unbekannter Code wird nicht gespeichert');
  const versand = shopMisch({ total_price: '39.40', total_tax: '5.28', shipping_lines: [{ title: 'DHL', price: '4.90', tax_lines: [{ price: '0.78', rate: 0.19 }] }], tax_lines: [{ price: '4.58', rate: 0.19 }, { price: '0.70', rate: 0.07 }] });
  assert.equal(MB.shopifyVersandSperre(versand), 'versand_satz');
  assert.equal(shopEnt(versand, { mischsatzMoeglich: true, adapterSperre: MB.shopifyVersandSperre(versand) }).grund, 'sperre_versand_satz');
  assert.equal(shopEnt(shop19({ payment_gateway_names: ['manual'] })).art, 'plattform', 'Einzelsatz: Zahlart ändert den Satz nicht');
});

test('Shopify: Widerspruch zwischen Steuerbetrag bzw. Steuerzeilen und Positionen -> offen', () => {
  assert.equal(shopEnt(shop19({ total_tax: '3.00' })).grund, 'widerspruch_steuerbetrag', 'total_tax ungleich Summe der Positionen');
  const z = shop19({ tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.07 }] });
  assert.equal(shopEnt(z).grund, 'widerspruch_steuerbetrag', 'Steuerzeile der Bestellung nennt 7 %, die Position 19 %');
});

test('Shopify: Summe passt nicht, kein Steuerausweis (0 %), Satz 20 %, channel_liable, Ausland, Fremdwährung', () => {
  const s = shopEnt(shop19({ total_price: '30.00' }));
  assert.equal(s.art, 'offen'); assert.equal(s.grund, 'summe');
  const n = shopEnt(shopify({ total_price: '23.80', total_tax: '0.00', line_items: [zeile(2, 'SHIRT', 'T-Shirt', '23.80', null, 0)], tax_lines: [] }));
  assert.equal(n.grund, 'null_prozent', 'regelbesteuert, Shopify weist keine Steuer aus: nie still 0 %');
  const at = shopEnt(shopify({ total_price: '24.00', total_tax: '4.00', line_items: [zeile(2, 'SHIRT', 'T-Shirt', '24.00', '4.00', 0.2)], tax_lines: [{ price: '4.00', rate: 0.2 }] }));
  assert.equal(at.grund, 'saetze');
  assert.equal(shopEnt(shop19({ tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19, channel_liable: true }] })).grund, 'channel_liable');
  const aus = shop19({ shipping_address: { country_code: 'AT' }, billing_address: { country_code: 'AT' } });
  assert.equal(shopEnt(aus).grund, 'auslandskunde');
  assert.equal(SQ.satzQuelleText(shopEnt(aus), 'shopify'), null, 'Ausland behält hinweisAusland');
  assert.equal(shopEnt(shop19(), { waehrung: 'USD' }).grund, 'fremdwaehrung');
  assert.equal(shopEnt(shop19({ presentment_currency: 'CHF' })).grund, 'fremdwaehrung', 'Kunde zahlt in Fremdwährung (waehrung_kunde)');
  assert.equal(shopEnt(shop19(), { bruttoCent: 2379 }).grund, 'summe', 'gebuchter Betrag ungleich Positionen');
});

test('Datum: fehlt -> offen datum_fehlt; 2. Halbjahr 2020 -> offen satzliste_datum', () => {
  assert.equal(shopEnt(shop19(), { tag: undefined }).grund, 'datum_fehlt');
  assert.equal(shopEnt(shop19(), { tag: '2020-08-01' }).grund, 'satzliste_datum');
  assert.equal(SQ.satzEntscheiden({ daten: datenMollie(mollie(null, '23.80')), bruttoCent: 2380, mwstSetting: '19', kuStatus: false }).grund, 'datum_fehlt', 'auch ohne Plattformsatz');
});

test('Land fehlt: Satz laut Plattform mit Hinweis land_fehlt', () => {
  const p = shop19({ shipping_address: null, billing_address: null });
  const r = shopEnt(p);
  assert.equal(r.art, 'plattform'); assert.deepEqual(r.hinweise, ['land_fehlt']);
});

// ── Mollie ──────────────────────────────────────────────────────────────────────────────────────
test('Mollie lines einfach: 19 % laut Mollie; 7 % bei Einstellung 19 offen', () => {
  const r = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80')], '23.80'));
  assert.equal(r.art, 'plattform'); assert.equal(r.mwst_satz, '19'); assert.equal(r.positionen[0].bez, 'Umsatz 19 % (laut Mollie)');
  const s = mollieEnt(mollie([mollieZeile('7.00', '10.70', '0.70')], '10.70'));
  assert.equal(s.grund, 'satz_abweichend'); assert.match(SQ.satzQuelleText(s, 'mollie'), /Mollie meldet 7 %/);
});

test('Mollie lines gemischt: zwei Sätze, mit Kern aufgeteilt; 0-%-Zeile (Gutschein) offen; Rabattzeile verrechnet', () => {
  const p = mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('7.00', '10.70', '0.70')], '34.50');
  assert.equal(mollieEnt(p).grund, 'gemischt_ohne_kern');
  const r = mollieEnt(p, { mischsatzMoeglich: true });
  assert.equal(r.art, 'plattform'); assert.deepEqual(r.saetze, [1900, 700]); assert.equal(r.ust_cent, 450); assert.equal(r.netto_cent, 3000);
  const gs = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('0.00', '10.00', '0.00', 'gift_card')], '33.80'));
  assert.equal(gs.grund, 'null_prozent');
  // Rabatt -2,38 auf 19 %: Gruppe 21,42 brutto, 3,42 Steuer (Mollie je Zeile: 3,80 und -0,38)
  const rb = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('19.00', '-2.38', '-0.38', 'discount')], '21.42'));
  assert.equal(rb.art, 'plattform'); assert.equal(rb.ust_cent, 342); assert.equal(rb.ust_cent, Steuerkern.ustAusBrutto(2142, 1900));
});

test('Mollie-Adapter: Mischbestellung nur bei Zahlung vor der Lieferung; Klarna, Billie, fehlende Zahlart -> offen sperre_zahlart', () => {
  const p = (method) => mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('7.00', '10.70', '0.70')], '34.50', method ? { method } : {});
  assert.equal(SQ.mollieAdapterSperre(p('creditcard')), null);
  assert.equal(SQ.mollieAdapterSperre(p('PayPal')), null);
  for (const m of ['klarna', 'klarnapaylater', 'billie', 'in3', 'riverty', 'voucher', undefined]) assert.equal(SQ.mollieAdapterSperre(p(m)), 'zahlart', String(m));
  assert.equal(mollieEnt(p('klarnapaylater'), { mischsatzMoeglich: true, adapterSperre: SQ.mollieAdapterSperre(p('klarnapaylater')) }).grund, 'sperre_zahlart');
  assert.equal(mollieEnt(p('creditcard'), { mischsatzMoeglich: true, adapterSperre: SQ.mollieAdapterSperre(p('creditcard')) }).grund, 'mischsatz');
});

test('Mollie: falsche vatAmount (Rundung), Summe ungleich Zahlung, unlesbarer Satz', () => {
  assert.equal(mollieEnt(mollie([mollieZeile('19.00', '23.80', '0.70')], '23.80')).grund, 'rundung');
  assert.equal(mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80')], '25.00')).grund, 'summe', 'Zahlung enthält mehr als die lines');
  const kaputt = mollieEnt(mollie([mollieZeile('neunzehn', '23.80', '3.80')], '23.80'));
  assert.equal(kaputt.art, 'offen', 'Satz nicht lesbar: nie raten');
});

test('Fehlende Angabe: Mollie ohne lines -> Einstellung 19/7; ohne Einstellung offen; "Plattformsatz übernehmen" ohne Satz offen', () => {
  const p = mollie(null, '23.80');
  const r = mollieEnt(p);
  assert.equal(r.art, 'einstellung'); assert.equal(r.grund, 'plattform_ohne_angabe'); assert.equal(r.mwst_satz, '19'); assert.deepEqual(r.saetze, [1900]);
  assert.equal(SQ.satzQuelleText(r, 'mollie'), null, 'wie heute kein Zusatztext');
  assert.equal(mollieEnt(p, { mwstSetting: '7' }).mwst_satz, '7');
  for (const s of [undefined, 'offen', 'quatsch']) {
    const o = mollieEnt(p, { mwstSetting: s });
    assert.equal(o.art, 'offen'); assert.equal(o.grund, 'keine_einstellung');
    assert.equal(SQ.satzQuelleText(o, 'mollie'), 'Steuersatz offen: In der Integration ist kein Umsatzsteuersatz gewählt. Bitte im Beleg ergänzen.');
  }
  assert.equal(mollieEnt(p, { mwstSetting: 'plattform' }).grund, 'plattform_ohne_satz');
  assert.equal(SQ.satzEntscheiden({ daten: null, bruttoCent: 100, mwstSetting: '19', tag: TAG }).grund, 'plattformdaten_fehlen');
});

// ── PayPal und Stripe: nur Steuerbetrag (Prüfsignal) ───────────────────────────────────────────
test('PayPal tax_total als Prüfsignal: passt auf den Cent -> Einstellung bestätigt; Abweichung offen; ausdrücklich 0,00 offen (steuer_null); ohne tax_total oder ohne Order = keine Angabe', () => {
  const ent = (tax, e = {}) => SQ.satzEntscheiden({ daten: paypalDaten(tax), bruttoCent: 2380, mwstSetting: '19', kuStatus: false, tag: TAG, ...e });
  const ok = ent('3.80');
  assert.equal(ok.art, 'einstellung'); assert.equal(ok.grund, 'pruefsignal_bestaetigt'); assert.equal(ok.mwst_satz, '19');
  assert.equal(ent('3.79').art, 'einstellung', '1 Cent Rundung je Artikel erlaubt');
  assert.equal(ent('3.80', { mwstSetting: '7' }).grund, 'steuer_passt_nicht');
  assert.equal(ent('1.50').grund, 'steuer_passt_nicht');
  assert.equal(ent('0.00').grund, 'steuer_null', 'Saetze C: PayPal schickt ausdrücklich 0,00 € Steuer, Einstellung 19: Widerspruch, offen');
  assert.equal(ent('0.00', { mwstSetting: 'keine', kuStatus: true }).art, 'kleinunternehmer', '0 € beim Kleinunternehmer: passt');
  assert.equal(ent(null).grund, 'plattform_ohne_angabe', 'breakdown ohne tax_total: PayPal sagt nichts (nicht 0 %)');
  assert.equal(ent(undefined).art, 'einstellung', 'Order nicht geladen: plattform_steuer fehlt');
  assert.equal(ent('3.80', { mwstSetting: undefined }).grund, 'keine_einstellung', 'ohne Einstellung wird kein Satz aus Beträgen errechnet (E3)');
  // Kleinbetrag: 0,10 € mit 0,01 € Steuer passt zu 19 % (0,02) und zu 7 % (0,01)
  assert.equal(SQ.satzEntscheiden({ daten: paypalDaten('0.01'), bruttoCent: 10, mwstSetting: '19', kuStatus: false, tag: TAG }).grund, 'steuer_mehrdeutig');
});

test('Nur Steuerbetrag 0 € bei anderer Quelle mit Einstellung 19 -> offen steuer_null', () => {
  const daten = { version: 1, plattform: 'ablefy', fall: 'inland', plattform_steuer: { quelle: 'test', steuer_cent: 0, saetze: [] }, waehrung: 'EUR' };
  assert.equal(SQ.satzEntscheiden({ daten, bruttoCent: 2380, mwstSetting: '19', kuStatus: false, tag: TAG }).grund, 'steuer_null');
  const stripe = { ...daten, plattform: 'stripe', plattform_steuer: { quelle: 'stripe', steuer_cent: 0, saetze: [] } };
  assert.equal(SQ.satzEntscheiden({ daten: stripe, bruttoCent: 2380, mwstSetting: '19', kuStatus: false, tag: TAG }).art, 'einstellung', 'Stripe ohne Stripe Tax liefert immer 0');
  const leer = { ...daten, plattform_steuer: { quelle: 'test' } };
  assert.equal(SQ.satzEntscheiden({ daten: leer, bruttoCent: 2380, mwstSetting: '19', kuStatus: false, tag: TAG }).grund, 'angabe_unlesbar');
  const nurSatz = { ...daten, plattform_steuer: { quelle: 'test', saetze: [1900] } };
  assert.equal(SQ.satzEntscheiden({ daten: nurSatz, bruttoCent: 2380, mwstSetting: '19', kuStatus: false, tag: TAG }).grund, 'positionen_fehlen');
});

// ── Kleinunternehmer ────────────────────────────────────────────────────────────────────────────
test('Kleinunternehmer: nie Plattformsatz; Steuer ausgewiesen -> Hinweis; Firmenkunde offen oder § 14c-Warnung (Schalter)', () => {
  const ohne = shopEnt(shopify({ total_price: '23.80', total_tax: '0.00', line_items: [zeile(2, 'SHIRT', 'T-Shirt', '23.80', null, 0)], tax_lines: [] }), { kuStatus: true, mwstSetting: 'keine' });
  assert.equal(ohne.art, 'kleinunternehmer'); assert.equal(ohne.grund, 'ku'); assert.equal(ohne.mwst_satz, 'keine'); assert.deepEqual(ohne.saetze, []);
  const mit = shopEnt(shop19(), { kuStatus: true, mwstSetting: 'keine' });
  assert.equal(mit.art, 'kleinunternehmer'); assert.equal(mit.grund, 'ku_steuer_ausgewiesen'); assert.equal(mit.ausgewiesene_steuer_cent, 380); assert.equal(mit.positionen, null);
  assert.match(SQ.satzQuelleText(mit, 'shopify'), /Shopify hat deinem Kunden 3,80 € Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist/);
  const firma = shop19({ billing_address: { country_code: 'DE', company: 'Muster GmbH' } });
  const of = shopEnt(firma, { kuStatus: true, mwstSetting: 'keine' });
  assert.equal(of.art, 'offen'); assert.equal(of.grund, 'ku_firmenkunde'); assert.equal(of.ausgewiesene_steuer_cent, 380);
  const w = shopEnt(firma, { kuStatus: true, mwstSetting: 'keine', kuFirmaBuchen: true });
  assert.equal(w.art, 'kleinunternehmer'); assert.equal(w.grund, 'ku_firma_14c');
  assert.match(SQ.satzQuelleText(w, 'shopify'), /§ 14c Abs\. 1 UStG/);
  const ml = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('7.00', '10.70', '0.70')], '34.50'), { kuStatus: true, mwstSetting: 'keine', mischsatzMoeglich: true });
  assert.equal(ml.art, 'kleinunternehmer', 'auch gemischt: nie Plattformsätze'); assert.equal(ml.ausgewiesene_steuer_cent, 450);
});

test('Kleinunternehmer-Status gegen Einstellung (A5): Status am Leistungstag geht vor', () => {
  const ku19 = shopEnt(shop19(), { kuStatus: true, mwstSetting: '19' });
  assert.equal(ku19.art, 'kleinunternehmer'); assert.deepEqual(ku19.hinweise, ['einstellung_passt_nicht_status']);
  const alt = shopEnt(shop19(), { kuStatus: null, mwstSetting: 'keine' });
  assert.equal(alt.art, 'kleinunternehmer', 'ohne bestätigtes Profil gilt "keine" wie heute');
  const regelKeine = shopEnt(shop19(), { kuStatus: false, mwstSetting: 'keine' });
  assert.equal(regelKeine.art, 'offen'); assert.equal(regelKeine.grund, 'satz_abweichend', 'regelbesteuert mit "keine" und Plattform 19 %: Widerspruch');
  const regelOhne = mollieEnt(mollie(null, '23.80'), { kuStatus: false, mwstSetting: 'keine' });
  assert.equal(regelOhne.grund, 'keine_bei_regel');
  assert.match(SQ.satzQuelleText(regelOhne, 'mollie'), /nicht Kleinunternehmer/);
});

test('Kleinunternehmer mit Auslandskunde bleibt auf dem heutigen Weg (offen auslandskunde)', () => {
  const aus = shop19({ shipping_address: { country_code: 'FR' }, billing_address: { country_code: 'FR' } });
  assert.equal(shopEnt(aus, { kuStatus: true, mwstSetting: 'keine' }).grund, 'auslandskunde');
});

// ── Wiederverkäufer ────────────────────────────────────────────────────────────────────────────
test('Wiederverkäufer: Kundensatz nie übernommen, Einstellung gilt, Hinweis "Gutschrift prüfen" bei anderem Satz', () => {
  const r = SQ.satzEntscheiden({ daten: null, reseller: true, bruttoCent: 5000, mwstSetting: '19', kuStatus: false, tag: TAG, resellerSatzBp: 700 });
  assert.equal(r.art, 'einstellung'); assert.equal(r.grund, 'wiederverkaeufer'); assert.equal(r.mwst_satz, '19'); assert.deepEqual(r.hinweise, ['gutschrift_pruefen']);
  assert.match(SQ.satzQuelleText(r, 'digistore24'), /Gutschrift von Digistore24 prüfen/);
  assert.deepEqual(SQ.satzEntscheiden({ reseller: true, bruttoCent: 5000, mwstSetting: '19', tag: TAG, resellerSatzBp: 1900 }).hinweise, []);
  assert.deepEqual(SQ.satzEntscheiden({ reseller: true, bruttoCent: 5000, mwstSetting: '19', tag: TAG, resellerSatzBp: 2000 }).hinweise, [], 'Auslandssatz des Kunden: kein Hinweis');
  assert.equal(SQ.satzEntscheiden({ reseller: true, bruttoCent: 5000, mwstSetting: 'offen', tag: TAG }).grund, 'keine_einstellung');
  assert.equal(SQ.satzEntscheiden({ reseller: true, bruttoCent: 5000, mwstSetting: 'keine', kuStatus: true, tag: TAG }).art, 'kleinunternehmer');
});

// ── Erstattungen ────────────────────────────────────────────────────────────────────────────────
const quelle = (r) => r.satz_quelle;
const orig = (r, brutto) => ({ satz_quelle: quelle(r), positionen: r.positionen ? r.positionen.map(({ bez, ...p }) => p) : null, brutto_cent: brutto });
const shopRefund = (zeilen, betrag) => ({ id: 7001, order_id: 5001, processed_at: '2026-10-30T10:00:00+01:00', refund_line_items: zeilen, transactions: [{ kind: 'refund', status: 'success', amount: betrag, currency: 'EUR' }] });
const refZeile = (subtotal, tax, rate) => ({ quantity: 1, subtotal, total_tax: tax, line_item: { tax_lines: [{ price: tax, rate }] } });
const datenRefund = (p) => plattformAuswerten('shopify', p, { bezug: { ref: 'shopify:5001', beleg_id: 'b1' }, original: { land: 'DE', unternehmer: 'nein' }, waehrung: 'EUR', leistungDatum: '2026-10-30', leistungHerkunft: 'erstattungsdatum' }).daten;

test('Erstattung Shopify: Anteil je Satz aus refund_line_items, Sätze müssen im Original vorkommen', () => {
  const o = shopEnt(shopMisch(), { mischsatzMoeglich: true });
  const p = shopRefund([refZeile('10.00', '0.70', 0.07)], '10.70');
  const r = SQ.erstattungSatzEntscheiden({ daten: datenRefund(p), bruttoCent: 1070, original: orig(o, 3450), kuStatus: false, zeilenJeSatz: { 700: 1 } });
  assert.equal(r.art, 'plattform'); assert.equal(r.grund, 'erstattung_positionen'); assert.equal(r.mwst_satz, '7'); assert.equal(r.ust_cent, 70);
  const nur7 = shopEnt(shop7(), { mwstSetting: '7' });
  const w = SQ.erstattungSatzEntscheiden({ daten: datenRefund(shopRefund([refZeile('20.00', '3.80', 0.19)], '23.80')), bruttoCent: 2380, original: orig(nur7, 2380), kuStatus: false });
  assert.equal(w.grund, 'widerspruch_original');
  // Geld weicht von den Positionen ab (Versand mit erstattet): ein Satz im Original -> anteilig wie Original
  const v = SQ.erstattungSatzEntscheiden({ daten: datenRefund(shopRefund([refZeile('10.00', '0.70', 0.07)], '15.60')), bruttoCent: 1070 + 490, original: orig(nur7, 2000), kuStatus: false });
  assert.equal(v.art, 'original'); assert.equal(v.grund, 'anteilig_einzelsatz');
});

test('Erstattung anteilig nach Original mit einem Satz: Rundung auf den Cent wie im Kern, Netto + Steuer = Brutto', () => {
  const o = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80')], '23.80'));
  const teil = (b) => SQ.erstattungSatzEntscheiden({ daten: datenMollie(mollie(null, '1.00')), bruttoCent: b, original: orig(o, 2380), kuStatus: false });
  const r = teil(500);
  assert.equal(r.art, 'original'); assert.equal(r.grund, 'anteilig_einzelsatz'); assert.equal(r.mwst_satz, '19');
  assert.equal(r.ust_cent, 80); assert.equal(r.netto_cent, 420);
  assert.equal(teil(1).ust_cent, 0); assert.equal(teil(2380).ust_cent, 380);
  for (let b = 1; b <= 2380; b += 7) {
    const x = teil(b);
    assert.equal(x.ust_cent, Steuerkern.ustAusBrutto(b, 1900), `brutto ${b}`);
    assert.equal(x.netto_cent + x.ust_cent, b);
    assert.ok(Math.abs(x.ust_cent - (b * 19) / 119) <= 0.5, `kaufmännisch gerundet bei ${b}`);
  }
  const o7 = shopEnt(shop7(), { mwstSetting: '7' });
  const s7 = SQ.erstattungSatzEntscheiden({ daten: datenMollie(mollie(null, '1.00')), bruttoCent: 535, original: orig(o7, 1070), kuStatus: false });
  assert.equal(s7.ust_cent, 35); assert.equal(s7.mwst_satz, '7');
  const e = SQ.erstattungSatzEntscheiden({ daten: null, bruttoCent: 1000, original: orig(mollieEnt(mollie(null, '23.80')), 2380), kuStatus: false });
  assert.equal(e.art, 'original', 'Original mit Satz aus der Einstellung'); assert.equal(e.ust_cent, Steuerkern.ustAusBrutto(1000, 1900));
});

test('Erstattung eines gemischten Originals: voll -> Positionen des Originals; Teilbetrag ohne Positionen -> offen', () => {
  const o = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80'), mollieZeile('7.00', '10.70', '0.70')], '34.50'), { mischsatzMoeglich: true });
  const voll = SQ.erstattungSatzEntscheiden({ daten: datenMollie(mollie(null, '34.50')), bruttoCent: 3450, original: orig(o, 3450), kuStatus: false });
  assert.equal(voll.art, 'original'); assert.equal(voll.grund, 'voll_mischsatz'); assert.equal(voll.kern_positionen, true);
  assert.deepEqual(voll.positionen.map((p) => [p.satz_bp, p.brutto_cent, p.ust_cent]), [[1900, 2380, 380], [700, 1070, 70]]);
  const teil = SQ.erstattungSatzEntscheiden({ daten: datenMollie(mollie(null, '10.00')), bruttoCent: 1000, original: orig(o, 3450), kuStatus: false });
  assert.equal(teil.art, 'offen'); assert.equal(teil.grund, 'teilerstattung_gemischt'); assert.equal(teil.mwst_satz, 'gemischt');
  const kaputt = { ...orig(o, 3450), positionen: [{ satz_bp: 1900, brutto_cent: 2380, netto_cent: 2000, ust_cent: 380 }] };
  assert.equal(SQ.erstattungSatzEntscheiden({ bruttoCent: 3450, original: kaputt, kuStatus: false }).grund, 'teilerstattung_gemischt', 'Positionen des Originals unvollständig: nicht raten');
});

test('Erstattung: zu hoch, Original fehlt oder offen, Statuswechsel, Ausland, Fremdwährung', () => {
  const o = mollieEnt(mollie([mollieZeile('19.00', '23.80', '3.80')], '23.80'));
  const e = (x) => SQ.erstattungSatzEntscheiden({ bruttoCent: 1000, original: orig(o, 2380), kuStatus: false, ...x });
  assert.equal(e({ bruttoCent: 2381 }).grund, 'erstattung_zu_hoch');
  assert.equal(e({ bruttoCent: 0 }).grund, 'summe');
  assert.equal(e({ original: null }).grund, 'original_fehlt');
  assert.equal(e({ original: { satz_quelle: { version: 1, art: 'quatsch' } } }).grund, 'original_fehlt');
  assert.equal(e({ original: orig(shopEnt(shop7()), 1070) }).grund, 'original_ohne_satz', 'Original war offen (satz_abweichend)');
  assert.equal(e({ kuStatus: true }).grund, 'statuswechsel');
  const ku = shopEnt(shop19(), { kuStatus: true, mwstSetting: 'keine' });
  assert.equal(e({ original: orig(ku, 2380), kuStatus: true }).grund, 'wie_original');
  assert.equal(e({ original: orig(ku, 2380), kuStatus: true }).mwst_satz, 'keine');
  assert.equal(e({ original: orig(ku, 2380), kuStatus: false }).grund, 'statuswechsel');
  assert.equal(e({ daten: { fall: 'auslandskunde' } }).grund, 'auslandskunde');
  assert.equal(e({ waehrung: 'USD' }).grund, 'fremdwaehrung');
});

// ── Feld satz_quelle, Texte, Robustheit ─────────────────────────────────────────────────────────
test('satz_quelle: nur erlaubte Felder, Prüfung der gelesenen Form', () => {
  const faelle = [shopEnt(shop19()), shopEnt(shop7()), shopEnt(shopMisch(), { mischsatzMoeglich: true }), mollieEnt(mollie(null, '1.00')), shopEnt(shop19(), { kuStatus: true, mwstSetting: 'keine' })];
  for (const r of faelle) {
    assert.ok(Object.keys(r.satz_quelle).every((k) => SQ.SATZ_QUELLE_SCHLUESSEL.includes(k)), JSON.stringify(r.satz_quelle));
    assert.equal(SQ.satzQuelleGueltig(r.satz_quelle), true, JSON.stringify(r.satz_quelle));
    assert.ok(r.art === 'offen' ? Object.hasOwn(SQ.GRUENDE_OFFEN, r.grund) || r.grund.startsWith('sperre_') : SQ.GRUENDE_ZU_ART[r.art].includes(r.grund), `${r.art}/${r.grund}`);
  }
  assert.equal(SQ.satzQuelleGueltig({ version: 1, art: 'plattform', saetze: [1900], name: 'x' }), false);
  assert.equal(SQ.satzQuelleGueltig({ version: 1, art: 'plattform', saetze: [2000] }), false);
  assert.equal(SQ.satzQuelleGueltig({ version: 1, art: 'plattform', grund: 'Böse Eingabe!' }), false);
  assert.equal(SQ.satzQuelleGueltig({ version: 0, art: 'plattform' }), false);
  assert.equal(SQ.satzQuelleGueltig(null), false);
  assert.equal(SQ.satzQuelleFeld({ art: 'nix' }), null);
});

test('Texte: offene beginnen mit "Steuersatz offen:", kurz, ohne verbotene Wörter, Plattformname eingesetzt', () => {
  const offene = Object.keys(SQ.GRUENDE_OFFEN).map((g) => ({ art: 'offen', grund: g, saetze: [700], hinweise: [], ausgewiesene_steuer_cent: 100 }));
  const andere = Object.entries(SQ.GRUENDE_ZU_ART).flatMap(([art, gs]) => gs.map((g) => ({ art, grund: g, saetze: [1900, 700], hinweise: ['gutschrift_pruefen'], ausgewiesene_steuer_cent: 380 })));
  for (const r of [...offene, ...andere]) {
    const t = SQ.satzQuelleText(r, 'mollie');
    if (t === null) continue;
    assert.ok(t.length > 10 && t.length < 400, t);
    if (r.art === 'offen') assert.ok(t.startsWith('Steuersatz offen:'), t);
    for (const re of [/\bbeta\b/i, /steuerberat/i, /garant/i, /rechtssicher/i, /\bkorrekt/i, /\bdu musst\b/i, /\bberater\b/i, /undefined|NaN|null/]) assert.ok(!re.test(t), `${re} in ${t}`);
  }
  for (const c of SQ.ADAPTER_SPERREN) assert.match(SQ.satzQuelleText({ art: 'offen', grund: `sperre_${c}`, saetze: [] }, 'shopify'), /^Steuersatz offen: Diese Bestellung mit mehreren Sätzen lässt sich nicht nach den Angaben von Shopify aufteilen/);
  for (const g of Object.keys(SQ.GRUENDE_OFFEN)) {
    const t = SQ.satzQuelleText({ art: 'offen', grund: g, saetze: [], hinweise: [], ausgewiesene_steuer_cent: 100 }, 'shopify');
    if (['auslandskunde', 'fremdwaehrung', 'gemischt_ohne_kern'].includes(g)) assert.equal(t, null, g); else assert.ok(!/nicht eindeutig/.test(t), `eigener Text fehlt für ${g}: ${t}`);
  }
  assert.match(SQ.satzQuelleText({ art: 'offen', grund: 'plattform_ohne_satz', saetze: [] }, 'stripe'), /Stripe hat keinen Satz/);
  assert.match(SQ.satzQuelleText({ art: 'offen', grund: 'plattform_ohne_satz', saetze: [] }, 'neu'), /der Plattform hat keinen Satz/);
});

test('Wirft nie: kaputte Eingaben ergeben offen', () => {
  const kaputt = [undefined, null, 5, 'x', [], { daten: 'x' }, { daten: { plattform_steuer: 'x' } }, { daten: { fall: 'inland', plattform_steuer: { positionen: [null, 5, { satz_bp: 'x' }] } }, bruttoCent: 'a', tag: TAG, mwstSetting: '19' },
    { daten: { fall: 'inland', plattform_steuer: { positionen: [{ satz_bp: 1900, brutto_cent: 1e20, netto_cent: 0, ust_cent: 1e20 }] } }, bruttoCent: 1e20, tag: TAG, mwstSetting: '19' },
    { daten: { fall: 'inland', plattform_steuer: { steuer_cent: 5 } }, bruttoCent: -5, tag: TAG, mwstSetting: '19' }];
  for (const k of kaputt) {
    const r = SQ.satzEntscheiden(k);
    assert.equal(r.art, 'offen', JSON.stringify(k));
    assert.equal(SQ.satzQuelleGueltig(r.satz_quelle), true);
    const e = SQ.erstattungSatzEntscheiden(k);
    assert.equal(e.art, 'offen');
  }
  assert.equal(SQ.satzEntscheiden().art, 'offen');
  assert.equal(SQ.erstattungSatzEntscheiden().art, 'offen');
});

test('Schalter satz_plattform: Name, Leser fail-closed', async () => {
  assert.equal(SQ.FEATURE_SATZ_PLATTFORM, 'satz_plattform');
  const kaputt = async () => { throw new Error('netz'); };
  assert.equal(await SQ.satzPlattformSchalterAn({ token: 't', fetchFn: kaputt, uid: 'u1' }), false);
  const antwort = (felder) => async () => new Response(JSON.stringify({ name: 'x', fields: felder }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  assert.equal(await SQ.satzPlattformSchalterAn({ token: 't', fetchFn: antwort({}), uid: 'u1' }), false, 'fehlt = aus');
  const an = { features: { mapValue: { fields: { satz_plattform: { stringValue: 'an' } } } }, kern_max: { stringValue: 'an' } };
  assert.equal(await SQ.satzPlattformSchalterAn({ token: 't', fetchFn: antwort(an), uid: 'u1' }), true);
  // Kontenliste (features_konten) wirkt erst mit der Patchdatei 06-satzquelle-schalter-*.patch (FEATURES_KONTEN_SCHALTER in Worker und App-Lader)
  const aus = { features: { mapValue: { fields: { satz_plattform: { stringValue: 'aus' } } } }, kern_max: { stringValue: 'an' } };
  assert.equal(await SQ.satzPlattformSchalterAn({ token: 't', fetchFn: antwort(aus), uid: 'u1' }), false);
  assert.equal(await SQ.satzPlattformSchalterAn({ token: 't', fetchFn: async () => new Response('x', { status: 500 }), uid: 'u1' }), false, 'nicht lesbar = aus');
});
