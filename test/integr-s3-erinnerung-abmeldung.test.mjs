// Stufe 3, B13: Abmeldelink der Erinnerungsmail (signiert, ohne Login wirksam, setzt erinnerung_mail=false) und Verdrahtung im Worker (Route und Cron).
// ERFUNDENE Daten; Resend, Google und Firestore sind Attrappen, es geht nie eine echte Mail hinaus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abmeldeTokenErzeugen, abmeldeTokenPruefen, erinnerungAbmelden, TOKEN_GUELTIG_TAGE } from '../regel/plattformbericht-erinnerung.js';
import { kettepruefen } from '../regel/audit.js';
import { welt, konto, STATUS, KONTO, uidN, mailVon, SCHLUESSEL, JETZT, MERKER, FASSUNG, ZUSTIMMUNG, CONFIG_AN, TEST_ANBIETER, abbild, mitKonsole } from './integr-s3-erinnerung-helfer.mjs';
import { erzeugeTestEnv } from './harness.mjs';

const T = (uid = uidN(1), jetzt = JETZT, schluessel = SCHLUESSEL) => abmeldeTokenErzeugen({ uid, schluessel, jetzt });
const pruefe = (t, o = {}) => abmeldeTokenPruefen(t, { schluessel: SCHLUESSEL, jetzt: JETZT, ...o });
const tageSpaeter = (n) => new Date(Date.parse(JETZT) + n * 86400000).toISOString();

// ── Token ────────────────────────────────────────────────────────────────────────────────────────────────
test('Token gültig: liefert das Konto, bleibt TOKEN_GUELTIG_TAGE gültig und läuft danach ab', async () => {
  const t = await T();
  assert.match(t, /^[A-Za-z0-9]+\.\d+\.[0-9a-f]{64}$/);
  assert.deepEqual(await pruefe(t), { ok: true, uid: uidN(1) });
  assert.equal((await pruefe(t, { jetzt: tageSpaeter(TOKEN_GUELTIG_TAGE - 1) })).ok, true);
  const abgelaufen = await pruefe(t, { jetzt: tageSpaeter(TOKEN_GUELTIG_TAGE + 1) });
  assert.equal(abgelaufen.ok, false); assert.equal(abgelaufen.grund, 'abgelaufen');
});

test('Token ungültig: Müll, leer, zu lang, verändertes Konto, veränderte Frist, verändertes Siegel, falscher Schlüssel', async () => {
  const t = await T();
  const [uid, exp, sig] = t.split('.');
  const kaputt = ['', 'abc', 'a.b.c', `${uid}.${exp}`, `${uid}.${exp}.${sig}.x`, `${uid}.${exp}.${'0'.repeat(64)}`, `${uid}.${Number(exp) + 86400}.${sig}`,
    `${uidN(2)}.${exp}.${sig}`, `${uid}.${exp}.${sig.toUpperCase()}`, 'x'.repeat(5000), null, undefined, 42, {}, `${uid}.-1.${sig}`, `${uid}.1e9.${sig}`];
  for (const k of kaputt) { const r = await pruefe(k); assert.equal(r.ok, false, String(k).slice(0, 40)); assert.equal(r.uid, undefined); }
  assert.equal((await pruefe(t, { schluessel: 'ein-anderer-schluessel-0123456789' })).ok, false);
  assert.equal((await pruefe(t, { schluessel: '' })).ok, false);
  assert.equal((await pruefe(t, { schluessel: undefined })).ok, false);
  assert.equal((await abmeldeTokenErzeugen({ uid: 'kurz', schluessel: SCHLUESSEL, jetzt: JETZT }).catch(() => 'wirft')), 'wirft');
});

test('Token eines Kontos gilt nie für ein anderes Konto', async () => {
  const t1 = await T(uidN(1)); const t2 = await T(uidN(2));
  assert.notEqual(t1, t2);
  assert.equal((await pruefe(t1)).uid, uidN(1)); assert.equal((await pruefe(t2)).uid, uidN(2));
  const [, e1, s1] = t1.split('.');
  assert.equal((await pruefe(`${uidN(2)}.${e1}.${s1}`)).ok, false);
});

// ── Abmelden ─────────────────────────────────────────────────────────────────────────────────────────────
const bereit = () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { plattformen: { stripe: { monate: { '2026-09': { vollstaendig: true } } }, paypal: {} } });
  konto(w.fs, uidN(2));
  return w;
};

