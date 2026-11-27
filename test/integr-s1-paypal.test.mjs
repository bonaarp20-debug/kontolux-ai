// Integrationen Stufe 1, Fehler 15: Die PayPal-Signaturprüfung bekommt den Original-Rohtext des Webhook-Bodys, nicht neu serialisiertes JSON.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, w, S, api } from './integr-s1-helfer.mjs';

const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const cfg = () => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');

// Rohtext, den JSON.parse + JSON.stringify verändern würde: maskierter Schrägstrich, \u-Escape, Zahl 1.0, Leerraum, andere Schlüsselreihenfolge
const ROH = '{ "resource": {"amount": {"value": "49.00", "currency_code": "EUR"}, "id": "CAP-\\/1", "custom_id": "Beratung \\u00e4", "fee": 1.0},\n  "create_time": "2026-09-23T09:00:00Z", "event_type": "PAYMENT.CAPTURE.COMPLETED", "id": "WH-ROH-1" }';

test('PayPal: Die Prüf-API bekommt den unveränderten Rohtext als webhook_event (Schrägstrich-Escape, \\u-Escape, 1.0, Leerraum bleiben erhalten)', async () => {
  zuruecksetzen(); cfg();
  const r = await post('paypal', ROH, H());
  assert.equal(r.status, 200, r.text);
  assert.equal(api.paypalGesehen.length, 1);
  const gesendet = api.paypalGesehen[0];
  assert.ok(gesendet.includes(ROH), 'Rohtext steht unverändert in der Anfrage an PayPal');
  // Die Anfrage selbst ist gültiges JSON und trägt die übrigen Felder unverändert
  const o = JSON.parse(gesendet);
  assert.equal(o.webhook_id, 'WH-123456');
  assert.equal(o.transmission_id, 'tid');
  assert.equal(o.auth_algo, 'SHA256withRSA');
  assert.equal(o.webhook_event.id, 'WH-ROH-1');
  // gebucht wird weiter aus dem geprüften Ereignis
  assert.equal(w(belege('paypal_webhook')[0], 'betrag'), 49);
});

test('PayPal: ein normal serialisierter Body wird unverändert durchgereicht, Ablehnung (FAILURE) bleibt 400', async () => {
  zuruecksetzen(); cfg();
  const body = JSON.stringify({ id: 'WH-N1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-09-23T09:00:00Z', resource: { id: 'CAP-N1', amount: { value: '10.00', currency_code: 'EUR' } } });
  api.paypalAntwort = 'FAILURE';
  const r = await post('paypal', body, H());
  assert.equal(r.status, 400);
  assert.ok(api.paypalGesehen[0].includes(body));
  assert.equal(belege('paypal_webhook').length, 0);
});
