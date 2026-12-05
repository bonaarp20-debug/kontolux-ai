// KU-Prüfung (05.12.2026): gleiche Abläufe für Regelbesteuerte und Kleinunternehmer durch die echten Webhook-Handler (In-Memory-Firestore aus integr-s1-helfer.mjs,
// nachgebaute Plattform-APIs, echter Kern). Sechs live geprüfte Plattformen: Stripe, SumUp, Shopify, Mollie, Digistore24, PayPal.
// Je Plattform: Zahlung 119,00 (März), Teilerstattung 30,00 (Mai), wo die Plattform sie meldet eine Rückbuchung 10,00 (Juni). Kein Netz, keine echten Daten, keine Secrets.
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { kernModusCacheLeeren } from '../regel/kern-modus.js';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen, kvMap, env, worker, ctx } from './integr-s1-helfer.mjs';

export { K, docs, USER, env, api, S, config, post, featureSetzen, kodiereFelder, dekodiereFelder };

export const PROFIL = (status, extra = {}) => ({
  version: 1, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-02T10:00:00.000Z',
  status_verlauf: typeof status === 'string' ? [{ gueltig_ab: '2025-01-01', status, grund: 'beginn' }] : status,
  versteuerung_verlauf: [{ gueltig_ab: '2025-01-01', art: 'ist' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2025-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
  ...extra,
});

const SS = 'whsec_kupruefung_123456';
const SH = 'shopify_secret_kupruefung_123456';
const PASS = 'digistore_passphrase_kupruefung';
const unix = (iso) => Math.floor(Date.parse(iso) / 1000);
const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const stripeEvt = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: crypto.createHash('sha512').update(basis).digest('hex').toUpperCase() }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const mollieMeldung = (id) => post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });

// Konto aufsetzen. kern: 'an' (Testkonto, regel/kern-modus.js) oder 'warnung' (alle anderen Konten, wrangler.toml)
// features: Phase-2-Schalter, die für Testkonten an sind (erstattung_korrektur, plattform ...). ku: Altfeld profil/settings.kleinunternehmer (DATEV, App)
export function aufbau({ status = 'ku', kern = 'an', features = ['erstattung_korrektur'], profil, profilSettingsKu } = {}) {
  zuruecksetzen(); plattformCacheLeeren(); kernModusCacheLeeren(); delete env.STEUERKERN_MODUS;
  featureSetzen(features, 'an', kern === 'an' ? 'an' : 'schatten');
  env.STEUERKERN_MODUS = kern;
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(profil || PROFIL(status)));
  const ku = profilSettingsKu ?? (status === 'ku');
  docs.set(`users/${USER}/profil/settings`, kodiereFelder({ datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: ku ? 'Ja — ich zahle keine Umsatzsteuer' : 'Nein — ich weise Umsatzsteuer aus' }));
}

