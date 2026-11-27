// Integrationen Stufe 1, Fehler 2 (Fremdwährung, Sofortmaßnahme) und Fehler 5 (Shopify-Erstattung ohne Geldfluss).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, belege, w, S, stripeSigniert, shopifySigniert, api, docs } from './integr-s1-helfer.mjs';

const SATZ_OFFEN = 'Steuersatz offen:';
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const SS = 'whsec_integrationstest_123456';
async function stripe(body) { return post('stripe', body, stripeSigniert(body, SS)); }

test('Stripe USD: Betrag unverändert, Hinweis mit Währung und Originalbetrag im Buchungstext, Satz bleibt offen (Regelbesteuerte)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const r = await stripe(stripeEvt('evt_usd', { id: 'pi_usd', amount_received: 5000, currency: 'usd', created: 1790000000, description: 'Coaching' }));
  assert.equal(r.status, 200, r.text);
  const b = belege('stripe_webhook')[0];
  assert.equal(w(b, 'betrag'), 50);
  assert.match(w(b, 'buchungstext'), /Fremdwährung: 50,00 USD, nicht in Euro umgerechnet, bitte prüfen/);
  assert.ok(w(b, 'buchungstext').includes(SATZ_OFFEN));
  assert.equal(w(b, 'kategorie'), undefined, 'kein Satz aus der Einstellung');
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.match(w(b, 'name'), /\(USD\)/);
});

test('Stripe JPY (ohne Nachkommastellen): 1000 JPY bleiben 1000, nicht 10', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_jpy', { id: 'pi_jpy', amount_received: 1000, currency: 'jpy', created: 1790000000 }));
  const b = belege('stripe_webhook')[0];
  assert.equal(w(b, 'betrag'), 1000);
  assert.match(w(b, 'buchungstext'), /Fremdwährung: 1000 JPY/);
});

test('Stripe KWD (drei Nachkommastellen): 12340 → 12,34', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_kwd', { id: 'pi_kwd', amount_received: 12340, currency: 'kwd', created: 1790000000 }));
  assert.equal(w(belege('stripe_webhook')[0], 'betrag'), 12.34);
});

test('Stripe ISK (Sonderfall, zwei Stellen mit 00): 50000 → 500', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_isk', { id: 'pi_isk', amount_received: 50000, currency: 'isk', created: 1790000000 }));
  assert.equal(w(belege('stripe_webhook')[0], 'betrag'), 500);
});

test('Stripe USD als Kleinunternehmer: nur Hinweis, Kategorie steuerfrei bleibt', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  await stripe(stripeEvt('evt_usd_ku', { id: 'pi_usd_ku', amount_received: 5000, currency: 'usd', created: 1790000000 }));
  const b = belege('stripe_webhook')[0];
  assert.match(w(b, 'buchungstext'), /Fremdwährung: 50,00 USD/);
  assert.ok(!w(b, 'buchungstext').includes(SATZ_OFFEN));
  assert.equal(w(b, 'kategorie'), 'Einnahmen steuerfrei');
});

test('Stripe EUR unverändert: 119 €, Satz 19 %, kein Hinweis', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_eur', { id: 'pi_eur', amount_received: 11900, currency: 'eur', created: 1790000000 }));
  const b = belege('stripe_webhook')[0];
  assert.equal(w(b, 'betrag'), 119);
  assert.equal(w(b, 'kategorie'), 'Einnahmen 19%');
  assert.ok(!/Fremdwährung/.test(w(b, 'buchungstext')));
});

test('Stripe-Erstattung in JPY: Betrag ohne Teilung durch 100, Hinweis im Buchungstext', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_rj', { id: 're_jpy', object: 'refund', amount: 500, currency: 'jpy', status: 'succeeded', charge: 'ch_1', created: 1790000000 }, 'refund.created'));
  const b = belege('stripe_webhook')[0];
  assert.equal(w(b, 'betrag'), 500);
  assert.match(w(b, 'buchungstext'), /Fremdwährung: 500 JPY/);
});

