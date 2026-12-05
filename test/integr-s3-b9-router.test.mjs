// Stufe 3, B9: Verdrahtung in worker.js für POST /plattformbericht (Token, E-Mail-Pflicht mit Ausnahme einstellungen, Schalter aus = 503, Widerruf, emailBestaetigt, Ratenlimit).
// Echter Worker, Firestore und Identitätsdienst sind Attrappen. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, anfrage } from './harness.mjs';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const A = 'berichtA000000000000000001';
const NUTZER = {
  'tok-a': { uid: A, email: 'a@example.com', emailVerified: true, createdAt: Date.parse('2026-01-01') },
  'tok-unbestaetigt': { uid: 'berichtU000000000000000001', email: 'u@example.com', emailVerified: false, createdAt: Date.parse('2026-01-01') },
};
function installiere(fs) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'dienstkonto-test', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const u = NUTZER[JSON.parse(init.body || '{}').idToken];
      return u ? json({ users: [{ localId: u.uid, email: u.email, emailVerified: u.emailVerified, providerUserInfo: [], createdAt: String(u.createdAt) }] }) : json({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
    }
    if (url.startsWith('https://firestore.googleapis.com/')) return fs.fetchFn(input, init);
    return json({}, 200);
  };
  return () => { globalThis.fetch = original; };
}
let n = 0; const aid = () => `bericht-router-${String(++n).padStart(6, '0')}`;
const post = (env, token, body, ip = '203.0.113.20') => anfrage(env, { path: '/plattformbericht', body: { anfrage_id: aid(), ...body }, headers: token ? { Authorization: `Bearer ${token}` } : {}, ip });

test('Router: ohne Token 401; Schalter aus (Standard, kein config) 503 FEATURE_AUS ohne jeden Schreibzugriff; unbestätigte E-Mail 403 außer bei einstellungen', async () => {
  const fs = fakeFirestore();
  const zurueck = installiere(fs);
  try {
    const env = await erzeugeTestEnv();
    assert.equal((await post(env, null, { aktion: 'vorschau' })).status, 401);
    assert.equal((await post(env, 'falsch', { aktion: 'vorschau' })).status, 401);
    const r = await post(env, 'tok-a', { aktion: 'vorschau', plattform: 'stripe' });
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'FEATURE_AUS' }] });
    assert.equal(fs.log.commits, 0);
    const u = await post(env, 'tok-unbestaetigt', { aktion: 'vorschau', plattform: 'stripe' });
    assert.equal(u.status, 403);
    assert.equal((await u.json()).code, 'email-not-verified');
      const e = await post(env, 'tok-unbestaetigt', { aktion: 'einstellungen', erinnerung_mail: true, erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1' });
    assert.equal(e.status, 503);
  } finally { zurueck(); }
});

test('Router mit Schalter an (Testkonten auf der Liste), aber Zustimmung älter als die AGB-Mindestfassung (Standard 2026-11-25-1): jede Aktion außer dem Widerruf ist 403 AGB_FASSUNG (fail-closed), der Widerruf geht, nichts wird angelegt', async () => {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { bericht_import: 'an' }, features_konten: { bericht_import: [A, 'berichtU000000000000000001'] } });
  for (const uid of [A, 'berichtU000000000000000001']) {
    fs.setze(`users/${uid}/steuerprofil/aktuell`, { version: 3, gewinnermittlung: 'euer', bestaetigt_am: '2026-01-02T00:00:00Z', status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2024-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2024-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] });
    fs.setze(`users/${uid}/agb_zustimmung/z1`, { version: '2026-11-24-1' });
  }
  const zurueck = installiere(fs);
  try {
    const env = await erzeugeTestEnv();
    const agb = await post(env, 'tok-a', { aktion: 'einstellungen', erinnerung_mail: true, erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1' });
    assert.deepEqual([agb.status, (await agb.json()).fehler[0].code], [403, 'AGB_FASSUNG']);
    const w = await post(env, 'tok-unbestaetigt', { aktion: 'einstellungen', erinnerung_mail: false });
    assert.equal(w.status, 200, 'Widerruf geht ohne Fassung und ohne bestätigte Adresse');
    const g = await post(env, 'tok-a', { aktion: 'einstellungen', erinnerung_hinweis_gesehen: true });
    assert.equal(g.status, 403, 'auch "gesehen" braucht die Fassung (fail-closed), nur der Widerruf nicht');
    assert.equal(fs.lies(`users/${A}/plattformbericht_status/_konto`), null);
  } finally { zurueck(); }
});

test('Router: Ratenlimit je Nutzer (1.000 je 10 Minuten) ist eine technische Bremse; der Pfad steht in UID_LIMITS', async () => {
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../worker.js', import.meta.url), 'utf8'), /\[PLATTFORMBERICHT_PFAD\]:\s*\{ limit: 1000, windowMs: 10 \* 60 \* 1000 \}/);
});
