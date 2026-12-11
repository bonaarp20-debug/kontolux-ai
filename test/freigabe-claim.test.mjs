// GC-P01-02 (Freigabe-Claim): der Worker setzt den Custom Claim freigegeben nur für Konten, die seine Prüfungen bestanden haben.
// Belegt: reine Bausteine (regel/freigabe-claim.js), /freigabe-status (gesetzt/neu/fehlt/fehler, Statusantwort bleibt), Zählung nach 24 h
// mit FREIGABE_ZAEHLEN_AB, Admin-Notweg /admin/freigabe-claim, Nachtrag /admin/freigabe-nachtrag (Standard Trockenlauf, seitenweise),
// Ablehnen entzieht den Claim. Alle externen Dienste sind gemockt (keine Netzanfragen).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, anfrage } from './harness.mjs';
import { claimsLesen, claimsMitFreigabe, hatFreigabeClaim, freigabeEntscheiden, adresseBestaetigt, nachtragSeite, freigabeClaimSchreiben } from '../regel/freigabe-claim.js';

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });

// ── reine Bausteine ──────────────────────────────────────────────────────────────────────────
test('claimsLesen: leer, kaputt, Liste und Nicht-String gelten als leer', () => {
  assert.deepEqual(claimsLesen(''), {});
  assert.deepEqual(claimsLesen(undefined), {});
  assert.deepEqual(claimsLesen('{kaputt'), {});
  assert.deepEqual(claimsLesen('[1]'), {});
  assert.deepEqual(claimsLesen({ freigegeben: true }), {});
  assert.deepEqual(claimsLesen('{"rolle":"x"}'), { rolle: 'x' });
});

test('claimsMitFreigabe: führt zusammen, behält fremde Claims, null ohne Änderung, entfernt bei false, Größengrenze 1000 Bytes', () => {
  assert.equal(claimsMitFreigabe('', true), '{"freigegeben":true}');
  assert.equal(claimsMitFreigabe('{"rolle":"x"}', true), '{"rolle":"x","freigegeben":true}');
  assert.equal(claimsMitFreigabe('{"freigegeben":true}', true), null);
  assert.equal(claimsMitFreigabe('{"freigegeben":"true"}', true), '{"freigegeben":true}', 'String "true" zählt nicht als Claim');
  assert.equal(claimsMitFreigabe('{"rolle":"x","freigegeben":true}', false), '{"rolle":"x"}');
  assert.equal(claimsMitFreigabe('{"rolle":"x"}', false), null);
  assert.throws(() => claimsMitFreigabe(JSON.stringify({ gross: 'x'.repeat(990) }), true), /zu groß/);
  assert.equal(hatFreigabeClaim('{"freigegeben":true}'), true);
  assert.equal(hatFreigabeClaim('{"freigegeben":1}'), false);
});

test('freigabeEntscheiden: gesperrt, wartet, abgelehnt, Wegwerf und unbestätigt bekommen keinen Claim; frei/null mit bestätigter Adresse schon', () => {
  const ok = { bestaetigt: true };
  assert.deepEqual(freigabeEntscheiden({ ...ok }), { frei: true, grund: null });
  assert.deepEqual(freigabeEntscheiden({ ...ok, status: 'frei' }), { frei: true, grund: null });
  assert.equal(freigabeEntscheiden({ ...ok, gesperrt: true }).grund, 'gesperrt');
  assert.equal(freigabeEntscheiden({ ...ok, status: 'wartet' }).grund, 'wartet');
  assert.equal(freigabeEntscheiden({ ...ok, status: 'abgelehnt' }).grund, 'abgelehnt');
  assert.equal(freigabeEntscheiden({ ...ok, wegwerf: true }).grund, 'wegwerf');
  assert.equal(freigabeEntscheiden({}).grund, 'unbestaetigt');
});

test('adresseBestaetigt: Firebase-Flag oder Google mit gleicher Adresse (wie verifyFirebaseToken), sonst nein', () => {
  assert.equal(adresseBestaetigt({ emailVerified: true }), true);
  assert.equal(adresseBestaetigt({ email: 'A@b.de', providerUserInfo: [{ providerId: 'google.com', email: 'a@B.de' }] }), true);
  assert.equal(adresseBestaetigt({ email: 'a@b.de', providerUserInfo: [{ providerId: 'google.com', email: 'x@b.de' }] }), false);
  assert.equal(adresseBestaetigt({ email: 'a@b.de' }), false);
  assert.equal(adresseBestaetigt(null), false);
});