test('Abmelden: erinnerung_mail false und Zustimmung gelöscht im Kontodokument (kontoweit), Fassung, Merker und alles andere und fremde Konten unberührt', async () => {
  const w = bereit();
  const fremd = abbild({ docs: new Map([...w.fs.docs].filter(([k]) => k.startsWith(`users/${uidN(2)}/`))) });
  w.fs.setze(KONTO(uidN(1)), { ...w.fs.lies(KONTO(uidN(1))), 'erinnerung_2026-10_am': '2026-11-09T03:00:00.000Z' });
  const alt = w.fs.lies(KONTO(uidN(1)));
  const plattformVor = JSON.stringify([w.fs.lies(STATUS(uidN(1), 'stripe')), w.fs.lies(STATUS(uidN(1), 'paypal'))]);
  const r = await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  assert.deepEqual({ ok: r.ok, geaendert: r.geaendert }, { ok: true, geaendert: 1 });
  const d = w.fs.lies(KONTO(uidN(1)));
  assert.equal(d.erinnerung_mail, false);
  assert.equal(d.erinnerung_mail_zustimmung_am, undefined, 'Zustimmung gelöscht (Vertrag 6.1a)');
  const { erinnerung_mail, erinnerung_mail_zustimmung_am, ...rest } = d;
  const { erinnerung_mail: a, erinnerung_mail_zustimmung_am: b, ...restAlt } = alt;
  assert.deepEqual(rest, restAlt, 'Fassung, Merker und übrige Felder bleiben');
  assert.equal(JSON.stringify([w.fs.lies(STATUS(uidN(1), 'stripe')), w.fs.lies(STATUS(uidN(1), 'paypal'))]), plattformVor, 'Plattformdokumente bleiben unberührt');
  assert.equal(abbild({ docs: new Map([...w.fs.docs].filter(([k]) => k.startsWith(`users/${uidN(2)}/`))) }), fremd, 'anderes Konto unberührt');
});

test('Abmelden ist idempotent: zweiter Aufruf ändert nichts, wirft nicht, schreibt keinen weiteren Audit-Eintrag', async () => {
  const w = bereit();
  await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  const vor = abbild(w.fs);
  const r = await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  assert.deepEqual({ ok: r.ok, geaendert: r.geaendert }, { ok: true, geaendert: 0 });
  assert.equal(abbild(w.fs), vor);
});

test('Abmelden ohne jedes Statusdokument: ok, nichts geschrieben', async () => {
  const w = welt({ konten: 0 });
  const r = await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(9), jetzt: JETZT });
  assert.equal(r.ok, true); assert.equal(r.geaendert, 0); assert.equal(w.fs.log.commits, 0);
});

test('Abmelden schreibt einen verketteten Audit-Eintrag ohne Adresse (nur Weg und Zähler)', async () => {
  const w = bereit();
  await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  const e = w.fs.pfade(`users/${uidN(1)}/audit_v2/e`).map((p) => w.fs.lies(p));
  assert.equal(e.length, 1);
  assert.equal(e[0].aktion, 'bericht_erinnerung_abmeldung');
  assert.deepEqual(e[0].details, { weg: 'link', konten: 1 });
  assert.equal((await kettepruefen(e)).ok, true);
  assert.ok(!/@|example\.com/.test(JSON.stringify(e)));
});

test('Nach der Abmeldung geht im Folgelauf keine Mail mehr hinaus (auch nicht im selben Monat)', async () => {
  const { lauf } = await import('./integr-s3-erinnerung-helfer.mjs');
  const w = welt({ konten: 1 });
  await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  assert.equal((await lauf(w)).gesendet, 0);
  assert.equal(w.mails.length, 0);
});

