// SumUp „Jetzt abrufen“ (05.12.2026): Abruf auf Knopfdruck, nur für das eigene Konto, mit Wartezeit und ohne Doppelbuchung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, settings, belege, S, api, kvMap, USER, worker, env, ctx } from './integr-s1-helfer.mjs';

const KEY = 'sup_sk_gueltig123456';
const tx = (n, ts) => ({ transaction_id: 'tx-' + n, transaction_code: 'C' + n, type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10 + n, timestamp: ts, payment_type: 'POS' });
const verbunden = () => config('sumup', { api_key: S(KEY), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');

test('Jetzt abrufen bucht neue Umsätze und meldet die Anzahl', async () => {
  zuruecksetzen(); verbunden();
  api.sumupTransaktionen.push(tx(1, '2026-02-01T10:00:00.000Z'), tx(2, '2026-02-01T11:00:00.000Z'));
  const r = await settings({ action: 'jetzt_abrufen', plattform: 'sumup' });
  assert.equal(r.status, 200);
  const b = r.body;
  assert.equal(b.success, true);
  assert.equal(b.gebucht, 2);
  assert.equal(belege('sumup_webhook').length, 2);
});

test('Wartezeit: zweiter Klick innerhalb von 60 s wird mit 429 und Restsekunden abgelehnt', async () => {
  zuruecksetzen(); verbunden();
  assert.equal((await settings({ action: 'jetzt_abrufen', plattform: 'sumup' })).status, 200);
  const r2 = await settings({ action: 'jetzt_abrufen', plattform: 'sumup' });
  assert.equal(r2.status, 429);
  const b = r2.body;
  assert.equal(b.code, 'ABRUF_WARTEN');
  assert.ok(b.wartenSek > 0 && b.wartenSek <= 60);
  assert.match(b.error, /Sekunden/);
});

test('Ohne Token: 401, kein Abruf', async () => {
  zuruecksetzen(); verbunden();
  const r = await worker.fetch(new Request('https://worker.test/webhook-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'jetzt_abrufen', plattform: 'sumup' }) }), env, ctx);
  assert.equal(r.status, 401);
  assert.equal(api.sumupAnfragen.length, 0);
});

test('Nicht verbunden: verständlicher Fehler 409, keine Wartezeit verbraucht', async () => {
  zuruecksetzen();
  const r = await settings({ action: 'jetzt_abrufen', plattform: 'sumup' });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'NICHT_VERBUNDEN');
  assert.ok(![...kvMap.keys()].some((k) => k.startsWith('sumup_abruf_sperre:')));
});

test('Abgelehnter Schlüssel: Fehler mit Weg (Schlüssel neu eintragen)', async () => {
  zuruecksetzen(); verbunden(); api.sumupKeyGueltig = false;
  const r = await settings({ action: 'jetzt_abrufen', plattform: 'sumup' });
  assert.equal(r.status, 502);
  const b = r.body;
  assert.equal(b.code, 'SUMUP_SCHLUESSEL');
  assert.match(b.error, /API-Key/);
});

test('Andere Plattform: Aktion nicht erlaubt', async () => {
  zuruecksetzen();
  const r = await settings({ action: 'jetzt_abrufen', plattform: 'stripe' });
  assert.equal(r.status, 400);
});

test('Parallele Läufe buchen nicht doppelt und zählen nur wirklich neue Belege', async () => {
  zuruecksetzen(); verbunden();
  api.sumupTransaktionen.push(tx(1, '2026-02-01T10:00:00.000Z'), tx(2, '2026-02-01T11:00:00.000Z'));
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  const [a, b] = await Promise.all([settings({ action: 'jetzt_abrufen', plattform: 'sumup' }), worker.scheduled({ cron: '15 */3 * * *' }, env, ctx).then(() => null)]);
  assert.equal(a.status, 200);
  assert.equal(belege('sumup_webhook').length, 2, 'jede Zahlung genau ein Beleg');
  const n = a.body.gebucht;
  assert.ok(n >= 0 && n <= 2);
  // Zweiter Lauf nach Ablauf der Wartezeit: nichts Neues
  for (const k of [...kvMap.keys()]) if (k.startsWith('sumup_abruf_sperre:')) kvMap.delete(k);
  const c = await settings({ action: 'jetzt_abrufen', plattform: 'sumup' });
  assert.equal(c.body.gebucht, 0);
  assert.equal(belege('sumup_webhook').length, 2);
});
