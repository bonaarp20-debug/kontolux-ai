// Gesamtcheck P06 (Webhooks und Abrufe): M1 Mollie-Erstattungsabruf, M2 Stripe-Erstattung über refund.updated. In-Memory-Firestore und nachgebaute Plattformen wie in integr-s1-*.test.mjs.
// Kein Netz, keine echten Daten, keine Secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, w, S, api, stripeSigniert } from './integr-s1-helfer.mjs';

const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const mollie = (id) => post('mollie', new URLSearchParams({ id }).toString(), FORM);

test('M1 Mollie: scheitert der Abruf der Erstattungen, antwortet der Webhook 503 (Mollie wiederholt); der nächste Aufruf bucht die Erstattung genau einmal', async () => {
  zuruecksetzen();
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_p06', { id: 'tr_p06', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {}, amountRefunded: { value: '20.00', currency: 'EUR' } });
  api.mollieEmbedded.set('tr_p06', { refunds: [{ id: 're_p06', status: 'refunded', amount: { value: '20.00', currency: 'EUR' }, createdAt: '2026-05-12T10:00:00+02:00' }] });
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.mollie.com/v2/payments/tr_p06/refunds')) return new Response('{"title":"Service Unavailable"}', { status: 503 });
    return echt(input, init);
  };
  let r;
  try { r = await mollie('tr_p06'); } finally { globalThis.fetch = echt; }
  assert.equal(r.status, 503, 'kein 200, damit Mollie erneut zustellt');
  const nachErstem = belege('mollie_webhook');
  assert.equal(nachErstem.filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 1, 'die Zahlung selbst ist gebucht');
  assert.equal(nachErstem.filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 0);
  r = await mollie('tr_p06');
  assert.equal(r.status, 200, r.text);
  r = await mollie('tr_p06');
  assert.equal(r.status, 200);
  const alle = belege('mollie_webhook');
  assert.equal(alle.filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 1, 'Zahlung nicht doppelt');
  assert.equal(alle.filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 1, 'Erstattung genau einmal');
});

// ── M2 Stripe ──────────────────────────────────────────────────────────────────────────────────────────────
const SS = 'whsec_p06_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
let evtNr = 0;
const stripe = (typ, obj, vorher) => { const body = JSON.stringify({ id: `evt_p06_${++evtNr}`, type: typ, livemode: true, created: unix(2026, 12, 6), data: { object: obj, ...(vorher ? { previous_attributes: vorher } : {}) } }); return post('stripe', body, stripeSigniert(body, SS)); };
const erstattung = (status, extra = {}) => ({ id: 're_p06a', object: 'refund', amount: 5950, currency: 'eur', status, payment_intent: 'pi_p06', charge: 'ch_p06', created: unix(2026, 12, 5), ...extra });
const abfluesse = () => belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend');
const einnahmen = () => belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend');
const stripeKonto = () => { zuruecksetzen(); evtNr = 0; config('stripe', { stripe_signing_secret: S(SS) }, '19'); };

test('M2 Stripe: Erstattung als requires_action angelegt, später refund.updated nach succeeded: genau einmal gebucht, Wiederholung und andere Updates buchen nicht; späteres Scheitern wird gegengebucht', async () => {
  stripeKonto();
  let r = await stripe('refund.created', erstattung('requires_action'));
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 0, 'requires_action bucht noch nicht');
  r = await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' });
  assert.equal(r.status, 200, r.text);
  assert.equal(abfluesse().length, 1, 'Übergang nach succeeded über refund.updated wird gebucht');
  assert.equal(w(abfluesse()[0], 'betrag'), 59.5);
  assert.equal(w(abfluesse()[0], 'stripe_erstattung_ref'), 're_p06a');
  r = await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' }); // gleicher Übergang mit neuer Ereignis-ID
  assert.equal(r.status, 200);
  r = await stripe('refund.updated', erstattung('succeeded', { metadata: { x: '1' } }), { metadata: {} });
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 1, 'nie doppelt');
  r = await stripe('refund.failed', erstattung('failed', { failure_reason: 'expired_or_canceled_card' }));
  assert.equal(r.status, 200);
  assert.equal(einnahmen().length, 1, 'Gegenbuchung, weil die nachgebuchte Erstattung gemerkt ist');
});

test('M2 Stripe: refund.created pending und refund.updated pending -> succeeded buchen einmal, auch gleichzeitig und in umgekehrter Reihenfolge', async () => {
  stripeKonto();
  await stripe('refund.created', erstattung('pending'));
  await stripe('refund.updated', erstattung('succeeded'), { status: 'pending' });
  assert.equal(abfluesse().length, 1, 'nacheinander');
  stripeKonto();
  await Promise.all([stripe('refund.updated', erstattung('succeeded'), { status: 'pending' }), stripe('refund.created', erstattung('pending'))]);
  assert.equal(abfluesse().length, 1, 'gleichzeitig');
  stripeKonto();
  await Promise.all([stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' }), stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' })]);
  assert.equal(abfluesse().length, 1, 'zwei gleichzeitige Übergänge: ein Schlüssel je Refund-ID');
});

test('M2 Stripe: refund.updated ohne previous_attributes.status bucht nichts (wie bisher)', async () => {
  stripeKonto();
  const r = await stripe('refund.updated', erstattung('succeeded'));
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 0);
});
