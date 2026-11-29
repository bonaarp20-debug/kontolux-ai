// scripts/admin-mfa-einschalten.mjs und scripts/admin-mfa-zuruecksetzen.mjs offline: Fake-Anmeldung und Fake-fetch, nie gegen Google.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fuehreAus as einschalten, totpStand } from '../scripts/admin-mfa-einschalten.mjs';
import { fuehreAus as zuruecksetzen, liesArgumente } from '../scripts/admin-mfa-zuruecksetzen.mjs';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SK = (n) => resolve(WURZEL, 'scripts', n);
const GEHEIM = 'TESTTOKEN-GEHEIM-123';
const auth = { getClient: async () => ({ getRequestHeaders: async () => ({ Authorization: `Bearer ${GEHEIM}` }) }) };
const tty = () => true;
const kein = () => false;

function umgebung(handler) {
  const log = [];
  const fetchFn = async (url, init = {}) => {
    const eintrag = { methode: init.method, url, kopf: init.headers, body: init.body ? JSON.parse(init.body) : undefined };
    log.push(eintrag);
    const [status, json] = handler(eintrag, log);
    return { ok: status < 300, status, json: async () => json };
  };
  const ausgabe = []; 
  return { log, fetch: fetchFn, ausgabe, aus: (t) => ausgabe.push(t), text: () => ausgabe.join('\n') };
}
const cfg = (mfa) => ({ name: 'projects/x/config', mfa });
const CFG = 'https://identitytoolkit.googleapis.com/admin/v2/projects/kontolux-ai/config';
const SMS = { state: 'ENABLED', enabledProviders: ['PHONE_SMS'], providerConfigs: [{ state: 'ENABLED' }] };