// ── Worker: Route und Cron ───────────────────────────────────────────────────────────────────────────────
async function workerWelt({ config = CONFIG_AN, jetzt = JETZT, gesperrt = false, verifiziert = true } = {}) {
  const w = welt({ config, konten: 2 });
  const env = await erzeugeTestEnv({ TOKEN_ENCRYPTION_KEY: SCHLUESSEL });
  const resend = [];
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'test-access', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const uid = JSON.parse(init.body).localId?.[0];
      return Response.json({ users: [{ localId: uid, email: mailVon(uid), disabled: gesperrt, emailVerified: verifiziert }] });
    }
    if (url.startsWith('https://api.resend.com/emails')) { resend.push(JSON.parse(init.body)); return Response.json({ id: 'TEST' }); }
    if (url.startsWith('https://firestore.googleapis.com/')) return w.fs.fetchFn(input, init);
    return new Response('{}', { status: 404 });
  };
  const RealDate = Date;
  const FEST = RealDate.parse(jetzt);
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FEST); } static now() { return FEST; } };
  const ende = () => { globalThis.fetch = echt; globalThis.Date = RealDate; };
  return { w, env, resend, ende };
}
const worker = async () => (await import('../worker.js')).default;
// Der Cron-Lauf mit erfundenen Anbieterangaben (Tests unabhängig von der Standardkonstante)
const cronMitAnbieter = async (env) => (await import('../worker.js')).berichtErinnerungCron(env, TEST_ANBIETER);
const ctx = { waitUntil() {}, passThroughOnException() {} };
const BASIS = 'https://kontolux-main.jonadrews012.workers.dev';

test('Worker-Cron "0 3 * * *" im Fenster mit beiden Schaltern an: Mail über Resend an das Konto, mit Abmeldelink, Merker gesetzt', async () => {
  const { w, env, resend, ende } = await workerWelt();
  try {
    await cronMitAnbieter(env);
  } finally { ende(); }
  const mails = resend.filter((m) => /Auszahlungsbericht/.test(m.subject));
  assert.equal(mails.length, 2);
  assert.deepEqual(mails.map((m) => m.to[0]).sort(), [mailVon(uidN(1)), mailVon(uidN(2))]);
  assert.match(mails[0].headers['List-Unsubscribe'], new RegExp(`^<${BASIS}/bericht-erinnerung-abmelden\\?t=`));
  assert.ok(w.fs.lies(KONTO(uidN(1)))[MERKER] && w.fs.lies(KONTO(uidN(2)))[MERKER]);
});

test('Worker-Cron mit Schalter aus (config/features ohne bericht_erinnerung): keine Erinnerungsmail, kein Merker', async () => {
  const { w, env, resend, ende } = await workerWelt({ config: { kern_max: 'an', features: { bericht_import: 'an' } } });
  try { await cronMitAnbieter(env); } finally { ende(); }
  assert.equal(resend.filter((m) => /Auszahlungsbericht/.test(m.subject)).length, 0);
  assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined);
});

test('Worker-Cron außerhalb des Fensters (15.): keine Mail', async () => {
  const { env, resend, ende } = await workerWelt({ jetzt: '2026-11-15T03:00:00.000Z' });
  try { await cronMitAnbieter(env); } finally { ende(); }
  assert.equal(resend.filter((m) => /Auszahlungsbericht/.test(m.subject)).length, 0);
});

test('Worker-Cron: gesperrtes Konto (Konto deaktiviert) bekommt nichts', async () => {
  const { w, env, resend, ende } = await workerWelt({ gesperrt: true });
  try { await cronMitAnbieter(env); } finally { ende(); }
  assert.equal(resend.filter((m) => /Auszahlungsbericht/.test(m.subject)).length, 0);
  assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined);
});

test('Worker-Cron: die anderen Cron-Zeitpläne lösen keine Erinnerung aus', async () => {
  const { env, resend, ende } = await workerWelt();
  try { for (const c of ['15 */3 * * *', '30 * * * *']) await (await worker()).scheduled({ cron: c }, env, ctx).catch(() => {}); } finally { ende(); }
  assert.equal(resend.filter((m) => /Auszahlungsbericht/.test(m.subject)).length, 0);
});

