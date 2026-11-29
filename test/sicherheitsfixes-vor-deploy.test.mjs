// Sicherheits-Fixes vor dem ersten Deploy (Sicherheitscheck 2026-11-29: F-M5, F-N2, F-N3, F-N13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const quelle = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');

const users = {
  'tok-admin': { uid: 'uid-admin', email: 'admin@example.invalid', emailVerified: true },
  'tok-user': { uid: 'uid-user', email: 'user@example.invalid', emailVerified: true },
  'tok-unbestaetigt': { uid: 'uid-unb', email: 'unb@example.invalid', emailVerified: false },
  'tok-n7': { uid: 'uid-n7', email: 'n7@example.invalid', emailVerified: true },
  'tok-b': { uid: 'uid-b', email: 'vergeben@example.invalid', emailVerified: true }
};

// ── F-M5: Seed-Endpunkt nur mit Admin-Login ──
test('F-M5: ohne Login 401, auch mit dem alten X-Admin-Key-Header', async () => {
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'admin@example.invalid' });
  const dienste = mockExterneDienste({ users });
  try {
    const ohne = await anfrage(env, { path: '/admin/seed-steuerrecht', body: { x: 1 }, ip: '198.51.100.10' });
    assert.ok([401, 403].includes(ohne.status));
    const nurHeader = await anfrage(env, { path: '/admin/seed-steuerrecht', body: { x: 1 }, ip: '198.51.100.11', headers: { 'X-Admin-Key': env.ADMIN_SEED_KEY } });
    assert.ok([401, 403].includes(nurHeader.status), 'der alte Header-Schlüssel allein reicht nicht');
    assert.equal(ohne.status, 401);
    assert.equal(nurHeader.status, 401);
    assert.equal(dienste.log.firestore.length, 0, 'kein Firestore-Zugriff');
  } finally { dienste.restore(); }
});

test('F-M5: normaler Nutzer 403, auch mit altem Header', async () => {
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'admin@example.invalid' });
  const dienste = mockExterneDienste({ users });
  try {
    const r = await anfrage(env, { path: '/admin/seed-steuerrecht', body: { x: 1 }, ip: '198.51.100.12', headers: { Authorization: 'Bearer tok-user', 'X-Admin-Key': env.ADMIN_SEED_KEY } });
    assert.equal(r.status, 403);
    assert.equal(dienste.log.firestore.filter(f => f.method !== 'GET').length, 0);
  } finally { dienste.restore(); }
});

test('F-M5: Admin schreibt; Audit-Eintrag mit SHA-256-Hash, ohne Inhalt', async () => {
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'admin@example.invalid' });
  const dienste = mockExterneDienste({ users });
  const bodys = [];
  const innen = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => { bodys.push({ url: String(u), body: init.body ? String(init.body) : '' }); return innen(u, init); };
  try {
    const inhalt = { geheimer_marker: 'STEUERWERT-XYZ-123' };
    const r = await anfrage(env, { path: '/admin/seed-steuerrecht', body: inhalt, ip: '198.51.100.13', headers: { Authorization: 'Bearer tok-admin' } });
    assert.equal(r.status, 200);
    const seed = bodys.find(b => b.url.includes('/steuerrecht/de'));
    assert.ok(seed, 'Seed wurde geschrieben');
    const protokoll = bodys.find(b => b.url.includes('/admin_protokoll'));
    assert.ok(protokoll, 'Audit-Eintrag geschrieben');
    const erwartet = createHash('sha256').update(JSON.stringify(inhalt)).digest('hex');
    assert.ok(protokoll.body.includes(erwartet), 'Hash im Protokoll');
    assert.ok(protokoll.body.includes('seed_steuerrecht'));
    assert.ok(protokoll.body.includes('admin@example.invalid'));
    assert.ok(!protokoll.body.includes('STEUERWERT-XYZ-123'), 'nie der Inhalt selbst');
  } finally { globalThis.fetch = innen; dienste.restore(); }
});

// ── F-N2 / F-N3: Ablefy-PDF-Abruf ──
function archivFunktion(fetchMock) {
  const code = quelle.match(/async function archiveInvoicePdf[\s\S]*?\n}\n/)[0];
  const f = new Function('fetch', 'getGoogleAccessToken', 'STORAGE_SCOPE', 'STORAGE_BUCKET', `${code}; return archiveInvoicePdf;`);
  return f(fetchMock, async () => 'tok', 'scope', 'bucket');
}
const ablefyHosts = (quelle.match(/const ABLEFY_PDF_HOSTS = (\[.*?\]);/) || [])[1];
const pdfBytes = () => new Response(new TextEncoder().encode('%PDF-1.4 test'), { status: 200 });

