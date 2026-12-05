// Testkonten (Phase 3, Live-Test der Plattformen): Worker-Secret WEBHOOK_TESTKONTEN (kommagetrennte UIDs, fehlt/leer = niemand).
// PayPal: NUR für diese Konten werden Sandbox-Ereignisse (Zertifikat von api.sandbox.paypal.com) mit voller Prüfung gegen
// api-m.sandbox.paypal.com (Token + verify-webhook-signature + Order-Abruf) angenommen und wie echte gebucht, Buchungstext mit "TEST".
// Alle anderen Konten: unverändert (Sandbox ignoriert, Live gegen api-m.paypal.com). In-Memory-Firestore, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen, config, post, belege, w, S, env, api, USER, featureSetzen, docs } from './integr-s1-helfer.mjs';
const plattformAn = () => { featureSetzen(['plattform']); docs.set(`users/${USER}/agb_zustimmung/z2`, kodiereFelder({ version: '2026-11-25-1' })); };

const SB = 'https://api-m.sandbox.paypal.com';
const aufrufe = [];
let sandboxAntwort = 'SUCCESS';
const vorher = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://api-m.')) aufrufe.push(url);
  const j = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (url === `${SB}/v1/oauth2/token`) return j({ access_token: 'sb-token' });
  if (url === `${SB}/v1/notifications/verify-webhook-signature`) return j({ verification_status: sandboxAntwort });
  if (url.startsWith(`${SB}/v2/checkout/orders/`)) return j({ id: 'ORD1', purchase_units: [{ shipping: { address: { country_code: 'DE' } } }] });
  if (url.startsWith('https://api-m.paypal.com/v2/checkout/orders/')) return j({ id: 'ORD1', purchase_units: [{ shipping: { address: { country_code: 'DE' } } }] });
  return vorher(input, init);
};

