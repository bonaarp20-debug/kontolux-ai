// Gesamtcheck P06 (Webhooks und Abrufe): M1 Mollie-Erstattungsabruf. In-Memory-Firestore und nachgebaute Plattformen wie in integr-s1-*.test.mjs.
// Kein Netz, keine echten Daten, keine Secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, w, S, api } from './integr-s1-helfer.mjs';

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
