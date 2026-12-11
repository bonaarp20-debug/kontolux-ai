// Schritt 2 „Steuersatz je Buchung“ (06.12.2026): Szenarien für alle Plattformen durch die echten Webhook-Handler (In-Memory-Firestore aus integr-s1-helfer.mjs).
// Bewusst OHNE Import neuer Module (satzquelle.js): dieselbe Datei erzeugt die Golden-Datei auch gegen den alten Stand (Worker main c0a941e), siehe satz-einbau-golden.test.mjs.
// Keine Netzzugriffe, keine echten Daten.
import crypto from 'node:crypto';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { plattformDatenPruefen, plattformDatenSignieren } from '../regel/plattform-signatur.js';
import { stripeRueckAlteIds } from './paypal-rueck-golden.mjs';
import { zuruecksetzen as zuruecksetzenRoh, config, post, belege, S, shopifySigniert, stripeSigniert, featureSetzen, docs, USER, env, api, kvMap, worker, ctx, settings } from './integr-s1-helfer.mjs';
import { TEST_SCHLUESSEL } from './plattform-signatur-hilfe.mjs';

export { docs, USER, env, api, S, belege, settings, kodiereFelder, dekodiereFelder, config, post };

export const SS = 'whsec_satz_einbau_123456';
export const SH = 'shopify_satz_einbau_geheimnis_123';
export const PASS = 'digistore_passphrase_test';
export const COPE = 'copecart_shared_secret_test';
export const FREIGABE_VERSION = '2026-11-30-1';
// Feste Uhr (Gegenlesung KERN-B 08.12.2026): Die Golden-Datei wurde am 06.12.2026 erzeugt; der Worker schreibt das Tagesdatum (z. B. herkunft.erfasst_am) in die
// Dokumente. Beide Tests, die die Golden-Datei lesen, stellen Date mit mock.timers auf diesen Tag (nur Date, keine Timer); Produktionscode unverändert.
export const GOLDEN_UHR = Date.parse('2026-12-06T11:00:00.000Z');
export function uhrFestsetzen(mock, after) {
  mock.timers.enable({ apis: ['Date'], now: GOLDEN_UHR });
  after(() => mock.timers.reset());
}
export const PROFIL = (status = 'regel') => ({
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-01-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status, grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'ist' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
});

// Konto: Feature plattform (+ AGB-Fassung B), erstattung_korrektur, mischsatz, mischsatz_b, ku_firmenkunde aus; Kern je Lauf; Profil; HMAC-Schlüssel für plattform_daten.
// satz: undefined = Schalter fehlt, 'an' | 'aus' = gesetzt. extra: weitere Schalter.
export function einrichten({ kern = 'an', satz, status = 'regel', profil = true, extra = [] } = {}) {
  zuruecksetzenRoh();
  plattformCacheLeeren();
  delete env.STEUERKERN_MODUS;
  env.PLATTFORM_DATEN_HMAC_KEY = TEST_SCHLUESSEL;
  featureSetzen(['plattform', 'erstattung_korrektur', 'mischsatz', 'mischsatz_b', ...extra], 'an', kern);
  if (satz !== undefined) {
    const cf = docs.get('config/features');
    cf.features.mapValue.fields.satz_plattform = S(satz);
  }
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  if (kern === 'an') env.STEUERKERN_MODUS = 'an';
  if (profil) docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(PROFIL(status)));
}
export const aufraeumen = () => { delete env.PLATTFORM_DATEN_HMAC_KEY; delete env.STEUERKERN_MODUS; plattformCacheLeeren(); };

const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
export const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
export const PP_H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
export const shopify = (topic, obj) => { const x = shopifySigniert(topic, obj, SH, `wh-${topic.replace('/', '-')}-${obj.id}`); return post('shopify', x.body, x.headers); };
export const mollie = (id) => post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
export function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
export const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };
export const ablefy = (payload) => post('ablefy', JSON.stringify(payload), { 'Content-Type': 'application/json' });