test('Route: GET zeigt nur eine Bestätigungsseite (Mail-Scanner dürfen nichts abmelden), POST meldet ab, auch bei ausgeschaltetem Schalter', async () => {
  const { w, env, ende } = await workerWelt({ config: null });
  try {
    const W = await worker();
    const t = await T();
    const url = `${BASIS}/bericht-erinnerung-abmelden?t=${encodeURIComponent(t)}`;
    const vor = abbild(w.fs);
    const g = await W.fetch(new Request(url), env, ctx);
    assert.equal(g.status, 200);
    const seite = await g.text();
    assert.match(seite, /<form[^>]+method="POST"/i);
    assert.ok(!seite.includes('example.com') && !seite.replace(encodeURIComponent(t), '').includes(uidN(1)), 'keine Adresse; die Kennung nur im Token der Formular-Adresse');
    assert.equal(abbild(w.fs), vor, 'GET schreibt nichts');
    const p = await W.fetch(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' }), env, ctx);
    assert.equal(p.status, 200);
    assert.match(await p.text(), /keine .*Erinnerung|abgemeldet/i);
    assert.equal(w.fs.lies(KONTO(uidN(1))).erinnerung_mail, false);
    assert.equal(w.fs.lies(KONTO(uidN(2))).erinnerung_mail, true, 'anderes Konto bleibt');
  } finally { ende(); }
});

test('Route: ungültiges, verändertes, abgelaufenes oder fremdes Token ergibt 400 und ändert nichts; ohne Schlüssel in der Umgebung ebenfalls', async () => {
  const { w, env, ende } = await workerWelt();
  try {
    const W = await worker();
    const t = await T();
    const [uid, exp, sig] = t.split('.');
    const abgelaufen = await T(uidN(1), new Date(Date.parse(JETZT) - (TOKEN_GUELTIG_TAGE + 5) * 86400000).toISOString());
    const vor = abbild(w.fs);
    const urls = [`t=${uid}.${exp}.${'0'.repeat(64)}`, `t=${uidN(2)}.${exp}.${sig}`, `t=${abgelaufen}`, 't=', '', 't=müll', `t=${'a'.repeat(3000)}`];
    for (const q of urls) for (const methode of ['GET', 'POST']) {
      const r = await W.fetch(new Request(`${BASIS}/bericht-erinnerung-abmelden?${q}`, { method: methode }), env, ctx);
      assert.equal(r.status, 400, `${methode} ${q.slice(0, 30)}`);
    }
    const ohne = await W.fetch(new Request(`${BASIS}/bericht-erinnerung-abmelden?t=${t}`, { method: 'POST' }), { ...env, TOKEN_ENCRYPTION_KEY: undefined }, ctx);
    assert.equal(ohne.status, 400);
    assert.equal(abbild(w.fs), vor);
  } finally { ende(); }
});

test('Route: andere Methoden werden nicht angenommen, Antworten tragen keine Personendaten und keine Cookies', async () => {
  const { env, ende } = await workerWelt();
  try {
    const W = await worker();
    const t = await T();
    const r = await W.fetch(new Request(`${BASIS}/bericht-erinnerung-abmelden?t=${t}`, { method: 'DELETE' }), env, ctx);
    assert.notEqual(r.status, 200);
    const { zeilen } = await mitKonsole(async () => { await W.fetch(new Request(`${BASIS}/bericht-erinnerung-abmelden?t=${t}`, { method: 'POST' }), env, ctx); });
    assert.ok(!zeilen.join('\n').includes(uidN(1)) && !zeilen.join('\n').includes('example.com'));
    const g = await W.fetch(new Request(`${BASIS}/bericht-erinnerung-abmelden?t=${t}`), env, ctx);
    assert.equal(g.headers.get('set-cookie'), null);
    assert.match(g.headers.get('cache-control') || '', /no-store/);
  } finally { ende(); }
});

test('Worker-Cron "0 3 * * *" über scheduled mit der Standardkonstante (echte Anbieterangaben): Mail mit Anbieter, Anschrift und Abmeldelink, Merker gesetzt', async () => {
  const { w, env, resend, ende } = await workerWelt();
  try { await (await worker()).scheduled({ cron: '0 3 * * *' }, env, ctx); } finally { ende(); }
  const mails = resend.filter((m) => /Auszahlungsbericht/.test(m.subject));
  assert.equal(mails.length, 2);
  for (const m of mails) {
    assert.match(m.html, /Kontolux AI · Jona Drews · Herrman-Bote-Str\. 5, 23879 Mölln · /);
    assert.match(m.html, /bericht-erinnerung-abmelden\?t=/);
  }
  assert.ok(w.fs.lies(KONTO(uidN(1)))[MERKER]);
  assert.ok(w.fs.lies(KONTO(uidN(2)))[MERKER]);
});
