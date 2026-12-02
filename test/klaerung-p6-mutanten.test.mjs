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
const TESTS = ['klaerung-p6-fremd', 'klaerung-p6-fix', 'klaerung-p6-datev'].map((t) => join(dir, 'test', `${t}.test.mjs`));
const DATEI = 'regel/fremd-klaeren.js';
const TEXT = readFileSync(join(wurzel, DATEI), 'utf8');

const ORIG = {};
const original = (datei) => (ORIG[datei] ??= readFileSync(join(wurzel, datei), 'utf8'));
// Zeitgrenze je Lauf (wie phase1-merge): eine hängende Mutante gilt nicht als erkannt
function lauf(text, datei = DATEI) {
  writeFileSync(join(dir, datei), text);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', ...TESTS], { env, encoding: 'utf8', cwd: dir, timeout: 240000, killSignal: 'SIGKILL' });
  writeFileSync(join(dir, datei), original(datei));
  return r.error ? { status: 0, zeit: true } : r;
}
function mutiere(anker, ersatz, datei = DATEI) {
  const t = original(datei);
  assert.equal(t.split(anker).length - 1, 1, `Anker genau einmal in ${datei}: ${anker}`);
  return t.replace(anker, () => ersatz);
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
  ['kurs_automatisch fehlt', "nachtragWuerdeSchreiben(d, id, profil, optionen, eintrag)) return nein('kurs_automatisch', { kurs_monat: km.monat });", "false) return nein('kurs_automatisch', { kurs_monat: km.monat });"],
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
// Fixrunde Gegenlesung BT: M2 (DATEV), M3, S1 (auch P2), S2/S6 (Tageslauf)
MUTANTEN.push(
  ['M2 Kursdifferenz im Mischsatz-Zweig fehlt', "else if (kd) kursdiffZeile(kd, { konto: kasseKonto, belegDatum, belegfeld1: rechnungsnr, text: textBasisMs });", '', 'worker.js'],
  ['M3 kurs_automatisch auch mit eigenen Beträgen', "f.status === 'vorlaeufig_kurs_fehlt' && !Array.isArray(angaben.positionen) && nachtragWuerdeSchreiben(d, id, profil, optionen, eintrag)", "f.status === 'vorlaeufig_kurs_fehlt'"],
  ['M3 Prüfung des Tageslaufs fehlt', "return r.aktion === 'schreiben' || r.aktion === 'klaerliste';", 'return true;'],
  ['S1 gefälschte Marke übernommen', "if (vorher && (vorher.wirkungslos === true || vorher.gesperrt === true || typeof vorher.steuerfall !== 'string')) return nein('marke_ungueltig');", ''],
  ['S1 P2 gefälschte Marke übernommen', "if (vorher && (vorher.wirkungslos === true || vorher.gesperrt === true || typeof vorher.steuerfall !== 'string')) return nein('marke_ungueltig');", '', 'regel/beleg-klaeren.js'],
  ['S6 Kursmonat-Wechsel nicht markiert', "if (f.kurs_monat !== km.monat) return { aktion: 'markieren', grund: 'kurs_monat_geaendert', km };", '', 'regel/kurs-nachtrag.js'],
  ['S2 eigener Kurs nie verglichen', "if (e && typeof e.kurs === 'string' && Number(e.kurs) !== Number(dok.fremd.kurs)) return markieren('nutzerkurs_abweichend', v.km.monat);", '', 'regel/kurs-nachtrag.js'],
  ['Klärliste beim Klären nicht bereinigt', "await fs.commit([e.write, schreibe.loeschen(KLAERLISTE(uid, id)), ...audit.writes]); // Gegenlesung BT: ein Eintrag der Klärliste zu diesem Beleg ist danach erledigt\n    return antwort({ ok: true, code: 'geklaert'", "await fs.commit([e.write, ...audit.writes]);\n    return antwort({ ok: true, code: 'geklaert'"],
);
for (const [name, anker, ersatz, datei = DATEI] of MUTANTEN) {
  test(`Mutante wird erkannt: ${name}`, () => {
    const r = lauf(mutiere(anker, ersatz, datei), datei);
    assert.notEqual(r.status, 0, `Mutante überlebt: ${name}`);
  });
}
