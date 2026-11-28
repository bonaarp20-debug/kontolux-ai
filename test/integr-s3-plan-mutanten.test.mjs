// Stufe 3, B6: Mutationstests des Plan-Moduls. Jede Mutante ist ein einzelner Eingriff in eine Kopie von regel/plattformbericht-plan.js (Anker genau einmal im Text);
// dieselben Tests (gold, regeln, pakete) laufen gegen die Kopie (Umgebungsvariable PLAN_MODUL_PFAD) und MÜSSEN rot werden. Die unveränderte Kopie bleibt grün (Gegenprobe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const quelle = readFileSync(join(wurzel, 'regel', 'plattformbericht-plan.js'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 's3plan-mut-'));
cpSync(join(wurzel, 'regel'), join(dir, 'regel'), { recursive: true });
cpSync(join(wurzel, 'steuerkern'), join(dir, 'steuerkern'), { recursive: true });
const TESTS = ['gold', 'regeln', 'pakete'].map((n) => join(wurzel, 'test', `integr-s3-plan-${n}.test.mjs`));

function laufMit(name, text) {
  const pfad = join(dir, 'regel', `plattformbericht-plan.${name}.js`);
  writeFileSync(pfad, text);
  const env = { ...process.env, PLAN_MODUL_PFAD: pfad };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--test', ...TESTS], { env, encoding: 'utf8' });
}
function mutiere(anker, ersatz) {
  assert.equal(quelle.split(anker).length - 1, 1, `Mutanten-Anker genau einmal im Modul: ${anker}`);
  return quelle.replace(anker, () => ersatz);
}

test('Gegenprobe: die unveränderte Kopie besteht alle Plan-Tests', () => {
  const r = laufMit('gegenprobe', quelle);
  assert.equal(r.status, 0, r.stdout.slice(-2000));
});

