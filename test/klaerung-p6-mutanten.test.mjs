// Klärungsweg P6: Mutationsproben für Rechen- und Sperrlogik von regel/fremd-klaeren.js. Jede Mutante ist ein einzelner Eingriff in eine Kopie (Anker genau einmal im Text); der Test
// klaerung-p6-fremd läuft gegen die Kopie und MUSS rot werden. Die unveränderte Kopie bleibt grün (Gegenprobe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'p6-mut-'));
for (const n of ['regel', 'steuerkern', 'test']) cpSync(join(wurzel, n), join(dir, n), { recursive: true });
cpSync(join(wurzel, 'package.json'), join(dir, 'package.json'));
for (const f of ['worker.js', 'vpn-netze.js', 'wegwerf-domains.js']) if (existsSync(join(wurzel, f))) cpSync(join(wurzel, f), join(dir, f));
if (existsSync(join(wurzel, 'node_modules'))) symlinkSync(join(wurzel, 'node_modules'), join(dir, 'node_modules'));
const TESTS = [join(dir, 'test', 'klaerung-p6-fremd.test.mjs')];
const DATEI = 'regel/fremd-klaeren.js';
const TEXT = readFileSync(join(wurzel, DATEI), 'utf8');

function lauf(text) {
  writeFileSync(join(dir, DATEI), text);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', ...TESTS], { env, encoding: 'utf8', cwd: dir });
  writeFileSync(join(dir, DATEI), TEXT);
  return r;
}
function mutiere(anker, ersatz) {
  assert.equal(TEXT.split(anker).length - 1, 1, `Anker genau einmal: ${anker}`);
  return TEXT.replace(anker, () => ersatz);
}

test('Gegenprobe: die unveränderte Kopie besteht die Tests', () => {
  assert.equal(lauf(TEXT).status, 0);
});

const MUTANTEN = [
  ['Schwelle 5 % (Z1) als „ab 5 %“', 'diff * 100 > KURS_SCHWELLE_PROZENT * v', 'diff * 100 >= KURS_SCHWELLE_PROZENT * v'],
  ['ohne Vergleichswert keine Zusatzbestätigung', 'k === null || liste.length === 0 || liste.some', 'k === null || liste.some'],
  ['Summe je Satz nicht geprüft', "if (pos.reduce((a, p) => a + p.betrag_cent, 0) !== f.betrag_cent) return nein('summe_passt_nicht');", ''],
  ['Tabelle hat keinen Vorrang (Z3)', 'nutzerKurs !== null && millionstel(nutzerKurs) !== millionstel(eintrag.kurs)', 'false'],
  ['laufender Monat erlaubt', 'km.monat >= heute.slice(0, 7)', 'km.monat > heute.slice(0, 7)'],
  ['kurs_automatisch fehlt', "if (!nachgebildet && f.status === 'vorlaeufig_kurs_fehlt') return nein('kurs_automatisch', { kurs_monat: km.monat });", ''],
  ['Kursbestätigung nicht verlangt', "if (best.kurs !== true) return nein('kurs_bestaetigung_fehlt'", "if (false) return nein('kurs_bestaetigung_fehlt'"],
  ['eigener Kurs ohne Bestätigung', "kursQuelle === 'nutzer' && best.eigener !== true", 'false'],
  ['Zusatzbestätigung bei Kursabweichung nicht verlangt', 'vergleich && vergleich.noetig && best.kursAbweichung !== true', 'false'],
  ['Schalter klaerung_fremd nicht geprüft', 'featureAktiv(config, FEATURE_KLAERUNG_FREMD) && ', ''],
  ['Kern-Option fremdwaehrung nicht geprüft', 'optionen && optionen.regeln && optionen.regeln.fremdwaehrung === true', 'true'],
  ['Rechenhilfe: Euro-Summe aus dem Netto', 'waehrung: w, kurs: e.kurs, euro_cent: u.euro_cent', 'waehrung: w, kurs: e.kurs, euro_cent: u.netto_cent'],
  ['Vorbelegung: Fremd-Anteile nicht erkannt', "if (summe === f.betrag_cent) return { quelle: 'plattform_fremd'", "if (false) return { quelle: 'plattform_fremd'"],
  ['Abweichung zur Plattform falsch herum', 'anteil19(fremdPos) < anteil19(vb.positionen)', 'anteil19(fremdPos) > anteil19(vb.positionen)'],
  ['Festschreibung beim Klären übergangen', 'const ps = [...wirkPerioden({ steuer: s }, profil, optionen), ...wirkPerioden(neu, profil, optionen)];', 'const ps = [];'],
  ['F7: Text und Betrag nicht abgeglichen', 'kundenbetragCent(dok.betrag, nachkomma.length) !== cent', 'false'],
  ['ausgesetzte Währung durchgelassen', "if (typeof f.waehrung === 'string' && AUSGESETZT.includes(f.waehrung)) return nein('waehrung_ausgesetzt');", ''],
  ['Rücknahme trotz geändertem Kurs', 'd.fremd.kurs !== k.kurs || d.fremd.kurs_monat !== k.kurs_monat', 'false'],
  ['Rücknahme trotz Bearbeitung', "legacyHash(d) !== st.migration.legacy_hash) return nein('beleg_veraendert')", "false) return nein('beleg_veraendert')"],
  ['Datum in anderem Zeitraum ohne Bestätigung', "if (datumAbweichung && best.datum !== true)", 'if (false)'],
  ['Kleinunternehmer-Warnung nicht verlangt', "if (kuWarnung && best.ku !== true)", 'if (false)'],
];
for (const [name, anker, ersatz] of MUTANTEN) {
  test(`Mutante wird erkannt: ${name}`, () => {
    const r = lauf(mutiere(anker, ersatz));
    assert.notEqual(r.status, 0, `Mutante überlebt: ${name}`);
  });
}
