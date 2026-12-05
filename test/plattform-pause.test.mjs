// Plattform-Pause (Jona 05.12.2026): PayPal, CopeCart und Ablefy vorerst nicht nutzbar. Je Plattform ein Schalter in config/features
// (integration_paypal, integration_copecart, integration_ablefy): fehlt oder nicht 'an' = pausiert; Kontenliste (features_konten) zum Testen.
// Pausiert: Signatur bzw. URL-Geheimnis weiter geprüft, keine Buchung, kein Dedup-Marker, Antwort 503 (die Plattform stellt erneut zu), Protokollzeile.
// Die anderen fünf (Stripe, Shopify, Mollie, SumUp, Digistore24) prüfen den Schalter nie (Rückfall: ihre bestehenden Tests laufen ohne config/features).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, belege, docs, S, api, settings, USER, featureSetzen } from './integr-s1-helfer.mjs';
import { plattformPausiert, PLATTFORM_PAUSE_SCHALTER, FEATURES_KONTEN_NAMEN, configBereinigen, configFuerKonto } from '../regel/gemeinsam.js';
import { kontoHash } from '../regel/konten-hash.js';

const COPE = 'copecart_shared_secret_test';
const copeBody = (id) => JSON.stringify({ event_type: 'payment.made', order_id: 'o' + id, transaction_id: 't' + id, transaction_type: 'sale', transaction_amount: 119.0, transaction_earned_amount: 85.0, transaction_date: '2026-09-22T20:40:07+02:00', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' });
const copeSig = (body, s = COPE) => ({ 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', s).update(body).digest('base64') });
const PPH = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const ppBody = (id) => JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-09-23T09:00:00Z', resource: { id: 'CAP-' + id, amount: { value: '49.00', currency_code: 'EUR' } } });
const ppCfg = () => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
const ablefyBody = (id) => JSON.stringify({ event: 'order.one_time.paid', order_id: id, created_at: '25.06.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' } });
const verarbeitet = () => [...docs.keys()].filter((k) => k.startsWith(`users/${USER}/webhook_processed/`));
const ohneFeatures = () => docs.delete('config/features');
function mitKonsole(fn) {
  const zeilen = []; const alt = [console.warn, console.error, console.log];
  console.warn = console.error = console.log = (...a) => zeilen.push(a.map(String).join(' '));
  return Promise.resolve().then(fn).finally(() => { [console.warn, console.error, console.log] = alt; }).then((r) => ({ r, zeilen }));
}

test('Schalter: Namen, Kontenliste erlaubt, fehlend/aus/unlesbar = pausiert, an = frei, nur die drei Plattformen', () => {
  assert.deepEqual(PLATTFORM_PAUSE_SCHALTER, { paypal: 'integration_paypal', copecart: 'integration_copecart', ablefy: 'integration_ablefy' });
  for (const n of Object.values(PLATTFORM_PAUSE_SCHALTER)) assert.ok(FEATURES_KONTEN_NAMEN.includes(n), n);
  for (const p of ['paypal', 'copecart', 'ablefy']) {
    assert.equal(plattformPausiert(null, p), true, 'unlesbar');
    assert.equal(plattformPausiert(configBereinigen({ kern_max: 'an', features: {} }), p), true, 'fehlt');
    assert.equal(plattformPausiert(configBereinigen({ kern_max: 'an', features: { [`integration_${p}`]: 'aus' } }), p), true, 'aus');
    assert.equal(plattformPausiert(configBereinigen({ kern_max: 'aus', features: { [`integration_${p}`]: 'an' } }), p), false, 'an (unabhängig vom Kern)');
  }
  for (const p of ['stripe', 'shopify', 'mollie', 'sumup', 'digistore24']) assert.equal(plattformPausiert(null, p), false, p);
  const c = configBereinigen({ kern_max: 'an', features: { integration_paypal: 'an' }, features_konten: { integration_paypal: [kontoHash('testkontoABC')] } });
  assert.equal(plattformPausiert(configFuerKonto(c, 'testkontoABC'), 'paypal'), false, 'auf der Liste');
  assert.equal(plattformPausiert(configFuerKonto(c, 'kundeXYZ123'), 'paypal'), true, 'nicht auf der Liste');
});

test('CopeCart pausiert: Signatur geprüft, 503, kein Beleg, kein Marker, Protokoll; erneute Zustellung nach Einschalten bucht', async () => {
  zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, '19'); ohneFeatures();
  const body = copeBody('1');
  const { r, zeilen } = await mitKonsole(() => post('copecart', body, copeSig(body)));
  assert.equal(r.status, 503, r.text);
  assert.equal(belege('copecart_webhook').length, 0);
  assert.deepEqual(verarbeitet(), []);
  assert.ok(zeilen.some((z) => /pausiert/.test(z) && /copecart/i.test(z)), zeilen.join('\n'));
  // falsche Signatur bleibt 400 (Prüfung vor der Pause)
  const falsch = await mitKonsole(() => post('copecart', body, copeSig(body, 'falsch')));
  assert.equal(falsch.r.status, 400);
  featureSetzen(['integration_copecart']);
  const r2 = await post('copecart', body, copeSig(body));
  assert.equal(r2.status, 200, r2.text);
  assert.equal(belege('copecart_webhook').length, 1);
});

test('CopeCart: Kontenliste wirkt (fremdes Konto pausiert, eigenes frei)', async () => {
  zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, '19');
  featureSetzen(['integration_copecart']);
  docs.get('config/features').features_konten = { mapValue: { fields: { integration_copecart: { arrayValue: { values: [S(kontoHash('anderesKonto1'))] } } } } };
  const b1 = copeBody('2');
  assert.equal((await mitKonsole(() => post('copecart', b1, copeSig(b1)))).r.status, 503);
  docs.get('config/features').features_konten = { mapValue: { fields: { integration_copecart: { arrayValue: { values: [S(kontoHash(USER))] } } } } };
  assert.equal((await post('copecart', b1, copeSig(b1))).status, 200);
  assert.equal(belege('copecart_webhook').length, 1);
});

test('PayPal pausiert: Signatur über die Prüf-API geprüft, 503, kein Beleg; mit Schalter bucht', async () => {
  zuruecksetzen(); ppCfg(); ohneFeatures();
  const { r } = await mitKonsole(() => post('paypal', ppBody('P1'), PPH()));
  assert.equal(r.status, 503, r.text);
  assert.equal(api.paypalGesehen.length, 1, 'Signatur geprüft');
  assert.equal(belege('paypal_webhook').length, 0);
  api.paypalAntwort = 'FAILURE';
  assert.equal((await mitKonsole(() => post('paypal', ppBody('P2'), PPH()))).r.status, 400, 'ungültige Signatur bleibt 400');
  api.paypalAntwort = 'SUCCESS';
  featureSetzen(['integration_paypal']);
  assert.equal((await post('paypal', ppBody('P1'), PPH())).status, 200);
  assert.equal(belege('paypal_webhook').length, 1);
});

test('Ablefy pausiert: URL-Geheimnis geprüft, 503, kein Beleg; mit Schalter bucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19'); ohneFeatures();
  const J = { 'Content-Type': 'application/json' };
  assert.equal((await post('ablefy', ablefyBody('A1'), J, 'falsches_geheimnis_xyz')).status, 404);
  const { r } = await mitKonsole(() => post('ablefy', ablefyBody('A1'), J));
  assert.equal(r.status, 503, r.text);
  assert.equal(belege('ablefy_webhook').length, 0);
  featureSetzen(['integration_ablefy']);
  assert.equal((await post('ablefy', ablefyBody('A1'), J)).status, 200);
  assert.equal(belege('ablefy_webhook').length, 1);
});

