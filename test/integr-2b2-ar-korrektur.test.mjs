// Korrektur nach der Opus-Gegenlesung AR (docs/integrationen-analyse/AR-gegenlesung-worker-2b2.md): M1 bis M5, N1 bis N6.
// Alle Tests wurden vor dem Code geschrieben (rot), dann grün gemacht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { kursNachtragLauf, kursNachtragFuerKonto, KURSOFFEN_PRAEFIX, KURSOFFEN_CURSOR, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, docs, USER, featureSetzen, kvMap, env, api } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const SH = 'shopify_secret_test';
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle)).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const TABELLE = (monate = ['2026-09', '2026-10']) => ({
  jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'],
  monate: Object.fromEntries(monate.map((m) => [m, { kurse: { USD: m === '2026-09' ? '1.1513' : '1.1202', PLN: '4.25' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])),
});
function bereit({ features = ['fremdwaehrung'], tabelle = TABELLE(), konto = null, freigabe = false } = {}) {
  zuruecksetzen();
  delete env.SHOPIFY_FREMD_FREIGABE;
  if (freigabe) env.SHOPIFY_FREMD_FREIGABE = 'an';
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  if (tabelle) setze('config/ust_kurse_2026', tabelle);
  if (konto === 'stripe') config('stripe', { stripe_signing_secret: S(SS) }, '19');
  if (konto === 'shopify') config('shopify', { webhook_secret: S(SH) }, '19');
}
const deps = (extra = {}) => ({ token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-03', jetzt: '2026-11-03T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: (k) => (k === 'Einnahmen 19%' ? '8400' : null), ...extra });

// ── M1/M2: Shopify ──────────────────────────────────────────────────────────────────────────────────────
const bestellung = (id, extra = {}) => ({ id, name: `#${id}`, total_price: '50.00', currency: 'EUR', presentment_currency: 'USD', total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: '58.00', currency_code: 'USD' } }, email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], payment_gateway_names: ['shopify_payments'], ...extra });
const kunde = (land) => ({ shipping_address: { country_code: land }, billing_address: { country_code: land } });
async function shopify(obj) {
  const o = shopifySigniert('orders/paid', obj, SH);
  const r = await post('shopify', o.body, o.headers);
  assert.equal(r.status, 200, r.text);
  const l = alleDok('shopify_webhook');
  assert.equal(l.length, 1);
  return l[0].d;
}
const PF = ['plattform', 'fremdwaehrung_sperre', 'fremdwaehrung'];

test('M1 Shopify V5 mit Auslandskunden (PL in PLN, US in USD, Freigabe an): kein fremd, der Beleg bleibt wie bei ausgeschaltetem Schalter (Euro-Betrag des Shops, Auslands-Klärung), nie ein Fremdwährungstext ohne Weg', async () => {
  for (const [land, wk, betrag] of [['PL', 'PLN', '212.50'], ['US', 'USD', '58.00']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const mit = await shopify(bestellung(7001, { presentment_currency: wk, total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: betrag, currency_code: wk } }, ...kunde(land) }));
    assert.equal(mit.plattform_daten.fall, 'auslandskunde', land);
    assert.equal(mit.fremd, undefined, `${land}: kein fremd ohne Weg`);
    assert.equal(mit.betrag, 50, `${land}: Euro-Betrag des Shops`);
    assert.ok(!String(mit.buchungstext).includes('nicht in Euro umgerechnet'), `${land}: kein Fremdwährungstext`);
    // gleich wie mit ausgeschaltetem Schalter
    bereit({ features: ['plattform', 'fremdwaehrung_sperre'], konto: 'shopify', freigabe: true });
    const ohne = await shopify(bestellung(7001, { presentment_currency: wk, total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: betrag, currency_code: wk } }, ...kunde(land) }));
    for (const k of ['betrag', 'mwst_satz', 'ust_unklar', 'buchungstext', 'kategorie', 'plattform_daten']) assert.deepEqual(mit[k], ohne[k], `${land}: ${k} wie bei Schalter aus`);
  }
});

test('M1 Shopify V5: Land fehlt oder Wiederverkäufer (nicht eindeutig Inland) wird nicht gerechnet, nur Inland und ohne Plattform-Daten', async () => {
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const fehlt = await shopify(bestellung(7002));
  assert.equal(fehlt.fremd, undefined, 'Land fehlt: wie heute');
  assert.equal(fehlt.betrag, 50);
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const de = await shopify(bestellung(7003, kunde('DE')));
  assert.equal(de.fremd.waehrung, 'USD', 'Inland: V5 wie gebaut');
  assert.equal(de.fremd.status, 'endgueltig');
});