test('PayPal USD: Hinweis, Satz offen; EUR unverändert', async () => {
  zuruecksetzen();
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const H = { 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() };
  const cap = (id, wert, cur) => JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-09-23T09:00:00Z', resource: { id: 'CAP-' + id, amount: { value: wert, currency_code: cur } } });
  await post('paypal', cap('E1', '49.00', 'USD'), H);
  await post('paypal', cap('E2', '49.00', 'EUR'), H);
  const liste = belege('paypal_webhook');
  const usd = liste.find((b) => /USD/.test(String(w(b, 'buchungstext'))));
  const eur = liste.find((b) => !/USD/.test(String(w(b, 'buchungstext'))));
  assert.ok(usd, 'Fremdwährung gekennzeichnet');
  assert.equal(w(usd, 'betrag'), 49);
  assert.equal(w(usd, 'kategorie'), undefined);
  assert.equal(w(eur, 'kategorie'), 'Einnahmen 19%');
});

test('Mollie USD: Hinweis und offener Satz', async () => {
  zuruecksetzen(); config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_usd', { id: 'tr_usd', status: 'paid', amount: { value: '59.50', currency: 'USD' }, description: 'Workshop', paidAt: '2026-09-20T10:00:00+02:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_usd' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  const b = belege('mollie_webhook')[0];
  assert.equal(w(b, 'betrag'), 59.5);
  assert.match(w(b, 'buchungstext'), /Fremdwährung: 59,50 USD/);
  assert.equal(w(b, 'kategorie'), undefined);
});

test('Shopify: Shopwährung USD gekennzeichnet (Satz offen), EUR-Shop unverändert', async () => {
  zuruecksetzen();
  const SECRET = 'shopify_signaturschluessel_1234567890';
  config('shopify', { webhook_secret: S(SECRET) }, '19');
  const order = (id, cur) => ({ id, name: '#' + id, total_price: '59.90', currency: cur, email: 'k@example.com', processed_at: '2026-09-24T12:00:00+02:00', line_items: [{ title: 'Tasse' }] });
  for (const [id, cur] of [[1, 'USD'], [2, 'EUR']]) { const x = shopifySigniert('orders/paid', order(id, cur), SECRET); await post('shopify', x.body, x.headers); }
  const liste = belege('shopify_webhook');
  const usd = liste.find((b) => w(b, 'rechnungsnr') === '#1'), eur = liste.find((b) => w(b, 'rechnungsnr') === '#2');
  assert.match(w(usd, 'buchungstext'), /Fremdwährung: 59,90 USD/);
  assert.equal(w(usd, 'kategorie'), undefined);
  assert.equal(w(eur, 'kategorie'), 'Einnahmen 19%');
  assert.ok(!/Fremdwährung/.test(w(eur, 'buchungstext')));
});

