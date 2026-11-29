// Prueft scripts/seed-steuerrecht-aufruf.mjs offline: drei Modi, Rueckfrage j/n, TTY-Pflicht, Worker-Erkennung, Anmeldefehler, 401-Text, keine Secrets in der Ausgabe.
// Netz, Terminal und Eingabe werden ueber test/seed-steuerrecht-skript.mock.mjs ersetzt; es wird nie gegen Produktion gerufen.
// Das Passwort-Echo wird zusaetzlich in einem echten Pseudo-Terminal geprueft (python3, sonst uebersprungen).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const hier = dirname(fileURLToPath(import.meta.url));
const skript = resolve(hier, '..', 'scripts', 'seed-steuerrecht-aufruf.mjs');
const mock = resolve(hier, 'seed-steuerrecht-skript.mock.mjs');
const ordner = mkdtempSync(join(tmpdir(), 'seed-test-'));
after(() => rmSync(ordner, { recursive: true, force: true }));
const datei = join(ordner, 'testdaten.json');
const dateiText = JSON.stringify({ version: 'TEST-1', x: 1 }, null, 2);
writeFileSync(datei, dateiText);
let zaehler = 0;
const WORKER = 'https://kontolux-main.jonadrews012.workers.dev';
const TOKEN = 'TESTTOKEN-GEHEIM-123';

function lauf(args, { tty = 'beide', antworten = [], env: extra = {}, echt = false, input = '' } = {}) {
  const logDatei = join(ordner, `log-${++zaehler}.jsonl`);
  const env = { ...process.env, KX_TEST_LOG: logDatei, KX_TEST_ANTWORTEN: JSON.stringify(antworten),
    KX_TEST_TTY_IN: tty === 'beide' || tty === 'nur-ein' ? '1' : '0', KX_TEST_TTY_OUT: tty === 'beide' || tty === 'nur-aus' ? '1' : '0', ...extra };
  if (echt) env.KX_TEST_ECHT = '1';
  const r = spawnSync(process.execPath, ['--import', mock, skript, ...args], { encoding: 'utf8', env, input, timeout: 30000 });
  const aufrufe = existsSync(logDatei) ? readFileSync(logDatei, 'utf8').trim().split('\n').filter(Boolean).map((z) => JSON.parse(z)) : [];
  assert.ok(!aufrufe.some((a) => a.unbekannt), 'Skript hat ein unbekanntes Ziel angesprochen: ' + JSON.stringify(aufrufe.filter((a) => a.unbekannt)));
  const ziele = aufrufe.filter((a) => a.url).map((a) => a.url);
  const geschrieben = aufrufe.filter((a) => a.url === `${WORKER}/admin/seed-steuerrecht` && a.authorization);
  return { ...r, aufrufe, ziele, geschrieben, alles: (r.stdout || '') + (r.stderr || '') };
}
const antw = (pw = 'pw', frage = 'j') => ['a@b.c', pw, frage];

test('unbekannter Modus bricht ab, ohne Netz', () => {
  for (const m of ['--seed', '--ohne-login-probe', '--force']) {
    const r = lauf([m, datei]);
    assert.equal(r.status, 1, m);
    assert.match(r.stderr, /Unbekannter Modus/);
    assert.equal(r.aufrufe.length, 0);
  }
});

test('fehlender Modus bricht ab (auch mit Datei als einzigem Argument)', () => {
  for (const args of [[], [datei]]) {
    const r = lauf(args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Kein Modus angegeben/);
    assert.equal(r.aufrufe.length, 0);
  }
});

test('zwei Modi und ueberzaehlige Argumente ohne -- brechen ab', () => {
  let r = lauf(['--pruefen', '--einspielen', datei]);
  assert.equal(r.status, 1); assert.match(r.stderr, /nur ein Modus/); assert.equal(r.aufrufe.length, 0);
  r = lauf(['--einspielen', datei, 'zweite.json']);
  assert.equal(r.status, 1); assert.match(r.stderr, /Zu viele Argumente/); assert.equal(r.aufrufe.length, 0);
  r = lauf(['einspielen', '--probe', datei]);
  assert.equal(r.status, 1); assert.match(r.stderr, /Zu viele Argumente/); assert.equal(r.aufrufe.length, 0);
});