// Je Plattform: einrichten, zahlen, erstatten (teil), rueckbuchung (falls vorhanden). Beträge in Euro; Datum ISO (UTC-Mittag).
export const PLATTFORMEN = {
  stripe: {
    quelle: 'stripe_webhook',
    einrichten: (satz) => config('stripe', { stripe_signing_secret: S(SS) }, satz),
    zahlen: (id, euro = 119, tag = '2026-03-10', w = 'eur') => stripe(stripeEvt('evt_' + id, { id: 'pi_' + id, amount_received: Math.round(euro * 100), currency: w, created: unix(tag + 'T11:00:00Z'), description: 'Coaching' }, 'payment_intent.succeeded')),
    erstatten: (id, euro = 30, tag = '2026-05-12', rid = 're_' + id) => stripe(stripeEvt('evt_' + rid, { id: rid, object: 'refund', amount: Math.round(euro * 100), currency: 'eur', status: 'succeeded', payment_intent: 'pi_' + id, charge: 'ch_' + id, created: unix(tag + 'T11:00:00Z') }, 'refund.created')),
    rueckbuchung: null, // Stripe-Streitfälle (charge.dispute.*) verarbeitet der Worker nicht (gilt für beide Status)
  },
  sumup: {
    quelle: 'sumup_webhook',
    einrichten: (satz) => { config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, satz); kvMap.set('sumup_sync_uids', JSON.stringify([USER])); },
    zahlen: async (id, euro = 119, tag = '2026-03-10') => { api.sumupTransaktionen.push({ transaction_id: 'tx-' + id, transaction_code: 'C' + id, type: 'PAYMENT', status: 'SUCCESSFUL', amount: euro, timestamp: tag + 'T10:00:00.000Z', payment_type: 'POS' }); await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx); return { status: 200 }; },
    erstatten: async (id, euro = 30, tag = '2026-05-12') => { api.sumupTransaktionen.push({ transaction_id: 'txr-' + id, transaction_code: 'C' + id, type: 'REFUND', status: 'SUCCESSFUL', amount: euro, timestamp: tag + 'T10:00:00.000Z', payment_type: 'POS' }); await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx); return { status: 200 }; },
    rueckbuchung: async (id, euro = 10, tag = '2026-06-03') => { api.sumupTransaktionen.push({ transaction_id: 'txc-' + id, transaction_code: 'C' + id, type: 'CHARGE_BACK', status: 'SUCCESSFUL', amount: euro, timestamp: tag + 'T10:00:00.000Z', payment_type: 'POS' }); await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx); return { status: 200 }; },
  },
  shopify: {
    quelle: 'shopify_webhook',
    einrichten: (satz) => config('shopify', { webhook_secret: S(SH) }, satz),
    // Shopify meldet die im Shop eingestellte Steuer mit; Kleinunternehmer stellen sie ab (total_tax 0), Regelbesteuerte 19 % inklusive
    zahlen: (id, euro = 119, tag = '2026-03-10', steuer = null) => { const tax = steuer ?? 0; const o = shopifySigniert('orders/paid', { id: Number(id.replace(/\D/g, '')) || 4711, name: '#' + id, total_price: euro.toFixed(2), total_tax: tax.toFixed(2), taxes_included: true, currency: 'EUR', email: 'k@example.com', processed_at: tag + 'T12:00:00+01:00', line_items: [{ title: 'Tasse', price: euro.toFixed(2), quantity: 1, tax_lines: tax ? [{ rate: 0.19, price: tax.toFixed(2), title: 'MwSt' }] : [] }], tax_lines: tax ? [{ rate: 0.19, price: tax.toFixed(2), title: 'MwSt' }] : [] }, SH); return post('shopify', o.body, o.headers); },
    erstatten: (id, euro = 30, tag = '2026-05-12') => { const x = shopifySigniert('refunds/create', { id: 900 + (Number(id.replace(/\D/g, '')) || 1), order_id: Number(id.replace(/\D/g, '')) || 4711, currency: 'EUR', processed_at: tag + 'T12:00:00+02:00', transactions: [{ kind: 'refund', status: 'success', amount: euro.toFixed(2), currency: 'EUR' }] }, SH); return post('shopify', x.body, x.headers); },
    rueckbuchung: null, // Shopify: Rückbuchungen (Disputes) kommen nicht über orders/paid bzw. refunds/create
  },
  mollie: {
    quelle: 'mollie_webhook',
    einrichten: (satz) => config('mollie', { api_key: S('live_mollie_kupruefung') }, satz),
    zahlen: (id, euro = 119, tag = '2026-03-10') => { api.mollie.set('tr_' + id, { id: 'tr_' + id, status: 'paid', amount: { value: euro.toFixed(2), currency: 'EUR' }, description: 'Workshop', paidAt: tag + 'T10:00:00+01:00', metadata: {}, _links: {} }); return mollieMeldung('tr_' + id); },
    erstatten: (id, euro = 30, tag = '2026-05-12') => {
      const p = api.mollie.get('tr_' + id);
      const alt = api.mollieEmbedded.get('tr_' + id) || { refunds: [], chargebacks: [] };
      alt.refunds.push({ id: 're_' + id + alt.refunds.length, status: 'refunded', amount: { value: euro.toFixed(2), currency: 'EUR' }, createdAt: tag + 'T10:00:00+02:00', description: 'Retoure' });
      api.mollieEmbedded.set('tr_' + id, alt);
      api.mollie.set('tr_' + id, { ...p, amountRefunded: { value: alt.refunds.reduce((s, r) => s + Number(r.amount.value), 0).toFixed(2), currency: 'EUR' } });
      return mollieMeldung('tr_' + id);
    },
    rueckbuchung: (id, euro = 10, tag = '2026-06-03') => {
      const p = api.mollie.get('tr_' + id);
      const alt = api.mollieEmbedded.get('tr_' + id) || { refunds: [], chargebacks: [] };
      alt.chargebacks.push({ id: 'chb_' + id, amount: { value: euro.toFixed(2), currency: 'EUR' }, createdAt: tag + 'T10:00:00+02:00', reason: { description: 'Streit' } });
      api.mollieEmbedded.set('tr_' + id, alt);
      api.mollie.set('tr_' + id, { ...p, amountChargedBack: { value: euro.toFixed(2), currency: 'EUR' } });
      return mollieMeldung('tr_' + id);
    },
  },
  digistore24: {
    quelle: 'digistore24_webhook',
    einrichten: (satz) => config('digistore24', { passphrase: S(PASS) }, satz),
    // Kleinunternehmer: Digistore24 zahlt den Verkäuferanteil ohne USt (amount_vendor 100); Regelbesteuerte erhalten 100 netto zzgl. 19 % auf der Gutschrift
    zahlen: (id, euro = 119, tag = '2026-03-10', vendor = 100) => digistore({ event: 'on_payment', api_mode: 'live', transaction_id: 't' + id, order_id: 'O' + id, transaction_date: tag, product_name: 'Kurs', email: 'k@example.com', transaction_amount: euro.toFixed(2), amount_vendor: vendor.toFixed(2), currency: 'EUR' }),
    erstatten: (id, euro = 30, tag = '2026-05-12', vendor = -25.21) => digistore({ event: 'on_refund', api_mode: 'live', transaction_id: 't' + id, order_id: 'O' + id, transaction_date: tag, product_name: 'Kurs', email: 'k@example.com', transaction_amount: euro.toFixed(2), amount_vendor: vendor.toFixed(2), currency: 'EUR' }),
    rueckbuchung: (id, euro = 10, tag = '2026-06-03', vendor = -8.4) => digistore({ event: 'on_chargeback', api_mode: 'live', transaction_id: 't' + id, order_id: 'O' + id, transaction_date: tag, product_name: 'Kurs', email: 'k@example.com', transaction_amount: euro.toFixed(2), amount_vendor: vendor.toFixed(2), currency: 'EUR' }),
  },
  paypal: {
    quelle: 'paypal_webhook',
    einrichten: (satz) => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, satz),
    zahlen: (id, euro = 119, tag = '2026-03-10', w = 'EUR') => post('paypal', JSON.stringify({ id: 'E' + id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: tag + 'T09:00:00Z', resource: { id: 'CAP' + id, amount: { value: euro.toFixed(2), currency_code: w } } }), H()),
    erstatten: (id, euro = 30, tag = '2026-05-12') => post('paypal', JSON.stringify({ id: 'ER' + id, event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: tag + 'T09:00:00Z', resource: { id: 'REF' + id, status: 'COMPLETED', amount: { value: euro.toFixed(2), currency_code: 'EUR' }, links: [{ rel: 'up', href: `https://api.paypal.com/v2/payments/captures/CAP${id}` }] } }), H()),
    rueckbuchung: (id, euro = 10, tag = '2026-06-03') => post('paypal', JSON.stringify({ id: 'EV' + id, event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: tag + 'T09:00:00Z', resource: { id: 'REV' + id, status: 'COMPLETED', amount: { value: euro.toFixed(2), currency_code: 'EUR' }, links: [{ rel: 'up', href: `https://api.paypal.com/v2/payments/captures/CAP${id}` }] } }), H()),
  },
};

