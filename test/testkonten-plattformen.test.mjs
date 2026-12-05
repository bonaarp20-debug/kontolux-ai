// Testkonten (WEBHOOK_TESTKONTEN) für Stripe, Mollie, Shopify, Digistore24 und CopeCart: echte Testmodus-Ereignisse NUR für gelistete Konten
// annehmen, voll prüfen (Signatur bzw. Mollie-API mit dem Key des Nutzers, keine tr_test_-Abkürzung) und mit "TEST · " buchen.
// Alle anderen Konten: wie bisher verworfen. In-Memory-Firestore, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, belege, w, S, env, api, USER, stripeSigniert, shopifySigniert } from './integr-s1-helfer.mjs';

const SS = 'whsec_testkonten_stripe';
const SH = 'shopify_testkonten_secret';
const PASS = 'digistore_testkonten_pass';
const COPE = 'copecart_testkonten_secret';
const start = (konten) => { zuruecksetzen(); delete env.WEBHOOK_TESTMODUS; if (konten === undefined) delete env.WEBHOOK_TESTKONTEN; else env.WEBHOOK_TESTKONTEN = konten; };
const FAELLE = [undefined, '', 'anderer,noch_einer'];
const TEST = /^TEST · /;

// ── Stripe ───────────────────────────────────────────────────────────────
const stripeBody = (id, livemode) => JSON.stringify({ id, type: 'payment_intent.succeeded', livemode, data: { object: { id: 'pi_' + id, amount_received: 11900, currency: 'eur', created: 1764930000, description: 'Kurs' } } });
const stripe = (body, secret = SS) => post('stripe', body, stripeSigniert(body, secret));
const stripeCfg = () => config('stripe', { stripe_signing_secret: S(SS) }, '19');

test('Stripe: livemode:false ohne Testkonto weiter verworfen', async () => {
  for (const k of FAELLE) {
    start(k); stripeCfg();
    const r = await stripe(stripeBody('evt_1', false));
    assert.match(r.text, /testmodus/, String(k));
    assert.equal(belege('stripe_webhook').length, 0);
  }
});
test('Stripe: Testkonto bucht livemode:false mit TEST, Signatur bleibt Pflicht', async () => {
  start(USER); stripeCfg();
  const falsch = await stripe(stripeBody('evt_1', false), 'whsec_falsch');
  assert.equal(falsch.status, 400);
  const r = await stripe(stripeBody('evt_1', false));
  assert.equal(r.status, 200, r.text);
  const b = belege('stripe_webhook');
  assert.equal(b.length, 1);
  assert.equal(w(b[0], 'betrag'), 119);
  assert.match(w(b[0], 'buchungstext'), TEST);
});
test('Stripe: Testkonto, livemode:true ohne TEST', async () => {
  start(USER); stripeCfg();
  await stripe(stripeBody('evt_2', true));
  assert.doesNotMatch(w(belege('stripe_webhook')[0], 'buchungstext'), /TEST/);
});

// ── Mollie ───────────────────────────────────────────────────────────────
const mollieCfg = () => config('mollie', { api_key: S('test_mollie_testkonto_key') }, '19');
const molliePost = (id) => post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
const molliePay = (id, mode, extra = {}) => api.mollie.set(id, { id, mode, status: 'paid', amount: { value: '11.90', currency: 'EUR' }, description: 'Kurs', paidAt: '2026-12-05T09:00:00+00:00', metadata: {}, _links: {}, ...extra });

test('Mollie: mode test ohne Testkonto weiter verworfen', async () => {
  for (const k of FAELLE) {
    start(k); mollieCfg(); molliePay('tr_AbC123', 'test');
    const r = await molliePost('tr_AbC123');
    assert.match(r.text, /testmodus/, String(k));
    assert.equal(belege('mollie_webhook').length, 0);
  }
});
test('Mollie: Testkonto bucht mode test nach API-Prüfung mit TEST (auch Erstattung)', async () => {
  start(USER); mollieCfg();
  molliePay('tr_AbC123', 'test', { amountRefunded: { value: '5.00', currency: 'EUR' } });
  api.mollieEmbedded.set('tr_AbC123', { refunds: [{ id: 're_1', status: 'refunded', amount: { value: '5.00', currency: 'EUR' }, createdAt: '2026-12-05T10:00:00+00:00' }] });
  const r = await molliePost('tr_AbC123');
  assert.equal(r.status, 200, r.text);
  const b = belege('mollie_webhook');
  assert.equal(b.length, 2);
  for (const x of b) assert.match(w(x, 'buchungstext'), TEST);
});
test('Mollie: Testkonto bekommt keine tr_test_-Abkürzung, auch nicht mit WEBHOOK_TESTMODUS=1', async () => {
  start(USER); mollieCfg(); env.WEBHOOK_TESTMODUS = '1';
  const r = await molliePost('tr_test_erfunden');
  delete env.WEBHOOK_TESTMODUS;
  assert.equal(r.status, 400, r.text);
  assert.equal(belege('mollie_webhook').length, 0);
});

// ── Shopify ──────────────────────────────────────────────────────────────
const shopifyCfg = () => config('shopify', { webhook_secret: S(SH) }, '19');
const bestellung = (id, testFlag) => ({ id, name: `#${id}`, test: testFlag, total_price: '11.90', currency: 'EUR', email: 'k@example.com', processed_at: '2026-12-05T10:00:00+01:00', line_items: [{ title: 'Tasse' }], payment_gateway_names: ['bogus'] });
const shopify = (obj, secret = SH) => { const o = shopifySigniert('orders/paid', obj, secret); return post('shopify', o.body, o.headers); };

