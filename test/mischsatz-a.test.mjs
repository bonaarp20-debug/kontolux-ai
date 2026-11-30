// Projekt Integrationen, Phase 1, Paket 2: Mischsteuersätze, Variante A (erkennen, nie raten, offen lassen).
// Mehrere Steuersätze in einer Bestellung (Shopify: tax_lines mit verschiedenen Sätzen; Mollie: lines mit verschiedenen vatRate):
// der Satz aus der Integrationseinstellung wird NICHT angewendet, mwst_satz 'gemischt', keine Kategorie, kein Sachkonto, kurzer Hinweis.
// Einheitlicher Satz, Kleinunternehmer ('keine'), Fremdwährung, Auslandskunde bleiben unverändert. PayPal: kein erfundener Satz je Position.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import * as WK from '../worker.js';
import { plattformSteuerAusEvent, plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen as zuruecksetzenRoh, config, post, belege, w, S, shopifySigniert, featureSetzen, docs, USER, api } from './integr-s1-helfer.mjs';
import { kodiereFelder } from '../regel/firestore.js';

const zuruecksetzen = () => { zuruecksetzenRoh(); plattformCacheLeeren(); };
const HIER = dirname(fileURLToPath(import.meta.url));
const SH = 'shopify_geheimnis_misch';
const shopify = (obj, id) => { const sh = shopifySigniert('orders/paid', obj, SH, id); return post('shopify', sh.body, sh.headers); };
const DE = { shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' } };
const bestellung = (extra = {}) => ({ id: 88001, name: '#3001', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-26T10:15:00+02:00', ...extra });
// Buch 10,70 (7 %), T-Shirt 23,80 (19 %), brutto 34,50, Steuer 4,50
const MISCH = (extra = {}) => bestellung({
  total_price: '34.50', total_tax: '4.50', taxes_included: true,
  line_items: [
    { title: 'Buch', price: '10.70', quantity: 1, tax_lines: [{ title: 'MwSt', price: '0.70', rate: 0.07 }] },
    { title: 'T-Shirt', price: '23.80', quantity: 1, tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }] },
  ],
  tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }, { title: 'MwSt', price: '0.70', rate: 0.07 }],
  ...extra,
});
const EINHEITLICH = (extra = {}) => bestellung({ id: 88002, total_price: '119.00', total_tax: '19.00', tax_lines: [{ price: '19.00', rate: 0.19 }], line_items: [{ title: 'A', price: '119.00', quantity: 1, tax_lines: [{ price: '19.00', rate: 0.19 }] }], ...extra });
const ersterBeleg = () => belege('shopify_webhook')[0];

test('Hilfsfunktionen sind exportiert (shopifyMischsatz, mollieMischsatz, MISCHSATZ_HINWEIS)', () => {
  assert.equal(typeof WK.shopifyMischsatz, 'function');
  assert.equal(typeof WK.mollieMischsatz, 'function');
  assert.equal(typeof WK.MISCHSATZ_HINWEIS, 'string');
});

test('Wortregeln des Hinweises: kurz, laienverständlich, ohne verbotene Wörter, beginnt nicht wie der Satz-offen-Hinweis', () => {
  const t = String(WK.MISCHSATZ_HINWEIS);
  assert.ok(t.length > 20 && t.length < 200, t);
  for (const re of [/\bbeta\b/i, /steuerberat/i, /ersetzt/i, /garant/i, /rechtssicher/i, /\bgeprüft\b/i, /\bkorrekt/i, /\bdu musst\b/i, /\bsie müssen\b/i, /\bberater\b/i, /kontierung/i]) assert.ok(!re.test(t), `${re} in ${t}`);
  assert.ok(!t.startsWith(WK.SATZ_OFFEN_PRAEFIX));
  assert.match(t, /Steuersätze/);
});

test('Erkennung Shopify: nur verschiedene Sätze mit Steuerbetrag zählen', () => {
  assert.equal(WK.shopifyMischsatz(MISCH()), true);
  assert.equal(WK.shopifyMischsatz(EINHEITLICH()), false);
  assert.equal(WK.shopifyMischsatz({}), false, 'ohne tax_lines: wie bisher');
  assert.equal(WK.shopifyMischsatz({ tax_lines: [{ price: '19.00', rate: 0.19 }, { price: '0.00', rate: 0.07 }] }), false, 'Nullzeile zählt nicht');
  assert.equal(WK.shopifyMischsatz({ line_items: [{ tax_lines: [{ price: '19.00', rate: 0.19 }] }], shipping_lines: [{ tax_lines: [{ price: '0.70', rate: 0.07 }] }] }), true, 'Versand mit anderem Satz');
});

