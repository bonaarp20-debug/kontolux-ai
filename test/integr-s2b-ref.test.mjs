// Integrationen Stufe 2b-I (Worker), S1: plattform_ref an jeder neuen Einnahme der acht Plattformen (ohne Schalter). In-Memory-Firestore und nachgebaute Plattformen wie in integr-s1-*.test.mjs. Kein Netz, keine echten Daten, keine Secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { steuerGueltig } from '../regel/drift.js';
import { zuruecksetzen, config, post, belege, w, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded', extra = {}) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj }, ...extra });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle))
  .map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f), f }));
const PROFIL = (status = 'regel') => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });

// Konto mit allem, was der Schalter braucht: config/features (kern_max an), Zustimmung zur Fassung B, bestätigtes Profil
function bereit({ features = ['erstattung_korrektur'], kern = 'an', agb = true, status = 'regel', profil = true } = {}) {
  featureSetzen(features, 'an', kern);
  if (agb) setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (profil) setze(`users/${USER}/steuerprofil/aktuell`, PROFIL(status));
}
const stripeKonto = (satz = '19') => config('stripe', { stripe_signing_secret: S(SS) }, satz);
const stripeZahlung = (pi = 'pi_1', euro = 119, t = [2026, 3, 10], extra = {}) => stripe(stripeEvt('evt_' + pi, { id: pi, amount_received: Math.round(euro * 100), currency: 'eur', created: unix(...t), description: 'Coaching', ...extra }));
const stripeErstattung = (re = 're_1', pi = 'pi_1', euro = 59.5, t = [2026, 5, 12], extra = {}) => stripe(stripeEvt('evt_' + re, { id: re, object: 'refund', amount: Math.round(euro * 100), currency: 'eur', status: 'succeeded', payment_intent: pi, charge: 'ch_1', created: unix(...t), ...extra }, 'refund.created'));
const erstattungen = (quelle = 'stripe_webhook') => alleDok(quelle).filter((x) => x.d.typ === 'rechnung_eingehend');
const einnahmen = (quelle = 'stripe_webhook') => alleDok(quelle).filter((x) => x.d.typ === 'rechnung_ausgehend');

const ALTE_FELDER = ['name', 'typ', 'betrag', 'absender', 'rechnungsnr', 'manuell', 'bezahlt', 'mwst_satz', 'createdAt', 'quelle', 'bezahlt_am', 'buchungstext', 'betrag_netto', 'gebuchter_tag'].sort();

// ── S1 plattform_ref ─────────────────────────────────────────────────────────────────────────────────────
test('S1: jede neue Einnahme trägt plattform_ref (Stripe: PaymentIntent), auch ohne jeden Schalter; die Altfelder bleiben gleich', async () => {
  zuruecksetzen(); stripeKonto();
  await stripeZahlung('pi_s1');
  const e = einnahmen()[0];
  assert.equal(e.d.plattform_ref, 'stripe:pi_s1');
  const rest = Object.keys(e.d).filter((k) => k !== 'plattform_ref' && k !== 'sachkonto');
  assert.deepEqual(rest.sort(), [...ALTE_FELDER, 'kategorie'].sort(), 'sonst keine neuen Felder an der Einnahme');
});

test('S1: die gescheiterte-Erstattung-Gegenbuchung (Einnahme ohne Verkauf) trägt kein plattform_ref', async () => {
  zuruecksetzen(); stripeKonto();
  await stripeErstattung('re_f', 'pi_1', 10, [2026, 5, 12], { status: 'pending' });
  await stripe(stripeEvt('evt_fail', { id: 're_f', object: 'refund', amount: 1000, currency: 'eur', status: 'failed', payment_intent: 'pi_1' }, 'refund.failed', { created: unix(2026, 5, 13) }));
  const g = einnahmen()[0];
  assert.ok(g, 'Gegenbuchung vorhanden');
  assert.equal(g.d.plattform_ref, undefined);
});

test('S1: PayPal, Shopify, Mollie, Digistore24, CopeCart und Ablefy setzen plattform_ref an der Einnahme', async () => {
  zuruecksetzen();
  // PayPal
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const H = { 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() };
  await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-03-10T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' } } }), H);
  assert.equal(einnahmen('paypal_webhook')[0].d.plattform_ref, 'paypal:CAP1');
  // Shopify
  const SH = 'shopify_signaturschluessel_1234567890';
  config('shopify', { webhook_secret: S(SH) }, '19');
  const x = shopifySigniert('orders/paid', { id: 4711, name: '#1', total_price: '119.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-03-10T12:00:00+01:00', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', x.body, x.headers);
  assert.equal(einnahmen('shopify_webhook')[0].d.plattform_ref, 'shopify:4711');
  // Mollie
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_m1', { id: 'tr_m1', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(einnahmen('mollie_webhook')[0].d.plattform_ref, 'mollie:tr_m1');
  // Digistore24
  config('digistore24', { passphrase: S(PASS) }, '19');
  await digistore(zahlungDigi());
  assert.equal(einnahmen('digistore24_webhook')[0].d.plattform_ref, 'digistore24:O1');
  config('copecart', { webhook_secret: S(COPE) }, '19');
  // CopeCart
  await cope({ event_type: 'payment.made', order_id: 'co1', transaction_id: 'ct1', transaction_amount: 119, transaction_earned_amount: 100, transaction_currency: 'EUR', transaction_date: '2026-03-10T12:00:00+01:00', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' });
  assert.equal(einnahmen('copecart_webhook')[0].d.plattform_ref, 'copecart:co1');
  // Ablefy
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await post('ablefy', JSON.stringify({ event: 'order.one_time.paid', order_id: 'A-1', created_at: '10.03.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' } }), { 'Content-Type': 'application/json' });
  assert.equal(einnahmen('ablefy_webhook')[0].d.plattform_ref, 'ablefy:A-1');
});

// Digistore24 und CopeCart (Signaturen wie in den Stufe-1-Tests)
const PASS = 'digistore_passphrase_test';
const COPE = 'copecart_shared_secret_test';
const zahlungDigi = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-03-10', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'EUR', ...extra });
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };


test('S1 SumUp: plattform_ref sumup:<transaction_id> an der Zahlung (Abruf), keiner an der Erstattung', async () => {
  zuruecksetzen();
  const { worker, env, ctx, kvMap } = await import('./integr-s1-helfer.mjs');
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  api.sumupTransaktionen.push({ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 119, timestamp: '2026-03-10T10:00:00.000Z', payment_type: 'POS' });
  api.sumupTransaktionen.push({ transaction_id: 'tx-2', transaction_code: 'C1', type: 'REFUND', status: 'SUCCESSFUL', amount: 30, timestamp: '2026-05-12T10:00:00.000Z', payment_type: 'POS' });
  await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
  assert.equal(einnahmen('sumup_webhook')[0].d.plattform_ref, 'sumup:tx-1');
  assert.equal(alleDok('sumup_webhook').find((x) => x.d.typ === 'rechnung_eingehend').d.plattform_ref, undefined);
});