// ---------- einschalten ----------
test('--pruefen: nur GET, Exit 0 wenn TOTP an, 2 wenn aus, kein Token in der Ausgabe, x-goog-user-project gesetzt', async () => {
  for (const [mfa, soll] of [[{ providerConfigs: [{ state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 1 } }] }, 0], [{}, 2], [undefined, 2]]) {
    const u = umgebung(() => [200, cfg(mfa)]);
    const code = await einschalten({ modus: '--pruefen', auth, fetch: u.fetch, ausgabe: u.aus, terminal: kein });
    assert.equal(code, soll);
    assert.deepEqual(u.log.map((l) => l.methode), ['GET']);
    assert.equal(u.log[0].url, CFG);
    assert.equal(u.log[0].kopf['x-goog-user-project'], 'kontolux-ai');
    assert.equal(u.text().includes(GEHEIM), false);
  }
});
test('--pruefen: Lesefehler = Exit 1, nur Status in der Meldung', async () => {
  const u = umgebung(() => [403, { error: { status: 'PERMISSION_DENIED', message: GEHEIM } }]);
  assert.equal(await einschalten({ modus: '--pruefen', auth, fetch: u.fetch, ausgabe: u.aus, terminal: kein }), 1);
  assert.match(u.text(), /HTTP 403 PERMISSION_DENIED/);
  assert.equal(u.text().includes(GEHEIM), false);
});
test('--einschalten ohne Terminal: Abbruch vor jedem Netzzugriff', async () => {
  const u = umgebung(() => [200, cfg({})]);
  assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: kein, frage: async () => 'j' }), 1);
  assert.equal(u.log.length, 0);
});
test('--einschalten mit Antwort n oder leer: kein PATCH', async () => {
  for (const a of ['n', '', 'ja nein', 'J ']) {
    if (a.trim().toLowerCase() === 'j') continue;
    const u = umgebung(() => [200, cfg({})]);
    assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => a }), 1);
    assert.equal(u.log.filter((l) => l.methode !== 'GET').length, 0);
  }
});
test('--einschalten j: PATCH mit exaktem updateMask, nur TOTP mit adjacentIntervals 1, SMS-Felder und fremde Einträge bleiben', async () => {
  let stand = cfg(JSON.parse(JSON.stringify(SMS)));
  const u = umgebung((e) => {
    if (e.methode === 'GET') return [200, stand];
    stand = cfg({ ...stand.mfa, providerConfigs: e.body.mfa.providerConfigs });
    return [200, stand];
  });
  const code = await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' });
  assert.equal(code, 0, u.text());
  const patch = u.log.filter((l) => l.methode === 'PATCH');
  assert.equal(patch.length, 1);
  assert.equal(patch[0].url, `${CFG}?updateMask=mfa.providerConfigs`);
  assert.deepEqual(patch[0].body, { mfa: { providerConfigs: [{ state: 'ENABLED' }, { state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 1 } }] } });
  assert.equal(Object.keys(patch[0].body).length, 1);
  assert.equal(stand.mfa.state, 'ENABLED'); assert.deepEqual(stand.mfa.enabledProviders, ['PHONE_SMS']);
  assert.equal(u.log.at(-1).methode, 'GET', 'Kontrolllesen am Ende');
  assert.equal(u.text().includes(GEHEIM), false);
});
test('--einschalten: TOTP schon an = kein PATCH, keine Rückfrage', async () => {
  const u = umgebung(() => [200, cfg({ providerConfigs: [{ state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 5 } }] })]);
  let gefragt = false;
  assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => { gefragt = true; return 'j'; } }), 0);
  assert.equal(gefragt, false); assert.equal(u.log.length, 1);
});
test('--einschalten: Antwort mit verändertem SMS-Zustand oder ohne TOTP wird als Fehler gemeldet (Exit 1)', async () => {
  for (const verfaelscht of ['sms', 'totp']) {
    const u = umgebung((e) => {
      if (e.methode === 'GET') return [200, cfg(JSON.parse(JSON.stringify(SMS)))];
      const pc = e.body.mfa.providerConfigs;
      return [200, cfg(verfaelscht === 'sms' ? { state: 'DISABLED', enabledProviders: [], providerConfigs: pc } : { ...SMS, providerConfigs: [{ state: 'ENABLED' }] })];
    });
    assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
    assert.match(u.text(), /ACHTUNG, Antwort passt nicht/);
  }
});
test('--einschalten: nur enabledProviders verändert (state gleich) wird als Fehler erkannt', async () => {
  const u = umgebung((e) => {
    if (e.methode === 'GET') return [200, cfg(JSON.parse(JSON.stringify(SMS)))];
    return [200, cfg({ ...SMS, enabledProviders: [], providerConfigs: e.body.mfa.providerConfigs })];
  });
  assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
  assert.match(u.text(), /enabledProviders/);
});
test('--einschalten: Kontrolllesen zeigt TOTP aus = Exit 1', async () => {
  let gets = 0;
  const u = umgebung((e) => {
    if (e.methode === 'PATCH') return [200, cfg({ providerConfigs: e.body.mfa.providerConfigs })];
    return [200, ++gets === 1 ? cfg({}) : cfg({})];
  });
  assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
  assert.match(u.text(), /Kontrolllesen zeigt TOTP nicht als AN/);
});
test('--einschalten: PATCH-Fehler = Exit 1', async () => {
  const u = umgebung((e) => e.methode === 'GET' ? [200, cfg({})] : [400, { error: { status: 'INVALID_ARGUMENT' } }]);
  assert.equal(await einschalten({ modus: '--einschalten', auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
});
test('totpStand liest nur ENABLED als an', () => {
  assert.equal(totpStand(cfg({ providerConfigs: [{ state: 'DISABLED', totpProviderConfig: {} }] })).an, false);
  assert.equal(totpStand({}).an, false);
});
test('Aufruf ohne oder mit falschem Modus: Exit 1; echter Prozess ohne Terminal bricht vor dem Netz ab', () => {
  for (const args of [[], ['--foo'], ['--pruefen', '--einschalten']]) {
    const r = spawnSync(process.execPath, [SK('admin-mfa-einschalten.mjs'), ...args], { encoding: 'utf8', cwd: WURZEL, input: '', timeout: 20000 });
    assert.equal(r.status, 1);
  }
  const r = spawnSync(process.execPath, [SK('admin-mfa-einschalten.mjs'), '--einschalten'], { encoding: 'utf8', cwd: WURZEL, input: 'j\n', timeout: 20000 });
  assert.equal(r.status, 1); assert.match(r.stdout, /braucht ein Terminal/);
});

// ---------- zuruecksetzen ----------
const NUTZER = { localId: 'uidAdmin1', email: 'chef@beispiel.de', mfaInfo: [{ mfaEnrollmentId: 'e1', displayName: 'Authenticator-App', totpInfo: {} }] };
const LOOK = 'https://identitytoolkit.googleapis.com/v1/projects/kontolux-ai/accounts:lookup';
const UPD = 'https://identitytoolkit.googleapis.com/v1/projects/kontolux-ai/accounts:update';

test('zuruecksetzen: Argumente genau --email X oder --uid X', () => {
  assert.deepEqual(liesArgumente(['--email', 'a@b.c']), { email: 'a@b.c' });
  assert.deepEqual(liesArgumente(['--uid', 'u1']), { uid: 'u1' });
  for (const a of [[], ['--email'], ['--email', '--uid'], ['--foo', 'x'], ['--email', 'a', 'b']]) assert.equal(liesArgumente(a), null);
});
test('zuruecksetzen j: lookup, update mit { localId, mfa: {} }, Kontrolllookup; Exit 0; kein Token', async () => {
  let nutzer = { ...NUTZER };
  const u = umgebung((e) => {
    if (e.url === LOOK) return [200, { users: [nutzer] }];
    nutzer = { ...nutzer, mfaInfo: undefined };
    return [200, { localId: nutzer.localId }];
  });
  const code = await zuruecksetzen({ ziel: { email: 'chef@beispiel.de' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' });
  assert.equal(code, 0, u.text());
  assert.deepEqual(u.log[0].body, { email: ['chef@beispiel.de'] });
  const upd = u.log.filter((l) => l.url === UPD);
  assert.equal(upd.length, 1); assert.equal(upd[0].methode, 'POST');
  assert.deepEqual(upd[0].body, { localId: 'uidAdmin1', mfa: {} });
  assert.equal(u.log.at(-1).url, LOOK);
  assert.equal(u.text().includes(GEHEIM), false);
});
test('zuruecksetzen per uid: lookup mit localId', async () => {
  const u = umgebung((e) => e.url === LOOK ? [200, { users: [{ ...NUTZER, mfaInfo: undefined }] }] : [200, {}]);
  assert.equal(await zuruecksetzen({ ziel: { uid: 'uidAdmin1' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 0);
  assert.deepEqual(u.log[0].body, { localId: ['uidAdmin1'] });
  assert.equal(u.log.filter((l) => l.url === UPD).length, 0, 'ohne Faktoren nichts zu tun');
});
test('zuruecksetzen: nur Enter, "ja", "ja nein", "J." = kein Schreibaufruf (nur exakt j)', async () => {
  for (const a of ['', 'ja', 'ja nein', 'J.', 'y', 'n']) {
    const u = umgebung((e) => e.url === LOOK ? [200, { users: [NUTZER] }] : [200, {}]);
    assert.equal(await zuruecksetzen({ ziel: { uid: 'x' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => a }), 1, JSON.stringify(a));
    assert.equal(u.log.filter((l) => l.url === UPD).length, 0, JSON.stringify(a));
  }
});
test('zuruecksetzen: n, kein Terminal, 0 oder 2 Konten = kein update', async () => {
  const mit = () => umgebung((e) => e.url === LOOK ? [200, { users: [NUTZER] }] : [200, {}]);
  let u = mit();
  assert.equal(await zuruecksetzen({ ziel: { uid: 'x' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'n' }), 1);
  assert.equal(u.log.filter((l) => l.url === UPD).length, 0);
  u = mit();
  assert.equal(await zuruecksetzen({ ziel: { uid: 'x' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: kein, frage: async () => 'j' }), 1);
  assert.equal(u.log.length, 0);
  for (const users of [[], [NUTZER, NUTZER]]) {
    u = umgebung(() => [200, { users }]);
    assert.equal(await zuruecksetzen({ ziel: { uid: 'x' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
    assert.equal(u.log.filter((l) => l.url === UPD).length, 0);
  }
});
test('zuruecksetzen: Kontrolllookup zeigt noch Faktoren = Exit 1', async () => {
  const u = umgebung((e) => e.url === LOOK ? [200, { users: [NUTZER] }] : [200, {}]);
  assert.equal(await zuruecksetzen({ ziel: { uid: 'x' }, auth, fetch: u.fetch, ausgabe: u.aus, terminal: tty, frage: async () => 'j' }), 1);
  assert.match(u.text(), /ACHTUNG/);
});
test('zuruecksetzen: echter Prozess ohne Argumente oder ohne Terminal bricht ab', () => {
  let r = spawnSync(process.execPath, [SK('admin-mfa-zuruecksetzen.mjs')], { encoding: 'utf8', cwd: WURZEL, input: '', timeout: 20000 });
  assert.equal(r.status, 1);
  r = spawnSync(process.execPath, [SK('admin-mfa-zuruecksetzen.mjs'), '--uid', 'x'], { encoding: 'utf8', cwd: WURZEL, input: 'j\n', timeout: 20000 });
  assert.equal(r.status, 1); assert.match(r.stdout, /braucht ein Terminal/);
});
