// Gesamtcheck rest-1 (12.12.2026): nur lesende Prüfung der alten KV-Namensräume vor dem Löschen (regel/kv-altbestand.js).
// Loggt je Namensraum nur Zahlen (Merker, Anzahl alt, davon im EU-Speicher, Anzahl EU), nie Schlüssel oder Werte; liest keine Werte, schreibt nichts,
// löst die Übernahme im EU-Speicher nicht aus; läuft im stündlichen Cron nur um 03:30 UTC und nur bis 31.12.2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { EuSpeicher } from '../regel/eu-speicher.js';
import { kvAltbestandPruefen, kvAltbestandFaellig } from '../regel/kv-altbestand.js';

function sqlAttrappe() {
  const db = new DatabaseSync(':memory:');
  return { exec(q, ...a) { const s = db.prepare(q); const zeilen = /^\s*SELECT/i.test(q) ? s.all(...a) : (s.run(...a), []); return { toArray: () => zeilen }; } };
}
function kvAttrappe(namen, protokoll) {
  return {
    async list({ cursor } = {}) { protokoll.push('list'); const k = [...namen].sort(); const ab = cursor ? Number(cursor) : 0; return { keys: k.slice(ab, ab + 2).map((name) => ({ name })), list_complete: ab + 2 >= k.length, cursor: String(ab + 2) }; },
    async get() { protokoll.push('get'); throw new Error('Werte dürfen nicht gelesen werden'); },
    async put() { protokoll.push('put'); throw new Error('nichts schreiben'); },
    async delete() { protokoll.push('delete'); throw new Error('nichts löschen'); },
  };
}
function umgebung({ eu = {}, merker = {}, alt = {} }) {
  const protokoll = [];
  const env = { SPEICHER_EU: 'an' };
  for (const raum of ['PROFIL_KV', 'ABO_KV', 'PDF_RESULTS']) env[raum] = kvAttrappe(alt[raum] || [], protokoll);
  const objekte = new Map();
  env.EU_SPEICHER = { jurisdiction: () => ({ idFromName: (n) => n, get: (n) => {
    if (!objekte.has(n)) {
      const daten = new Map(merker[n] ? [['eu-uebernommen', '2026-12-09T10:00:00Z']] : []);
      const state = { storage: { sql: sqlAttrappe(), get: async (k) => daten.get(k), put: async () => { protokoll.push('eu-put'); }, setAlarm: async () => {} }, blockConcurrencyWhile: (f) => { protokoll.push('uebernahme'); return f(); } };
      const o = new EuSpeicher(state, env);
      for (const k of eu[n] || []) o.schreibe(k, 'x', null);
      objekte.set(n, o);
    }
    return { fetch: (u, i) => objekte.get(n).fetch(new Request(u, i)) };
  } }) };
  return { env, protokoll };
}

test('Zeitplan: nur 03:30 UTC und nur bis 31.12.2026', () => {
  assert.equal(kvAltbestandFaellig(new Date('2026-12-13T03:30:00Z')), true);
  assert.equal(kvAltbestandFaellig(new Date('2026-12-13T04:30:00Z')), false);
  assert.equal(kvAltbestandFaellig(new Date('2026-12-31T03:30:00Z')), true);
  assert.equal(kvAltbestandFaellig(new Date('2027-01-01T03:30:00Z')), false);
});

test('zählt je Namensraum nur Zahlen, nie Schlüssel; liest keine Werte, schreibt und löscht nichts, keine Übernahme', async () => {
  const { env, protokoll } = umgebung({
    alt: { PROFIL_KV: ['gesperrt:geheim@x.de', 'status:u1', 'alt:nur-kv'], ABO_KV: ['abo:u1'], PDF_RESULTS: [] },
    eu: { PROFIL_KV: ['gesperrt:geheim@x.de', 'status:u1', 'neu:nur-eu'], ABO_KV: [] },
    merker: { PROFIL_KV: true, ABO_KV: true },
  });
  const zeilen = [];
  const r = await kvAltbestandPruefen(env, { log: (...a) => zeilen.push(a.join(' ')), jetzt: new Date('2026-12-13T03:30:00Z') });
  assert.deepEqual(r.map((x) => [x.raum, x.merker, x.alt, x.davon_im_eu, x.eu, x.vollstaendig]), [
    ['PROFIL_KV', true, 3, 2, 3, true], ['ABO_KV', true, 1, 0, 0, true], ['PDF_RESULTS', false, 0, 0, 0, true]]);
  assert.equal(zeilen.length, 3);
  for (const z of zeilen) assert.ok(!/geheim|status:|abo:|nur-kv|nur-eu|@/.test(z), 'keine Schlüssel im Log: ' + z);
  assert.deepEqual([...new Set(protokoll)], ['list'], 'nur list auf dem alten KV, keine Übernahme, kein Schreiben');
});

test('außerhalb des Zeitfensters passiert nichts; ohne EU-Speicher nur „aktiv: false“', async () => {
  const { env, protokoll } = umgebung({});
  assert.equal(await kvAltbestandPruefen(env, { log: () => {}, jetzt: new Date('2026-12-13T05:30:00Z') }), null);
  assert.equal(protokoll.length, 0);
  const zeilen = [];
  assert.deepEqual(await kvAltbestandPruefen({ SPEICHER_EU: 'aus' }, { log: (...a) => zeilen.push(a.join(' ')), immer: true }), []);
  assert.match(zeilen[0], /"aktiv":false/);
});

test('Einbau: stündlicher Cron mit rohEnv (alte Bindungen), Fehler brechen den Cron nie ab', () => {
  const q = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(q, /if \(event\.cron === LOESCH_CRON\) \{[\s\S]{0,700}await kvAltbestandPruefen\(rohEnv\)\.catch\(/);
  const m = readFileSync(new URL('../regel/kv-altbestand.js', import.meta.url), 'utf8').split('\n').filter((z) => !z.trim().startsWith('//')).join('\n');
  assert.ok(!/\.(get|put|delete)\(/.test(m.replace(/storage\.get|eu\.get\(eu\.idFromName/g, '')), 'kein get/put/delete auf KV');
});