function idtFake(nutzer, { updateStatus = 200 } = {}) {
  const log = { updates: [], batchGet: [] };
  const fetchFn = async (url, init = {}) => {
    if (url.includes('accounts:batchGet')) {
      const u = new URL(url);
      log.batchGet.push(Object.fromEntries(u.searchParams));
      const seite = u.searchParams.get('nextPageToken');
      return json(seite === 'S2' ? { users: nutzer.slice(2) } : { users: nutzer.slice(0, 2), nextPageToken: 'S2' });
    }
    if (url.endsWith('accounts:lookup')) {
      const id = JSON.parse(init.body).localId[0];
      const u = nutzer.find((x) => x.localId === id);
      return u ? json({ users: [u] }) : json({ error: { message: 'USER_NOT_FOUND' } }, 400);
    }
    if (url.endsWith('accounts:update')) {
      log.updates.push(JSON.parse(init.body));
      return updateStatus === 200 ? json({ localId: JSON.parse(init.body).localId }) : json({ error: {} }, updateStatus);
    }
    return json({ error: 'unmocked' }, 599);
  };
  return { fetchFn, log };
}

const BESTAND = [
  { localId: 'kundeA0000001', email: 'a@kunde.de', emailVerified: true, customAttributes: '{"rolle":"x"}' },
  { localId: 'kundeB0000002', email: 'b@kunde.de', emailVerified: true, customAttributes: '{"freigegeben":true}' },
  { localId: 'wartetC000003', email: 'c@kunde.de', emailVerified: true },
  { localId: 'sperrD0000004', email: 'd@kunde.de', emailVerified: true, disabled: true },
  { localId: 'wegwE00000005', email: 'e@wegwerf.test', emailVerified: true },
  { localId: 'unbF000000006', email: 'f@kunde.de', emailVerified: false },
  { localId: 'googG00000007', email: 'g@gmail.com', emailVerified: false, providerUserInfo: [{ providerId: 'google.com', email: 'g@gmail.com' }] },
];
const deps = (f) => ({ fetchFn: f.fetchFn, authToken: 't', statusLesen: async (uid) => (uid === 'wartetC000003' ? 'wartet' : null), istWegwerf: (e) => String(e).endsWith('@wegwerf.test') });

test('nachtragSeite: Trockenlauf schreibt nichts, zählt und listet Übersprungene; Seiten über nextPageToken', async () => {
  const f = idtFake(BESTAND);
  const s1 = await nachtragSeite({ trocken: true }, deps(f));
  assert.deepEqual({ g: s1.geprueft, schon: s1.schon, ges: s1.gesetzt, n: s1.naechsteSeite }, { g: 2, schon: 1, ges: 1, n: 'S2' });
  const s2 = await nachtragSeite({ trocken: true, seite: 'S2' }, deps(f));
  assert.deepEqual(s2.uebersprungen, { wartet: 1, gesperrt: 1, wegwerf: 1, unbestaetigt: 1 });
  assert.equal(s2.gesetzt, 1, 'Google-Konto mit gleicher Adresse');
  assert.equal(s2.naechsteSeite, '');
  assert.deepEqual(s2.liste.map((x) => x.grund).sort(), ['gesperrt', 'unbestaetigt', 'wartet', 'wegwerf']);
  assert.equal(f.log.updates.length, 0, 'Trockenlauf schreibt nie');
  assert.equal(f.log.batchGet[1].nextPageToken, 'S2');
  assert.equal(f.log.batchGet[0].maxResults, '100');
});

test('nachtragSeite echt: setzt nur freizugebende Konten, behält fremde Claims, ist wiederholbar; Schreibfehler werden gezählt, nicht geworfen', async () => {
  const f = idtFake(BESTAND);
  const s1 = await nachtragSeite({ trocken: false }, deps(f));
  const s2 = await nachtragSeite({ trocken: false, seite: 'S2' }, deps(f));
  assert.deepEqual(f.log.updates, [
    { localId: 'kundeA0000001', customAttributes: '{"rolle":"x","freigegeben":true}' },
    { localId: 'googG00000007', customAttributes: '{"freigegeben":true}' },
  ]);
  assert.equal(s1.gesetzt + s2.gesetzt, 2);
  const kaputt = idtFake(BESTAND, { updateStatus: 500 });
  const s3 = await nachtragSeite({ trocken: false }, deps(kaputt));
  assert.equal(s3.fehler, 1);
  assert.equal(s3.liste[0].grund, 'fehler');
});

