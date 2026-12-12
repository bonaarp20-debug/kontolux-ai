// Gesamtcheck P04 N1: /document mit Datei: abgelehnte Dateien (falscher Typ, Bild im Dokumentweg) verbrauchen keine Tagesaktion;
// Typprüfung vor checkNachrichtenLimit. Eine gültige PDF zählt weiter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const users = { 'tok-dl': { uid: 'nutzerDL0000000000000001', email: 'dl@example.invalid', emailVerified: true } };
let ip = 60;
async function sende(Datei) {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  try {
    const r = await anfrage(env, { path: '/document', headers: { Authorization: 'Bearer tok-dl' }, ip: `203.0.113.${ip++}`, body: { Nachricht: 'Analysiere', Nutzername: 'x', Profil: '', Datum: '2026-12-12', Datei } });
    await r.text();
    return { status: r.status, limitGeprueft: dienste.log.firestore.some((f) => /nachrichtenlimit/.test(f.url)), anthropic: dienste.log.anthropic };
  } finally { dienste.restore(); }
}

test('falscher Typ (text/plain) und Bild (image/png) im Dokumentweg: abgelehnt ohne Tagesaktion', async () => {
  for (const Datei of [{ name: 'a.txt', type: 'text/plain', base64: 'aGFsbG8=' }, { name: 'a.png', type: 'image/png', base64: 'iVBORw0KGgo=' }]) {
    const r = await sende(Datei);
    assert.equal(r.limitGeprueft, false, `${Datei.type}: kein Zugriff auf das Tageslimit`);
    assert.equal(r.anthropic, 0);
  }
});

test('gültige PDF: Tageslimit wird geprüft wie bisher', async () => {
  const r = await sende({ name: 'r.pdf', type: 'application/pdf', base64: 'JVBERi0xLjQK' });
  assert.equal(r.limitGeprueft, true);
});
