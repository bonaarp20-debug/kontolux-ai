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
const schalterAn = () => featureSetzen(['mischsatz'], 'an', 'aus'); // Schalter mischsatz (config/features); ohne ihn gilt das Verhalten von vorher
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
    zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, setting); schalterAn();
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
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, 'keine'); schalterAn();
  await shopify(MISCH(), 'k1');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.equal(w(b, 'kategorie'), 'Einnahmen steuerfrei');
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

for (const schalter of [false, true]) {
  test(`Rückfall (Schalter ${schalter ? 'an' : 'aus'}): einheitlicher Satz passend zur Einstellung und Bestellung ohne tax_lines bleiben wie bisher`, async () => {
    zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); if (schalter) schalterAn();
    await shopify(EINHEITLICH(), 'e1');
    await shopify(bestellung({ id: 88004, total_price: '50.00' }), 'e3');
    const liste = belege('shopify_webhook');
    const nach = (betrag) => liste.find((b) => w(b, 'betrag') === betrag);
    assert.deepEqual([w(nach(119), 'mwst_satz'), w(nach(119), 'kategorie'), w(nach(119), 'betrag_netto')], ['19', 'Einnahmen 19%', 100]);
    assert.deepEqual([w(nach(50), 'mwst_satz'), w(nach(50), 'kategorie')], ['19', 'Einnahmen 19%']);
    for (const b of liste) assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS) && !w(b, 'buchungstext').includes(WK.SATZ_ABWEICHT_HINWEIS));
  });
}

test('Schalter AUS (fehlt in config/features): Mischbestellung wie vorher: Satz der Einstellung, Kategorie, Netto aus Brutto und Satz, kein Hinweis', async () => {
  for (const [setting, satz, kat, netto] of [['19', '19', 'Einnahmen 19%', 28.99], ['7', '7', 'Einnahmen 7%', 32.24]]) {
    zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, setting); // kein config/features
    await shopify(MISCH(), 'a1');
    const b = ersterBeleg();
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie'), w(b, 'betrag_netto')], [satz, kat, netto]);
    assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
  }
});

test('Schalter AUS bei anderem Feature (nur plattform an) und bei kaputtem Wert: wie vorher', async () => {
  for (const modus of ['plattform', 'kaputt']) {
    zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
    if (modus === 'plattform') plattformAn(false); else docs.set('config/features', { kern_max: { integerValue: 'kaputt' }, features: { stringValue: 'x' } });
    await shopify(MISCH({ ...DE }), 'a2');
    const b = ersterBeleg();
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%'], modus);
  }
});

test('Schalter AUS: einheitlich 7 % bei Einstellung 19: wie vorher (19, Netto weggelassen, 89,92)', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify(bestellung({ id: 88003, total_price: '107.00', total_tax: '7.00', tax_lines: [{ price: '7.00', rate: 0.07 }] }), 'e2');
  const b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie'), w(b, 'betrag_netto')], ['19', 'Einnahmen 19%', 89.92]);
});

// S3: einziger Plattformsatz weicht von der Einstellung ab
const NUR7 = (extra = {}) => bestellung({ id: 88010, total_price: '107.00', total_tax: '7.00', tax_lines: [{ price: '7.00', rate: 0.07 }], line_items: [{ title: 'Buch', price: '107.00', quantity: 1, tax_lines: [{ price: '7.00', rate: 0.07 }] }], ...extra });
test('S3 Schalter an: Einstellung 19, Bestellung nur 7 % (und umgekehrt): Beleg offen (Satz offen, keine Kategorie), Hinweis, richtiges Plattform-Netto bleibt', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); schalterAn();
  await shopify(NUR7(), 's3a');
  let b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), b.kategorie, w(b, 'betrag_netto')], ['keine', undefined, 100]);
  assert.ok(w(b, 'buchungstext').includes(WK.SATZ_ABWEICHT_HINWEIS));
  assert.ok(WK.SATZ_ABWEICHT_HINWEIS.startsWith(WK.SATZ_OFFEN_PRAEFIX));
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '7'); schalterAn();
  await shopify(EINHEITLICH({ id: 88011 }), 's3b');
  b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), b.kategorie], ['keine', undefined]);
  assert.ok(!w(b, 'sachkonto'));
});
test('S3 Schalter an: Einstellung passt zur Bestellung (19/19, 7/7), Kleinunternehmer und Einstellung offen: unverändert', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '7'); schalterAn();
  await shopify(NUR7({ id: 88012 }), 's3c');
  let b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['7', 'Einnahmen 7%']);
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, 'keine'); schalterAn();
  await shopify(NUR7({ id: 88013 }), 's3d');
  b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['keine', 'Einnahmen steuerfrei']);
  assert.ok(!w(b, 'buchungstext').includes(WK.SATZ_ABWEICHT_HINWEIS));
});

