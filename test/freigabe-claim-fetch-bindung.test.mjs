// Live 12.12.2026: Der Nachtrag brach in Cloudflare mit „Illegal invocation“ ab, weil fetch als Methode (deps.fetchFn(…)) aufgerufen wurde.
// Node stört das nicht, darum prüft dieser Test das Verhalten der Workers nach: fetch darf nur ohne fremdes this laufen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nachtragSeite } from '../regel/freigabe-claim.js';

test('Nachtrag ruft fetch ohne fremdes this auf (Trockenlauf und echt)', async () => {
  const antwort = (o) => ({ ok: true, status: 200, json: async () => o });
  const workersFetch = async function (url) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return antwort(String(url).includes('batchGet') ? { users: [{ localId: 'u1', email: 'a@beispiel.de', emailVerified: true, createdAt: '1' }] } : {});
  };
  for (const trocken of [true, false]) {
    const b = await nachtragSeite({ trocken }, { fetchFn: workersFetch, authToken: 't', statusLesen: async () => null, istWegwerf: () => false, stichtagMs: Date.now() });
    assert.deepEqual([b.geprueft, b.gesetzt, b.fehler], [1, 1, 0]);
  }
});