const H = (cert) => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': cert, 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const SANDBOX_CERT = 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1';
const LIVE_CERT = 'https://api.paypal.com/v1/notifications/certs/CERT-1';
// client_id mit Präfix test_: beweist zugleich, dass die unsichere WEBHOOK_TESTMODUS-Abkürzung für Testkonten NICHT greift
const cfg = () => config('paypal', { client_id: S('test_SandboxClient'), client_secret: S('sandbox_secret_123'), webhook_id: S('WH-SB-1') }, '19');
const capture = (cert, id = 'E1', cap = 'CAP1', extra = {}) => post('paypal', JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-12-05T09:00:00Z', resource: { id: cap, amount: { value: '119.00', currency_code: 'EUR' }, ...extra } }), H(cert));
const refund = (cert) => post('paypal', JSON.stringify({ id: 'E2', event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-12-05T10:00:00Z', resource: { id: 'R1', status: 'COMPLETED', amount: { value: '119.00', currency_code: 'EUR' }, links: [{ rel: 'up', href: `${SB}/v2/payments/captures/CAP1` }] } }), H(cert));
const start = (konten) => { zuruecksetzen(); plattformCacheLeeren(); aufrufe.length = 0; sandboxAntwort = 'SUCCESS'; delete env.WEBHOOK_TESTMODUS; if (konten === undefined) delete env.WEBHOOK_TESTKONTEN; else env.WEBHOOK_TESTKONTEN = konten; cfg(); };

test('Ohne WEBHOOK_TESTKONTEN: Sandbox-Ereignis wird wie bisher ignoriert, keine Prüf-Anfrage', async () => {
  start(undefined);
  const r = await capture(SANDBOX_CERT);
  assert.equal(r.status, 200);
  assert.match(r.text, /testmodus/);
  assert.equal(belege('paypal_webhook').length, 0);
  assert.equal(aufrufe.length, 0);
});

test('Leeres WEBHOOK_TESTKONTEN und fremde UIDs: niemand ist Testkonto', async () => {
  for (const k of ['', ' , ', 'anderer1,anderer2', `${USER}x`, `x${USER}`]) {
    start(k);
    const r = await capture(SANDBOX_CERT);
    assert.match(r.text, /testmodus/, `WEBHOOK_TESTKONTEN=${JSON.stringify(k)}`);
    assert.equal(belege('paypal_webhook').length, 0);
    assert.equal(aufrufe.length, 0);
  }
});

test('Testkonto: Sandbox-Capture wird gegen api-m.sandbox.paypal.com geprüft und mit TEST gebucht', async () => {
  start(` anderer , ${USER} `);
  const r = await capture(SANDBOX_CERT);
  assert.equal(r.status, 200, r.text);
  assert.ok(JSON.parse(r.text).docId, r.text);
  assert.deepEqual(aufrufe, [`${SB}/v1/oauth2/token`, `${SB}/v1/notifications/verify-webhook-signature`]);
  assert.equal(api.paypalGesehen.length, 0, 'keine Live-Prüfung');
  const b = belege('paypal_webhook');
  assert.equal(b.length, 1);
  assert.equal(w(b[0], 'betrag'), 119);
  assert.match(w(b[0], 'buchungstext'), /^TEST · /);
  assert.match(w(b[0], 'name'), /^TEST · /);
});

test('Testkonto: Sandbox-Prüfung abgelehnt → 400, kein Beleg (keine Abkürzung über client_id test_)', async () => {
  start(USER);
  sandboxAntwort = 'FAILURE';
  const r = await capture(SANDBOX_CERT);
  assert.equal(r.status, 400);
  assert.equal(belege('paypal_webhook').length, 0);
});

test('Testkonto: auch WEBHOOK_TESTMODUS=1 öffnet keine Abkürzung für Sandbox-Ereignisse des Testkontos', async () => {
  start(USER);
  env.WEBHOOK_TESTMODUS = '1';
  sandboxAntwort = 'FAILURE';
  const r = await capture(SANDBOX_CERT);
  delete env.WEBHOOK_TESTMODUS;
  assert.equal(r.status, 400, r.text);
  assert.equal(belege('paypal_webhook').length, 0);
});

test('Testkonto: Live-Zertifikat geht wie bisher gegen api-m.paypal.com, ohne TEST', async () => {
  start(USER);
  const r = await capture(LIVE_CERT);
  assert.equal(r.status, 200, r.text);
  assert.ok(!aufrufe.some((u) => u.startsWith(SB)));
  assert.equal(api.paypalGesehen.length, 1);
  const b = belege('paypal_webhook');
  assert.equal(b.length, 1);
  assert.doesNotMatch(w(b[0], 'buchungstext'), /TEST/);
});

test('Testkonto: gefälschte Sandbox-Domain gilt nicht als Sandbox', async () => {
  start(USER);
  await capture('https://api.sandbox.paypal.com.evil.example/cert');
  assert.ok(!aufrufe.some((u) => u.startsWith(SB)));
});

test('Testkonto: Sandbox-Erstattung wird gebucht und mit TEST gekennzeichnet', async () => {
  start(USER);
  await capture(SANDBOX_CERT);
  const r = await refund(SANDBOX_CERT);
  assert.equal(r.status, 200, r.text);
  const a = belege('paypal_webhook').filter((f) => w(f, 'typ') === 'rechnung_eingehend');
  assert.equal(a.length, 1);
  assert.match(w(a[0], 'buchungstext'), /^TEST · PayPal-Rückerstattung/);
});

test('Testkonto mit Feature plattform: Order-Abruf gegen die Sandbox, kein Live-Aufruf', async () => {
  start(USER);
  plattformAn();
  const r = await capture(SANDBOX_CERT, 'E1', 'CAP1', { supplementary_data: { related_ids: { order_id: 'ORD1' } } });
  assert.equal(r.status, 200, r.text);
  assert.ok(aufrufe.includes(`${SB}/v2/checkout/orders/ORD1`), aufrufe.join('\n'));
  assert.ok(!aufrufe.some((u) => u.startsWith('https://api-m.paypal.com')), aufrufe.join('\n'));
});

test('Kein Testkonto mit Feature plattform: Order-Abruf wie bisher gegen api-m.paypal.com', async () => {
  start(undefined);
  plattformAn();
  await capture(LIVE_CERT, 'E1', 'CAP1', { supplementary_data: { related_ids: { order_id: 'ORD1' } } });
  assert.ok(aufrufe.includes('https://api-m.paypal.com/v2/checkout/orders/ORD1'), aufrufe.join('\n'));
});
