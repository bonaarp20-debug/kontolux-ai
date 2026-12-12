// Gesamtcheck P08 N3: /datev-export nimmt jahr nur als vier Ziffern (Zahl oder Text), sonst 400 statt kaputter Kopfzeile/Dateiname.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const users = { 'tok-dj': { uid: 'nutzerDJ0000000000000001', email: 'dj@example.invalid', emailVerified: true } };
let ip = 120;
async function exportiere(jahr) {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  try {
    const r = await anfrage(env, { path: '/datev-export', headers: { Authorization: 'Bearer tok-dj' }, ip: `203.0.113.${ip++}`, body: { userId: 'nutzerDJ0000000000000001', jahr, token: 'tok-dj' } });
    return { status: r.status, text: await r.text() };
  } finally { dienste.restore(); }
}

test('jahr ungültig (Text, Anführungszeichen, fünfstellig, Objekt): 400', async () => {
  for (const jahr of ['abc', '20"26', 20260, { a: 1 }]) {
    const r = await exportiere(jahr);
    assert.equal(r.status, 400, JSON.stringify(jahr));
    assert.match(r.text, /Ungültiges Jahr/, JSON.stringify(jahr));
  }
});

test('jahr gültig als Zahl und Text: keine Ablehnung der Eingabeprüfung', async () => {
  for (const jahr of [2026, '2026']) assert.doesNotMatch((await exportiere(jahr)).text, /Ungültiges Jahr/, JSON.stringify(jahr));
});