test('freigabeClaimSchreiben: liest ohne vorhanden per lookup und schreibt nur bei Änderung', async () => {
  const f = idtFake(BESTAND);
  assert.deepEqual(await freigabeClaimSchreiben('kundeB0000002', true, { fetchFn: f.fetchFn, authToken: 't' }), { geaendert: false });
  assert.deepEqual(await freigabeClaimSchreiben('kundeB0000002', false, { fetchFn: f.fetchFn, authToken: 't' }), { geaendert: true });
  assert.deepEqual(f.log.updates, [{ localId: 'kundeB0000002', customAttributes: '{}' }]);
  await assert.rejects(() => freigabeClaimSchreiben('gibtsNicht0001', true, { fetchFn: f.fetchFn, authToken: 't' }));
});

// ── Router ───────────────────────────────────────────────────────────────────────────────────
// Token -> Konto (Serverstand). customAttributes ist der Stand am Konto, den accounts:lookup liefert.
function installiere(konten, { updateStatus = 200 } = {}) {
  const log = { updates: [], firestore: 0 };
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'dienstkonto-test', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const b = JSON.parse(init.body || '{}');
      const k = b.idToken ? konten[b.idToken] : Object.values(konten).find((x) => x.uid === b.localId[0]);
      if (!k) return json({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
      return json({ users: [{ localId: k.uid, email: k.email, emailVerified: !!k.emailVerified, providerUserInfo: [], createdAt: String(k.createdAt ?? Date.now() - 30 * 86400000), customAttributes: k.customAttributes || '' }] });
    }
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:update')) {
      const b = JSON.parse(init.body);
      log.updates.push(b);
      if (updateStatus !== 200) return json({ error: {} }, updateStatus);
      const k = Object.values(konten).find((x) => x.uid === b.localId);
      if (k && b.customAttributes !== undefined) k.customAttributes = b.customAttributes;
      return json({ localId: b.localId });
    }
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/projects/kontolux-ai/accounts:batchGet')) return json({ users: Object.values(konten).map((k) => ({ localId: k.uid, email: k.email, emailVerified: !!k.emailVerified, customAttributes: k.customAttributes || '' })) });
    if (url.startsWith('https://firestore.googleapis.com/')) { log.firestore++; return json({}); }
    if (url.startsWith('https://api.resend.com/')) return json({ id: 'm' });
    return json({}, 200);
  };
  return { log, zurueck: () => { globalThis.fetch = original; } };
}
async function status(env, tok, ip = '203.0.113.10') {
  const r = await anfrage(env, { path: '/freigabe-status', body: {}, headers: { Authorization: `Bearer ${tok}` }, ip });
  return { code: r.status, body: await r.json() };
}

test('/freigabe-status: Bestandskonto ohne Claim bekommt ihn (neu), danach gesetzt; fremde Claims bleiben', async () => {
  const konten = { tokA: { uid: 'kundeA00000001', email: 'a@kunde.de', emailVerified: true, customAttributes: '{"rolle":"x"}' } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv();
    const r1 = await status(env, 'tokA');
    assert.equal(r1.code, 200);
    assert.deepEqual(r1.body, { status: 'frei', freigabe_claim: 'neu' });
    assert.deepEqual(m.log.updates, [{ localId: 'kundeA00000001', customAttributes: '{"rolle":"x","freigegeben":true}' }]);
    const r2 = await status(env, 'tokA');
    assert.equal(r2.body.freigabe_claim, 'gesetzt', 'Cache nach dem Setzen verworfen, Serverstand neu gelesen');
    assert.equal(m.log.updates.length, 1);
  } finally { m.zurueck(); }
});

test('/freigabe-status: wartendes und unbestätigtes Konto bekommen keinen Claim (fehlt), Status bleibt lesbar', async () => {
  const konten = { tokW: { uid: 'wartet00000001', email: 'w@kunde.de', emailVerified: true }, tokU: { uid: 'unbest00000001', email: 'u@kunde.de', emailVerified: false } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv();
    await env.PROFIL_KV.put('status:wartet00000001', 'wartet');
    assert.deepEqual((await status(env, 'tokW')).body, { status: 'wartet', freigabe_claim: 'fehlt' });
    assert.deepEqual((await status(env, 'tokU')).body, { status: 'frei', freigabe_claim: 'fehlt' });
    assert.equal(m.log.updates.length, 0);
  } finally { m.zurueck(); }
});

