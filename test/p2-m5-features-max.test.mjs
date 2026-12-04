// Gegenlesung CU M-5: FEATURES_MAX muss App-Features UND die Namen zählen, die nur der Worker liest (sonst verwirft configBereinigen still einen Namen,
// /admin/features lehnt mit ZU_VIELE_FEATURES ab). Reserve mindestens 5. Liest die App-Liste aus ../Kontolux/regel/loader.js (Schwester-Ordner).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { FEATURES_MAX, configBereinigen } from '../regel/gemeinsam.js';

const W = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(W, '..', 'Kontolux', 'regel', 'loader.js');

function workerNamen() {
  const dateien = ['worker.js', ...readdirSync(join(W, 'regel')).filter((f) => f.endsWith('.js')).map((f) => `regel/${f}`)];
  const src = dateien.map((f) => readFileSync(join(W, f), 'utf8')).join('\n');
  const n = new Set([...src.matchAll(/FEATURE_[A-Z0-9_]+ = '([a-z0-9_]+)'/g)].map((m) => m[1]));
  for (const m of src.matchAll(/export const FEATURES_[A-Z0-9_]+ = Object\.freeze\(\[([^\]]*)\]\)/g)) for (const x of m[1].matchAll(/'([a-z0-9_]+)'/g)) n.add(x[1]);
  return n;
}

test('M-5: App-Features plus reine Worker-Namen passen mit Reserve 5 unter FEATURES_MAX', { skip: !existsSync(APP) && 'App fehlt' }, async () => {
  const { FEATURES } = await import(pathToFileURL(APP).href);
  const alle = new Set([...Object.keys(FEATURES), ...workerNamen()]);
  assert.ok(alle.size + 5 <= FEATURES_MAX, `${alle.size} Namen (App ${Object.keys(FEATURES).length}), Grenze ${FEATURES_MAX}`);
  const roh = { features: Object.fromEntries([...alle].map((k) => [k, 'aus'])) };
  assert.equal(Object.keys(configBereinigen(roh).features).length, alle.size, 'configBereinigen verwirft keinen Namen');
});
