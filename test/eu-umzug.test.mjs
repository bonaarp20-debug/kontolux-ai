// EU-Umzug (09.12.2026): KI über Google eu ohne Rückfall; KV-Ersatz im Durable Object mit einmaliger Übernahme.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { kiFetch, ANTHROPIC_URL, VERTEX_SCOPE } from '../regel/ki-anbieter.js';
import { EuSpeicher, mitEuSpeicher } from '../regel/eu-speicher.js';
import { anthropicFetchMitKontingent } from '../worker.js';

const INIT = () => ({ method: 'POST', headers: { 'x-api-key': 'geheim', 'anthropic-version': '2023-06-01', 'anthropic-beta': 'x' },
  body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 10, stream: true, system: [{ type: 'text', text: 's', cache_control: { type: 'ephemeral', ttl: '1h' } }], messages: [] }) });

test('KI aus der EU: Modell in die URL, kein Anthropic-Schlüssel, Streaming-Endpunkt, 1h-Cache bleibt', async () => {
  const rufe = [];
  await kiFetch({ KI_ANBIETER: 'vertex_eu' }, ANTHROPIC_URL, INIT(), { fetchFn: async (u, i) => { rufe.push([u, i]); return new Response('ok'); }, holeToken: async (_e, s) => { assert.equal(s, VERTEX_SCOPE); return 'tok'; } });
  const [url, init] = rufe[0];
  assert.equal(url, 'https://aiplatform.eu.rep.googleapis.com/v1/projects/kontolux-ai/locations/eu/publishers/anthropic/models/claude-haiku-5-5:streamRawPredict');
  assert.deepEqual(init.headers, { Authorization: 'Bearer tok', 'content-type': 'application/json' });
  const b = JSON.parse(init.body);
  assert.equal(b.anthropic_version, 'vertex-2023-10-16');
  assert.ok(!('model' in b));
  assert.equal(b.system[0].cache_control.ttl, '1h');
});

test('Kein Rückfall: scheitert die Anmeldung oder Google, wird api.anthropic.com nie gerufen', async () => {
  const urls = [];
  const fetchFn = async (u) => { urls.push(u); return new Response('voll', { status: 429 }); };
  await assert.rejects(() => kiFetch({ KI_ANBIETER: 'vertex_eu' }, ANTHROPIC_URL, INIT(), { fetchFn, holeToken: async () => { throw new Error('kein Token'); } }));
  assert.equal(urls.length, 0);
  const r = await kiFetch({ KI_ANBIETER: 'vertex_eu' }, ANTHROPIC_URL, INIT(), { fetchFn, holeToken: async () => 't' });
  assert.equal(r.status, 429);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].startsWith('https://aiplatform.eu.rep.googleapis.com/'));
});