test('/freigabe-status: Wegwerf-Adresse wird wie bisher gesperrt (403), kein Claim', async () => {
  const konten = { tokX: { uid: 'wegwerf0000001', email: 'x@mailinator.com', emailVerified: true } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv();
    const r = await anfrage(env, { path: '/freigabe-status', body: {}, headers: { Authorization: 'Bearer tokX' } });
    assert.equal(r.status, 403);
    assert.ok(!m.log.updates.some((u) => u.customAttributes), 'kein Claim geschrieben');
  } finally { m.zurueck(); }
});

test('/freigabe-status: scheitert das Setzen, bleibt die Antwort 200 mit freigabe_claim fehler', async () => {
  const konten = { tokF: { uid: 'fehler00000001', email: 'f@kunde.de', emailVerified: true } };
  const m = installiere(konten, { updateStatus: 500 });
  try {
    const env = await erzeugeTestEnv();
    assert.deepEqual((await status(env, 'tokF')).body, { status: 'frei', freigabe_claim: 'fehler' });
  } finally { m.zurueck(); }
});

test('FREIGABE_ZAEHLEN_AB: neues Konto (älter als 24 h, nach dem Stichtag) aus VPN-Netz geht in „wartet“ statt Claim; ohne Variable nicht', async () => {
  const vpnIp = '1.12.0.5'; // aus vpn-netze.js (1.12.0.0/14)
  const alt = Date.now() - 3 * 86400000;
  const mit = installiere({ tokN1: { uid: 'neuVpn00000001', email: 'n@kunde.de', emailVerified: true, createdAt: alt } });
  try {
    const env = await erzeugeTestEnv({ FREIGABE_ZAEHLEN_AB: new Date(alt - 86400000).toISOString() });
    assert.deepEqual((await status(env, 'tokN1', vpnIp)).body, { status: 'wartet', freigabe_claim: 'fehlt' });
    assert.equal(await env.PROFIL_KV.get('freigabe-grund:neuVpn00000001'), 'vpn');
    assert.equal(mit.log.updates.length, 0);
  } finally { mit.zurueck(); }
  const ohne = installiere({ tokN2: { uid: 'neuVpn00000002', email: 'n@kunde.de', emailVerified: true, createdAt: alt } });
  try {
    const env = await erzeugeTestEnv();
    assert.deepEqual((await status(env, 'tokN2', vpnIp)).body, { status: 'frei', freigabe_claim: 'neu' }, 'ohne Stichtag wie bisher: kein Zählen nach 24 h');
  } finally { ohne.zurueck(); }
  const bestand = installiere({ tokB: { uid: 'bestand0000001', email: 'b@kunde.de', emailVerified: true, createdAt: alt - 10 * 86400000 } });
  try {
    const env = await erzeugeTestEnv({ FREIGABE_ZAEHLEN_AB: new Date(alt - 86400000).toISOString() });
    assert.deepEqual((await status(env, 'tokB', vpnIp)).body, { status: 'frei', freigabe_claim: 'neu' }, 'Bestandskonto vor dem Stichtag wird nie gezählt (kein Aussperren über VPN)');
  } finally { bestand.zurueck(); }
});

const ADMIN = { tokAdmin: { uid: 'admin000000001', email: 'chef@beispiel.de', emailVerified: true } };

test('/admin/freigabe-claim: nur Admin; setzt Claim, hebt „wartet“ auf, verlangt Grund', async () => {
  const konten = { ...ADMIN, tokK9: { uid: 'kunde000000009', email: 'k@kunde.de', emailVerified: true } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de' });
    await env.PROFIL_KV.put('status:kunde000000009', 'wartet');
    const fremd = await anfrage(env, { path: '/admin/freigabe-claim', body: { uid: 'kunde000000009', grund: 'Kunde meldet Fehler' }, headers: { Authorization: 'Bearer tokK9' } });
    assert.equal(fremd.status, 403);
    const ohneGrund = await anfrage(env, { path: '/admin/freigabe-claim', body: { uid: 'kunde000000009' }, headers: { Authorization: 'Bearer tokAdmin' } });
    assert.equal(ohneGrund.status, 400);
    const r = await anfrage(env, { path: '/admin/freigabe-claim', body: { uid: 'kunde000000009', grund: 'Kunde meldet Fehler' }, headers: { Authorization: 'Bearer tokAdmin' } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).geaendert, true);
    assert.equal(konten.tokK9.customAttributes, '{"freigegeben":true}');
    assert.equal(await env.PROFIL_KV.get('status:kunde000000009'), 'frei');
    assert.ok(m.log.firestore >= 1, 'Admin-Protokoll geschrieben');
  } finally { m.zurueck(); }
});

