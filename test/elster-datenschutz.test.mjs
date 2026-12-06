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
  assert.ok(!/ARCHIV_LOESCHEN_PROFIL = Object\.freeze\(\[[^\]]*elster/.test(REGEL.find(([f]) => f === 'archiv.js')[1]));
  assert.ok(!/NACHLAUF_PROFIL = Object\.freeze\(\[[^\]]*elster/.test(REGEL.find(([f]) => f === 'loeschlaeufe-konto.js')[1]));
  // die endgültige Kontolöschung räumt die ganze Sammlung profil (also auch profil/elster) ab
  assert.match(WORKER, /'webhook_secrets', 'webhook_processed', 'profil',/);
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