// ── Shopify-Nutzlasten ──────────────────────────────────────────────────────────────────────────────────
const DE = { shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' } };
export const zeile = (id, sku, titel, preis, steuer, rate, extra = {}) => ({ id, sku, title: titel, price: preis, quantity: 1, tax_lines: [{ title: 'MwSt', price: steuer, rate }], ...extra });
export const shopifyBestellung = (extra = {}) => ({
  id: 5001, name: '#5001', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-26T10:15:00+02:00', ...DE,
  total_price: '23.80', total_tax: '3.80', taxes_included: true, payment_gateway_names: ['shopify_payments'],
  line_items: [zeile(1, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)], shipping_lines: [], tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }],
  ...extra,
});
export const shopifyBuch = (extra = {}) => shopifyBestellung({ id: 5002, name: '#5002', total_price: '10.70', total_tax: '0.70',
  line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.70', 0.07)], tax_lines: [{ title: 'MwSt', price: '0.70', rate: 0.07 }], ...extra });
export const shopifyGemischt = (extra = {}) => shopifyBestellung({ id: 5003, name: '#5003', total_price: '34.50', total_tax: '4.50',
  line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.70', 0.07), zeile(2, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)],
  tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }, { title: 'MwSt', price: '0.70', rate: 0.07 }], ...extra });
export const shopifyErstattung = (orderId, betrag, posten = [], extra = {}) => ({ id: 9000 + orderId % 1000, order_id: orderId, currency: 'EUR', processed_at: '2026-11-02T12:00:00+01:00',
  transactions: [{ kind: 'refund', status: 'success', amount: betrag, currency: 'EUR' }], refund_line_items: posten, ...extra });

// ── Mollie ─────────────────────────────────────────────────────────────────────────────────────────────
const ml = (name, betrag, rate, steuer) => ({ type: 'physical', description: name, quantity: 1, totalAmount: { value: betrag, currency: 'EUR' }, vatRate: rate, vatAmount: { value: steuer, currency: 'EUR' } });
export const mollieZahlung = (id, { lines, method = 'creditcard', betrag } = {}) => ({ id, status: 'paid', method, amount: { value: betrag, currency: 'EUR' }, description: 'Bestellung', paidAt: '2026-10-26T10:00:00+01:00',
  metadata: {}, _links: {}, ...(lines ? { lines } : {}), billingAddress: { country: 'DE' } });
export const MOLLIE_19 = [ml('Kurs', '119.00', '19.00', '19.00')];
export const MOLLIE_7 = [ml('Buch', '10.70', '7.00', '0.70')];
export const MOLLIE_GEMISCHT = [ml('Buch', '10.70', '7.00', '0.70'), ml('T-Shirt', '23.80', '19.00', '3.80')];
export async function mollieMitErstattung(id, zahlung, betragErst) {
  api.mollie.set(id, zahlung);
  await mollie(id);
  api.mollie.set(id, { ...zahlung, amountRefunded: { value: betragErst, currency: 'EUR' }, _links: {} });
  api.mollieEmbedded.set(id, { refunds: [{ id: `re_${id}`, status: 'refunded', amount: { value: betragErst, currency: 'EUR' }, createdAt: '2026-11-02T10:00:00+01:00', description: 'Retoure' }], chargebacks: [] });
  await mollie(id);
}

