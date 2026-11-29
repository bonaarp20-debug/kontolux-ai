// F-M1: zweiter Faktor (TOTP) für Admin-Routen, hinter dem Schalter ADMIN_MFA_PFLICHT === '1' (Standard aus).
// Belegt: Schalter aus = altes Verhalten (auch mit MFA-Claim), Schalter an ohne Faktor = 403, mit Faktor = durch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { erzeugeTestEnv, anfrage } from './harness.mjs';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const quelle = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (firebase) => `${b64({ alg: 'RS256' })}.${b64({ firebase })}.sig`;

const TOK_OHNE = jwt({ sign_in_provider: 'password' });
const TOK_MIT = jwt({ sign_in_provider: 'password', sign_in_second_factor: 'totp', second_factor_identifier: 'abc' });
const TOK_LEER = jwt({ sign_in_provider: 'password', sign_in_second_factor: '' });
const NUTZER = {
  [TOK_OHNE]: { uid: 'mfaAdmin000000000000001', email: 'chef@beispiel.de', emailVerified: true },
  [TOK_MIT]: { uid: 'mfaAdmin000000000000001', email: 'chef@beispiel.de', emailVerified: true },
  [TOK_LEER]: { uid: 'mfaAdmin000000000000001', email: 'chef@beispiel.de', emailVerified: true },
};

function installiere(fs) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'dienstkonto-test', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const u = NUTZER[JSON.parse(init.body || '{}').idToken];
      if (!u) return json({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
      return json({ users: [{ localId: u.uid, email: u.email, emailVerified: u.emailVerified, providerUserInfo: [], createdAt: '1' }] });
    }
    if (url.startsWith('https://firestore.googleapis.com/')) return fs.fetchFn(input, init);
    return json({}, 200);
  };
  return () => { globalThis.fetch = original; };
}

async function admin(extraEnv, tok, ip, path = '/admin/features', body = { lesen: true }) {
  const fs = fakeFirestore();
  const zurueck = installiere(fs);
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de', ...extraEnv });
    return (await anfrage(env, { path, body, headers: { Authorization: `Bearer ${tok}` }, ip })).status;
  } finally { zurueck(); }
}

test('Schalter nicht gesetzt: Admin ohne Faktor kommt durch (altes Verhalten, kein Aussperren)', async () => {
  assert.equal(await admin({}, TOK_OHNE, '203.0.113.101'), 200);
});
test('Schalter "0" oder anderer Wert: ebenfalls aus', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '0' }, TOK_OHNE, '203.0.113.102'), 200);
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: 'true' }, TOK_OHNE, '203.0.113.103'), 200);
});
test('Schalter aus, Token mit Faktor: weiterhin durch', async () => {
  assert.equal(await admin({}, TOK_MIT, '203.0.113.104'), 200);
});
test('Schalter an, ohne Faktor: 403', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_OHNE, '203.0.113.105'), 403);
});
test('Schalter an, leerer Claim: 403', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_LEER, '203.0.113.106'), 403);
});
test('Schalter an, mit Faktor (totp): durch', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_MIT, '203.0.113.107'), 200);
});
test('Schalter an, Nicht-Admin mit Faktor: weiterhin 403 (Adressliste gilt zuerst)', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1', ADMIN_EMAILS: 'andere@beispiel.de' }, TOK_MIT, '203.0.113.108'), 403);
});
test('Schalter an, kein JWT (Mock-Token ohne Nutzlast): 403', async () => {
  NUTZER['kein-jwt'] = NUTZER[TOK_OHNE];
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, 'kein-jwt', '203.0.113.109'), 403);
});

test('adminRahmen-Route (/admin/freigeben): Schalter an ohne Faktor = 403, mit Faktor = durch das Tor (400 uid fehlt), Schalter aus = durch das Tor', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_OHNE, '203.0.113.111', '/admin/freigeben', {}), 403);
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_MIT, '203.0.113.112', '/admin/freigeben', {}), 400);
  assert.equal(await admin({}, TOK_OHNE, '203.0.113.113', '/admin/freigeben', {}), 400);
});
test('Direktroute mit istAdmin im Handler (/admin/uebersicht): Schalter an ohne Faktor = 403, mit Faktor nicht 403', async () => {
  assert.equal(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_OHNE, '203.0.113.114', '/admin/uebersicht', {}), 403);
  assert.notEqual(await admin({ ADMIN_MFA_PFLICHT: '1' }, TOK_MIT, '203.0.113.115', '/admin/uebersicht', {}), 403);
});
test('Cache: derselbe Token zweimal in kurzer Zeit liefert beide Male denselben Faktor (kein Verlust, keine Aufwertung), Lookup nur einmal', async () => {
  const frisch = (fb) => jwt({ ...fb, cachetest: Math.random().toString(36) });
  const mit = frisch({ sign_in_second_factor: 'totp' });
  const ohne = frisch({ sign_in_provider: 'password' });
  NUTZER[mit] = NUTZER[TOK_OHNE]; NUTZER[ohne] = NUTZER[TOK_OHNE];
  let lookups = 0;
  const fs = fakeFirestore();
  const zurueck = installiere(fs);
  const inner = globalThis.fetch;
  globalThis.fetch = async (i, init) => { if (String(typeof i === 'string' ? i : i.url).includes('accounts:lookup')) lookups++; return inner(i, init); };
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de', ADMIN_MFA_PFLICHT: '1' });
    const ruf = (t, ip) => anfrage(env, { path: '/admin/features', body: { lesen: true }, headers: { Authorization: `Bearer ${t}` }, ip }).then(r => r.status);
    assert.equal(await ruf(mit, '203.0.113.121'), 200);
    assert.equal(await ruf(mit, '203.0.113.122'), 200);
    assert.equal(lookups, 1, 'zweiter Aufruf aus dem Cache');
    assert.equal(await ruf(ohne, '203.0.113.123'), 403);
    assert.equal(await ruf(ohne, '203.0.113.124'), 403);
    assert.equal(lookups, 2);
  } finally { zurueck(); }
});

test('Wächter: istAdmin prüft den Faktor nur hinter ADMIN_MFA_PFLICHT === \'1\' und die Adressliste vorher', () => {
  const f = quelle.match(/function istAdmin[\s\S]*?\n}\n/)[0];
  assert.match(f, /env\.ADMIN_MFA_PFLICHT \|\| ''\) === '1' && !verified\.zweiterFaktor\) return false/);
  assert.ok(f.indexOf('erlaubt.includes') < f.indexOf('ADMIN_MFA_PFLICHT'));
});
test('Wächter: der Faktor kommt nur aus dem Claim firebase.sign_in_second_factor, nach Google-Prüfung, auch im Cache', () => {
  assert.match(quelle, /JSON\.parse\(json\)\?\.firebase\?\.sign_in_second_factor/);
  assert.match(quelle, /tokenCache\.set\(token, \{[^}]*zweiterFaktor/);
  assert.match(quelle, /zweiterFaktor: cached\.zweiterFaktor/);
});
test('Wächter: ADMIN_MFA_PFLICHT steht nicht als Klartext-Variable in wrangler.toml (Standard aus); der Kommentar verlangt ein Secret', () => {
  const t = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.equal(/^\s*ADMIN_MFA_PFLICHT\s*=/m.test(t), false);
  assert.match(t, /wrangler secret put ADMIN_MFA_PFLICHT/);
  assert.match(t, /NICHT hier als \[vars\]/);
});
