// Integrationen Stufe 1, Fehler 17 (Trennen, geheime URL neu erzeugen) und 18 (nur den Satz ändern, ohne Zugangsdaten und ohne den Empfangsnachweis zu verlieren).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureSetzen, zuruecksetzen, config, post, settings, belege, w, S, docs, kvMap, env, worker, ctx, api, USER, URL_SECRET, geheimnisLesen, pauseSchalterAn } from './integr-s1-helfer.mjs';

const pfad = (p) => `users/${USER}/webhook_secrets/${p}`;
const mitEmpfang = (p) => { const d = docs.get(pfad(p)); d.letzter_empfang = { timestampValue: '2026-11-20T10:00:00.000Z' }; d.letzter_empfang_art = S('buchung'); d.letzter_empfang_info = S('ok'); };

// ── Fehler 18 ─────────────────────────────────────────────────────────────────────────────────────────────
test('Satz ändern ohne Zugangsdaten: Zugangsdaten, URL-Geheimnis, aktiv-Status und Empfangsnachweis bleiben, nur der Satz ändert sich', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_integrationstest_123456') }, '19'); mitEmpfang('stripe');
  const vorher = { ...docs.get(pfad('stripe')) };
  const r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '7' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.mwstSetting, '7');
  const d = docs.get(pfad('stripe'));
  assert.equal(w(d, 'mwst_setting'), '7');
  assert.equal(w(d, 'letzter_empfang_art'), 'buchung', 'Empfangsnachweis bleibt');
  assert.equal(d.letzter_empfang.timestampValue, '2026-11-20T10:00:00.000Z');
  assert.equal(w(d, 'stripe_signing_secret_ct'), w(vorher, 'stripe_signing_secret_ct'), 'Zugangsdaten unverändert');
  assert.equal(w(d, 'url_secret_ct'), w(vorher, 'url_secret_ct'));
  assert.equal(d.enabled.booleanValue, true);
  assert.ok(r.body.webhookUrl.endsWith('/' + URL_SECRET));
});

test('Satz ändern ohne Zugangsdaten: PayPal (drei Felder) und ungültiger Satz', async () => {
  zuruecksetzen(); config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19'); mitEmpfang('paypal');
  let r = await settings({ action: 'save', plattform: 'paypal', mwstSetting: 'keine' });
  assert.equal(r.status, 200);
  assert.equal(w(docs.get(pfad('paypal')), 'mwst_setting'), 'keine');
  assert.equal(w(docs.get(pfad('paypal')), 'letzter_empfang_art'), 'buchung');
  r = await settings({ action: 'save', plattform: 'paypal', mwstSetting: 'abc' });
  assert.equal(r.status, 400, 'ungültiger Satz ohne Zugangsdaten bleibt abgelehnt');
  r = await settings({ action: 'save', plattform: 'paypal', mwstSetting: '19', clientId: 'NurDieClientId1' });
  assert.equal(r.status, 400, 'teilweise Zugangsdaten bleiben abgelehnt');
});

test('Sicherheitsprüfung bleibt: ohne gespeicherte Zugangsdaten oder ohne aktive Integration verlangt Speichern weiter die Zugangsdaten', async () => {
  zuruecksetzen(); config('stripe', {}, null); // nur URL (wie nach "prepare"), keine Zugangsdaten
  docs.get(pfad('stripe')).enabled = { booleanValue: false };
  let r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Webhook-Secret/);
  assert.equal(docs.get(pfad('stripe')).enabled.booleanValue, false);
  r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19', signingSecret: 'kurz' });
  assert.equal(r.status, 400, 'zu kurzes Secret abgelehnt');
});

test('Speichern mit neuen Zugangsdaten funktioniert wie bisher (ersetzt die Zugangsdaten)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_alt_123456789') }, '19');
  const r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19', signingSecret: 'whsec_neu_123456789' });
  assert.equal(r.status, 200);
  assert.equal(geheimnisLesen(docs.get(pfad('stripe')), 'stripe_signing_secret'), 'whsec_neu_123456789');
});

