// Klärungsweg P5a: Mutationstests. Jede Mutante ist ein einzelner Eingriff in eine Kopie von regel/beleg-klaeren.js oder regel/klaerung-bericht.js (Anker genau einmal im Text);
// die Tests klaerung-p5a-worker und klaerung-p2-aktion laufen gegen die Kopie und MÜSSEN rot werden. Die unveränderte Kopie bleibt grün (Gegenprobe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'p5a-mut-'));
for (const n of ['regel', 'steuerkern', 'test']) cpSync(join(wurzel, n), join(dir, n), { recursive: true });
cpSync(join(wurzel, 'package.json'), join(dir, 'package.json'));
if (existsSync(join(wurzel, 'node_modules'))) symlinkSync(join(wurzel, 'node_modules'), join(dir, 'node_modules'));
const TESTS = ['klaerung-p5a-worker', 'klaerung-p2-aktion'].map((n) => join(dir, 'test', `${n}.test.mjs`));
const TEXT = { 'regel/beleg-klaeren.js': readFileSync(join(wurzel, 'regel/beleg-klaeren.js'), 'utf8'), 'regel/klaerung-bericht.js': readFileSync(join(wurzel, 'regel/klaerung-bericht.js'), 'utf8') };

function lauf(datei, text) {
  writeFileSync(join(dir, datei), text);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', ...TESTS], { env, encoding: 'utf8', cwd: dir });
  writeFileSync(join(dir, datei), TEXT[datei]); // zurück auf das Original für die nächste Mutante
  return r;
}
function mutiere(datei, ersetzungen) {
  let t = TEXT[datei];
  for (const [anker, ersatz] of ersetzungen) { assert.equal(t.split(anker).length - 1, 1, `Anker genau einmal in ${datei}: ${anker}`); t = t.replace(anker, () => ersatz); }
  return t;
}

test('Gegenprobe: die unveränderten Kopien bestehen die Tests', () => {
  const r = lauf('regel/beleg-klaeren.js', TEXT['regel/beleg-klaeren.js']);
  assert.equal(r.status, 0, r.stdout.slice(-2000));
});

