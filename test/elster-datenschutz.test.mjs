// ELSTER E2: Datenschutz-Wächter im Worker. Die Angaben für ELSTER-Dateien (users/{uid}/profil/elster: Steuernummer, Name, eigene USt-IdNr.) liest der Worker
// nie: kein Pfad profil/elster in worker.js oder regel/*.js, der KI-Chat-Kontext (Profil aus profil/settings) und PROFIL_UPDATE kennen keine ELSTER-Felder,
// das Protokoll-Modul loggt keine Inhalte und schreibt keine Steuernummer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const WURZEL = new URL('../', import.meta.url);
const WORKER = readFileSync(new URL('worker.js', WURZEL), 'utf8').replace(/^\s*\/\/.*$/gm, '');
// Kommentare zählen nicht (die Kopfzeilen nennen profil/elster, um zu erklären, dass der Worker es nicht liest)
const ohneKommentar = (q) => q.replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
const REGEL = readdirSync(new URL('regel/', WURZEL)).filter((f) => f.endsWith('.js')).map((f) => [f, ohneKommentar(readFileSync(new URL(`regel/${f}`, WURZEL), 'utf8'))]);
const ELSTER_FELDER = ['steuernummer_elster', 'steuernummer_eingabe', 'bundesland', 'finanzamt_bufa', 'finanzamt_name', 'name_fuer_elster', 'ust_idnr_fuer_elster', 'stnr_salz'];

test('kein Worker-Code liest profil/elster', () => {
  const muster = /profil\/elster|['"]profil['"]\s*,\s*['"]elster['"]/;
  assert.ok(!muster.test(WORKER), 'worker.js');
  for (const [f, q] of REGEL) assert.ok(!muster.test(q), f);
  // dynamische Profilpfade: nur das Löschen der Profil-Reste (regel/archiv.js profilRestLoeschen, Liste ohne elster) und Pfade in worker.js mit festem Namen
  for (const [f, q] of REGEL) for (const m of q.matchAll(/profil\/\$\{([^}]*)\}/g)) assert.ok(['archiv.js:d', 'loeschlaeufe-konto.js:d', 'loeschlaeufe-konto.js:uid'].includes(`${f}:${m[1]}`), `${f}: dynamischer Profilpfad ${m[1]}`);
  // Gegenlesung E2: profil/elster ist keine Unterlage (Kopie der Firmendaten plus Salz); die Kontolöschung (/konto-archivieren) löscht es ohne zu lesen (batchWrite delete).
  // Der Nachlauf liest im Modus trocken (holen), deshalb steht elster dort nicht: vor E2 gab es kein profil/elster, jede Kontolöschung danach läuft über die Liste oben.
  assert.match(REGEL.find(([f]) => f === 'archiv.js')[1], /ARCHIV_LOESCHEN_PROFIL = Object\.freeze\(\[[^\]]*'elster'/);
  assert.ok(!/NACHLAUF_PROFIL = Object\.freeze\(\[[^\]]*elster/.test(REGEL.find(([f]) => f === 'loeschlaeufe-konto.js')[1]));
  // die endgültige Kontolöschung räumt die ganze Sammlung profil ab
  assert.match(WORKER, /'webhook_secrets', 'webhook_processed', 'profil',/);
});
test('Gegenlesung E2: Kontolöschung entfernt profil/elster (Steuernummer, Name, USt-IdNr., Salz); settings und Protokoll elster_dateien bleiben', async () => {
  const { default: worker } = await import('../worker.js');
  const { erzeugeTestEnv } = await import('./harness.mjs');
  const { fakeGoogle, fakeKv } = await import('./n7-fake-google.mjs');
  const { istAufbewahrungsPfad } = await import('../regel/loeschlaeufe.js');
  const uid = 'elsterL000000001';
  const g = fakeGoogle({ nutzer: [{ localId: uid, idToken: 'tokE', email: 'e@test.invalid', emailVerified: true, createdAt: String(Date.parse('2026-01-01')) }] });
  g.setze(`users/${uid}/profil/settings`, { firmenname: 'Test' });
  g.setze(`users/${uid}/profil/elster`, { fassung: 1, steuernummer_elster: '9198081508152', stnr_salz: 'a'.repeat(32) });
  g.setze(`users/${uid}/elster_dateien/zm_2026-Q4_0123456789abcdef`, { art: 'zm', stnr_pseudonym: 'b'.repeat(64) });
  g.setze('users/fremdE0000000001/profil/elster', { fassung: 1 });
  assert.equal(istAufbewahrungsPfad(`users/${uid}/profil/elster`), false);
  const e = await erzeugeTestEnv({ PROFIL_KV: fakeKv() });
  const alt = globalThis.fetch; globalThis.fetch = g.fetchFn;
  let res;
  try {
    res = await worker.fetch(new Request('https://kontolux-main.test/konto-archivieren', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tokE', Origin: 'https://app.kontolux-ai.de', 'CF-Connecting-IP': '203.0.113.9' }, body: '{}' }), e, { waitUntil() {} });
  } finally { globalThis.fetch = alt; }
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(g.lies(`users/${uid}/profil/elster`), null, 'profil/elster gelöscht');
  assert.ok(g.lies(`users/${uid}/profil/settings`));
  assert.ok(g.lies(`users/${uid}/elster_dateien/zm_2026-Q4_0123456789abcdef`), 'Protokoll bleibt (Aufbewahrung)');
  assert.ok(g.lies('users/fremdE0000000001/profil/elster'), 'fremdes Konto unberührt');
});
test('Chat-Kontext und Prompt-Profil lesen nur profil/settings; keine ELSTER-Felder im Worker', () => {
  for (const feld of ELSTER_FELDER) {
    if (feld === 'bundesland') continue; // allgemeines Wort, kommt im Steuerkern vor (Feiertage); geprüft über den Pfad oben
    assert.ok(!WORKER.includes(feld), `worker.js: ${feld}`);
    for (const [f, q] of REGEL) assert.ok(!q.includes(feld), `${f}: ${feld}`);
  }
});
test('PROFIL_UPDATE aus dem Chat kann keine ELSTER-Felder schreiben (Positivliste KI_PROFIL_ERLAUBT)', () => {
  const m = /const KI_PROFIL_ERLAUBT = \[([^\]]*)\]/.exec(WORKER);
  assert.ok(m, 'KI_PROFIL_ERLAUBT fehlt');
  const erlaubt = [...m[1].matchAll(/'([a-z_0-9]+)'/g)].map((x) => x[1]);
  assert.ok(erlaubt.length > 0);
  for (const f of [...ELSTER_FELDER, 'steuernummer', 'ust_id', 'elster']) assert.ok(!erlaubt.includes(f), f);
  const g = /const KI_PROFIL_GESPERRT = (\/.*\/i);/.exec(WORKER);
  const gesperrt = new Function(`return ${g[1]}`)();
  assert.ok(gesperrt.test('steuernummer') && gesperrt.test('ust_id'));
});
test('Protokoll-Modul: kein console, kein Lesen von Profilen, keine Steuernummer-Felder im Dokument', () => {
  const q = readFileSync(new URL('regel/elster-dateien.js', WURZEL), 'utf8');
  const code = q.replace(/\/\/.*$/gm, '');
  assert.ok(!/\bconsole\s*\./.test(code));
  assert.ok(!/\/profil\b|['"]profil['"]/.test(code));
  assert.ok(!/steuernummer\s*:|ust_id\s*:|name_fuer/.test(code));
  assert.ok(/STNR_VERBOTEN/.test(code));
});