test('--pruefen laeuft lokal ohne Netz und ohne TTY', () => {
  const r = lauf(['--pruefen', datei], { tty: 'keins' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /TEST-1/);
  assert.equal(r.aufrufe.length, 0);
});

for (const modus of ['--probe', '--einspielen']) {
  for (const tty of ['keins', 'nur-ein', 'nur-aus']) {
    test(`${modus} ohne vollstaendiges TTY (${tty}) bricht ab, bevor etwas gesendet wird`, () => {
      const r = lauf([modus, datei], { tty, antworten: antw() });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /Kein interaktives Terminal/);
      assert.equal(r.aufrufe.length, 0);
    });
  }
}

test('--probe schreibt nie: nur 3 lesende Ziele, keine Rueckfrage, Exit 0', () => {
  const r = lauf(['--probe', datei], { antworten: antw('pw', 'j') });
  assert.equal(r.status, 0, r.alles);
  assert.equal(r.geschrieben.length, 0);
  assert.deepEqual(r.ziele, [`${WORKER}/admin/seed-steuerrecht`, 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=<key>', `${WORKER}/admin/uebersicht`]);
  assert.ok(!r.aufrufe.some((a) => a.frage && /Firestore/.test(a.frage)), 'keine Schreib-Rueckfrage');
  assert.match(r.stdout, /nichts geschrieben/);
});

for (const [name, eingabe] of [['n', 'n'], ['Leereingabe', ''], ['Unsinn', 'vielleicht'], ['jein', 'jein'], ['nein', 'nein']]) {
  test(`--einspielen: Antwort "${name}" schreibt nichts`, () => {
    const r = lauf(['--einspielen', datei], { antworten: antw('pw', eingabe) });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /nichts geschrieben/);
    assert.equal(r.geschrieben.length, 0);
  });
}

for (const eingabe of ['j', 'J', 'ja', 'JA', 'Ja', ' j ', 'jA']) {
  test(`--einspielen: Antwort "${eingabe}" schreibt genau einmal, mit exaktem Header und Dateiinhalt als Body`, () => {
    const r = lauf(['--einspielen', datei], { antworten: antw('pw-geheim', eingabe) });
    assert.equal(r.status, 0, r.alles);
    assert.equal(r.geschrieben.length, 1);
    assert.equal(r.geschrieben[0].authorization, `Bearer ${TOKEN}`);
    assert.equal(r.geschrieben[0].method, 'POST');
    assert.equal(r.geschrieben[0].body, dateiText);
    assert.ok(!r.alles.includes(TOKEN) && !r.alles.includes('pw-geheim'), 'Token/Passwort nie in der Ausgabe');
    const admin = r.aufrufe.find((a) => a.url === `${WORKER}/admin/uebersicht`);
    assert.equal(admin.authorization, `Bearer ${TOKEN}`);
    const login = r.aufrufe.find((a) => a.url && a.url.includes('identitytoolkit'));
    assert.deepEqual(JSON.parse(login.body), { email: 'a@b.c', password: 'pw-geheim', returnSecureToken: true });
  });
}

test('--einspielen: HTTP 401 beim Seed zeigt in der Seed-Zeile den Text nach tatsaechlichem Verhalten', () => {
  const r = lauf(['--einspielen', datei], { antworten: antw(), env: { KX_TEST_SEED_STATUS: '401' } });
  assert.equal(r.status, 1);
  const zeile = r.stdout.split('\n').find((z) => z.startsWith('Seed: HTTP 401'));
  assert.ok(zeile, 'Seed-Zeile fehlt: ' + r.stdout);
  assert.match(zeile, /kein gueltiges Firebase-Token/);
  assert.match(zeile, /Admin-Login erforderlich/);
  assert.match(zeile, /alter Admin-Schluessel im Header gilt nicht mehr/);
  assert.ok(!/gesperrt|Konto muss/.test(zeile));
  assert.ok(!r.alles.includes(TOKEN));
});

test('Schritt 1: alter Worker (401 als reiner Text) oder anonym ohne 401 -> "noch nicht deployt", nichts weiter', () => {
  for (const anon of ['text', '200']) {
    const r = lauf(['--probe', datei], { antworten: antw(), env: { KX_TEST_ANON: anon } });
    assert.equal(r.status, 1, anon);
    assert.match(r.stderr, /Worker noch nicht deployt/);
    assert.equal(r.ziele.length, 1);
  }
});

test('Schritt 1: Worker nicht erreichbar', () => {
  const r = lauf(['--einspielen', datei], { antworten: antw(), env: { KX_TEST_ANON: 'netz' } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Worker nicht erreichbar/);
  assert.equal(r.geschrieben.length, 0);
});

test('Admin-Pruefung 403: Abbruch, 403-Text nennt auch "Token konnte nicht geprueft werden", nichts geschrieben', () => {
  const r = lauf(['--einspielen', datei], { antworten: antw('pw', 'j'), env: { KX_TEST_UEBERSICHT: '403' } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Admin-Pruefung \(lesend\): HTTP 403/);
  assert.match(r.stdout, /Token konnte nicht geprueft werden/);
  assert.equal(r.geschrieben.length, 0);
  assert.ok(!r.aufrufe.some((a) => a.frage && /Firestore/.test(a.frage)));
});

for (const [code, status, muster] of [
  ['INVALID_LOGIN_CREDENTIALS', 400, /E-Mail oder Passwort falsch/],
  ['INVALID_PASSWORD', 400, /E-Mail oder Passwort falsch/],
  ['USER_DISABLED', 400, /deaktiviert/],
  ['TOO_MANY_ATTEMPTS_TRY_LATER', 400, /Zu viele Fehlversuche/],
  ['API key not valid. Please pass a valid API key.', 400, /API-Schluessel/],
  ['Requests from referer <empty> are blocked.', 403, /API-Schluessel/],
  ['MFA_REQUIRED', 400, /zweiten Faktor/]
]) {
  test(`Anmeldefehler "${code}" wird nach Ursache erklaert, nichts an den Worker-Seed gesendet`, () => {
    const r = lauf(['--einspielen', datei], { antworten: antw('pw-geheim'), env: { KX_TEST_LOGIN: code, KX_TEST_LOGIN_STATUS: String(status) } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Anmeldung fehlgeschlagen/);
    assert.match(r.stderr, muster);
    assert.equal(r.ziele.filter((z) => z.includes('/admin/')).length, 1, 'nur der anonyme Check vor der Anmeldung');
    assert.ok(!r.alles.includes('pw-geheim'));
  });
}

// Passwort-Echo in einem echten Pseudo-Terminal: das Passwort darf nirgends in der Terminalausgabe (inkl. Echo) auftauchen
const hatPython = spawnSync('python3', ['-c', 'import pty'], { encoding: 'utf8' }).status === 0;
test('Passwort wird im echten Terminal nicht angezeigt', { skip: !hatPython && 'python3/pty nicht verfuegbar' }, () => {
  const py = `
import os, pty, sys, select, time
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
buf = b''
def lies(bis, zeit=15):
    global buf
    ende = time.time() + zeit
    while bis.encode() not in buf and time.time() < ende:
        if select.select([fd], [], [], 0.2)[0]:
            try: d = os.read(fd, 4096)
            except OSError: break
            if not d: break
            buf += d
lies('E-Mail'); os.write(fd, b'a@b.c\\r')
lies('Passwort'); time.sleep(0.3); os.write(fd, b'SUPERGEHEIMPW\\r')
lies('[j/n]'); os.write(fd, b'n\\r')
lies('nichts geschrieben')
sys.stdout.write(buf.decode('utf8', 'replace'))
`;
  const logDatei = join(ordner, 'log-pty.jsonl');
  const r = spawnSync('python3', ['-I', '-c', py, process.execPath, '--import', mock, skript, '--einspielen', datei],
    { encoding: 'utf8', env: { ...process.env, KX_TEST_ECHT: '1', KX_TEST_LOG: logDatei }, timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Passwort \(wird nicht angezeigt\)/);
  assert.match(r.stdout, /nichts geschrieben/);
  assert.ok(!r.stdout.includes('SUPERGEHEIMPW'), 'Passwort im Terminal sichtbar');
  assert.ok(!r.stdout.includes(TOKEN));
});

test('Waechter: Passwort laeuft ueber geheimeFrage mit abgeschaltetem Echo, E-Mail ueber frage', () => {
  const quelle = readFileSync(skript, 'utf8');
  assert.match(quelle, /const passwort = await geheimeFrage\(/);
  assert.match(quelle, /rl\._writeToOutput = function \(s\) \{ if \(!rl\._stille\)/);
  assert.ok(!/const passwort = await frage\(/.test(quelle));
});