test('Digistore24 mit currency=USD: Hinweis, Satz offen', async () => {
  zuruecksetzen();
  const PASS = 'digistore_passphrase_test';
  config('digistore24', { passphrase: S(PASS) }, '19');
  const felder = { event: 'on_payment', api_mode: 'live', transaction_id: '3999938', order_id: 'O1', transaction_date: '2026-09-21', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'USD' };
  const basis = Object.keys(felder).filter((k) => felder[k] !== '' && felder[k] !== '0').sort().map((k) => `${k}=${felder[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  const r = await post('digistore24', new URLSearchParams({ ...felder, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.text, 'OK');
  const b = belege('digistore24_webhook')[0];
  assert.match(w(b, 'buchungstext'), /Fremdwährung: .* USD, nicht in Euro umgerechnet/);
  assert.equal(w(b, 'kategorie'), undefined);
});

test('CopeCart mit transaction_currency=USD: Hinweis, Satz offen', async () => {
  zuruecksetzen();
  const SECRET = 'copecart_shared_secret_test';
  config('copecart', { webhook_secret: S(SECRET) }, '19');
  const body = JSON.stringify({ event_type: 'payment.made', order_id: 'o1', transaction_id: 't1', transaction_type: 'sale', transaction_amount: 119.0, transaction_earned_amount: 85.0, transaction_currency: 'USD', transaction_date: '2026-09-22T20:40:07+02:00', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' });
  const r = await post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', SECRET).update(body).digest('base64') });
  assert.equal(r.text, 'OK');
  const b = belege('copecart_webhook')[0];
  assert.match(w(b, 'buchungstext'), /Fremdwährung: .* USD/);
  assert.equal(w(b, 'kategorie'), undefined);
});

test('Ablefy mit currency=CHF: Hinweis, Satz offen; EUR unverändert', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const J = { 'Content-Type': 'application/json' };
  const z = (id, cur) => JSON.stringify({ event: 'order.one_time.paid', order_id: id, created_at: '25.06.2026 14:54', revenue: '119.00', currency: cur, product: { name: 'Kurs' } });
  await post('ablefy', z('A1', 'CHF'), J);
  await post('ablefy', z('A2', 'EUR'), J);
  const liste = belege('ablefy_webhook');
  assert.match(w(liste.find((b) => /CHF/.test(String(w(b, 'buchungstext')))), 'buchungstext'), /Fremdwährung: 119,00 CHF/);
  assert.equal(liste.filter((b) => w(b, 'kategorie') === 'Einnahmen 19%').length, 1);
});

// ── Fehler 5: Shopify-Erstattung ohne Geldfluss ──────────────────────────────────────────────────────────
test('Shopify-Erstattung: Rücknahme ins Lager (keine Transaktion) und gescheiterte/ausstehende Erstattung werden nicht gebucht, erfolgreiche schon', async () => {
  zuruecksetzen();
  const SECRET = 'shopify_signaturschluessel_1234567890';
  config('shopify', { webhook_secret: S(SECRET) }, '19');
  const positionen = [{ subtotal: '10.00', total_tax: '1.90' }];
  const senden = async (refund) => { const x = shopifySigniert('refunds/create', { order_id: 5, created_at: '2026-09-25T10:00:00+02:00', ...refund }, SECRET); return post('shopify', x.body, x.headers); };
  let r = await senden({ id: 1, refund_line_items: positionen, transactions: [] });
  assert.equal(r.status, 200);
  await senden({ id: 2, refund_line_items: positionen, transactions: [{ kind: 'refund', status: 'failure', amount: '11.90' }] });
  await senden({ id: 3, refund_line_items: positionen, transactions: [{ kind: 'refund', status: 'pending', amount: '11.90' }] });
  await senden({ id: 4, refund_line_items: positionen });
  assert.equal(belege('shopify_webhook').length, 0, 'keine Abflüsse ohne erfolgreiche Geldtransaktion');
  await senden({ id: 5, refund_line_items: positionen, transactions: [{ kind: 'refund', status: 'success', amount: '11.90' }] });
  const liste = belege('shopify_webhook');
  assert.equal(liste.length, 1);
  assert.equal(w(liste[0], 'betrag'), 11.9);
  assert.equal(w(liste[0], 'typ'), 'rechnung_eingehend');
});

test('N8: Währungsangabe "EURO" gilt als Euro (kein Hinweis, Satz bleibt)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await post('ablefy', JSON.stringify({ event: 'order.one_time.paid', order_id: 'N8', created_at: '25.06.2026 14:54', revenue: '119.00', currency: 'Euro', product: { name: 'Kurs' } }), { 'Content-Type': 'application/json' });
  const b = belege('ablefy_webhook')[0];
  assert.equal(w(b, 'kategorie'), 'Einnahmen 19%');
  assert.ok(!/Fremdwährung/.test(w(b, 'buchungstext')));
});

test('N12: Shopify-Erstattung ohne Geldfluss bucht nichts und hinterlässt den Empfangsnachweis "ohne_betrag" (kein Fehler in der Karte)', async () => {
  zuruecksetzen();
  const SECRET = 'shopify_signaturschluessel_1234567890';
  config('shopify', { webhook_secret: S(SECRET) }, '19');
  const x = shopifySigniert('refunds/create', { id: 91, order_id: 5, created_at: '2026-09-25T10:00:00+02:00', refund_line_items: [{ subtotal: '10.00', total_tax: '1.90' }], transactions: [] }, SECRET);
  const r = await post('shopify', x.body, x.headers);
  assert.equal(r.status, 200);
  assert.equal(belege('shopify_webhook').length, 0);
  assert.equal(w(docs.get(`users/testuser123/webhook_secrets/shopify`), 'letzter_empfang_art'), 'ohne_betrag');
});