test('/admin/freigabe-nachtrag: nur Admin; Standard Trockenlauf (schreibt nichts), echt nur mit trocken:false', async () => {
  const konten = { ...ADMIN, tokK10: { uid: 'kunde000000010', email: 'k@kunde.de', emailVerified: true } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de' });
    assert.equal((await anfrage(env, { path: '/admin/freigabe-nachtrag', body: {}, headers: { Authorization: 'Bearer tokK10' } })).status, 403);
    const t = await anfrage(env, { path: '/admin/freigabe-nachtrag', body: {}, headers: { Authorization: 'Bearer tokAdmin' } });
    const tb = await t.json();
    assert.equal(t.status, 200);
    assert.equal(tb.trocken, true);
    assert.equal(tb.gesetzt, 2, 'Admin und Kunde wären dran');
    assert.equal(m.log.updates.length, 0);
    const e = await anfrage(env, { path: '/admin/freigabe-nachtrag', body: { trocken: false }, headers: { Authorization: 'Bearer tokAdmin' } });
    const eb = await e.json();
    assert.equal(eb.trocken, false);
    assert.equal(eb.gesetzt, 2);
    assert.equal(konten.tokK10.customAttributes, '{"freigegeben":true}');
    const nochmal = await (await anfrage(env, { path: '/admin/freigabe-nachtrag', body: { trocken: false }, headers: { Authorization: 'Bearer tokAdmin' } })).json();
    assert.deepEqual({ g: nochmal.gesetzt, s: nochmal.schon }, { g: 0, s: 2 }, 'wiederholbar');
  } finally { m.zurueck(); }
});

test('/admin/ablehnen entzieht den Claim, und /freigabe-status setzt ihn danach nicht wieder', async () => {
  const konten = { ...ADMIN, tokK11: { uid: 'kunde000000011', email: 'k@kunde.de', emailVerified: true, customAttributes: '{"freigegeben":true}' } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de' });
    const r = await anfrage(env, { path: '/admin/ablehnen', body: { uid: 'kunde000000011', grund: 'Missbrauch' }, headers: { Authorization: 'Bearer tokAdmin' } });
    assert.equal(r.status, 200);
    assert.equal(konten.tokK11.customAttributes, '{}');
    assert.equal(await env.PROFIL_KV.get('status:kunde000000011'), 'abgelehnt');
    const updatesVorher = m.log.updates.length;
    const s = await status(env, 'tokK11');
    assert.equal(s.body.freigabe_claim, 'fehlt');
    assert.equal(m.log.updates.length, updatesVorher);
  } finally { m.zurueck(); }
});

// ── Gegenlesung B5: Wettlauf gezaehlt/Status ────────────────────────────────────────────────
test('B5: VPN-Konto: Status „wartet“ wird VOR gezaehlt geschrieben (eine zweite Anfrage sieht nie gezaehlt ohne Status)', async () => {
  const m = installiere({ tokV1: { uid: 'vpnRace0000001', email: 'v@kunde.de', emailVerified: true, createdAt: Date.now() - 60000 } });
  try {
    const env = await erzeugeTestEnv();
    const reihenfolge = [];
    const put = env.PROFIL_KV.put.bind(env.PROFIL_KV);
    env.PROFIL_KV.put = async (k, v, o) => { reihenfolge.push(k.split(':')[0]); return put(k, v, o); };
    assert.deepEqual((await status(env, 'tokV1', '1.12.0.9')).body, { status: 'wartet', freigabe_claim: 'fehlt' });
    assert.ok(reihenfolge.indexOf('status') >= 0 && reihenfolge.indexOf('status') < reihenfolge.indexOf('gezaehlt'), reihenfolge.join(','));
    assert.equal(m.log.updates.filter((u) => u.customAttributes).length, 0);
  } finally { m.zurueck(); }
});