export const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle))
  .map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
export const einnahmen = (q) => alleDok(q).filter((x) => x.d.typ === 'rechnung_ausgehend');
export const ausgaben = (q) => alleDok(q).filter((x) => x.d.typ === 'rechnung_eingehend');

// Kern-Auswertung der Dokumente eines Kontos (so wie App/Worker sie über belegFuerKern lesen)
export function kernSicht(liste, profil, jahr = 2026) {
  const opt = { regeln: { plattform_erstattung: true } };
  const belege = liste.map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, opt).beleg);
  const ws = K.alleWirkungen(belege, profil, opt);
  const euer = K.euerFuer(ws, profil, jahr, opt);
  const kz = (n) => euer.zeilen.filter((z) => z.kz === n).reduce((a, z) => a + z.betrag_cent, 0);
  const ustBerechnet = ws.filter((w) => w.welt === 'ust' && w.status === 'berechnet' && w.kz !== undefined && ![111, 183].includes(w.kz));
  return { belege, ws, euer, kz, ustBerechnet };
}

// DATEV-Export des Kontos über die echte Route (/datev-export), Zeilen als [Betrag, S/H, Konto, Gegenkonto, BU, Belegfeld1, Text]
let datevNr = 0;
export async function datevExport(jahr = 2026) {
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++datevNr % 250) + 1}` },
    body: JSON.stringify({ userId: USER, jahr, token: 'tok' }),
  }), env, ctx);
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  const ohne = (s) => String(s).replace(/"/g, '');
  const zeilen = roh.slice(2).map((x) => x.split(';')).map((x) => [x[0], ohne(x[1]), x[6], x[7], ohne(x[8]), ohne(x[10]), ohne(x[13]).slice(0, 60)]);
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), text: r.status === 200 ? '' : text };
}
