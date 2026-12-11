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

// N7: scheiterte das Löschen von profil/prueferZugang, lief die Archivierung weiter und der Prüferlink blieb für das archivierte Konto gültig
test('N7: /konto-archivieren bricht vor der Sperre ab, wenn profil/prueferZugang nicht gelöscht werden kann; 404 gilt als erledigt', async () => {
  const kunde = { 'tok-k': { uid: 'kundeK0000000000000001', email: 'k@beispiel.invalid', emailVerified: true } };
  for (const [status, sollOk] of [[500, false], [404, true]]) {
    const env = await erzeugeTestEnv();
    const dienste = mockExterneDienste({ users: kunde });
    const vorher = globalThis.fetch;
    globalThis.fetch = async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.endsWith('/profil/prueferZugang') && init.method === 'DELETE') return new Response('{}', { status });
      return vorher(input, init);
    };
    const altErr = console.error; console.error = () => {};
    try {
      const r = await anfrage(env, { path: '/konto-archivieren', ip: '192.0.2.91', headers: { Authorization: 'Bearer tok-k' }, body: {} });
      assert.equal(r.status, sollOk ? 200 : 500, `Status bei ${status}`);
      assert.equal(dienste.log.deaktiviert.some((d) => d.disableUser), sollOk, `Sperre bei ${status}`);
      assert.equal(env.PROFIL_KV._m.has('archiv:kundeK0000000000000001'), sollOk);
    } finally { console.error = altErr; globalThis.fetch = vorher; dienste.restore(); }
  }
});

// N11: /webhook-settings speicherte API-Schlüssel auch ohne bestätigte Adresse (AWIN verlangte sie schon)
test('N11: /webhook-settings ohne bestätigte Adresse 403 email-not-verified; trennen bleibt erreichbar', async () => {
  const unb = { 'tok-u': { uid: 'unbestU000000000000001', email: 'u@beispiel.invalid', emailVerified: false } };
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users: unb });
  try {
    const r = await anfrage(env, { path: '/webhook-settings', ip: '192.0.2.92', headers: { Authorization: 'Bearer tok-u' }, body: { action: 'speichern', plattform: 'stripe', apiKey: 'sk_test_erfunden' } });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'email-not-verified');
    const t = await anfrage(env, { path: '/webhook-settings', ip: '192.0.2.92', headers: { Authorization: 'Bearer tok-u' }, body: { action: 'trennen', plattform: 'stripe' } });
    assert.notEqual(t.status, 403, 'trennen nicht an der Bestätigung gesperrt');
    // Gegenlesung B4: die Nutzer-Aktion trennen_jetzt (der echte Weg der App) ebenso
    const tj = await anfrage(env, { path: '/webhook-settings', ip: '192.0.2.93', headers: { Authorization: 'Bearer tok-u' }, body: { action: 'trennen_jetzt', plattform: 'stripe' } });
    let tjBody = null; try { tjBody = await tj.json(); } catch { /* kein JSON */ }
    assert.notEqual(tjBody && tjBody.code, 'email-not-verified', 'trennen_jetzt nicht an der Bestätigung gesperrt');
  } finally { dienste.restore(); }
});