test('Erkennung Mollie: verschiedene vatRate in lines (Zeilen ohne Betrag zählen nicht), einheitlich oder ohne lines nicht', () => {
  const l = (rate, betrag) => ({ type: 'physical', totalAmount: { value: betrag, currency: 'EUR' }, vatRate: rate, vatAmount: { value: '0.00', currency: 'EUR' } });
  assert.equal(WK.mollieMischsatz({ lines: [l('19.00', '23.80'), l('7.00', '10.70')] }), true);
  assert.equal(WK.mollieMischsatz({ lines: [l('19.00', '23.80'), l('19.00', '10.70')] }), false);
  assert.equal(WK.mollieMischsatz({ lines: [l('19.00', '23.80'), l('7.00', '0.00')] }), false, 'Zeile ohne Betrag');
  assert.equal(WK.mollieMischsatz({ lines: [l('19.00', '23.80'), l('0.00', '10.70')] }), true, '19 % und 0 %');
  assert.equal(WK.mollieMischsatz({}), false);
  assert.equal(WK.mollieMischsatz({ lines: [{ totalAmount: { value: '5.00' } }, l('19.00', '23.80')] }), false, 'Zeile ohne Satzangabe: keine Aussage, nicht raten');
});

for (const setting of ['19', '7', 'offen', undefined]) {
  test(`Shopify Mischbestellung, Einstellung ${setting}: Satz wird NICHT angewendet, 'gemischt', keine Kategorie, kein Sachkonto, Hinweis`, async () => {
    zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, setting);
    const r = await shopify(MISCH(), 'm1');
    assert.equal(r.status, 200, r.text);
    const b = ersterBeleg();
    assert.equal(w(b, 'betrag'), 34.5);
    assert.equal(w(b, 'mwst_satz'), 'gemischt');
    assert.equal(b.kategorie, undefined);
    assert.ok(!w(b, 'sachkonto'));
    assert.ok(w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS), w(b, 'buchungstext'));
    assert.ok(!w(b, 'buchungstext').includes('Steuersatz offen:'));
    // kein Netto aus total_tax (30,00) und kein Netto aus einem gewählten Satz (28,99 / 32,24)
    assert.ok(![30, 28.99, 32.24].includes(w(b, 'betrag_netto')), String(w(b, 'betrag_netto')));
  });
}

test('Shopify Kleinunternehmer (Einstellung keine): unverändert, auch bei Mischbestellung', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, 'keine');
  await shopify(MISCH(), 'k1');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.equal(w(b, 'kategorie'), 'Einnahmen steuerfrei');
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Rückfall: einheitlicher Satz (19, 7 und ohne tax_lines) bleibt wie bisher', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify(EINHEITLICH(), 'e1');
  await shopify(bestellung({ id: 88003, total_price: '107.00', total_tax: '7.00', tax_lines: [{ price: '7.00', rate: 0.07 }] }), 'e2');
  await shopify(bestellung({ id: 88004, total_price: '50.00' }), 'e3');
  const liste = belege('shopify_webhook');
  const nach = (betrag) => liste.find((b) => w(b, 'betrag') === betrag);
  assert.deepEqual([w(nach(119), 'mwst_satz'), w(nach(119), 'kategorie'), w(nach(119), 'betrag_netto')], ['19', 'Einnahmen 19%', 100]);
  assert.deepEqual([w(nach(107), 'mwst_satz'), w(nach(107), 'kategorie'), w(nach(107), 'betrag_netto')], ['19', 'Einnahmen 19%', 89.92]);
  assert.deepEqual([w(nach(50), 'mwst_satz'), w(nach(50), 'kategorie')], ['19', 'Einnahmen 19%']);
  for (const b of liste) assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Shopify Mischbestellung in Fremdwährung: wie bisher (Fremdwährungs-Weg, Satz offen), kein Mischsatz-Hinweis', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify(MISCH({ currency: 'USD', presentment_currency: 'USD' }), 'f1');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.ok(w(b, 'buchungstext').includes('Fremdwährung:'));
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Zweiter Zustellweg (gleiche Bestellung, andere Webhook-ID): Duplikat, kein zweiter Beleg', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify(MISCH(), 'd1');
  const r = await shopify(MISCH(), 'd2');
  assert.match(r.text, /dedup/);
  assert.equal(belege('shopify_webhook').length, 1);
});