function mockFetch(routen) {
  const aufrufe = [];
  const f = async (url, init = {}) => {
    aufrufe.push({ url: String(url), redirect: init.redirect });
    const r = routen(String(url));
    return r;
  };
  f.aufrufe = aufrufe;
  return f;
}
const opts = () => ({ erlaubteHosts: new Function(`return ${ablefyHosts}`)() });
const umleitung = (ziel) => new Response(null, { status: 302, headers: { location: ziel } });

test('F-N2: Host-Liste ist im Worker definiert und Ablefy ruft sie auf', () => {
  assert.ok(ablefyHosts, 'ABLEFY_PDF_HOSTS vorhanden');
  assert.match(quelle, /archiveInvoicePdf\(userId, 'ablefy', eventKey, payload\.invoice_link, env, \{ erlaubteHosts: ABLEFY_PDF_HOSTS \}\)/);
});

test('F-N2: erlaubter Host (auch Unterdomain) wird abgerufen', async () => {
  for (const u of ['https://ablefy.io/rechnung.pdf', 'https://rechnung.myablefy.com/x.pdf']) {
    const f = mockFetch((x) => (x.startsWith('https://storage.googleapis.com') ? new Response('{}', { status: 200 }) : pdfBytes()));
    const url = await archivFunktion(f)('u1', 'ablefy', 'e1', u, {}, opts());
    assert.match(url, /firebasestorage/);
    assert.equal(f.aufrufe[0].redirect, 'manual');
  }
});

test('F-N2: verbotene Hosts, http, Port, Zugangsdaten und IP-Literale werden nicht abgerufen', async () => {
  const verboten = [
    'https://evil.example.com/x.pdf', 'https://ablefy.io.evil.com/x.pdf', 'https://notablefy.io/x.pdf', 'http://ablefy.io/x.pdf',
    'https://ablefy.io:8443/x.pdf', 'https://user:pw@ablefy.io/x.pdf',
    'https://127.0.0.1/x.pdf', 'https://[::1]/x.pdf', 'https://2130706433/x.pdf', 'https://169.254.169.254/latest', 'https://8.8.8.8/x.pdf',
    'https://[::ffff:7f00:1]/x.pdf', 'https://0x7f.1/x.pdf'
  ];
  for (const u of verboten) {
    const f = mockFetch(() => pdfBytes());
    await assert.rejects(archivFunktion(f)('u1', 'ablefy', 'e1', u, {}, opts()), /nicht erlaubt|ungültig/, u);
    assert.equal(f.aufrufe.length, 0, `kein Abruf: ${u}`);
  }
});

test('F-N2: Weiterleitung auf verbotenen Host wird nicht gefolgt; erlaubte Weiterleitung ja', async () => {
  const f1 = mockFetch((x) => (x.startsWith('https://ablefy.io/') ? umleitung('https://evil.example.com/x.pdf') : pdfBytes()));
  await assert.rejects(archivFunktion(f1)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /Weiterleitung nicht erlaubt/);
  assert.equal(f1.aufrufe.length, 1, 'nur der erste Abruf, nicht das Ziel');
  const f2 = mockFetch((x) => (x.startsWith('https://ablefy.io/') ? umleitung('http://169.254.169.254/') : pdfBytes()));
  await assert.rejects(archivFunktion(f2)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /Weiterleitung nicht erlaubt/);
  const f3 = mockFetch((x) => (x.startsWith('https://storage.googleapis.com') ? new Response('{}', { status: 200 }) : x === 'https://ablefy.io/a' ? umleitung('/neu.pdf') : pdfBytes()));
  assert.match(await archivFunktion(f3)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /firebasestorage/);
  const f4 = mockFetch(() => umleitung('https://ablefy.io/loop'));
  await assert.rejects(archivFunktion(f4)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /Weiterleitung nicht erlaubt/);
});

test('F-N2: Größen- und Typlimit bleiben', async () => {
  const gross = mockFetch(() => new Response('x', { status: 200, headers: { 'content-length': String(16 * 1024 * 1024) } }));
  await assert.rejects(archivFunktion(gross)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /zu groß/);
  const html = mockFetch(() => new Response('<html>', { status: 200 }));
  await assert.rejects(archivFunktion(html)('u1', 'ablefy', 'e1', 'https://ablefy.io/a', {}, opts()), /kein PDF/);
});