test('Einstellungen: pausiert keine neue Verbindung (prepare/save 409 PLATTFORM_PAUSIERT), get meldet pausiert, trennen nicht gesperrt; Stripe unverändert', async () => {
  zuruecksetzen(); ppCfg(); ohneFeatures();
  for (const action of ['prepare', 'save', 'url_erneuern']) {
    const r = await settings({ action, plattform: 'paypal', mwstSetting: '19', clientId: 'NeueClientId1234', clientSecret: 'neu_secret_123456', webhookId: 'WH-999999' });
    assert.equal(r.status, 409, action);
    assert.equal(r.body.code, 'PLATTFORM_PAUSIERT', action);
  }
  const g = await settings({ action: 'get', plattform: 'paypal' });
  assert.equal(g.status, 200);
  assert.equal(g.body.pausiert, true);
  assert.equal(g.body.enabled, true, 'bestehende Verbindung bleibt erhalten');
  const t = await settings({ action: 'trennen_jetzt', plattform: 'paypal' });
  assert.notEqual(t.body && t.body.code, 'PLATTFORM_PAUSIERT', 'Trennen hängt nicht an der Pause');
  const s = await settings({ action: 'get', plattform: 'stripe' });
  assert.equal(s.body.pausiert, undefined, 'Stripe ohne Feld');
  featureSetzen(['integration_paypal']);
  const g2 = await settings({ action: 'get', plattform: 'paypal' });
  assert.equal(g2.body.pausiert, undefined);
});

test('Chat-Prompt: pausierte Plattformen nicht als verfügbar, mit Weg; ohne Pause byte-gleich wie bisher; fehlende Angabe = alle drei pausiert', async () => {
  const { kiPromptTeile } = await import('../worker.js');
  const P = kiPromptTeile();
  const mods = ['integrationen', 'tools'];
  const frei = P.bauen(mods, { ...P.stand.aus, plattform_pausiert: [] });
  assert.ok(frei.includes('automatischer Zahlungsimport aus Stripe, PayPal, SumUp, Shopify, Mollie, Digistore24, CopeCart, Ablefy'), 'ohne Pause unverändert');
  assert.ok(frei.includes('Kontolux kann Zahlungen automatisch aus Stripe, PayPal, SumUp, Shopify, Digistore24, CopeCart, Ablefy und Mollie importieren. Webhooks'), 'Modul unverändert');
  for (const stand of [P.stand.aus, { ...P.stand.aus, plattform_pausiert: ['paypal', 'copecart', 'ablefy'] }]) {
    const t = P.bauen(mods, stand);
    assert.ok(!/Zahlungsimport aus [^(\n]*PayPal/.test(t), 'PayPal nicht in der Importliste');
    assert.ok(!/automatisch aus [^.\n]*CopeCart/.test(t), 'CopeCart nicht als automatisch');
    assert.match(t, /pausiert: PayPal, CopeCart, Ablefy\)/);
    assert.match(t, /Pausiert \(nicht verbinden, von Hand erfassen\): PayPal, CopeCart, Ablefy\./);
  }
  const nurPP = P.bauen(mods, { ...P.stand.aus, plattform_pausiert: ['copecart', 'ablefy'] });
  assert.match(nurPP, /Zahlungsimport aus Stripe, PayPal, SumUp/);
  assert.match(nurPP, /pausiert: CopeCart, Ablefy\)/);
});
