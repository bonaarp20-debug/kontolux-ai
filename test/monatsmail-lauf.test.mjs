// Gesamtcheck P01/P10 M1 und M2 (11.12.2026): Monats-Erinnerung.
// M1: vorher nahm der Lauf nur die ersten 20 Adressen (MAX_MAILS_PRO_LAUF fehlte in wrangler.toml), der Rest bekam nie Post.
//     Jetzt: Wert in wrangler.toml, Stand monatsmail:stand (PROFIL_KV), Fortsetzung über den stündlichen Cron am 1. bis 3., kein Doppelversand.
// M2: Adressen ohne bestätigte E-Mail werden übersprungen (keine nachweisbare Einwilligung).
// ERFUNDENE Adressen; Google und Resend sind Attrappen, keine Netzanfrage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { erzeugeTestEnv } from './harness.mjs';

const MONATS_CRON = '0 8 1 * *';
const STUENDLICH = '30 * * * *';

function dienste({ unbestaetigt = [], gesperrt = [], rateNach = Infinity, lookupKaputt = false, resendKaputt = null } = {}) {
  const mails = [];
  let versuche = 0;
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'test-access', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      if (lookupKaputt) return new Response('{}', { status: 503 });
      const email = JSON.parse(init.body).email[0];
      return Response.json({ users: [{ localId: 'u-' + email, email, emailVerified: !unbestaetigt.includes(email), disabled: gesperrt.includes(email) }] });
    }
    if (url.startsWith('https://api.resend.com/emails')) {
      versuche++;
      if (resendKaputt === 'netz') throw new Error('Netzfehler (Attrappe)');
      if (resendKaputt === '500') return new Response('{"name":"internal_server_error"}', { status: 500 });
      if (versuche > rateNach) return new Response('{"name":"rate_limit_exceeded"}', { status: 429 });
      mails.push(JSON.parse(init.body).to[0]);
      return Response.json({ id: 'TEST' });
    }
    if (url.startsWith('https://firestore.googleapis.com/')) return Response.json([{ readTime: 't' }]);
    return new Response('{}', { status: 404 });
  };
  return { mails, get versuche() { return versuche; }, setzeRate(n) { rateNach = versuche + n; }, setzeLookup(kaputt) { lookupKaputt = kaputt; }, setzeResend(k) { resendKaputt = k; }, restore() { globalThis.fetch = echt; } };
}

async function lauf(env, cron, jetztIso) {
  const RealDate = Date; const FEST = RealDate.parse(jetztIso);
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FEST); } static now() { return FEST; } };
  const altLog = console.log; const altErr = console.error; console.log = () => {}; console.error = () => {};
  try { await (await import('../worker.js')).default.scheduled({ cron }, env, {}); } finally { globalThis.Date = RealDate; console.log = altLog; console.error = altErr; }
}

const adresse = (i) => `nutzer${String(i).padStart(3, '0')}@example.invalid`;
async function envMit(n, extra = {}) {
  const env = await erzeugeTestEnv({ MONATSMAIL_PAUSE_MS: '0', ...extra });
  for (let i = 0; i < n; i++) await env.ABO_KV.put(adresse(i), '{}');
  return env;
}

test('M1: wrangler.toml setzt MAX_MAILS_PRO_LAUF (über 20, höchstens 400)', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const m = toml.match(/^MAX_MAILS_PRO_LAUF = "(\d+)"$/m);
  assert.ok(m, 'MAX_MAILS_PRO_LAUF fehlt in [vars]');
  assert.ok(Number(m[1]) > 20 && Number(m[1]) <= 400, m[1]);
});

test('M1: mehr Adressen als das Limit: Monatslauf + Fortsetzungen erreichen jede Adresse genau einmal', async () => {
  const env = await envMit(7, { MAX_MAILS_PRO_LAUF: '3' });
  const d = dienste();
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 3);
    assert.equal(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).fertig, false);
    // Der Monats-Cron feuert versehentlich ein zweites Mal: er setzt fort, statt von vorn zu beginnen
    await lauf(env, MONATS_CRON, '2026-12-01T08:05:00Z');
    assert.equal(d.mails.length, 6);
    await lauf(env, STUENDLICH, '2026-12-01T08:30:00Z');
    assert.equal(d.mails.length, 7);
    assert.ok(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).fertig);
    // Weitere Läufe im selben Monat senden nichts mehr
    await lauf(env, STUENDLICH, '2026-12-01T09:30:00Z');
    await lauf(env, MONATS_CRON, '2026-12-01T10:00:00Z');
    assert.deepEqual([...d.mails].sort(), Array.from({ length: 7 }, (_, i) => adresse(i)));
    // Nächster Monat: neuer Lauf
    await lauf(env, MONATS_CRON, '2027-01-01T08:00:00Z');
    assert.equal(d.mails.length, 10);
  } finally { d.restore(); }
});

test('M1: Fortsetzung nur mit begonnenem Lauf, nur am 1. bis 3. und nur 9 bis 20 Uhr Berliner Zeit', async () => {
  const env = await envMit(4, { MAX_MAILS_PRO_LAUF: '1' });
  const d = dienste();
  try {
    await lauf(env, STUENDLICH, '2026-12-01T09:30:00Z');
    assert.equal(d.mails.length, 0, 'ohne Monatslauf keine Fortsetzung');
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 1);
    await lauf(env, STUENDLICH, '2026-12-01T22:30:00Z'); // 23:30 Berlin
    await lauf(env, STUENDLICH, '2026-12-02T06:30:00Z'); // 07:30 Berlin
    assert.equal(d.mails.length, 1, 'nachts keine Mail');
    await lauf(env, STUENDLICH, '2026-12-02T09:30:00Z');
    assert.equal(d.mails.length, 2);
    await lauf(env, STUENDLICH, '2026-12-04T09:30:00Z');
    assert.equal(d.mails.length, 2, 'ab dem 4. keine Fortsetzung');
  } finally { d.restore(); }
});