test('F-N3: Fehlermeldungen enthalten nur den Hostnamen, nie die volle URL', async () => {
  const geheim = 'https://pay.stripe.com/invoice/acct_1/GEHEIMTOKEN/pdf?x=1';
  const f404 = mockFetch(() => new Response('nein', { status: 404 }));
  await assert.rejects(archivFunktion(f404)('u1', 'stripe', 'e1', geheim, {}), (e) => { assert.ok(!/GEHEIMTOKEN|acct_1/.test(e.message)); assert.match(e.message, /pay\.stripe\.com/); return true; });
  const fhtml = mockFetch(() => new Response('<html>', { status: 200 }));
  await assert.rejects(archivFunktion(fhtml)('u1', 'stripe', 'e1', geheim, {}), (e) => { assert.ok(!/GEHEIMTOKEN|acct_1/.test(e.message)); return true; });
  assert.ok(!/Fehlgeschlagen \(\$\{pdfRes\.status\}\): \$\{pdfUrl\}/.test(quelle));
  assert.ok(!/\$\{pdfUrl\}/.test(quelle.match(/async function archiveInvoicePdf[\s\S]*?\n}\n/)[0].replace(/fetch\(pdfUrl/g, '')), 'pdfUrl nie in einem Text');
});

// ── F-N13: E-Mail-Änderung ──
test('F-N13: E-Mail-Änderung verlangt bestätigte Adresse (403 email-not-verified)', async () => {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  try {
    const r = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'frei@example.invalid' }, headers: { Authorization: 'Bearer tok-unbestaetigt' }, ip: '10.51.0.1' });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'email-not-verified');
    assert.equal(dienste.log.mails.length, 0);
  } finally { dienste.restore(); }
});

test('F-N13: Limit je Zieladresse (3 pro Stunde), danach 429 ohne Mail', async () => {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  try {
    const h = { Authorization: 'Bearer tok-user' };
    for (let i = 0; i < 3; i++) {
      const r = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'Ziel@example.invalid' }, headers: h, ip: `10.52.0.${i + 1}` });
      assert.equal(r.status, 200, `Versuch ${i + 1}`);
    }
    const vier = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'ziel@example.invalid' }, headers: h, ip: '10.52.0.9' });
    assert.equal(vier.status, 429, 'Groß-/Kleinschreibung zählt gleich');
    assert.equal(dienste.log.mails.length, 3);
    const andere = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'andere@example.invalid' }, headers: h, ip: '10.52.0.10' });
    assert.equal(andere.status, 200, 'andere Zieladresse nicht betroffen');
  } finally { dienste.restore(); }
});

// ── Fix-Runde 2 (Opus-Lesung BK: M-5, N-7, N-9) ──
test('M-5: Ablehnungsmeldungen nennen den Hostnamen (Aus- und Zielhost), nie Pfad, Query oder Token', async () => {
  const f1 = mockFetch(() => pdfBytes());
  await assert.rejects(archivFunktion(f1)('u1', 'ablefy', 'e1', 'https://cdn.fremd.example/rechnung/GEHEIMTOKEN.pdf?sig=GEHEIMSIG', {}, opts()), (e) => {
    assert.match(e.message, /cdn\.fremd\.example/);
    assert.ok(!/GEHEIMTOKEN|GEHEIMSIG|rechnung\/|sig=/.test(e.message), e.message);
    return true;
  });
  assert.equal(f1.aufrufe.length, 0);
  const f2 = mockFetch((x) => (x.startsWith('https://ablefy.io/') ? umleitung('https://s3.eu-west-1.amazonaws.com/bucket/GEHEIMTOKEN.pdf?X-Amz-Signature=GEHEIMSIG') : pdfBytes()));
  await assert.rejects(archivFunktion(f2)('u1', 'ablefy', 'e1', 'https://ablefy.io/a/GEHEIMPFAD', {}, opts()), (e) => {
    assert.match(e.message, /Weiterleitung nicht erlaubt/);
    assert.match(e.message, /s3\.eu-west-1\.amazonaws\.com/, 'Zielhost steht in der Meldung');
    assert.match(e.message, /ablefy\.io/, 'Ausgangshost steht in der Meldung');
    assert.ok(!/GEHEIM|bucket|Signature|\/a\//.test(e.message), e.message);
    return true;
  });
  const f3 = mockFetch(() => pdfBytes());
  await assert.rejects(archivFunktion(f3)('u1', 'stripe', 'e1', 'http://pay.stripe.com/GEHEIMTOKEN', {}), (e) => { assert.match(e.message, /pay\.stripe\.com/); assert.ok(!/GEHEIMTOKEN/.test(e.message)); return true; });
});

test('N-7: Plus-Adressen und Gmail-Punkte umgehen das Limit je Zieladresse nicht', async () => {
  const env = await erzeugeTestEnv();
  const dienste = mockExterneDienste({ users });
  try {
    const h = { Authorization: 'Bearer tok-n7' };
    const varianten = ['opfer@example.invalid', 'opfer+a@example.invalid', 'Opfer+b@Example.invalid'];
    for (let i = 0; i < 3; i++) {
      const r = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: varianten[i] }, headers: h, ip: `10.53.0.${i + 1}` });
      assert.equal(r.status, 200);
    }
    const vier = await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'opfer+c@example.invalid' }, headers: h, ip: '10.53.0.9' });
    assert.equal(vier.status, 429, 'Plus-Variante zählt zur selben Adresse');
    assert.equal(dienste.log.mails.length, 3);
    // Gmail: Punkte und googlemail.com sind dasselbe Postfach
    const hb = { Authorization: 'Bearer tok-b' }; // anderes Konto: das UID-Limit (5 je 10 Minuten) soll nicht mitzaehlen
    const g = ['max.mustermann@gmail.com', 'maxmustermann+x@gmail.com', 'm.a.x.mustermann@googlemail.com'];
    for (let i = 0; i < 3; i++) {
      assert.equal((await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: g[i] }, headers: hb, ip: `10.54.0.${i + 1}` })).status, 200);
    }
    assert.equal((await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'max.mustermann@gmail.com' }, headers: hb, ip: '10.54.0.9' })).status, 429);
    // Punkte bei anderen Anbietern sind verschiedene Postfaecher: nicht zusammengelegt
    const ha = { Authorization: 'Bearer tok-admin' };
    for (let i = 0; i < 3; i++) assert.equal((await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'a.b@example.invalid' }, headers: ha, ip: `10.55.0.${i + 1}` })).status, 200);
    assert.equal((await anfrage(env, { path: '/send-email-change-verification', body: { newEmail: 'ab@example.invalid' }, headers: ha, ip: '10.55.0.9' })).status, 200, 'Punkte bei anderen Anbietern bleiben getrennt');
  } finally { dienste.restore(); }
});

