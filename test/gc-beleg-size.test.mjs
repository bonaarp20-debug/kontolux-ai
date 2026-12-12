// Gesamtcheck P04 N4: BELEG_SPEICHERN übernimmt size nur als nicht negative ganze Zahl (auch als Ziffern-Text), sonst 0, statt sie ungeprüft
// als integerValue an Firestore zu geben (dort 400, beim Nutzer 500).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const UID = 'nutzerSZ00000000000000001';
const users = { 'tok-sz': { uid: UID, email: 'sz@example.invalid', emailVerified: true } };
const STORAGE = `https://firebasestorage.googleapis.com/v0/b/kontolux-ai.firebasestorage.app/o/users%2F${UID}%2Fbelege%2Fx.pdf?alt=media&token=t`;
let ip = 80;
async function speichere(size) {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  const innen = globalThis.fetch;
  const patches = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (init.method === 'PATCH' && /\/dokumente\/beleg_/.test(url) && !/updateMask/.test(url)) patches.push(JSON.parse(init.body));
    return innen(input, init);
  };
  try {
    const r = await anfrage(env, { path: '/document', headers: { Authorization: 'Bearer tok-sz' }, ip: `203.0.113.${ip++}`, body: { Nachricht: 'BELEG_SPEICHERN', storageUrl: STORAGE, name: 'r.pdf', type: 'application/pdf', size, betrag: '10', absender: 'A', typ: 'rechnung_eingehend' } });
    await r.text();
    return { status: r.status, sizeBytes: patches[0]?.fields.sizeBytes.integerValue };
  } finally { globalThis.fetch = innen; dienste.restore(); }
}

test('size: Zahl und Ziffern-Text bleiben, Text/Objekt/negativ/Bruch werden 0', async () => {
  assert.equal(String((await speichere(2048)).sizeBytes), '2048');
  assert.equal(String((await speichere('4096')).sizeBytes), '4096');
  for (const kaputt of ['abc', { x: 1 }, -5, 1.5]) {
    const r = await speichere(kaputt);
    assert.equal(r.status, 200);
    assert.equal(String(r.sizeBytes), '0', JSON.stringify(kaputt));
  }
});
