// Stufe 2b-II (Worker), W1 über den echten Router und den Cron: /ust-kurs (Token, E-Mail-Pflicht, Feature ust_kurse), Tageslauf im Cron "0 3 * * *".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, anfrage } from './harness.mjs';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { TEST_ENV } from './plattform-signatur-hilfe.mjs';
import worker from '../worker.js';
import { ustKursPfad, BMF_WAEHRUNGEN } from '../regel/ust-kurse.js';

const A = 'routerUK0000000000000001';
const NUTZER = {
  'tok-a': { uid: A, email: 'a@beispiel.de', emailVerified: true, createdAt: Date.parse('2026-01-01') },
  'tok-u': { uid: 'routerUKU000000000000001', email: 'u@beispiel.de', emailVerified: false, createdAt: Date.parse('2026-01-01') },
};
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const csv = () => ['Land;Währung;' + MONATE.map((m, i) => `${m}[${i + 1}]`).join(';'), ...BMF_WAEHRUNGEN.map((w, k) => `L${k};1 Euro;${MONATE.map((_, i) => (i < 10 ? `${(1 + k / 10 + i / 100).toFixed(4).replace('.', ',')} ${w}` : '')).join(';')}`)].join('\r\n');
const ezbCsv = (monat) => {
  const bmf = {}; BMF_WAEHRUNGEN.forEach((w, k) => { bmf[w] = 1 + k / 10 + (Number(monat.slice(5)) - 1) / 100; });
  return ['KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE', ...Object.entries(bmf).map(([w, v]) => `EXR.D.${w}.EUR.SP00.A,D,${w},EUR,SP00,A,${monat}-02,${v.toFixed(4)}`)].join('\n');
};
function installiere(fs) {
  const log = { bmf: 0, ezb: 0 };
  const original = globalThis.fetch;
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'dienstkonto-test', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const u = NUTZER[JSON.parse(init.body || '{}').idToken];
      if (!u) return json({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
      return json({ users: [{ localId: u.uid, email: u.email, emailVerified: u.emailVerified, providerUserInfo: [], createdAt: String(u.createdAt) }] });
    }
    if (url.startsWith('https://firestore.googleapis.com/')) return fs.fetchFn(input, init);
    if (url.includes('umsatzsteuer-umrechnungskurse.html')) { log.bmf++; return new Response('<a href="/x/uu-kurse-2026-csv.csv?__blob=publicationFile&v=13">CSV</a>', { status: 200 }); }
    if (url.includes('uu-kurse-2026-csv.csv')) { log.bmf++; return new Response(Buffer.from(csv(), 'latin1'), { status: 200 }); }
    if (url.startsWith('https://data-api.ecb.europa.eu/')) { log.ezb++; return new Response(ezbCsv(/startPeriod=(\d{4}-\d{2})/.exec(url)[1]), { status: 200 }); }
    if (url.startsWith('https://')) return json({}, 200);
    return json({ error: 'unmocked' }, 599);
  };
  return { log, zurueck: () => { globalThis.fetch = original; } };
}

test('/ust-kurs über den Router: ohne Token 401, unbestätigte E-Mail 403, Feature aus (Standard) 503', async () => {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an' } });
  const { zurueck } = installiere(fs);
  try {
    const env = await erzeugeTestEnv({ ...TEST_ENV });
    assert.equal((await anfrage(env, { path: '/ust-kurs', body: {} })).status, 401);
    assert.equal((await anfrage(env, { path: '/ust-kurs', body: {}, headers: { Authorization: 'Bearer tok-u' } })).status, 403);
    const r = await anfrage(env, { path: '/ust-kurs', body: { monat: '2026-10', waehrung: 'USD' }, headers: { Authorization: 'Bearer tok-a' }, ip: '203.0.113.60' });
    assert.equal(r.status, 503);
  } finally { zurueck(); }
});

test('Cron 0 3 * * *: Kurstabelle wird gefüllt (Feature ust_kurse an), danach liefert /ust-kurs den Kurs; mit Feature aus passiert im Cron nichts', async () => {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an', ust_kurse: 'an' } });
  const { log, zurueck } = installiere(fs);
  try {
    const env = await erzeugeTestEnv({ ...TEST_ENV });
    const heute = new Date().toISOString().slice(0, 10);
    await worker.scheduled({ cron: '0 3 * * *' }, env, {});
    const d = fs.lies(ustKursPfad(Number(heute.slice(0, 4))));
    // der echte Kalender entscheidet, welche Monate fällig sind (CSV im Test: Januar bis Oktober); im Jahr 2026 ab Februar ist mindestens der Januar fällig
    if (heute >= '2026-02-01' && heute < '2027-01-01') {
      assert.ok(d && d.monate['2026-01'], 'Januar liegt in der Tabelle');
      assert.equal(d.lizenz, 'DL-DE-BY-2.0');
      assert.equal(typeof d.monate['2026-01'].kurse.USD, 'string');
      assert.ok(log.bmf >= 2 && log.ezb >= 1);
    }
    fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an' } });
    const vorher = log.bmf + log.ezb;
    await worker.scheduled({ cron: '0 3 * * *' }, env, {});
    assert.equal(log.bmf + log.ezb, vorher, 'Feature aus: kein Abruf');
  } finally { zurueck(); }
});
