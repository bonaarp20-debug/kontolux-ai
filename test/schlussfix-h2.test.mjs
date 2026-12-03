// Schlussfixrunde Phase 1, CE H2 (docs/integrationen-analyse/CE-gegenlesung-phase1-gesamt.md im App-Repo): der Ablefy-Dedup-Schlüssel ist jetzt je Zahlung
// (Bestellung, Ereignis, Zahlungs-ID). Der Stand vor dem Deploy (main) schrieb den Marker als <Bestellung>_<Ereignis>_<created_at>. Wiederholt Ablefy nach dem
// Deploy ein Ereignis, das vorher schon gebucht war, darf es nicht ein zweites Mal gebucht werden: der Worker prüft zusätzlich den alten Schlüssel, aber nur
// wenn created_at gesetzt ist (ohne created_at wäre der alte Schlüssel für alle Raten einer Bestellung gleich und würde spätere Raten verschlucken).
// Alle Werte erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, docs, USER, S } from './integr-s1-helfer.mjs';

const J = { 'Content-Type': 'application/json' };
const sende = (payload) => post('ablefy', JSON.stringify(payload), J);
const zahlung = (extra = {}) => ({ event: 'order.one_time.paid', order_id: 'H2-1', id: 'pay_TEST_h2_01', created_at: '25.06.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' }, payer: { email: 'p@example.com' }, ...extra });
const altMarker = (schluessel) => docs.set(`users/${USER}/webhook_processed/${schluessel}`, { processed_at: { timestampValue: '2026-11-20T10:00:00.000Z' } });

test('H2: Ereignis mit Marker im alten Schlüsselformat (vor dem Deploy gebucht) wird nicht noch einmal gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  altMarker('H2-1_order.one_time.paid_25.06.2026_14_54');
  const r = await sende(zahlung());
  assert.equal(r.status, 200);
  assert.equal(belege('ablefy_webhook').length, 0, 'kein zweiter Beleg');
});

test('H2-Gegenprobe: ohne created_at greift der alte Schlüssel nicht (sonst verschluckte er spätere Raten); andere Zahlung derselben Bestellung bucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  altMarker('H2-1_order.one_time.paid_');
  const a = await sende(zahlung({ created_at: undefined, success_date: '2026-07-25T10:00:00Z', id: 'pay_TEST_h2_02' }));
  assert.equal(a.status, 200);
  assert.equal(belege('ablefy_webhook').length, 1, 'Rate ohne created_at bucht');
  altMarker('H2-1_order.one_time.paid_25.06.2026_14_54');
  const b = await sende(zahlung({ created_at: '25.08.2026 14:54', id: 'pay_TEST_h2_03' }));
  assert.equal(b.status, 200);
  assert.equal(belege('ablefy_webhook').length, 2, 'Rate mit anderem created_at bucht');
});
