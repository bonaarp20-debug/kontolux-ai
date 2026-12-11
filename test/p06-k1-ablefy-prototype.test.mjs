// Gesamtcheck P06 K1: Prototype Pollution über den Ablefy-Webhook (Formularkörper mit __proto__[…] / constructor[prototype][…]).
// Gegen den alten parseAblefyBody schlägt der erste Test fehl: env.WEBHOOK_TESTMODUS und ({}).x wären danach im ganzen Prozess gesetzt.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, env, w, S } from './integr-s1-helfer.mjs';
import * as W from '../worker.js';

const FREMD = ['WEBHOOK_TESTMODUS', 'x', 'kxVerschmutzt', 'kxTiefe', 'kxJson'];
const aufraeumen = () => { for (const k of FREMD) delete Object.prototype[k]; };
after(aufraeumen);

test('K1: Ablefy-Formularkörper mit __proto__[…] und constructor[prototype][…] verändert weder Object.prototype noch env, die Zahlung bucht normal', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  assert.equal(env.WEBHOOK_TESTMODUS, undefined, 'Ausgangslage: Testmodus nicht gesetzt');
  const body = [
    'event=order.one_time.paid', 'order_id=PP-1', 'created_at=25.06.2026 14:54', 'revenue=119.00', 'currency=EUR', 'invoice_number=PP-1',
    'product[name]=Kurs', 'payer[email]=p@example.com',
    '__proto__[WEBHOOK_TESTMODUS]=1', '__proto__[x][y]=z', 'constructor[prototype][kxVerschmutzt]=1', 'product[__proto__][kxTiefe]=1',
  ].map((t) => t.split('=').map(encodeURIComponent).join('=')).join('&');
  try {
    const r = await post('ablefy', body, { 'Content-Type': 'application/x-www-form-urlencoded' });
    assert.equal(({}).WEBHOOK_TESTMODUS, undefined, 'Object.prototype.WEBHOOK_TESTMODUS bleibt leer');
    assert.equal(env.WEBHOOK_TESTMODUS, undefined, 'env.WEBHOOK_TESTMODUS bleibt leer');
    assert.equal(Object.hasOwn(env, 'WEBHOOK_TESTMODUS'), false);
    assert.equal(({}).x, undefined);
    assert.equal(({}).kxVerschmutzt, undefined);
    assert.equal(({}).kxTiefe, undefined);
    assert.equal(globalThis.WEBHOOK_TESTMODUS, undefined, 'Globals unverändert');
    assert.equal(Object.WEBHOOK_TESTMODUS, undefined);
    assert.equal(r.status, 200, r.text);
    const b = belege('ablefy_webhook');
    assert.equal(b.length, 1, 'die echte Zahlung wird trotzdem gebucht');
    assert.equal(w(b[0], 'rechnungsnr'), 'PP-1');
  } finally { aufraeumen(); }
});

test('K1: parseAblefyBody verwirft gefährliche Schlüsselteile, nutzt nur eigene Eigenschaften und hält Grenzen ein', () => {
  const p = W.parseAblefyBody('a[b]=1&__proto__[q]=2&a[__proto__][q]=3&constructor[prototype][q]=4&toString[x]=5&hasOwnProperty=6&prototype=7');
  assert.equal(({}).q, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(p)), { a: { b: '1' }, toString: { x: '5' }, hasOwnProperty: '6' });
  assert.equal(Object.getPrototypeOf(p), Object.prototype, 'Wurzel bleibt ein normales Objekt');
  assert.equal(Object.getPrototypeOf(p.a), Object.prototype);
  // JSON: __proto__/constructor/prototype werden entfernt (auch verschachtelt), kein Prototyp-Wechsel
  const j = W.parseAblefyBody('{"order_id":"J-1","__proto__":{"kxJson":1},"product":{"constructor":{"prototype":{"kxJson":1}},"name":"K"}}');
  assert.equal(Object.hasOwn(j, '__proto__'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(j)), { order_id: 'J-1', product: { name: 'K' } });
  assert.equal(Object.assign({}, j).kxJson, undefined);
  assert.equal(({}).kxJson, undefined);
  // Grenzen: zu tiefe Schlüssel werden verworfen, über 1000 Felder gilt der Körper als unlesbar
  assert.deepEqual(JSON.parse(JSON.stringify(W.parseAblefyBody('a[b][c][d][e][f][g][h][i]=1&k=2'))), { k: '2' });
  assert.equal(W.parseAblefyBody(Array.from({ length: 1001 }, (_, i) => `f${i}=1`).join('&')), null);
  assert.equal(Object.keys(W.parseAblefyBody(Array.from({ length: 1000 }, (_, i) => `f${i}=1`).join('&'))).length, 1000);
  // unverändert: normale Klammer-Schlüssel
  assert.deepEqual(JSON.parse(JSON.stringify(W.parseAblefyBody('product[name]=Kurs&payer[email]=p%40example.com&x=1'))), { product: { name: 'Kurs' }, payer: { email: 'p@example.com' }, x: '1' });
});