test('M2 ohne Freigabe (O1/O2 nicht bestätigt): kein rechnender Shopify-Zweig. V5 bleibt beim heutigen Verhalten, Shop in Fremdwährung bleibt gesperrt wie in Stufe 1 (kein fremd)', async () => {
  bereit({ features: PF, konto: 'shopify', freigabe: false });
  const v5 = await shopify(bestellung(7010, kunde('DE')));
  assert.equal(v5.fremd, undefined);
  assert.equal(v5.betrag, 50);
  assert.ok(!String(v5.buchungstext).includes('Fremdwährung:'));
  bereit({ features: PF, konto: 'shopify', freigabe: false });
  const usd = await shopify({ ...bestellung(7011, kunde('DE')), currency: 'USD', total_price: '58.00' });
  assert.equal(usd.fremd, undefined, 'kein BMF-Weg für Shopify ohne Freigabe');
  assert.ok(String(usd.buchungstext).includes('nicht in Euro umgerechnet'), 'Stufe-1-Sperre bleibt');
  assert.equal(usd.ust_unklar, true);
});

test('M2 mit Freigabe: Positivliste der Gateways, unbekanntes oder fehlendes Gateway = Klärung statt rechnen; Global-e = Klärung', async () => {
  for (const gw of [['klarna'], [], ['shopify_payments', 'klarna'], ['Global-e']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const o = bestellung(7020, { payment_gateway_names: gw, ...kunde('DE') });
    if (!gw.length) delete o.payment_gateway_names;
    const d = await shopify(o);
    assert.equal(d.fremd.status, 'klaerung_managed_markets', JSON.stringify(gw));
    assert.equal(d.ust_unklar, true);
    assert.equal(d.betrag, 50, 'nicht umgerechnet');
  }
  for (const gw of [['shopify_payments'], ['paypal'], ['manual'], ['Shopify Payments']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7021, { payment_gateway_names: gw, ...kunde('DE') }));
    assert.equal(d.fremd.status, 'endgueltig', JSON.stringify(gw));
  }
});

test('M2 channel_liable steht an tax_lines[] (Bestellung, Positionen, Versand): true = kein fremd (Klärung), auch ohne Feature plattform; alle false = gerechnet', async () => {
  const stellen = [
    { tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: true }] },
    { line_items: [{ title: 'Tasse', tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: true }] }] },
    { shipping_lines: [{ title: 'Versand', tax_lines: [{ rate: 0.19, price: '1.00', channel_liable: true }] }] },
  ];
  for (const extra of stellen) {
    bereit({ features: ['fremdwaehrung', 'fremdwaehrung_sperre'], konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7030, { ...kunde('DE'), ...extra }));
    assert.equal(d.fremd, undefined, JSON.stringify(extra));
    assert.equal(d.ust_unklar, true, 'bleibt in der Klärung ' + JSON.stringify(extra));
    assert.ok(String(d.buchungstext).includes('nicht in Euro umgerechnet'));
  }
  bereit({ features: ['fremdwaehrung'], konto: 'shopify', freigabe: true });
  const d = await shopify(bestellung(7031, { ...kunde('DE'), tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: false }] }));
  assert.equal(d.fremd.status, 'endgueltig');
});

test('N2 Mutante Shopify-Gate: V5 mit allem aus (Freigabe an, aber Schalter fremdwaehrung aus) bleibt Byte für Byte beim heutigen Verhalten, mit presentment_money, Gateway und Auslands-/Inlandskunde', async () => {
  for (const land of ['DE', 'PL', 'US']) {
    bereit({ features: ['plattform', 'fremdwaehrung_sperre'], konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7040, kunde(land)));
    assert.equal(d.fremd, undefined, land);
    assert.equal(d.betrag, 50, land);
    assert.ok(!String(d.buchungstext).includes('Fremdwährung'), land);
    assert.equal(d.fremdInfo, undefined);
  }
  bereit({ features: [], konto: 'shopify', freigabe: true });
  const roh = await shopify(bestellung(7041, kunde('DE')));
  assert.equal(roh.fremd, undefined);
  assert.equal(roh.betrag, 50);
});