function plattformAn() {
  plattformCacheLeeren();
  featureSetzen(['plattform'], 'an', 'aus');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
}

test('Feature plattform an: Inlandskunde mit Mischbestellung: gemischt, Positionen je Satz bleiben in plattform_daten gespeichert', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); plattformAn();
  await shopify(MISCH({ ...DE }), 'p1');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'gemischt');
  assert.equal(b.kategorie, undefined);
  assert.ok(w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
  assert.ok(b.plattform_daten, 'plattform_daten vorhanden');
});

test('Feature plattform an: Kunde ohne Land bei Mischbestellung: gemischt (kein Satz geraten)', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); plattformAn();
  await shopify(MISCH(), 'p2');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'gemischt');
  assert.equal(b.kategorie, undefined);
});

test('Feature plattform an: Auslandskunde mit Mischbestellung bleibt im Auslandsweg (keine, Hinweis Ausland), nicht im Mischsatz-Weg', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); plattformAn();
  await shopify(MISCH({ shipping_address: { country_code: 'FR' }, billing_address: { country_code: 'FR' } }), 'p3');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.ok(w(b, 'buchungstext').includes('Kunde im Ausland'));
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Feature plattform an: einheitlicher Satz im Inland wie bisher (19, Einnahmen 19 %)', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); plattformAn();
  await shopify(EINHEITLICH({ ...DE }), 'p4');
  const b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
});

// ── Mollie ───────────────────────────────────────────────────────────────────────────────────────────────────
const mollieZahlung = (id, lines) => ({ id, status: 'paid', mode: 'live', amount: { value: '34.50', currency: 'EUR' }, description: 'Bestellung', paidAt: '2026-10-20T10:00:00+02:00', metadata: {}, _links: {}, ...(lines ? { lines } : {}) });
const zeile = (rate, betrag, ust) => ({ type: 'physical', description: 'x', quantity: 1, unitPrice: { value: betrag, currency: 'EUR' }, totalAmount: { value: betrag, currency: 'EUR' }, vatRate: rate, vatAmount: { value: ust, currency: 'EUR' } });
const mollieSenden = async (id, lines, setting = '19') => {
  zuruecksetzen(); config('mollie', { api_key: S('live_mollie_misch_test') }, setting);
  api.mollie.set(id, mollieZahlung(id, lines));
  return post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
};

test('Mollie Mischbestellung (7 % und 19 %), Einstellung 19: gemischt, keine Kategorie, Hinweis', async () => {
  const r = await mollieSenden('tr_misch1', [zeile('7.00', '10.70', '0.70'), zeile('19.00', '23.80', '3.80')]);
  assert.equal(r.status, 200, r.text);
  const b = belege('mollie_webhook')[0];
  assert.equal(w(b, 'mwst_satz'), 'gemischt');
  assert.equal(b.kategorie, undefined);
  assert.ok(!w(b, 'sachkonto'));
  assert.ok(w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Mollie Rückfall: einheitlicher Satz in lines, ohne lines und Kleinunternehmer wie bisher', async () => {
  await mollieSenden('tr_misch2', [zeile('19.00', '23.80', '3.80'), zeile('19.00', '10.70', '1.71')]);
  let b = belege('mollie_webhook')[0];
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
  await mollieSenden('tr_misch3', null);
  b = belege('mollie_webhook')[0];
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
  await mollieSenden('tr_misch4', [zeile('7.00', '10.70', '0.70'), zeile('19.00', '23.80', '3.80')], 'keine');
  b = belege('mollie_webhook')[0];
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['keine', 'Einnahmen steuerfrei']);
});