test('Ablefy: nur Satz und Verkaufsmodell ändern lässt den Empfangsnachweis stehen; SumUp: Satz ändern ruft SumUp nicht auf und lässt den Abruf-Stand unverändert', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('reseller') }, '19'); mitEmpfang('ablefy');
  let r = await settings({ action: 'save', plattform: 'ablefy', mwstSetting: '7', verkaufsmodell: 'eigener_name' });
  assert.equal(r.status, 200);
  let d = docs.get(pfad('ablefy'));
  assert.equal(w(d, 'mwst_setting'), '7'); assert.equal(w(d, 'verkaufsmodell'), 'eigener_name'); assert.equal(w(d, 'letzter_empfang_art'), 'buchung');
  zuruecksetzen(); api.sumupKeyGueltig = true;
  await settings({ action: 'save', plattform: 'sumup', apiKey: 'sup_sk_gueltig123456', mwstSetting: '19' });
  d = docs.get(pfad('sumup')); d.sync_cursor = S('2026-11-20T10:00:00.000Z'); mitEmpfang('sumup');
  api.sumupKeyGueltig = false; // jeder SumUp-Aufruf würde jetzt scheitern
  r = await settings({ action: 'save', plattform: 'sumup', mwstSetting: '7' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  d = docs.get(pfad('sumup'));
  assert.equal(w(d, 'mwst_setting'), '7'); assert.equal(w(d, 'sync_cursor'), '2026-11-20T10:00:00.000Z'); assert.equal(w(d, 'letzter_empfang_art'), 'buchung');
});

// ── Fehler 17 ─────────────────────────────────────────────────────────────────────────────────────────────
test('Trennen (Nutzerroute mit eigenem Feature-Schalter): Zugangsdaten und URL weg, Abruf/Webhook stoppen, Belege und Marker bleiben', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']);
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  config('stripe', { stripe_signing_secret: S('whsec_integrationstest_123456') }, '19');
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'T-1', created_at: '25.06.2026 14:54', revenue: '119.00' }), { 'Content-Type': 'application/json' });
  assert.equal(belege('ablefy_webhook').length, 1);
  const r = await settings({ action: 'trennen_jetzt', plattform: 'ablefy' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true); assert.equal(r.body.geloescht, true);
  assert.equal(docs.has(pfad('ablefy')), false);
  assert.ok(docs.has(pfad('stripe')), 'andere Integration unberührt');
  assert.equal(belege('ablefy_webhook').length, 1, 'Belege bleiben');
  const nach = await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'T-2', created_at: '25.06.2026 14:54', revenue: '119.00' }), { 'Content-Type': 'application/json' });
  assert.equal(nach.status, 404, 'Webhook gestoppt');
  assert.equal(belege('ablefy_webhook').length, 1);
  const nochmal = await settings({ action: 'trennen_jetzt', plattform: 'ablefy' });
  assert.equal(nochmal.status, 200); assert.equal(nochmal.body.geloescht, false);
  assert.equal((await settings({ action: 'trennen_jetzt', plattform: 'gibtsnicht' })).status, 400);
});

test('Trennen SumUp: Nutzer fällt aus Liste und eigenem Schlüssel, der Cron ruft ihn nicht mehr ab', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']); api.sumupKeyGueltig = true;
  await settings({ action: 'save', plattform: 'sumup', apiKey: 'sup_sk_gueltig123456', mwstSetting: '19' });
  assert.ok(kvMap.has('sumup_sync_u:' + USER) || JSON.parse(kvMap.get('sumup_sync_uids')).includes(USER));
  const r = await settings({ action: 'trennen_jetzt', plattform: 'sumup' });
  assert.equal(r.status, 200);
  assert.equal(kvMap.has('sumup_sync_u:' + USER), false);
  assert.equal(JSON.parse(kvMap.get('sumup_sync_uids') || '[]').includes(USER), false);
  const vorher = api.sumupAnfragen.length;
  await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
  assert.equal(api.sumupAnfragen.length, vorher);
});

test('Die bisherige Aktion "trennen" bleibt hinter dem Schalter LOESCHLAUF_TRENNEN (ohne Schalter 503)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const r = await settings({ action: 'trennen', plattform: 'ablefy' });
  assert.equal(r.status, 503);
  assert.ok(docs.has(pfad('ablefy')));
});

test('Geheime URL neu erzeugen: neues Geheimnis, altes sofort ungültig, neue URL funktioniert, Zugangsdaten und Satz bleiben', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19'); mitEmpfang('ablefy');
  const J = { 'Content-Type': 'application/json' };
  const zahl = (id) => JSON.stringify({ event: 'payment.successful', order_id: id, created_at: '25.06.2026 14:54', revenue: '119.00' });
  assert.equal((await post('ablefy', zahl('U-1'), J)).status, 200);
  const r = await settings({ action: 'url_erneuern', plattform: 'ablefy' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const neu = r.body.webhookUrl.split('/').pop();
  assert.notEqual(neu, URL_SECRET);
  assert.ok(r.body.webhookUrl.includes(`/webhook/ablefy/${USER}/`));
  assert.equal((await post('ablefy', zahl('U-2'), J)).status, 404, 'altes Geheimnis sofort ungültig');
  assert.equal((await post('ablefy', zahl('U-3'), J, neu)).status, 200, 'neue URL funktioniert');
  assert.equal(belege('ablefy_webhook').length, 2);
  const d = docs.get(pfad('ablefy'));
  assert.equal(d.enabled.booleanValue, true); assert.equal(w(d, 'mwst_setting'), '19'); assert.equal(w(d, 'verkaufsmodell'), 'eigener_name');
  assert.equal(geheimnisLesen(d, 'url_secret'), neu);
  // get liefert die neue URL
  assert.ok((await settings({ action: 'get', plattform: 'ablefy' })).body.webhookUrl.endsWith('/' + neu));
});

test('Geheime URL neu erzeugen ohne eingerichtete Integration: 404, es wird nichts angelegt', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']);
  const r = await settings({ action: 'url_erneuern', plattform: 'ablefy' });
  assert.equal(r.status, 404);
  assert.equal(docs.has(pfad('ablefy')), false);
});