test('B5: geht das Konto während des Setzens auf „wartet“ (paralleler Aufruf), nimmt der Worker den Claim sofort wieder weg', async () => {
  const konten = { tokR: { uid: 'race0000000001', email: 'r@kunde.de', emailVerified: true } };
  const m = installiere(konten);
  const env = await erzeugeTestEnv();
  const fetchVorher = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('accounts:update') && (JSON.parse(init.body).customAttributes || '').includes('"freigegeben":true')) await env.PROFIL_KV.put('status:race0000000001', 'wartet');
    return fetchVorher(input, init);
  };
  try {
    const r = await status(env, 'tokR');
    assert.equal(r.body.freigabe_claim, 'fehlt');
    assert.equal(r.body.status, 'wartet');
    assert.equal(konten.tokR.customAttributes, '{}', 'Claim wieder entfernt');
  } finally { globalThis.fetch = fetchVorher; m.zurueck(); }
});

// ── Gegenlesung B6: Nachtrag und Stichtag ───────────────────────────────────────────────────
test('B6: Nachtrag überspringt Konten ab FREIGABE_ZAEHLEN_AB (Grund nach_stichtag): die bekommen den Claim nur über /freigabe-status mit Zählung; ohne Stichtag wie bisher', async () => {
  const ab = Date.parse('2026-12-14T00:00:00Z');
  const nutzer = [
    { localId: 'alt0000000001', email: 'a@kunde.de', emailVerified: true, createdAt: String(ab - 86400000) },
    { localId: 'neu0000000002', email: 'b@kunde.de', emailVerified: true, createdAt: String(ab + 1000) },
  ];
  const f = idtFake(nutzer.concat([]));
  const d = { ...deps(f), stichtagMs: ab };
  const s1 = await nachtragSeite({ trocken: false }, d);
  assert.deepEqual(s1.uebersprungen, { nach_stichtag: 1 });
  assert.deepEqual(f.log.updates.map((u) => u.localId), ['alt0000000001']);
  assert.equal(s1.liste[0].grund, 'nach_stichtag');
  const g = idtFake(nutzer.concat([]));
  const s2 = await nachtragSeite({ trocken: true }, { ...deps(g), stichtagMs: NaN });
  assert.equal(s2.gesetzt, 2, 'ohne gültigen Stichtag keine Sonderregel');
});

test('B6 Router: /admin/freigabe-nachtrag reicht FREIGABE_ZAEHLEN_AB an den Nachtrag weiter', async () => {
  const ab = Date.now() - 86400000;
  const konten = { ...ADMIN, tokB6a: { uid: 'altKunde000001', email: 'a@kunde.de', emailVerified: true }, tokB6b: { uid: 'neuKunde000001', email: 'n@kunde.de', emailVerified: true } };
  const m = installiere(konten);
  const fetchVorher = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('accounts:batchGet')) return new Response(JSON.stringify({ users: [
      { localId: 'altKunde000001', email: 'a@kunde.de', emailVerified: true, createdAt: String(ab - 1000) },
      { localId: 'neuKunde000001', email: 'n@kunde.de', emailVerified: true, createdAt: String(ab + 1000) }] }), { status: 200 });
    return fetchVorher(input, init);
  };
  try {
    const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'chef@beispiel.de', FREIGABE_ZAEHLEN_AB: new Date(ab).toISOString() });
    const b = await (await anfrage(env, { path: '/admin/freigabe-nachtrag', body: {}, headers: { Authorization: 'Bearer tokAdmin' } })).json();
    assert.deepEqual({ g: b.gesetzt, u: b.uebersprungen }, { g: 1, u: { nach_stichtag: 1 } });
  } finally { globalThis.fetch = fetchVorher; m.zurueck(); }
});

// ── Gegenlesung B7: Sperre entzieht den Claim ───────────────────────────────────────────────
test('B7: Sperre einer Wegwerf-Adresse entzieht auch den Claim (best effort)', async () => {
  const konten = { tokB7: { uid: 'wegwerfB70001', email: 'x@mailinator.com', emailVerified: true, customAttributes: '{"freigegeben":true}' } };
  const m = installiere(konten);
  try {
    const env = await erzeugeTestEnv();
    const r = await anfrage(env, { path: '/freigabe-status', body: {}, headers: { Authorization: 'Bearer tokB7' } });
    assert.equal(r.status, 403);
    assert.equal(konten.tokB7.customAttributes, '{}');
    assert.ok(m.log.updates.some((u) => u.disableUser === true), 'Konto gesperrt');
  } finally { m.zurueck(); }
});
