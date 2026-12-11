// Gesamtcheck P01/P10 (11.12.2026), niedrige Funde im Worker. ERFUNDENE Daten, alle Dienste sind Attrappen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const users = { 'tok-admin': { uid: 'adminU0000000000000001', email: 'chef@beispiel.invalid', emailVerified: true } };

// N2: der Status einer Anfrage schrieb mit der Anfrage-ID als UID nach users/{anfrageId}/audit_log (Phantom-Pfad samt Begründung)
test('N2: /admin/anfrage-status schreibt kein users/{anfrageId}/audit_log, die Anfrage-ID steht im Betreiber-Protokoll', async () => {
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.invalid' });
  const dienste = mockExterneDienste({ users });
  const bodies = [];
  const vorher = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => { const url = typeof input === 'string' ? input : input.url; if (url.includes('/admin_protokoll')) bodies.push(String(init.body)); return vorher(input, init); };
  try {
    for (const status of ['bestaetigt', 'erledigt', 'abgelehnt']) {
      const r = await anfrage(env, { path: '/admin/anfrage-status', ip: '192.0.2.90', headers: { Authorization: 'Bearer tok-admin' }, body: { id: 'anfrageXYZ123', status, grund: 'Testgrund erfunden' } });
      assert.equal(r.status, 200, status);
    }
    assert.ok(!dienste.log.firestore.some((f) => f.url.includes('/users/anfrageXYZ123')), 'kein Phantom-Pfad');
    assert.equal(bodies.length, 3);
    for (const b of bodies) assert.ok(b.includes('anfrageXYZ123'), 'Anfrage-ID in details');
  } finally { globalThis.fetch = vorher; dienste.restore(); }
});
