// Vorlauf (node --import) nur fuer test/seed-steuerrecht-skript.test.mjs: ersetzt fetch (und ohne KX_TEST_ECHT auch readline und das TTY). Kein echtes Netz.
// Protokolliert jeden Aufruf exakt (Ziel, Methode, Authorization-Header, Body). Ein unbekanntes Ziel wird als {unbekannt} protokolliert und wirft; der Test scheitert dann.
import { appendFileSync } from 'node:fs';
import readline from 'node:readline';

const WORKER = 'https://kontolux-main.jonadrews012.workers.dev';
const LOGIN = 'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=';
const TOKEN = 'TESTTOKEN-GEHEIM-123';
const e = process.env;
const log = (o) => appendFileSync(e.KX_TEST_LOG, JSON.stringify(o) + '\n');
const tty = (stream, an) => Object.defineProperty(stream, 'isTTY', { value: an, configurable: true });
if (!e.KX_TEST_ECHT) {
  tty(process.stdin, e.KX_TEST_TTY_IN === '1');
  tty(process.stdout, e.KX_TEST_TTY_OUT === '1');
  const antworten = JSON.parse(e.KX_TEST_ANTWORTEN || '[]');
  readline.createInterface = () => ({
    _writeToOutput() {},
    question(text, cb) { log({ frage: text.slice(0, 40) }); cb(antworten.shift() ?? ''); },
    close() {}
  });
}
const antwort = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
globalThis.fetch = async (url, opt = {}) => {
  const u = String(url);
  const h = opt.headers || {};
  log({ url: u.startsWith(LOGIN) ? LOGIN + '<key>' : u, method: opt.method, authorization: h.Authorization ?? null, body: opt.body ?? null });
  if (u === `${WORKER}/admin/seed-steuerrecht`) {
    if (!h.Authorization) {
      if (e.KX_TEST_ANON === 'netz') throw new Error('kein Netz');
      if (e.KX_TEST_ANON === 'text') return antwort(401, 'Unauthorized');
      if (e.KX_TEST_ANON === '200') return antwort(200, '{}');
      return antwort(401, { error: 'Unauthorized' });
    }
    if (h.Authorization !== `Bearer ${TOKEN}`) return antwort(401, { error: 'Unauthorized' });
    const status = Number(e.KX_TEST_SEED_STATUS || 200);
    return antwort(status, status === 200 ? { fields: { inhalt: { stringValue: opt.body } } } : { error: 'x' });
  }
  if (u === `${WORKER}/admin/uebersicht`) {
    if (h.Authorization !== `Bearer ${TOKEN}`) return antwort(403, { error: 'forbidden' });
    return antwort(Number(e.KX_TEST_UEBERSICHT || 200), {});
  }
  if (u.startsWith(LOGIN)) {
    const code = e.KX_TEST_LOGIN || 'ok';
    if (code === 'ok') return antwort(200, { idToken: TOKEN });
    return antwort(Number(e.KX_TEST_LOGIN_STATUS || 400), { error: { message: code } });
  }
  log({ unbekannt: u });
  throw new Error('Unbekanntes Ziel im Test: ' + u);
};
