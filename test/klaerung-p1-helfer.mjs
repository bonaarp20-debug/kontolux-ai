// Gemeinsame Bausteine der P1-Tests (Klärungsweg P1, Datum der Webhook-Einnahmen): alle acht Handler mit einer normalen Einnahme, Kern an oder aus.
// In-Memory-Firestore von integr-s1-helfer.mjs, echter Kern. Keine Netzzugriffe, keine echten Daten.
import crypto from 'node:crypto';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen as zuruecksetzenRoh, config, post, belege, S, stripeSigniert, shopifySigniert, featureSetzen, docs, USER, env, api } from './integr-s1-helfer.mjs';
export { config, post, belege, S, stripeSigniert, shopifySigniert, featureSetzen, docs, USER, env, api, kodiereFelder, dekodiereFelder };

export const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
export const PROFIL_KU = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
export const SS = 'whsec_p1_datum_123456';
export const SH = 'shopify_secret_p1';
const PASS = 'digistore_passphrase_p1';
const COPE = 'copecart_secret_p1';
export const J = { 'Content-Type': 'application/json' };
const H = () => ({ ...J, 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
export const dek = (f) => dekodiereFelder(f);

// Kern 'an' oder 'aus'; Profil bestätigt oder nicht
export function aufbau({ kern = 'an', profil = true } = {}) {
  zuruecksetzenRoh(); plattformCacheLeeren(); delete env.STEUERKERN_MODUS;
  featureSetzen([], 'an', kern === 'an' ? 'an' : 'aus');
  if (kern === 'an') env.STEUERKERN_MODUS = 'an';
  if (profil) docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(profil === true ? PROFIL : profil));
}
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { ...J, 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };

// Alle Handler mit einer normalen Einnahme (Satz laut Einstellung). Zeitstempel kurz nach Mitternacht Berlin, der Tag im UTC wäre ein anderer:
// 30.09.2026 22:30 UTC = 01.10.2026 00:30 in Berlin (Quartalswechsel).
export const NACHT_UTC = '2026-09-30T22:30:00Z';
export async function alleHandler(setting) {
  config('stripe', { stripe_signing_secret: S(SS) }, setting);
  const body = JSON.stringify({ id: 'evt_p1', type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_p1', amount_received: 11900, currency: 'eur', created: Math.floor(Date.parse(NACHT_UTC) / 1000), description: 'Coaching' } } });
  await post('stripe', body, stripeSigniert(body, SS));
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, setting);
  await post('paypal', JSON.stringify({ id: 'PP1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: NACHT_UTC, resource: { id: 'CAP-1', amount: { value: '119.00', currency_code: 'EUR' } } }), H());
  config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
  api.mollie.set('tr_p1', { id: 'tr_p1', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: NACHT_UTC, metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_p1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  config('digistore24', { passphrase: S(PASS) }, setting);
  await digistore({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-10-20', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'EUR' });
  config('copecart', { webhook_secret: S(COPE) }, setting);
  await cope({ event_type: 'payment.made', transaction_id: 'c1', order_id: 'CO1', transaction_earned_amount: 100, transaction_currency: 'EUR', transaction_date: '2026-10-21T10:00:00Z', product_name: 'Kurs', payment_status: 'paid' });
  config('shopify', { webhook_secret: S(SH) }, setting);
  const o = shopifySigniert('orders/paid', { id: 4711, name: '#1', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: NACHT_UTC, line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  config('ablefy', { verkaufsmodell: S('eigener_name') }, setting);
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'AB1', id: 'p1', success_date: '2026-10-22T10:00:00Z', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' } }), J);
}
export const QUELLEN = ['stripe_webhook', 'paypal_webhook', 'mollie_webhook', 'digistore24_webhook', 'copecart_webhook', 'shopify_webhook', 'ablefy_webhook'];
export const ZEITZONE = { stripe_webhook: '2026-10-01', paypal_webhook: '2026-10-01', mollie_webhook: '2026-10-01', shopify_webhook: '2026-10-01', digistore24_webhook: '2026-10-20', copecart_webhook: '2026-10-21', ablefy_webhook: '2026-10-22' };