// S4: 19 % plus Position, die Shopify als nicht steuerpflichtig meldet
const STEUERFREI = (extra = {}) => bestellung({ id: 88020, total_price: '150.00', total_tax: '19.00', tax_lines: [{ price: '19.00', rate: 0.19 }],
  line_items: [{ title: 'Kurs', price: '119.00', quantity: 1, taxable: true, tax_lines: [{ price: '19.00', rate: 0.19 }] }, { title: 'Spende', price: '31.00', quantity: 1, taxable: false, tax_lines: [] }], ...extra });
test('S4 Erkennung: steuerpflichtige Position plus ausdrücklich taxable false: Mischung; fehlendes taxable, Nullpreis oder gar keine Steuer: nicht', () => {
  assert.equal(WK.shopifySteuerfreiNeben(STEUERFREI()), true);
  assert.equal(WK.shopifySteuerfreiNeben(EINHEITLICH()), false);
  assert.equal(WK.shopifySteuerfreiNeben({ ...STEUERFREI(), line_items: [STEUERFREI().line_items[0], { title: 'x', price: '31.00', quantity: 1, tax_lines: [] }] }), false, 'taxable fehlt: keine Aussage');
  assert.equal(WK.shopifySteuerfreiNeben({ ...STEUERFREI(), line_items: [STEUERFREI().line_items[0], { title: 'x', price: '0.00', quantity: 1, taxable: false }] }), false, 'Nullpreis');
  assert.equal(WK.shopifySteuerfreiNeben({ line_items: [{ title: 'x', price: '31.00', taxable: false }], tax_lines: [] }), false, 'ganz ohne Steuer (z. B. steuerbefreiter Kunde)');
});
test('S4 Schalter an: 19 % plus steuerfreie Position: gemischt, offen, kein Netto aus total_tax; Schalter aus: wie vorher (19, Netto aus Brutto und Satz 126,05)', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); schalterAn();
  await shopify(STEUERFREI(), 's4a');
  let b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), b.kategorie], ['gemischt', undefined]);
  assert.equal(w(b, 'betrag_netto'), 150, 'nicht 131 (= Brutto minus total_tax), das Netto fällt auf den Brutto-Betrag');
  assert.ok(w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify(STEUERFREI({ id: 88021 }), 's4b');
  b = ersterBeleg();
  assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie'), w(b, 'betrag_netto')], ['19', 'Einnahmen 19%', 126.05]);
});

test('Shopify Mischbestellung in Fremdwährung: wie bisher (Fremdwährungs-Weg, Satz offen), kein Mischsatz-Hinweis', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); schalterAn();
  await shopify(MISCH({ currency: 'USD', presentment_currency: 'USD' }), 'f1');
  const b = ersterBeleg();
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.ok(w(b, 'buchungstext').includes('Fremdwährung:'));
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
});

test('Zweiter Zustellweg (gleiche Bestellung, andere Webhook-ID): Duplikat, kein zweiter Beleg', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SH) }, '19'); schalterAn();
  await shopify(MISCH(), 'd1');
  const r = await shopify(MISCH(), 'd2');
  assert.match(r.text, /dedup/);
  assert.equal(belege('shopify_webhook').length, 1);
});

