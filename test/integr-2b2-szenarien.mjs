// Stufe 2b-II (Worker): feste Szenarien für den Rückfalltest. Alle neuen Schalter (fremdwaehrung, ust_kurse) fehlen = aus; erstattung_korrektur und
// fremdwaehrung_sperre sind je Szenario an oder aus. Das Ergebnis (normierte Dokumente des Kontos) muss byte-gleich zum Stand bee6c57 bleiben
// (test/integr-2b2-rueckfall.test.mjs vergleicht gegen test/integr-2b2-rueckfall-golden.json, erzeugt am Stand bee6c57 vor dem Umbau).
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';

const SS = 'whsec_integrationstest_123456';
const SH = 'shopify_secret_test';
const PASS = 'digistore_passphrase_test';
const COPE = 'copecart_shared_secret_test';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };
const J = { 'Content-Type': 'application/json' };

export const SZENARIEN = [
  { name: 'alles_aus', features: [], kern: 'aus' },
  { name: 'sperre', features: ['fremdwaehrung_sperre'], kern: 'aus' },
  { name: 'erstattung', features: ['erstattung_korrektur'], kern: 'an' },
  { name: 'sperre_und_erstattung', features: ['fremdwaehrung_sperre', 'erstattung_korrektur'], kern: 'an' },
];

async function lauf(satz) {
  zuruecksetzen();
  featureSetzen(SZENARIEN.find((s) => s.name === satz).features, 'an', SZENARIEN.find((s) => s.name === satz).kern);
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder({ status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' }));
  // Stripe: EUR, USD, JPY, Erstattung EUR und USD
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_e1', { id: 'pi_e1', amount_received: 11900, currency: 'eur', created: unix(2026, 3, 10), description: 'Coaching' }));
  await stripe(stripeEvt('evt_u1', { id: 'pi_u1', amount_received: 5950, currency: 'usd', created: unix(2026, 3, 11), description: 'Kurs' }));
  await stripe(stripeEvt('evt_j1', { id: 'pi_j1', amount_received: 10000, currency: 'jpy', created: unix(2026, 3, 12) }));
  await stripe(stripeEvt('evt_re1', { id: 're_e1', object: 'refund', amount: 5950, currency: 'eur', status: 'succeeded', payment_intent: 'pi_e1', charge: 'ch_1', created: unix(2026, 5, 12) }, 'refund.created'));
  await stripe(stripeEvt('evt_ru1', { id: 're_u1', object: 'refund', amount: 2975, currency: 'usd', status: 'succeeded', payment_intent: 'pi_u1', charge: 'ch_2', created: unix(2026, 5, 13) }, 'refund.created'));
  // Kleinunternehmer-Stripe (zweites Konto-Setting): USD
  config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  await stripe(stripeEvt('evt_k1', { id: 'pi_k1', amount_received: 5950, currency: 'usd', created: unix(2026, 4, 11), description: 'KU' }));
  await stripe(stripeEvt('evt_ke1', { id: 'pi_ke1', amount_received: 2000, currency: 'eur', created: unix(2026, 4, 12), description: 'KU eur' }));
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  // PayPal USD und EUR, Erstattung USD
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const cap = (id, wert, cur) => JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-09-23T09:00:00Z', resource: { id: 'CAP-' + id, amount: { value: wert, currency_code: cur } } });
  await post('paypal', cap('E1', '49.00', 'USD'), H());
  await post('paypal', cap('E2', '49.00', 'EUR'), H());
  await post('paypal', JSON.stringify({ id: 'E3', event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-10-01T09:00:00Z', resource: { id: 'RF-1', amount: { value: '10.00', currency_code: 'USD' }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP-E1' }] } }), H());
  // Mollie USD
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_m1', { id: 'tr_m1', status: 'paid', amount: { value: '119.00', currency: 'USD' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  api.mollie.set('tr_m2', { id: 'tr_m2', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  await post('mollie', new URLSearchParams({ id: 'tr_m2' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  // Digistore24 und CopeCart USD / EUR
  config('digistore24', { passphrase: S(PASS) }, '19');
  const digi = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-03-10', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'EUR', ...extra });
  await digistore(digi());
  await digistore(digi({ transaction_id: 't2', order_id: 'O2', currency: 'USD' }));
  config('copecart', { webhook_secret: S(COPE) }, '19');
  await cope({ event_type: 'payment.made', transaction_id: 'c1', order_id: 'CO1', transaction_earned_amount: 100, transaction_currency: 'EUR', transaction_date: '2026-03-10T10:00:00Z', product_name: 'Kurs', payment_status: 'paid' });
  await cope({ event_type: 'payment.made', transaction_id: 'c2', order_id: 'CO2', transaction_earned_amount: 100, transaction_currency: 'USD', transaction_date: '2026-03-10T10:00:00Z', product_name: 'Kurs', payment_status: 'paid' });
  // Shopify EUR und USD
  config('shopify', { webhook_secret: S(SH) }, '19');
  const o1 = shopifySigniert('orders/paid', { id: 4711, name: '#1', total_price: '119.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-03-10T12:00:00+01:00', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o1.body, o1.headers);
  const o2 = shopifySigniert('orders/paid', { id: 4712, name: '#2', total_price: '40.00', currency: 'USD', presentment_currency: 'USD', email: 'k@example.com', processed_at: '2026-03-10T12:00:00+01:00', line_items: [{ title: 'Tasse' }], shipping_address: { country_code: 'US' } }, SH);
  await post('shopify', o2.body, o2.headers);
  // Ablefy USD und EUR
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'AB1', id: 'p1', created_at: '10.03.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' } }), J);
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'AB2', id: 'p2', created_at: '10.03.2026 14:54', revenue: '119.00', currency: 'USD', product: { name: 'Kurs' } }), J);
  return dump();
}

// Normierte Dokumente des Kontos: createdAt und heutiges Datum maskiert, zufällige IDs (ohne dedupKey) fortlaufend nummeriert
export function dump() {
  const heute = new Date().toISOString().slice(0, 10);
  const pfade = [...docs.keys()].filter((p) => p.startsWith(`users/${USER}/dokumente/`));
  let n = 0;
  const idMap = new Map();
  const norm = (pfad) => { const id = pfad.split('/').pop(); if (/^beleg_webhook_\d{10,}_[0-9a-f]{8}$/.test(id)) { if (!idMap.has(id)) idMap.set(id, `ZUFALL_${++n}`); return idMap.get(id); } return id; };
  const out = {};
  for (const p of pfade) norm(p);
  for (const p of pfade) {
    let t = JSON.stringify(dekodiereFelder(docs.get(p)));
    for (const [alt, neu] of idMap) t = t.split(alt).join(neu);
    t = t.replace(/"createdAt":"[^"]*"/g, '"createdAt":"T"').replace(/"kern_version":"[^"]*"/g, '"kern_version":"KV"').split(heute).join('HEUTE');
    out[norm(p)] = JSON.parse(t);
  }
  // Tagesbuchung (tagesdaten) des Kontos: Summen und Beschreibungen
  const tag = {};
  for (const [p, f] of docs) if (p.startsWith(`users/${USER}/tagesdaten/`)) tag[p.split('/').pop()] = JSON.parse(JSON.stringify(dekodiereFelder(f)).split(heute).join('HEUTE'));
  return { dokumente: Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))), tagesdaten: tag };
}

export async function alleSzenarien() {
  const res = {};
  for (const s of SZENARIEN) res[s.name] = await lauf(s.name);
  return res;
}