test('N-9: Audit-Eintrag auch, wenn der Firestore-Abruf selbst wirft (Netzfehler); Antwort 500 ohne Inhalt', async () => {
  const env = await erzeugeTestEnv({ ADMIN_EMAILS: 'admin@example.invalid' });
  const dienste = mockExterneDienste({ users });
  const bodys = [];
  const innen = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => {
    bodys.push({ url: String(u), body: init.body ? String(init.body) : '' });
    if (String(u).includes('/steuerrecht/de')) throw new TypeError('Netzwerk weg');
    return innen(u, init);
  };
  try {
    const r = await anfrage(env, { path: '/admin/seed-steuerrecht', body: { geheimer_marker: 'STEUERWERT-XYZ-123' }, ip: '198.51.100.20', headers: { Authorization: 'Bearer tok-admin' } });
    assert.equal(r.status, 500);
    const protokoll = bodys.find(b => b.url.includes('/admin_protokoll'));
    assert.ok(protokoll, 'Audit-Eintrag trotz Netzfehler');
    assert.ok(protokoll.body.includes('seed_steuerrecht') && protokoll.body.includes('netzfehler'));
    assert.ok(!protokoll.body.includes('STEUERWERT-XYZ-123'));
  } finally { globalThis.fetch = innen; dienste.restore(); }
});

test('M-4: Seed-Hilfsskript gibt Token und Passwort nie aus, geht nur an Google-Anmeldung und Worker; --pruefen laeuft ohne Netz', async () => {
  const skript = readFileSync(new URL('../scripts/seed-steuerrecht-aufruf.mjs', import.meta.url), 'utf8');
  assert.ok(!/console\.(log|error)\([^)]*(token|passwort)/i.test(skript.replace(/'[^'\n]*'|`[^`\n]*`/g, '')), 'Token/Passwort nie in einer Ausgabe');
  const hosts = [...skript.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map(m => m[1]).filter(h => !/gstatic/.test(h));
  assert.deepEqual([...new Set(hosts)].sort(), ['identitytoolkit.googleapis.com', 'kontolux-main.jonadrews012.workers.dev']);
  assert.ok(!/X-Admin-Key|ADMIN_SEED_KEY/.test(skript.replace(/\/\/.*$/gm, '')), 'kein alter Header-Weg');
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync(process.execPath, [new URL('../scripts/seed-steuerrecht-aufruf.mjs', import.meta.url).pathname, '--pruefen'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Version in der Datei: \d{4}-\d{2}-\d{2}/);
});
