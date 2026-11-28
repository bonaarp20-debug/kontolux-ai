// Korrektur nach Gegenlesung AR (N2): weitere Payload-Formen für den Rückfalltest. Die Szenarien der ersten Datei (integr-2b2-szenarien.mjs) fahren nur einfache Payloads. Hier kommen dazu:
// Shopify mit total_price_set.presentment_money (Inland, Ausland, Gateway), Stripe mit latest_charge und balance_transaction (ohne API-Schlüssel), PayPal mit seller_receivable_breakdown und
// seller_payable_breakdown, Mollie mit settlementAmount, Teilerstattungen 50 + 50 und Mollie-Rückbuchung. Alle neuen Schalter fehlen = aus; das Ergebnis muss byte-gleich zum Stand bee6c57 sein
// (Golden test/integr-2b2-rueckfall-formen-golden.json, erzeugt an einem frischen Checkout von bee6c57). Die Freigabe SHOPIFY_FREMD_FREIGABE ist gesetzt: sie darf bei ausgeschalteten Schaltern nichts ändern.
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen, env } from './integr-s1-helfer.mjs';
import { kodiereFelder } from '../regel/firestore.js';
import { dump, SZENARIEN } from './integr-2b2-szenarien.mjs';

const SS = 'whsec_integrationstest_123456';
const SH = 'shopify_secret_test';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