test('M1: Resend 429 beendet den Lauf, die Adresse kommt beim nächsten Lauf dran (keine fehlt, keine doppelt)', async () => {
  const env = await envMit(5, { MAX_MAILS_PRO_LAUF: '10' });
  const d = dienste({ rateNach: 2 });
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 2);
    assert.equal(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).nach, adresse(1));
    d.setzeRate(100);
    await lauf(env, STUENDLICH, '2026-12-01T08:30:00Z');
    assert.deepEqual([...d.mails].sort(), Array.from({ length: 5 }, (_, i) => adresse(i)));
    assert.ok(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).fertig);
  } finally { d.restore(); }
});

test('M1: Google nicht erreichbar: nichts gesendet, nichts entfernt, Lauf bleibt offen', async () => {
  const env = await envMit(2, { MAX_MAILS_PRO_LAUF: '10' });
  const d = dienste({ lookupKaputt: true });
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 0);
    assert.equal(env.ABO_KV._m.size, 2);
    // Gegenlesung B1: der Stand muss gespeichert sein (kein Ersatzwert), sonst bricht die Fortsetzung ab und niemand bekommt die Mail
    const roh = env.PROFIL_KV._m.get('monatsmail:stand');
    assert.ok(roh, 'Stand nach dem ersten Lauf gespeichert');
    assert.equal(JSON.parse(roh).fertig, false);
    d.setzeLookup(false);
    await lauf(env, STUENDLICH, '2026-12-01T09:30:00Z');
    assert.deepEqual([...d.mails].sort(), [adresse(0), adresse(1)], 'die Fortsetzung erreicht alle Adressen');
    assert.ok(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).fertig);
  } finally { d.restore(); }
});

test('Gegenlesung B2: fehlender RESEND_API_KEY markiert die Liste nicht als fertig, die Fortsetzung mit Schlüssel erreicht alle', async () => {
  const env = await envMit(3, { MAX_MAILS_PRO_LAUF: '10' });
  const schluessel = env.RESEND_API_KEY;
  delete env.RESEND_API_KEY;
  const d = dienste();
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    const s = JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand'));
    assert.equal(s.fertig, false, 'nicht fertig');
    assert.equal(s.nach, '', 'Stand nicht vorgerückt');
    env.RESEND_API_KEY = schluessel || 're_test';
    await lauf(env, STUENDLICH, '2026-12-01T09:30:00Z');
    assert.deepEqual([...d.mails].sort(), [adresse(0), adresse(1), adresse(2)]);
  } finally { d.restore(); }
});

for (const art of ['500', 'netz']) {
  test(`Gegenlesung B2: Resend-Ausfall (${art}) bricht nach 3 Fehlern in Folge ab, der Rest kommt in der Fortsetzung`, async () => {
    const env = await envMit(10, { MAX_MAILS_PRO_LAUF: '50' });
    if (!env.RESEND_API_KEY) env.RESEND_API_KEY = 're_test';
    const d = dienste({ resendKaputt: art });
    try {
      await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
      assert.equal(d.versuche, 3, 'nach 3 Fehlern in Folge abgebrochen');
      const s = JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand'));
      assert.equal(s.fertig, false);
      assert.equal(s.nach, adresse(2), 'Stand nicht über unversandte Adressen hinaus');
      d.setzeResend(null);
      await lauf(env, STUENDLICH, '2026-12-01T09:30:00Z');
      assert.deepEqual([...d.mails].sort(), Array.from({ length: 7 }, (_, i) => adresse(i + 3)), 'die übrigen 7 erreicht (die 3 mehrdeutigen bleiben übersprungen)');
    } finally { d.restore(); }
  });
}

test('M1: scheitert das Speichern des Stands, wird nicht gesendet', async () => {
  const env = await envMit(2, { MAX_MAILS_PRO_LAUF: '10' });
  env.PROFIL_KV.put = async () => { throw new Error('KV weg'); };
  const d = dienste();
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 0);
  } finally { d.restore(); }
});

test('M2: unbestätigte Adresse bekommt keine Mail (bleibt eingetragen), gesperrtes Konto wird ausgetragen', async () => {
  const env = await envMit(3, { MAX_MAILS_PRO_LAUF: '10' });
  const d = dienste({ unbestaetigt: [adresse(1)], gesperrt: [adresse(2)] });
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.deepEqual(d.mails, [adresse(0)]);
    assert.ok(env.ABO_KV._m.has(adresse(1)));
    assert.equal(env.ABO_KV._m.has(adresse(2)), false);
    assert.ok(JSON.parse(env.PROFIL_KV._m.get('monatsmail:stand')).fertig);
  } finally { d.restore(); }
});

test('M1: ohne MAX_MAILS_PRO_LAUF gilt weiter 20 (Rest per Fortsetzung)', async () => {
  const env = await envMit(25);
  const d = dienste();
  try {
    await lauf(env, MONATS_CRON, '2026-12-01T08:00:00Z');
    assert.equal(d.mails.length, 20);
    await lauf(env, STUENDLICH, '2026-12-01T08:30:00Z');
    assert.equal(d.mails.length, 25);
    assert.equal(new Set(d.mails).size, 25);
  } finally { d.restore(); }
});