function plattformAn(mitSchalter = true) {
  plattformCacheLeeren();
  featureSetzen(mitSchalter ? ['plattform', 'mischsatz'] : ['plattform'], 'an', 'aus');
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
const mollieSenden = async (id, lines, setting = '19', { schalter = true, plattform = false, waehrung = 'EUR' } = {}) => {
  zuruecksetzen(); config('mollie', { api_key: S('live_mollie_misch_test') }, setting);
  if (plattform) plattformAn(schalter); else if (schalter) schalterAn();
  const z = mollieZahlung(id, lines); z.countryCode = 'DE'; z.amount.currency = waehrung;
  api.mollie.set(id, z);
  return post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
};
const MOLLIE_MISCH = () => [zeile('7.00', '10.70', '0.70'), zeile('19.00', '23.80', '3.80')];

for (const plattform of [false, true]) {
  test(`Mollie Mischbestellung (7 % und 19 %), Einstellung 19, Schalter an, Feature plattform ${plattform ? 'an' : 'aus'}: gemischt, keine Kategorie, Hinweis`, async () => {
    const r = await mollieSenden('tr_misch1', MOLLIE_MISCH(), '19', { schalter: true, plattform });
    assert.equal(r.status, 200, r.text);
    const b = belege('mollie_webhook')[0];
    assert.equal(w(b, 'mwst_satz'), 'gemischt');
    assert.equal(b.kategorie, undefined);
    assert.ok(!w(b, 'sachkonto'));
    assert.ok(w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
    assert.equal(!!b.plattform_daten, plattform);
  });
  test(`Mollie Mischbestellung, Schalter AUS, Feature plattform ${plattform ? 'an' : 'aus'}: wie vorher (Satz der Einstellung, Kategorie, kein Hinweis)`, async () => {
    await mollieSenden('tr_misch1a', MOLLIE_MISCH(), '19', { schalter: false, plattform });
    const b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
    assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
  });
  test(`Mollie Rückfall (Schalter an, plattform ${plattform ? 'an' : 'aus'}): einheitlicher Satz in lines, ohne lines und Kleinunternehmer wie bisher`, async () => {
    await mollieSenden('tr_misch2', [zeile('19.00', '23.80', '3.80'), zeile('19.00', '10.70', '1.71')], '19', { plattform });
    let b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
    await mollieSenden('tr_misch3', null, '19', { plattform });
    b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
    await mollieSenden('tr_misch4', MOLLIE_MISCH(), 'keine', { plattform });
    b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['keine', 'Einnahmen steuerfrei']);
  });
}

// A4 (06.12.): Mollie meldet in lines genau EINEN Satz, der von der Einstellung abweicht: Beleg offen wie Shopify (satzAbweicht), nur mit lines und Schalter mischsatz
test('A4 Erkennung Mollie: Sätze aus lines (mollieSaetze), Zeilen ohne Betrag oder ohne Satz zählen nicht', () => {
  assert.deepEqual(WK.mollieSaetze({ lines: [zeile('7.00', '10.70', '0.70'), zeile('7.00', '5.35', '0.35')] }), [700]);
  assert.deepEqual(WK.mollieSaetze({ lines: [zeile('19.00', '23.80', '3.80'), zeile('7.00', '0.00', '0.00')] }), [1900]);
  assert.deepEqual(WK.mollieSaetze({ lines: [{ totalAmount: { value: '5.00' } }] }), []);
  assert.deepEqual(WK.mollieSaetze({}), []);
});
for (const plattform of [false, true]) {
  test(`A4 Mollie Schalter an, plattform ${plattform ? 'an' : 'aus'}: Einstellung 19, lines nur 7 % (und Einstellung 7, lines nur 19 %; 0 % bei 19): Beleg offen mit Hinweis, keine Kategorie`, async () => {
    for (const [setting, lines] of [['19', [zeile('7.00', '34.50', '2.26')]], ['7', [zeile('19.00', '34.50', '5.51')]], ['19', [zeile('0.00', '34.50', '0.00')]]]) {
      const r = await mollieSenden('tr_abw_' + setting + lines[0].vatRate, lines, setting, { plattform });
      assert.equal(r.status, 200, r.text);
      const b = belege('mollie_webhook')[0];
      assert.deepEqual([w(b, 'mwst_satz'), b.kategorie], ['keine', undefined], `${setting}/${lines[0].vatRate}`);
      assert.ok(!w(b, 'sachkonto'));
      assert.ok(w(b, 'buchungstext').includes(WK.SATZ_ABWEICHT_HINWEIS), w(b, 'buchungstext'));
    }
  });
  test(`A4 Mollie Rückfall (plattform ${plattform ? 'an' : 'aus'}): passender Satz, ohne lines, Kleinunternehmer, Schalter aus: wie bisher`, async () => {
    await mollieSenden('tr_abw_p', [zeile('7.00', '34.50', '2.26')], '7', { plattform });
    let b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['7', 'Einnahmen 7%']);
    await mollieSenden('tr_abw_k', [zeile('19.00', '34.50', '5.51')], 'keine', { plattform });
    b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['keine', 'Einnahmen steuerfrei']);
    await mollieSenden('tr_abw_s', [zeile('7.00', '34.50', '2.26')], '19', { plattform, schalter: false });
    b = belege('mollie_webhook')[0];
    assert.deepEqual([w(b, 'mwst_satz'), w(b, 'kategorie')], ['19', 'Einnahmen 19%']);
    assert.ok(!w(b, 'buchungstext').includes(WK.SATZ_ABWEICHT_HINWEIS));
  });
}