test('Shopify: test:true ohne Testkonto weiter verworfen', async () => {
  for (const k of FAELLE) {
    start(k); shopifyCfg();
    const r = await shopify(bestellung(1001, true));
    assert.match(r.text, /testmodus/, String(k));
    assert.equal(belege('shopify_webhook').length, 0);
  }
});
test('Shopify: Testkonto bucht test:true mit TEST, HMAC bleibt Pflicht', async () => {
  start(USER); shopifyCfg();
  const falsch = await shopify(bestellung(1001, true), 'falsch');
  assert.equal(belege('shopify_webhook').length, 0);
  assert.ok(falsch.status >= 400);
  const r = await shopify(bestellung(1001, true));
  assert.equal(r.status, 200, r.text);
  const b = belege('shopify_webhook');
  assert.equal(b.length, 1);
  assert.match(w(b[0], 'buchungstext'), TEST);
});

// ── Digistore24 ──────────────────────────────────────────────────────────
const dsCfg = () => config('digistore24', { passphrase: S(PASS), gutschrift_mit_ust: S('ja') }, '19');
function digistore(felder, pass = PASS) {
  const basis = Object.keys(felder).filter((k) => felder[k] !== '' && felder[k] !== '0').sort().map((k) => `${k}=${felder[k]}${pass}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...felder, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const dsKauf = { event: 'on_payment', api_mode: 'test', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-12-05', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR' };

test('Digistore24: api_mode test ohne Testkonto weiter verworfen', async () => {
  for (const k of FAELLE) {
    start(k); dsCfg();
    const r = await digistore(dsKauf);
    assert.equal(r.text, 'OK');
    assert.equal(belege('digistore24_webhook').length, 0, String(k));
  }
});
test('Digistore24: Testkonto bucht api_mode test mit TEST, Signatur bleibt Pflicht', async () => {
  start(USER); dsCfg();
  const falsch = await digistore(dsKauf, 'falsch');
  assert.ok(falsch.status >= 400);
  const r = await digistore(dsKauf);
  assert.equal(r.text, 'OK');
  const b = belege('digistore24_webhook');
  assert.equal(b.length, 1);
  assert.match(w(b[0], 'buchungstext'), TEST);
});

// ── CopeCart (pausiert; config() gibt integration_copecart frei) ─────────
const copeCfg = () => config('copecart', { webhook_secret: S(COPE) }, '19');
const copeBody = (testFlag) => JSON.stringify({ event_type: 'payment.made', order_id: 'o1', transaction_id: 't1', transaction_type: 'sale', transaction_amount: 119.0, transaction_earned_amount: 85.0, transaction_date: '2026-12-05T10:00:00+01:00', payment_status: testFlag ? 'test_paid' : 'paid', test_payment: testFlag, product_name: 'Kurs', buyer_email: 'm@example.com' });
const cope = (body, s = COPE) => post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', s).update(body).digest('base64') });

test('CopeCart: Testzahlung ohne Testkonto weiter verworfen', async () => {
  for (const k of FAELLE) {
    start(k); copeCfg();
    const r = await cope(copeBody(true));
    assert.equal(r.text, 'OK');
    assert.equal(belege('copecart_webhook').length, 0, String(k));
  }
});
test('CopeCart: Testkonto bucht Testzahlung mit TEST, Signatur bleibt Pflicht', async () => {
  start(USER); copeCfg();
  const falsch = await cope(copeBody(true), 'falsch');
  assert.ok(falsch.status >= 400);
  const r = await cope(copeBody(true));
  assert.equal(r.text, 'OK');
  const b = belege('copecart_webhook');
  assert.equal(b.length, 1);
  assert.match(w(b[0], 'buchungstext'), TEST);
});

// ── Rückfall: für Nicht-Testkonten byte-gleiche Belege und Antworten, egal ob WEBHOOK_TESTKONTEN fehlt oder andere Konten nennt ──
test('Rückfall: Live- und Testereignisse aller Plattformen ergeben ohne und mit fremden Testkonten dieselben Antworten und Belege', async () => {
  const lauf = async (k) => {
    start(k); stripeCfg(); mollieCfg(); shopifyCfg(); dsCfg(); copeCfg();
    molliePay('tr_Live1', 'live'); molliePay('tr_Test1', 'test');
    const antworten = [];
    for (const f of [() => stripe(stripeBody('evt_L', true)), () => stripe(stripeBody('evt_T', false)), () => molliePost('tr_Live1'), () => molliePost('tr_Test1'),
      () => shopify(bestellung(2001, false)), () => shopify(bestellung(2002, true)), () => digistore({ ...dsKauf, api_mode: 'live', transaction_id: 'tL' }), () => digistore(dsKauf),
      () => cope(copeBody(false)), () => cope(JSON.stringify({ ...JSON.parse(copeBody(true)), transaction_id: 't2' }))]) {
      const r = await f(); antworten.push([r.status, r.text.replace(/beleg_webhook_[0-9a-f]+/g, 'ID')]);
    }
    const belegeAlle = ['stripe', 'mollie', 'shopify', 'digistore24', 'copecart'].flatMap((q) => belege(`${q}_webhook`)).map((f) => { const x = { ...f }; delete x.createdAt; return JSON.stringify(Object.keys(x).sort().map((k) => [k, x[k]])); }).sort();
    return { antworten, belegeAlle };
  };
  const basis = await lauf(undefined);
  assert.ok(basis.belegeAlle.length >= 5, 'Live-Ereignisse gebucht');
  for (const k of ['', 'anderer,noch_einer']) assert.deepEqual(await lauf(k), basis, String(k));
});