test('Ohne Schalter unverändert, und alle KI-Aufrufe im Worker gehen durch den einen Durchreicher', async () => {
  const i = INIT();
  await anthropicFetchMitKontingent(null, {}, ANTHROPIC_URL, i, { fetchFn: async (u, x) => { assert.equal(u, ANTHROPIC_URL); assert.equal(x, i); return new Response('ok'); } });
  for (const f of ['../worker.js', '../regel/kasse-zbon-ki.js']) {
    const q = readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((z) => !z.trim().startsWith('//')).join('\n');
    assert.equal((q.match(/\bfetch\([^\n]*api\.anthropic\.com/g) || []).length, 0, f);
  }
});

function sqlAttrappe() {
  const db = new DatabaseSync(':memory:');
  return { exec(q, ...a) { const s = db.prepare(q); const zeilen = /^\s*SELECT/i.test(q) ? s.all(...a) : (s.run(...a), []); return { toArray: () => zeilen }; } };
}
function kvAttrappe(start) {
  const m = new Map(Object.entries(start));
  return { m, async list({ cursor } = {}) { const k = [...m.keys()].sort(); const ab = cursor ? Number(cursor) : 0; const seite = k.slice(ab, ab + 2);
    return { keys: seite.map((name) => (m.get(name).ablauf ? { name, expiration: m.get(name).ablauf } : { name })), list_complete: ab + 2 >= k.length, cursor: String(ab + 2) }; },
  async get(k) { return m.has(k) ? m.get(k).v : null; } };
}
function umgebung(alt) {
  const objekte = new Map();
  const env = { SPEICHER_EU: 'an', PROFIL_KV: alt };
  const jurisdiktionen = [];
  env.EU_SPEICHER = { jurisdiction(j) { jurisdiktionen.push(j); return { idFromName: (n) => n, get: (n) => {
    if (!objekte.has(n)) {
      const daten = new Map();
      const state = { storage: { sql: sqlAttrappe(), get: async (k) => daten.get(k), put: async (k, v) => { daten.set(k, v); }, setAlarm: async (t) => { state.wecker = t; } }, blockConcurrencyWhile: (f) => f() };
      objekte.set(n, { o: new EuSpeicher(state, env), state });
    }
    return { fetch: (u, i) => objekte.get(n).o.fetch(new Request(u, i)) };
  } }; } };
  return { env, objekte, jurisdiktionen };
}

test('EU-Speicher: Bestand wird einmal übernommen, danach wie KV (get, put, Ablauf, delete, list mit Seiten)', async () => {
  const bald = Math.floor(Date.now() / 1000) + 600;
  const alt = kvAttrappe({ 'gesperrt:a': { v: '1' }, 'status:a': { v: 'frei' }, 'status:b': { v: 'wartet', ablauf: bald }, 'x_y%': { v: '{"n":1}' } });
  const { env, jurisdiktionen, objekte } = umgebung(alt);
  const kv = mitEuSpeicher(env).PROFIL_KV;
  assert.equal(await kv.get('gesperrt:a'), '1');
  assert.equal(await kv.get('fehlt'), null);
  assert.deepEqual(await kv.get('x_y%', 'json'), { n: 1 });
  assert.ok(jurisdiktionen.every((j) => j === 'eu'));
  alt.m.set('spaet', { v: 'x' });
  assert.equal(await kv.get('spaet'), null, 'nur eine Übernahme');
  assert.deepEqual((await kv.list({ prefix: 'status:' })).keys, [{ name: 'status:a' }, { name: 'status:b', expiration: bald }]);
  const s1 = await kv.list({ limit: 2 });
  const s2 = await kv.list({ limit: 2, cursor: s1.cursor });
  assert.deepEqual([...s1.keys, ...s2.keys].map((k) => k.name), ['gesperrt:a', 'status:a', 'status:b', 'x_y%']);
  assert.equal(s2.list_complete, true);
  await kv.put('kurz', 'v', { expiration: 1 });
  assert.equal(await kv.get('kurz'), null);
  await objekte.get('PROFIL_KV').o.alarm();
  await kv.delete('status:a');
  assert.equal(await kv.get('status:a'), null);
});

test('EU-Speicher: scheitert die Übernahme, scheitert die Anfrage (nie leer weiterarbeiten)', async () => {
  const kaputt = { async list() { throw new Error('KV weg'); }, async get() { return null; } };
  const kv = mitEuSpeicher(umgebung(kaputt).env).PROFIL_KV;
  await assert.rejects(() => kv.get('gesperrt:a'), /KV weg/);
  await assert.rejects(() => kv.get('gesperrt:a'), /KV weg/);
});

test('Schalter aus oder ohne Bindung: env unverändert', () => {
  const a = { SPEICHER_EU: 'aus', EU_SPEICHER: {}, PROFIL_KV: {} };
  assert.equal(mitEuSpeicher(a), a);
  const b = { SPEICHER_EU: 'an', PROFIL_KV: {} };
  assert.equal(mitEuSpeicher(b), b);
});