async function lauf(satz) {
  const s = SZENARIEN.find((x) => x.name === satz);
  zuruecksetzen();
  env.SHOPIFY_FREMD_FREIGABE = 'an';
  featureSetzen(s.features, 'an', s.kern);
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder({ status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' }));
  // Stripe: latest_charge und balance_transaction (in Euro und in USD), Teilerstattungen 50 + 50, Erstattung in USD
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_f1', { id: 'pi_f1', amount_received: 10000, currency: 'eur', created: unix(2026, 3, 10), description: 'Coaching', latest_charge: 'ch_f1', balance_transaction: { id: 'txn_f1', currency: 'eur', amount: 10000, fee: 180 } }));
  await stripe(stripeEvt('evt_f2', { id: 'pi_f2', amount_received: 5950, currency: 'usd', created: unix(2026, 3, 11), description: 'Kurs', latest_charge: 'ch_f2', balance_transaction: { id: 'txn_f2', currency: 'eur', amount: 5120, fee: 180, exchange_rate: 0.8603 } }));
  await stripe(stripeEvt('evt_fr1', { id: 're_f1', object: 'refund', amount: 5000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_f1', charge: 'ch_f1', created: unix(2026, 5, 12), balance_transaction: 'txn_r1' }, 'refund.created'));
  await stripe(stripeEvt('evt_fr2', { id: 're_f2', object: 'refund', amount: 5000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_f1', charge: 'ch_f1', created: unix(2026, 5, 13), balance_transaction: 'txn_r2' }, 'refund.created'));
  await stripe(stripeEvt('evt_fr3', { id: 're_f3', object: 'refund', amount: 2975, currency: 'usd', status: 'succeeded', payment_intent: 'pi_f2', charge: 'ch_f2', created: unix(2026, 5, 14), balance_transaction: 'txn_r3' }, 'refund.created'));
  // PayPal: Aufschlüsselungen (Zahlung in USD mit Euro-Gutschrift, Erstattung mit seller_payable_breakdown)
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const cap = (id, wert, cur, extra = {}) => JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-09-23T09:00:00Z', resource: { id: 'CAP-' + id, amount: { value: wert, currency_code: cur }, ...extra } });
  await post('paypal', cap('F1', '49.00', 'USD', { seller_receivable_breakdown: { gross_amount: { currency_code: 'EUR', value: '42.10' }, paypal_fee_in_receivable_currency: { currency_code: 'EUR', value: '1.20' }, receivable_amount: { currency_code: 'EUR', value: '40.90' }, exchange_rate: { value: '0.8592' } } }), H());
  await post('paypal', cap('F2', '49.00', 'EUR', { seller_receivable_breakdown: { gross_amount: { currency_code: 'EUR', value: '49.00' }, paypal_fee: { currency_code: 'EUR', value: '1.80' }, net_amount: { currency_code: 'EUR', value: '47.20' } } }), H());
  await post('paypal', JSON.stringify({ id: 'F3', event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-10-01T09:00:00Z', resource: { id: 'RF-F1', amount: { value: '10.00', currency_code: 'USD' }, seller_payable_breakdown: { gross_amount: { currency_code: 'USD', value: '10.00' }, net_amount_in_receivable_currency: { currency_code: 'EUR', value: '8.60' } }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP-F1' }] } }), H());
  // Mollie: settlementAmount in Euro bei USD-Zahlung, Teilerstattung und Rückbuchung
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_f1', { id: 'tr_f1', status: 'paid', amount: { value: '119.00', currency: 'USD' }, settlementAmount: { value: '102.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  api.mollie.set('tr_f2', { id: 'tr_f2', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_f1' }).toString(), FORM);
  await post('mollie', new URLSearchParams({ id: 'tr_f2' }).toString(), FORM);
  api.mollie.set('tr_f2', { ...api.mollie.get('tr_f2'), amountRefunded: { value: '20.00', currency: 'EUR' }, amountChargedBack: { value: '10.00', currency: 'EUR' }, _links: {} });
  api.mollieEmbedded.set('tr_f2', {
    refunds: [{ id: 're_mf1', status: 'refunded', amount: { value: '20.00', currency: 'EUR' }, settlementAmount: { value: '-20.00', currency: 'EUR' }, createdAt: '2026-05-12T10:00:00+02:00', description: 'Retoure' }],
    chargebacks: [{ id: 'chb_mf1', amount: { value: '10.00', currency: 'EUR' }, createdAt: '2026-06-02T10:00:00+02:00', reason: { description: 'Streit' } }],
  });
  await post('mollie', new URLSearchParams({ id: 'tr_f2' }).toString(), FORM);
  // Shopify: Shop in EUR, Kunde zahlt in USD/PLN (presentment_money), Inland und Ausland, mit und ohne Gateway, channel_liable an tax_lines
  config('shopify', { webhook_secret: S(SH) }, '19');
  const best = (id, land, wk, extra = {}) => ({ id, name: `#${id}`, total_price: '36.50', currency: 'EUR', presentment_currency: wk, total_price_set: { shop_money: { amount: '36.50', currency_code: 'EUR' }, presentment_money: { amount: wk === 'PLN' ? '155.00' : '40.00', currency_code: wk } }, email: 'k@example.com', processed_at: '2026-03-10T12:00:00+01:00', line_items: [{ title: 'Tasse' }], ...(land ? { shipping_address: { country_code: land }, billing_address: { country_code: land } } : {}), ...extra });
  for (const [id, land, wk, extra] of [
    [6001, 'DE', 'USD', { payment_gateway_names: ['shopify_payments'] }],
    [6002, 'PL', 'PLN', { payment_gateway_names: ['shopify_payments'] }],
    [6003, 'US', 'USD', { payment_gateway_names: ['Global-e'] }],
    [6004, null, 'USD', {}],
    [6005, 'DE', 'USD', { payment_gateway_names: ['klarna'], tax_lines: [{ rate: 0.19, price: '5.83', channel_liable: true }] }],
  ]) { const o = shopifySigniert('orders/paid', best(id, land, wk, extra), SH); await post('shopify', o.body, o.headers); }
  const r = shopifySigniert('refunds/create', { id: 9001, order_id: 6001, created_at: '2026-04-10T12:00:00+01:00', transactions: [{ amount: '10.00', currency: 'EUR', kind: 'refund', status: 'success' }], refund_line_items: [] }, SH);
  await post('shopify', r.body, r.headers);
  delete env.SHOPIFY_FREMD_FREIGABE;
  return dump();
}

export async function alleFormenSzenarien() {
  const res = {};
  for (const s of SZENARIEN) res[s.name] = await lauf(s.name);
  return res;
}
