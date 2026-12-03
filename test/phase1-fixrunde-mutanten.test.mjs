// Phase 1, Fixrunde BV/BW (02.12.2026): Mutationsproben für Muss B′, N2, N4 und H4. Jede Mutante ist ein einzelner Eingriff in eine Kopie (Anker genau einmal im Text); der Test
// phase1-fixrunde-bv-bw läuft gegen die Kopie und MUSS rot werden. Die unveränderte Kopie bleibt grün (Gegenprobe). Zeitgrenze je Lauf: eine hängende Mutante gilt nicht als erkannt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'fixrunde-bvbw-mut-'));
for (const n of ['regel', 'steuerkern', 'test']) cpSync(join(wurzel, n), join(dir, n), { recursive: true });
cpSync(join(wurzel, 'package.json'), join(dir, 'package.json'));
for (const f of ['worker.js', 'vpn-netze.js', 'wegwerf-domains.js']) if (existsSync(join(wurzel, f))) cpSync(join(wurzel, f), join(dir, f));
if (existsSync(join(wurzel, 'node_modules'))) symlinkSync(join(wurzel, 'node_modules'), join(dir, 'node_modules'));
const TEST = join(dir, 'test', 'phase1-fixrunde-bv-bw.test.mjs');
const ORIG = {};
const original = (datei) => (ORIG[datei] ??= readFileSync(join(wurzel, datei), 'utf8'));
function lauf(text, datei) {
  writeFileSync(join(dir, datei), text);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', TEST], { env, encoding: 'utf8', cwd: dir, timeout: 120000, killSignal: 'SIGKILL' });
  writeFileSync(join(dir, datei), original(datei));
  return r.error ? { status: 0, zeit: true } : r;
}
function mutiere(anker, ersatz, datei) {
  const t = original(datei);
  assert.equal(t.split(anker).length - 1, 1, `Anker genau einmal in ${datei}: ${anker}`);
  return t.replace(anker, () => ersatz);
}
const Z = 'regel/plattformbericht-zeilen.js'; const F = 'regel/fremd-klaeren.js'; const N = 'regel/kurs-nachtrag.js';
const MUTANTEN = [
  ['B′ Ausnahme fehlt (Shopify ohne zweite Kennung gesperrt)', Z, 'else if (!v6OhneAlt(d.daten)) return fehl(', 'else if (true) return fehl('], // Schlussfixrunde CD-1: Anker nach dem Umbau
  ['B′ fremde zweite Kennung nicht ausgeschlossen', Z, "&& (dd.plattform_ref_alt === undefined || dd.plattform_ref_alt === null || dd.plattform_ref_alt === '')", ''],
  ['B′ Betrag nicht geprüft', Z, '&& Math.abs(Math.round(Number(dd.betrag) * 100)) === sollEurCent', ''],
  ['B′ Plattform-Präfix nicht geprüft', Z, "&& dd.plattform_ref.startsWith(`${c.body.plattform}:`)", ''],
  ['CD-1 Quelle nicht geprüft', Z, " && dd.quelle === 'shopify_webhook'", ''],
  ['N4 Warnung nur beim Mischsatz', F, "const kuWarnung = ku && (f.status === 'mischsatz' || nachgebildet || (Number.isSafeInteger(f.satz_bp) && f.satz_bp > 0));", "const kuWarnung = ku && f.status === 'mischsatz';"],
  ['N4 nachgebildet ohne eigenen Wortlaut', F, 'const kuWarnText = nachgebildet ? KU_WARNUNG_FREMD_UNBEKANNT : KU_WARNUNG_FREMD;', 'const kuWarnText = KU_WARNUNG_FREMD;'],
  ['N2 a wartender Vergleich gilt als erledigt', N, "ergebnis.warten++; ergebnis.vergleichWartet = true; return 'weiter';", "return 'weiter';"], // Schlussfixrunde CD-Hinweis 2: Anker nach dem Umbau
  ['N2 a geprueft_monat trotz wartendem Vergleich', N, 'if (r.endGeprueft && r.vergleichWartet !== true) {', 'if (r.endGeprueft) {'],
  ['N2 b kein Merker nach eigenem Kurs', F, "if (e.kursQuelle === 'nutzer') await kursOffenMerken(", "if (false) await kursOffenMerken("],
  ['H4 veraltete Einträge bleiben', N, "const veraltetLoeschen = (grund) => { const bestand = klaerBestand.get(id); if (bestand && bestand.grund === grund) {", 'const veraltetLoeschen = (grund) => { const bestand = klaerBestand.get(id); if (false) {'],
];
test('Gegenprobe: die unveränderte Kopie besteht den Test', () => {
  assert.equal(lauf(original(Z), Z).status, 0);
});
for (const [name, datei, anker, ersatz] of MUTANTEN) {
  test(`Mutante wird erkannt: ${name}`, () => {
    const r = lauf(mutiere(anker, ersatz, datei), datei);
    assert.ok(!r.zeit, `Zeitüberschreitung: ${name}`);
    assert.notEqual(r.status, 0, `Mutante überlebt: ${name}`);
  });
}