const K = 'regel/beleg-klaeren.js';
const B = 'regel/klaerung-bericht.js';
const MUTANTEN = [
  ['M01 Echtheit des Sammelbelegs wird nicht geprüft', B, [['if (!echt.echt) {', 'if (false) {']]],
  ['M02 Zurückgezogener Tag im Protokoll wird übersehen', B, [["(Array.isArray(proto.tage_zurueckgezogen) ? proto.tage_zurueckgezogen : []).includes(tag) ||", '']]],
  ['M03 Vorhandener Storno-Gegenbeleg wird übersehen', B, [['|| docs.get(pfade[1])) return nein(\'bericht_zurueckgezogen\')', ') return nein(\'bericht_zurueckgezogen\')']]],
  ['M04 Korrekturen der App auf den Beleg werden übersehen', B, [["for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id'])", 'for (const feld of [])']]],
  ['M05 Land wird immer als Deutschland angenommen', B, [["const land = laender.size === 1 ? [...laender][0] : 'gemischt';", "const land = 'DE';"]]],
  ['M06 Summe der Paketzeilen wird nicht gegen den Beleg geprüft', B, [['|| zeilen.reduce((a, z) => a + z.brutto_cent, 0) !== brutto) return', ') return']]],
  ['M07 Zahl der Paketzeilen wird nicht gegen den Beleg geprüft', B, [['zeilen.length !== b.zeilen_anzahl ||', '']]],
  ['M08 Signatur des Pakets wird nicht geprüft', B, [['if (!sig.ok) return', 'if (false) return']]],
  ['M09 Prüfsumme des Pakets wird nicht geprüft', B, [["if ((await sha256Hex(p.zeilen)) !== p.sha256) return nein('bericht_nicht_pruefbar');", '']]],
  ['M10 Weitere Sperren am Beleg (Festschreibung) werden übersehen (Prüfung und Entscheidung)', B, [["daten.gesperrt_durch.length !== 1 || daten.gesperrt_durch[0] !== BERICHT_SPERRE) return nein('zeitraum_festgeschrieben')", "false) return nein('zeitraum_festgeschrieben')"]], [K, [["&& Array.isArray(d.gesperrt_durch) && d.gesperrt_durch.length === 1 && d.gesperrt_durch[0] === 'plattformbericht' && !(gespeichert", '&& !(gespeichert']]]],
  ['M11 Summe der Sätze wird nicht gegen den Betrag geprüft', K, [["if (pos.reduce((a, p) => a + p.brutto_cent, 0) !== brutto) return nein('summe_passt_nicht');", '']]],
  ['M12 Satzliste am Tag wird nicht geprüft', K, [["if (!liste || !listeRe || liste[0] !== 1900 || liste[1] !== 700 || listeRe[0] !== 1900 || listeRe[1] !== 700) return nein('satzliste_datum');", '']]],
  ['M13 Kleinunternehmer-Konto darf Sätze eintragen', K, [["if (!ku && status === 'ku') return nein('status_kleinunternehmer');", '']]],
  ['M14 Festschreibung der Zeiträume wird ignoriert', K, [['if ([...vorher, ...nachher].some((p) => festPerioden.includes(p))) return nein(\'zeitraum_festgeschrieben\'', 'if (false) return nein(\'zeitraum_festgeschrieben\'']]],
  ['M15 Idempotenz fehlt', K, [["k.anfrage_id === anfrageId && !g.code && g.quelle === 'v2' && !vorschau) return { code: 'bereits_geklaert' };", 'false) return { code: \'bereits_geklaert\' };']]],
  ['M16 Rechnungsdatum darf vom Zahltag abweichen', K, [["if (berichtOk && re !== bericht.tag) return nein('datum_nicht_zahltag');", '']]],
  ['M17 Leistungstag darf vom Zahltag abweichen (Paar beim Rückzug wäre gebrochen)', K, [["if (berichtOk && le !== bericht.tag) return nein('leistungstag_nicht_zahltag');", '']]],
  ['M18 Zahlungen aus dem Ausland werden mit deutscher Steuer geklärt', K, [["if (berichtOk && bericht.land !== 'DE' && bericht.land !== '-') return nein('ausland');", '']]],
  ['M19 Unbekanntes Land ohne ausdrückliche Bestätigung', K, [["if (landUnbekannt && landBestaetigt !== true) return nein('land_bestaetigung_fehlt');", '']]],
  ['M20 Land-Bestätigung gilt immer', K, [['landBestaetigt: body.land_unbekannt_bestaetigt === true, bericht };', 'landBestaetigt: true, bericht };']]],
  ['M21 Jeder gesperrte Beleg darf geklärt werden', K, [["    if (!berichtOk) return nein('beleg_gesperrt', { gesperrt: true });\n  }\n  // Idempotenz", "  }\n  // Idempotenz"]]],
  ['M22 Weg des Steuerteils geht verloren (Kern erkennt das Paar nicht mehr)', K, [["g.quelle === 'v2' && istObjekt(d.steuer.herkunft) && nichtLeer(d.steuer.herkunft.weg) ? d.steuer.herkunft.weg : 'klaerungsdialog')", "'klaerungsdialog')"]]],
  ['M23 Rücknahme ohne Prüfung des Sammelbelegs (nach dem Rückzug erlaubt)', K, [["festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, bericht };", "festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, bericht: { ok: true, tag: l.dok.daten.bezahlt_am, plattform: 'stripe', land: 'DE', zahlungen: 1 } };"]]],
  ['M24 Klärung ohne Prüfung des Sammelbelegs (nach dem Rückzug erlaubt)', K, [["const bericht = await berichtSammelbelegPruefen({ fs, env, uid, id, daten: dok.daten }); // P5a", "const bericht = istBerichtPraefix(id) ? { ok: true, tag: dok.daten.bezahlt_am, plattform: 'stripe', land: 'DE', zahlungen: 1 } : null; // P5a"]]],
  ['M25 Ungültige Summe der Steuer (Rundung) wird nicht geprüft', K, [["if (Math.abs(ust - kern) > 1) return nein('rundung');", '']]],
];
for (const [name, datei, ers, zweite] of MUTANTEN) {
  test(`Mutante ${name}: mindestens ein Test wird rot`, () => {
    if (zweite) writeFileSync(join(dir, zweite[0]), mutiere(zweite[0], zweite[1])); // zweite Datei zugleich verändert
    try {
      const r = lauf(datei, mutiere(datei, ers));
      assert.notEqual(r.status, 0, `Mutante überlebt: ${name}`);
    } finally { if (zweite) writeFileSync(join(dir, zweite[0]), TEXT[zweite[0]]); }
  });
}