// ── Nach der Gegenlesung: M2 (eigener Feature-Schalter), N3, N9, N10 ──────────────────────────────────────
test('M2: Ohne Feature-Schalter integrationen_verwalten (fehlt oder aus) bleiben trennen_jetzt und url_erneuern gesperrt (503), nichts wird gelöscht oder geändert', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const vorher = JSON.stringify(docs.get(pfad('ablefy')));
  for (const aktion of ['trennen_jetzt', 'url_erneuern']) {
    let r = await settings({ action: aktion, plattform: 'ablefy' });
    assert.equal(r.status, 503, `${aktion} ohne config/features`);
    assert.equal(r.body.fehler[0].grund, 'FEATURE_AUS');
    featureSetzen(['integrationen_verwalten'], 'aus');
    r = await settings({ action: aktion, plattform: 'ablefy' });
    assert.equal(r.status, 503, `${aktion} mit Schalter aus`);
    docs.delete('config/features'); pauseSchalterAn('ablefy'); // Plattform-Pause: nur integrationen_verwalten fehlt
  }
  assert.equal(JSON.stringify(docs.get(pfad('ablefy'))), vorher);
});

test('M2: Mit Schalter an löscht trennen_jetzt über die geprüfte Löschfunktion; die alte Aktion "trennen" bleibt unabhängig davon hinter LOESCHLAUF_TRENNEN', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19'); featureSetzen(['integrationen_verwalten']);
  assert.equal((await settings({ action: 'trennen', plattform: 'ablefy' })).status, 503);
  assert.ok(docs.has(pfad('ablefy')));
  assert.equal((await settings({ action: 'trennen_jetzt', plattform: 'ablefy' })).status, 200);
  assert.equal(docs.has(pfad('ablefy')), false);
});

test('N3: Unbekannte Plattform antwortet mit 400 und Fehlertext "Unbekannte Plattform"', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']);
  const r = await settings({ action: 'trennen_jetzt', plattform: 'gibtsnicht' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Unbekannte Plattform');
});

test('N10: url_erneuern bei SumUp lässt die Warnung "Abruf fehlgeschlagen" stehen', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']); api.sumupKeyGueltig = true;
  await settings({ action: 'save', plattform: 'sumup', apiKey: 'sup_sk_gueltig123456', mwstSetting: '19' });
  const d = docs.get(pfad('sumup')); d.letzter_empfang = { timestampValue: '2026-11-20T10:00:00.000Z' }; d.letzter_empfang_art = S('abruf_fehler'); d.letzter_empfang_info = S('SumUp-API 401');
  assert.equal((await settings({ action: 'url_erneuern', plattform: 'sumup' })).status, 200);
  assert.equal(w(docs.get(pfad('sumup')), 'letzter_empfang_art'), 'abruf_fehler');
});

test('N9: Trennen und URL erneuern sind je Nutzer begrenzt (20 je 10 Minuten, danach 429)', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']);
  let letzter = 0;
  for (let i = 0; i < 40; i++) { letzter = (await settings({ action: 'url_erneuern', plattform: 'ablefy' })).status; if (letzter === 429) break; }
  assert.equal(letzter, 429);
});

// ── Zweite Korrekturrunde: R-N6 ────────────────────────────────────────────────────────────────────────
test('R-N6: Ein KV-Fehler beim Eintragen in die SumUp-Abrufliste macht das Satz-Ändern nicht zum 500, wenn gespeichert wurde', async () => {
  zuruecksetzen(); api.sumupKeyGueltig = true;
  await settings({ action: 'save', plattform: 'sumup', apiKey: 'sup_sk_gueltig123456', mwstSetting: '19' });
  const putAlt = env.PROFIL_KV.put;
  env.PROFIL_KV.put = async () => { throw new Error('KV nicht erreichbar'); };
  try {
    const r = await settings({ action: 'save', plattform: 'sumup', mwstSetting: '7' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(w(docs.get(pfad('sumup')), 'mwst_setting'), '7');
  } finally { env.PROFIL_KV.put = putAlt; }
});
