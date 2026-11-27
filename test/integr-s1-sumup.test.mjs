// Integrationen Stufe 1, SumUp: Fehler 11 (Nutzerliste), 12 (hängende PENDING-Zahlung), 13 (Webhook-Fehler überschreibt Warnung nicht).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, settings, belege, empfang, w, S, docs, kvMap, worker, env, ctx, api, USER, geheimnisLesen } from './integr-s1-helfer.mjs';

const cron = () => worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
const KEY = 'sup_sk_gueltig123456';
const cfgPfad = (uid = USER) => `users/${uid}/webhook_secrets/sumup`;
const liste = () => JSON.parse(kvMap.get('sumup_sync_uids') || '[]');
const tx = (n, status, ts) => ({ transaction_id: 'tx-' + n, transaction_code: 'C' + n, type: 'PAYMENT', status, amount: 1 + (n % 7), timestamp: ts, payment_type: 'POS' });
const ts = (basis, sek) => new Date(new Date(basis).getTime() + sek * 1000).toISOString();

test('Fehler 11: Ein Nutzer, der während des Cron-Laufs speichert, fällt nicht aus der Abrufliste, wenn im selben Lauf ein anderer Nutzer herausfällt', async () => {
  zuruecksetzen();
  // USER aktiv, "weg1" hat keine Zugangsdaten mehr (fällt heraus), "neu1" speichert mitten im Lauf
  config('sumup', { api_key: S(KEY), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify(['wegUser1', USER]));
  let eingefuegt = false;
  api.vorPatch = async () => {
    if (eingefuegt) return; eingefuegt = true;
    // Der Nutzer "neu1" speichert genau jetzt: Zugangsdaten in Firestore, Eintrag in der Liste
    config('sumup', { api_key: S(KEY), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19', 'neuUser1');
    kvMap.set('sumup_sync_u:neuUser1', '1');
    kvMap.set('sumup_sync_uids', JSON.stringify([...liste(), 'neuUser1']));
  };
  api.sumupTransaktionen.push(tx(1, 'SUCCESSFUL', '2026-02-01T10:00:00.000Z'));
  await cron();
  const l = liste();
  assert.ok(l.includes(USER), 'USER bleibt');
  assert.ok(l.includes('neuUser1'), 'der während des Laufs gespeicherte Nutzer bleibt in der Liste: ' + l.join());
  assert.ok(!l.includes('wegUser1'), 'der ausgefallene Nutzer wird entfernt');
});

test('Fehler 11: Gehen zwei gleichzeitige Speichervorgänge in der Liste verloren (überschriebene Liste), ruft der Cron den Nutzer trotzdem ab', async () => {
  zuruecksetzen(); api.sumupKeyGueltig = true;
  const r = await settings({ action: 'save', plattform: 'sumup', apiKey: KEY, mwstSetting: '19' });
  assert.equal(r.status, 200);
  kvMap.set('sumup_sync_uids', '[]'); // verlorenes Update der Sammelliste
  const seit = w(docs.get(cfgPfad()), 'sync_seit');
  api.sumupTransaktionen.push(tx(1, 'SUCCESSFUL', ts(seit, 60)));
  await cron();
  assert.equal(belege('sumup_webhook').length, 1, 'Nutzer wurde trotz leerer Liste abgerufen');
});

test('Fehler 12: Eine seit über 48 Stunden hängende PENDING-Zahlung blockiert spätere Umsätze nicht dauerhaft (mehr als 1.000 Umsätze), Hinweis in der Karte', async () => {
  zuruecksetzen();
  const seit = new Date(Date.now() - 5 * 86400000).toISOString();
  config('sumup', { api_key: S(KEY), merchant_code: S('MTEST123'), sync_seit: S(seit) }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  api.sumupTransaktionen.push(tx(0, 'PENDING', ts(seit, 10)));
  for (let n = 1; n <= 1150; n++) api.sumupTransaktionen.push(tx(n, 'SUCCESSFUL', ts(seit, 10 + n)));
  for (let lauf = 0; lauf < 3; lauf++) await cron();
  assert.equal(belege('sumup_webhook').length, 1150, 'alle Umsätze nach der hängenden Zahlung gebucht');
  assert.match(String(w(docs.get(cfgPfad()), 'letzter_empfang_info')), /ausstehend/);
});

test('Fehler 12: Eine junge PENDING-Zahlung (unter 48 Stunden) hält den Cursor weiter an', async () => {
  zuruecksetzen();
  const seit = new Date(Date.now() - 3600000).toISOString();
  config('sumup', { api_key: S(KEY), merchant_code: S('MTEST123'), sync_seit: S(seit) }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  api.sumupTransaktionen.push(tx(1, 'SUCCESSFUL', ts(seit, 10)), tx(2, 'PENDING', ts(seit, 20)), tx(3, 'SUCCESSFUL', ts(seit, 30)));
  await cron();
  assert.equal(belege('sumup_webhook').length, 2);
  assert.equal(w(docs.get(cfgPfad()), 'sync_cursor'), ts(seit, 10), 'Cursor bleibt vor der offenen Zahlung');
});

test('Fehler 13: Ein Webhook-Aufruf bei fehlgeschlagenem Abruf überschreibt die Warnung "Abruf fehlgeschlagen" nicht mit "Nachricht empfangen"', async () => {
  zuruecksetzen(); api.sumupKeyGueltig = true;
  await settings({ action: 'save', plattform: 'sumup', apiKey: KEY, mwstSetting: '19' });
  api.sumupKeyGueltig = false; // Schlüssel bei SumUp widerrufen
  await cron();
  assert.equal(empfang('sumup'), 'abruf_fehler');
  const urlSecret = geheimnisLesen(docs.get(cfgPfad()), 'url_secret');
  const r = await post('sumup', '{}', { 'Content-Type': 'application/json' }, urlSecret);
  assert.equal(r.status, 204);
  assert.equal(empfang('sumup'), 'abruf_fehler', 'Warnung bleibt sichtbar');
  assert.equal(r.interneHeader, false, 'interner Header verlässt den Worker nicht');
});