// ── Szenarien (je eines: Konfiguration plus Ereignisse). Alle mit festen Daten, damit Läufe vergleichbar sind. ─────────────────────────────
export const SZENARIEN = {
  stripe: async (setting = '19') => {
    config('stripe', { stripe_signing_secret: S(SS) }, setting);
    await stripe(stripeEvt('evt_pi_1', { id: 'pi_1', amount_received: 11900, currency: 'eur', created: unix(2026, 10, 26), description: 'Coaching', shipping: { address: { country: 'DE' } } }));
    await stripe(stripeEvt('evt_re_1', { id: 're_1', object: 'refund', amount: 5950, currency: 'eur', status: 'succeeded', payment_intent: 'pi_1', charge: 'ch_1', created: unix(2026, 11, 2) }, 'refund.created'));
  },
  paypal: async (setting = '19') => {
    config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, setting);
    await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-10-26T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' } } }), PP_H());
    await post('paypal', JSON.stringify({ id: 'E2', event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-11-02T09:00:00Z', resource: { id: 'REF1', amount: { value: '30.00', currency_code: 'EUR' }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } }), PP_H());
  },
  shopify_19: async (setting = '19') => {
    config('shopify', { webhook_secret: S(SH) }, setting);
    await shopify('orders/paid', shopifyBestellung());
    await shopify('refunds/create', shopifyErstattung(5001, '11.90'));
  },
  shopify_7_bei_19: async (setting = '19') => {
    config('shopify', { webhook_secret: S(SH) }, setting);
    await shopify('orders/paid', shopifyBuch());
  },
  shopify_gemischt: async (setting = '19') => {
    config('shopify', { webhook_secret: S(SH), mischsatz_b_bestaetigt_am: S('2026-11-30T10:00:00.000Z'), mischsatz_b_hinweis_version: S(FREIGABE_VERSION) }, setting);
    await shopify('orders/paid', shopifyGemischt());
    await shopify('refunds/create', shopifyErstattung(5003, '34.50', [
      { line_item: { tax_lines: [{ rate: 0.07 }] }, subtotal: '10.00', total_tax: '0.70' },
      { line_item: { tax_lines: [{ rate: 0.19 }] }, subtotal: '20.00', total_tax: '3.80' }]));
  },
  shopify_ku: async (setting = 'keine') => {
    config('shopify', { webhook_secret: S(SH) }, setting);
    await shopify('orders/paid', shopifyBestellung({ id: 5004, name: '#5004' }));
  },
  mollie_19: async (setting = '19') => {
    config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
    await mollieMitErstattung('tr_s1', mollieZahlung('tr_s1', { lines: MOLLIE_19, betrag: '119.00' }), '20.00');
  },
  mollie_ohne_lines: async (setting = '19') => {
    config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
    await mollieMitErstattung('tr_s0', mollieZahlung('tr_s0', { betrag: '119.00' }), '20.00');
  },
  mollie_gemischt: async (setting = '19') => {
    config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
    await mollieMitErstattung('tr_s2', mollieZahlung('tr_s2', { lines: MOLLIE_GEMISCHT, betrag: '34.50' }), '34.50');
  },
  digistore24: async (setting = '19') => {
    config('digistore24', { passphrase: S(PASS) }, setting);
    const z = { event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-10-26', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '107.00', amount_vendor: '50.00', currency: 'EUR', vat_rate: '7.00' };
    await digistore(z);
    await digistore({ ...z, event: 'on_refund', transaction_date: '2026-11-02', amount_vendor: '-25.00' });
  },
  copecart: async (setting = '19') => {
    config('copecart', { webhook_secret: S(COPE) }, setting);
    const basis = { order_id: 'co1', transaction_id: 'ct1', transaction_currency: 'EUR', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' };
    await cope({ ...basis, event_type: 'payment.made', transaction_amount: 119, transaction_earned_amount: 100, transaction_date: '2026-10-26T12:00:00+01:00' });
    await cope({ ...basis, event_type: 'payment.refunded', transaction_amount: 59.5, transaction_earned_amount: 50, transaction_date: '2026-11-02T12:00:00+01:00' });
  },
  ablefy_eigener_name: async (setting = '19') => {
    config('ablefy', { verkaufsmodell: S('eigener_name') }, setting);
    const z = { event: 'order.one_time.paid', order_id: 'A-1', created_at: '26.10.2026 14:54', revenue: '119.00', vat_rate: '19', vat_amount: '19.00', currency: 'EUR', product: { name: 'Kurs' }, payer: { email: 'p@example.com', country: 'DE' } };
    await ablefy(z);
    await ablefy({ ...z, event: 'refund.successful', created_at: '02.11.2026 10:00', revenue: '59.50', vat_amount: '9.50' });
  },
  ablefy_reseller: async (setting = '19') => {
    config('ablefy', { verkaufsmodell: S('reseller') }, setting);
    await ablefy({ event: 'order.one_time.paid', order_id: 'R-1', created_at: '26.10.2026 14:54', revenue: '107.00', vat_rate: '7', vat_amount: '7.00', currency: 'EUR', product: { name: 'Buch' }, payer: { email: 'p@example.com' } });
  },
  sumup: async (setting = '19') => {
    const seit = '2026-10-25T00:00:00.000Z';
    config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S(seit) }, setting);
    kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
    api.sumupTransaktionen.push({ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 11.9, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' });
    await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
  },
};

// ── Vergleich: alle Dokumente des Kontos, Zeiten neutralisiert ────────────────────────────────────────────────────────────
const JETZT_NAH = (s) => { const t = Date.parse(s); return Number.isFinite(t) && Math.abs(Date.now() - t) < 6 * 3600 * 1000; };
function neutral(v) {
  if (Array.isArray(v)) return v.map(neutral);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (k === 'timestampValue') { o[k] = 'ZEIT'; continue; }
      if (/_(ct|iv)$/.test(k)) { o[k] = 'VERSCHLUESSELT'; continue; } // Verschlüsselung mit Zufalls-IV
      if (k === 'stringValue' && typeof v[k] === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v[k]) && JETZT_NAH(v[k])) { o[k] = 'ZEIT'; continue; }
      o[k] = neutral(v[k]);
    }
    return o;
  }
  return v;
}
// Schnappschuss: Pfad -> neutralisierte Felder (ohne config/features und ohne Ratenbremse). Rechnungsnummern bekommen bei manchen Plattformen einen Zeitanteil: neutralisiert über JETZT_NAH.
// Zufällige Dokument-IDs (UUID, z. B. tagesbuchungen) werden durch UUID#n ersetzt, n nach dem Inhalt sortiert.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export function schnappschuss() {
  const out = {};
  const zufall = new Map();
  for (const p of [...docs.keys()].sort()) {
    if (p === 'config/features') continue;
    const n = neutral(docs.get(p));
    if (UUID.test(p)) { const k = p.replace(UUID, 'UUID'); UUID.lastIndex = 0; if (!zufall.has(k)) zufall.set(k, []); zufall.get(k).push(JSON.stringify(n)); continue; }
    UUID.lastIndex = 0;
    out[p] = n;
  }
  for (const [k, liste] of zufall) liste.sort().forEach((j, i) => { out[`${k}#${i}`] = JSON.parse(j); });
  return out;
}
export async function laufen(name, { kern = 'an', satz, setting, status = 'regel', extra = [] } = {}) {
  einrichten({ kern, satz, status, extra });
  await (setting === undefined ? SZENARIEN[name]() : SZENARIEN[name](setting));
  return stripeErstattungAlteId(schnappschuss());
}
// Gegenlesung B3 (11.12.2026): die Stripe-Erstattung bildet ihre Beleg-ID aus der Refund-ID (stripe_refund_re_1) statt aus event.id (evt_re_1). Das Golden (c0a941e) bleibt;
// für den Vergleich wird die neue ID auf die alte zurückgeführt. Das HMAC-Kennzeichen bindet die Beleg-ID: es wird erst für die neue ID geprüft, dann für die alte neu gebildet.
const belegIdAus = (schluessel) => `beleg_webhook_${crypto.createHash('sha256').update(`${USER}|${schluessel}`).digest('hex').slice(0, 32)}`;
async function stripeErstattungAlteId(snap) {
  const neuId = belegIdAus('stripe_refund_re_1'); const altId = belegIdAus('evt_re_1');
  const pfadNeu = `users/${USER}/dokumente/${neuId}`;
  const f = snap[pfadNeu];
  if (f && f.plattform_daten_sig) {
    const d = dekodiereFelder(f);
    const pr = await plattformDatenPruefen(env, USER, neuId, d.plattform_daten, d.plattform_daten_sig);
    if (!pr.ok) throw new Error('Kennzeichen der Stripe-Erstattung passt nicht zur neuen Beleg-ID');
    f.plattform_daten_sig = kodiereFelder({ s: await plattformDatenSignieren(env, USER, altId, d.plattform_daten) }).s;
  }
  return stripeRueckAlteIds(snap, [['evt_re_1', 're_1']]);
}
export const dok = (quelle, typ) => belege(quelle).map((f) => dekodiereFelder(f)).filter((d) => !typ || d.typ === typ);