test('Mollie Mischbestellung in Fremdwährung (USD), Schalter an: Fremdwährungsweg (Satz offen), kein Mischsatz-Hinweis', async () => {
  await mollieSenden('tr_misch5', MOLLIE_MISCH(), '19', { waehrung: 'USD' });
  const b = belege('mollie_webhook')[0];
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.ok(w(b, 'buchungstext').includes('Fremdwährung:'));
  assert.ok(!w(b, 'buchungstext').includes(WK.MISCHSATZ_HINWEIS));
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

// ── S1: Sammelklärung löst 'gemischt' nie mit einem einzigen Satz auf ────────────────────────────────────────────────
import { klaerungEinheit } from '../regel/klaerung.js';
import { datevSatzJeQuelle } from '../regel/datev-lesen.js';
import { FEATURE_MISCHSATZ, configBereinigen, featureAktiv, FEATURE_NAME_MUSTER } from '../regel/gemeinsam.js';
const KPROFIL = { version: 2, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-14T08:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2024-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2024-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const kdok = (satz) => ({ daten: { typ: 'rechnung_ausgehend', betrag: 34.5, mwst_satz: satz, bezahlt: true, bezahlt_am: '2026-10-26', datum: '2026-10-26', quelle: 'shopify_webhook', absender: 'k@example.com', name: 'Shopify: Bestellung #1' }, updateTime: 't' });
test("S1: Beleg mit mwst_satz 'gemischt' (UNBEKANNT, freier_wert:gemischt) wird von der Sammelklärung NICHT aufgelöst (nicht_aufloesbar), ein Beleg mit offenem Satz 'keine' schon", () => {
  for (const wahl of ['inland_19', 'inland_7']) {
    const e = klaerungEinheit('u1', 'b1', kdok('gemischt'), { profil: KPROFIL, steuerwahl: wahl, zeit: '2026-11-30T10:00:00Z', stichtag: '2026-11-30' });
    assert.equal(e.code, 'nicht_aufloesbar', wahl);
    assert.equal(e.write, null);
  }
  const offen = klaerungEinheit('u1', 'b2', kdok('keine'), { profil: KPROFIL, steuerwahl: 'inland_19', zeit: '2026-11-30T10:00:00Z', stichtag: '2026-11-30' });
  assert.notEqual(offen.code, 'nicht_aufloesbar', 'Gegenprobe: ein offener Einzelsatz bleibt klärbar');
});

// ── S2: Erstattungen einer Quelle mit 'gemischt'-Einnahmen bekommen keinen "zuletzt benutzten Satz" ─────────────────────
test('S2 DATEV datevSatzJeQuelle: Quelle mit gemischter Einnahme hat keinen Satz; andere Quellen und Quellen ohne gemischt unverändert', () => {
  const fv = (x) => (x && typeof x === 'object' && 'v' in x ? x.v : x);
  const f = (quelle, satz, tag) => ({ fields: { typ: { v: 'rechnung_ausgehend' }, quelle: { v: quelle }, mwst_satz: { v: satz }, bezahlt_am: { v: tag } } });
  const Q = ['shopify_webhook', 'mollie_webhook'];
  assert.deepEqual(datevSatzJeQuelle([f('shopify_webhook', '19', '2026-10-01'), f('mollie_webhook', '7', '2026-10-02')], fv, Q), { shopify_webhook: '19', mollie_webhook: '7' }, 'ohne gemischt wie vorher');
  const r = datevSatzJeQuelle([f('shopify_webhook', '19', '2026-10-01'), f('shopify_webhook', 'gemischt', '2026-10-05'), f('shopify_webhook', '19', '2026-10-09'), f('mollie_webhook', '7', '2026-10-02')], fv, Q);
  assert.equal(r.shopify_webhook, undefined);
  assert.equal(r.mollie_webhook, '7');
});

// ── Schalter: Name, Bereinigung, Standard aus ─────────────────────────────────────────────────────────────────────────
test("Schalter mischsatz: gültiger Name, fehlt = aus, 'an' = an, kaputt = aus", () => {
  assert.equal(FEATURE_MISCHSATZ, 'mischsatz');
  assert.match(FEATURE_MISCHSATZ, FEATURE_NAME_MUSTER);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'aus', features: {} }), FEATURE_MISCHSATZ), false);
  assert.equal(featureAktiv(configBereinigen(null), FEATURE_MISCHSATZ), false);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'aus', features: { mischsatz: 'an' } }), FEATURE_MISCHSATZ), true);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'aus', features: { mischsatz: 'vielleicht' } }), FEATURE_MISCHSATZ), false);
});