// ── Erstattung zu einem gemischten Original: nie ein Satz geraten ───────────────────────────────────────────────
test('Korrekturbeleg zu einem Original mit mwst_satz gemischt: original_satz_unklar (kein Satz geraten)', async () => {
  const { korrekturBauen } = await import('../regel/erstattung-korrektur.js');
  const r = await korrekturBauen({ fs: null, uid: 'u', profil: null, docId: 'e1', tag: '2026-10-28', cent: 1000, art: 'erstattung', bezugRef: 'shopify:1',
    orig: { id: 'o1', daten: { bezahlt: true, bezahlt_am: '2026-10-26', datum: '2026-10-26', betrag: 34.5, mwst_satz: 'gemischt', typ: 'rechnung_ausgehend' } }, erst: { betrag: 10 }, felder: {}, zeit: '2026-10-28T10:00:00Z', basis: {}, optionen: {} });
  assert.equal(r.grund, 'original_satz_unklar');
});

// ── Kern: Altfeld gemischt ohne steuer ist nicht berechnet ──────────────────────────────────────────────────────
test("Kern-Eingabe aus Webhook-Beleg mit mwst_satz 'gemischt': steuerwahl weiss_nicht (UNBEKANNT), nie ein Satz", () => {
  const e = WK.steuerkernEingabeAusBeleg('shopify_webhook', { typ: 'rechnung_ausgehend', betrag: 34.5, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26' }, '2026-11-30');
  assert.equal(e.steuerwahl, 'weiss_nicht');
});

// ── PayPal: kein erfundener Satz je Position ─────────────────────────────────────────────────────────────────────
// Orders v2 (developer.paypal.com/api/orders/v2/definitions/purchase_unit): Item-Felder name, unit_amount, tax (Betrag je Stück), quantity, description, sku, url,
// category, image_url, upc, billing_plan. Es gibt kein tax_rate und keinen Prozentsatz. tax_total in amount.breakdown ist die Summe der Beträge.
const PAYPAL_ORDER = (item) => ({ id: 'O1', purchase_units: [{ amount: { currency_code: 'EUR', value: '35.00', breakdown: { item_total: { currency_code: 'EUR', value: '29.17' }, tax_total: { currency_code: 'EUR', value: '5.83' } } }, items: [item] }] });
const ITEM = { name: 'Beratung', quantity: '1', unit_amount: { currency_code: 'EUR', value: '29.17' }, tax: { currency_code: 'EUR', value: '5.83' } };

test('PayPal: Item ohne tax_rate (wie die Doku): keine Positionen mit erfundenem Satz, Steuerbetrag aus tax_total bleibt, keine Sätze', () => {
  const s = plattformSteuerAusEvent('paypal', {}, { order: PAYPAL_ORDER(ITEM) });
  assert.equal(s.quelle, 'paypal');
  assert.equal(s.steuer_cent, 583);
  assert.deepEqual(s.saetze, []);
  assert.ok(!s.positionen || s.positionen.length === 0, JSON.stringify(s.positionen));
});

test('PayPal: ein (nicht in der Doku stehendes) Feld tax_rate am Item wird nicht ausgewertet', () => {
  const s = plattformSteuerAusEvent('paypal', {}, { order: PAYPAL_ORDER({ ...ITEM, tax_rate: '20.00' }) });
  assert.deepEqual(s.saetze, []);
  assert.ok(!s.positionen || s.positionen.length === 0);
});

test('PayPal-Fixture paypal-order-fr.json enthält kein erfundenes tax_rate', () => {
  const t = readFileSync(resolve(HIER, 'plattform-fixtures', 'paypal-order-fr.json'), 'utf8');
  assert.ok(!/tax_rate/.test(t));
});

test('Quelltext regel/plattform.js liest kein it.tax_rate mehr', () => {
  assert.ok(!/it\.tax_rate/.test(readFileSync(resolve(HIER, '..', 'regel', 'plattform.js'), 'utf8')));
});

// ── Stripe: Zweig checkout.session wird vom Handler nie erreicht (nur dokumentiert, nicht gebaut) ─────────────────
test('Stripe: plattformSteuerAusEvent liefert für ein PaymentIntent null (Zweig checkout.session nur dokumentiert)', () => {
  assert.equal(plattformSteuerAusEvent('stripe', { object: 'payment_intent', id: 'pi_1' }), null);
});
