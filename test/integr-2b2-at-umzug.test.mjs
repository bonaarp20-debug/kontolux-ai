// Korrektur AT (N7): der Admin-Speicher-Umzug liest tagesbuchungen und klaerliste_kurs nicht (keine Speicher-URLs, nur Last).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

test('AT-N7 Speicher-Umzug: fragt tagesbuchungen und klaerliste_kurs nicht ab, wohl aber die Sammlungen mit Dateiadressen (dokumente)', async () => {
  const admin = { 'tok-admin': { uid: 'uid-admin', email: 'admin@example.invalid', emailVerified: true } };
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'admin@example.invalid' });
  const dienste = mockExterneDienste({ users: admin });
  const abgefragt = [];
  const basis = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith(':runQuery')) { abgefragt.push(JSON.parse(init.body).structuredQuery.from[0].collectionId); return new Response('[]', { status: 200 }); }
    return basis(input, init);
  };
  try {
    const r = await anfrage(env, { path: '/admin/speicher-umzug', body: {}, headers: { Authorization: 'Bearer tok-admin' }, ip: '10.93.7.1' });
    assert.equal(r.status, 200);
    assert.ok(abgefragt.includes('dokumente'));
    assert.ok(!abgefragt.includes('tagesbuchungen'), 'tagesbuchungen nicht gelesen');
    assert.ok(!abgefragt.includes('klaerliste_kurs'), 'klaerliste_kurs nicht gelesen');
  } finally { globalThis.fetch = basis; dienste.restore(); }
});