const MUTANTEN = [
  ['M01 Einnahme netto statt brutto', "land: istObj(z.land) && typeof z.land.code === 'string' ? z.land.code : '-', cent: z.brutto_cent }", "land: istObj(z.land) && typeof z.land.code === 'string' ? z.land.code : '-', cent: z.netto_cent }"],
  ['M02 Korrekturbeleg netto statt brutto (Gebührenanteil im Korrekturbeleg)', 'cent: Math.abs(z.brutto_cent), offen:', 'cent: Math.abs(z.netto_cent), offen:'],
  ['M03 Regel wirkt auch auf feste Codes', "    if (z.pruefen && z.pruefen !== 'ART_UNBEKANNT') return pr(z.pruefen);\n", ''],
  ['M04 Regel ohne Profilversion im Inhalt', 'r.profil_version === z.profil_version &&', 'true &&'],
  ['M05 Auszahlungsregel ohne Dateiprobe', 'return mindert && probe.zeile(z) && uebertragungOk ? null :', 'return mindert && uebertragungOk ? null :'],
  ['M06 Auszahlungsregel ohne Übertragungsprobe', 'return mindert && probe.zeile(z) && uebertragungOk ? null :', 'return mindert && probe.zeile(z) ? null :'],
  ['M07 Fremdwährung wird gebucht', "if (z.waehrung !== 'EUR') return pr('FREMDWAEHRUNG');", ''],
  ['M08 Rückbuchung ohne Antwort wird gebucht', "if (art === 'rueckbuchung' && bestritten === null) {", 'if (false) {'],
  ['M09 Kleinunternehmer-Sperre fehlt', "else if (ku && bs.wert === 'RC_13B_EU') {", 'else if (false) {'],
  ['M10 Gebührenzeile wartet nicht auf die Steuerart', 'if (c.fee && !c.fee.gedeckt && feeGrund) return feeGrund;', ''],
  ['M11 Gebührenbetrag immer -netto', "const b = art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent;", 'const b = -z.netto_cent;'],
  ['M12 Pakete nicht nach z sortiert', '.sort((a, b) => vergleiche(a.o.z, b.o.z) || vergleiche(a.text, b.text));', ';'],
  ['M13 Dubletten bleiben als eigene Zeilen', 'else dubletten += 1;', 'else { zeilen.push(z); dubletten += 1; }'],
  ['M14 Zeile mit Status o wird erneut geplant', "if (s === 'g' || s === 'o') schonGebucht += 1;", "if (s === 'g') schonGebucht += 1;"],
  ['M15 Zeile mit Status p gilt als erledigt', "if (s === 'g' || s === 'o') schonGebucht += 1;", "if (s === 'g' || s === 'o' || s === 'p') schonGebucht += 1;"],
  ['M16 Budgetformel ohne Faktor 2', '8 + 2 * Math.ceil(Z / 30)', '8 + Math.ceil(Z / 30)'],
  ['M17 Tagesrand nach UTC statt Berlin', 'return Number.isFinite(ms) ? BERLIN_TAG.format(new Date(ms)) : null;', 'return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;'],
  ['M18 Summenprobe ohne Wirkung', "if (!summenprobe.ok) fehler.push({ code: 'SUMME_ABWEICHUNG', feld: 'summen_app' });", ''],
  ['M19 Steuerart-Abweichung bleibt unbemerkt', "if (einst.gebuehr_steuerart !== bs.wert) feeGrund = 'GEBUEHR_STEUERART_ABWEICHT';", 'if (false) feeGrund = null;'],
  ['M20 Festgeschriebener Tag ohne Fehler', "if (fest && !ausgenommen) fehler.push({ code: 'FESTGESCHRIEBEN'", "if (false) fehler.push({ code: 'FESTGESCHRIEBEN'"],
  ['M21 Gebührenrückgabe wird immer gebucht', "if (betrag < 0 && !rueckgabeMoeglich) return pr('GEBUEHR_RUECKGABE');", ''],
  ['M22 Altbestand-Gebühr wird doppelt gebucht', "const gedeckt = plattform === 'stripe' && betrag > 0 && altbestand.has(z.ref);", 'const gedeckt = false;'],
  ['M23 Gebührensumme der Bestätigung wird nicht geprüft', 'if (bs.gebuehr_summe_cent !== erwartet.gebuehr_summe_cent)', 'if (false)'],
  ['M24 Auszahlungszeilen zählen in die Summe', "c.main === 'auszahlung' || z.art === 'auszahlung' || z.art === 'auszahlung_zurueck' ||", ''],
  ['M25 Wiedergutschrift mit Status p statt w', "return pr('WIEDERGUTSCHRIFT', 'w');", "return pr('WIEDERGUTSCHRIFT');"],
  ['M26 Streitgebühr nicht erkannt', 'const DISPUTE_MUSTER = /dispute|chargeback|streit|rueckbuch|reversal/;', 'const DISPUTE_MUSTER = /^$nomatch/;'],
  ['M27 Teilung nach Bytes fehlt', 'akt.bytes + b > paketBytesMax ||', 'false ||'],
  ['M28 Einnahme ohne Bestätigung wird gebucht', "if (c.main === 'einnahme' && !einnahmeOk) return 'BESTAETIGUNG_FEHLT';", ''],
  ['M29 Erstattung ohne Tagesbestätigung wird gebucht', "if (c.main === 'korrektur' && c.art === 'erstattung' && !erstattungOk) return 'BESTAETIGUNG_FEHLT';", ''],
  ['M30 Objekt-Ref fehlt: Zeile wird als offen gebucht', "if (korrekturArt && !z.objekt_ref) { zaehlDeckung.moeglicherweise_gedeckt += 1; return pr('OBJEKT_REF_FEHLT'); }", ''],
  ['M31 Beleg-ID hängt an der Antwort bestritten', "land: g.land, waehrung: 'EUR', zs: g.zs });", "land: g.land, waehrung: 'EUR', zs: g.bericht_art === 'korrektur' ? [...g.zs, String(g.comps[0].c.bestritten)] : g.zs });"],
  ['M32 Index ohne Paketposition', 'index_eintraege[g.o.z.slice(0, 16)] = `${g.c.paketPos}:${g.c.s}`;', 'index_eintraege[g.o.z.slice(0, 16)] = `0:${g.c.s}`;'],
];

for (const [name, anker, ersatz] of MUTANTEN) {
  test(`Mutante ${name} wird von den Tests getötet`, () => {
    const r = laufMit(name.slice(0, 3), mutiere(anker, ersatz));
    assert.notEqual(r.status, 0, `Mutante ${name} überlebt (Tests grün)`);
  });
}
