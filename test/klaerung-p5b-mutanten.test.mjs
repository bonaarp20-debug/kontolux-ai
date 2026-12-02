// Klärungsweg P5b: Mutationstests. Jede Mutante ist ein einzelner Eingriff in eine Kopie von regel/plattformbericht-zeilen*.js, -plan.js, -form.js, plattformbericht.js oder -daten.js (Anker genau einmal im Text);
// Nicht aufgeführt (gleichwertige Mutanten, geprüft): Die Deckung nur für die eine Zeile zu überschreiben und die Felder des Workers aus der alten Paketzeile zu entfernen ändern bei einer Hilfsanfrage mit genau einer Zeile kein Ergebnis (der Plan überschreibt sie).
// test/klaerung-p5b-worker.test.mjs läuft gegen die Kopie und MUSS rot werden. Die unveränderte Kopie bleibt grün (Gegenprobe).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'p5b-mut-'));
for (const n of ['regel', 'steuerkern', 'test']) cpSync(join(wurzel, n), join(dir, n), { recursive: true });
cpSync(join(wurzel, 'package.json'), join(dir, 'package.json'));
for (const f of ['worker.js', 'vpn-netze.js', 'wegwerf-domains.js']) if (existsSync(join(wurzel, f))) cpSync(join(wurzel, f), join(dir, f));
if (existsSync(join(wurzel, 'node_modules'))) symlinkSync(join(wurzel, 'node_modules'), join(dir, 'node_modules'));
const TESTS = [join(dir, 'test', 'klaerung-p5b-worker.test.mjs'), join(dir, 'test', 'klaerung-p5b-gegenlesung.test.mjs'), join(dir, 'test', 'klaerung-p5b-nachlesung-bs.test.mjs')]; // Gegenlesung BQ: Muss 1-3, Soll 1, Hinweise; Nachlesung BS: Muss A, B, Soll D, E, Hinweise 1-4
const Z = 'regel/plattformbericht-zeilen.js'; const ZF = 'regel/plattformbericht-zeilen-form.js'; const PL = 'regel/plattformbericht-plan.js'; const FO = 'regel/plattformbericht-form.js'; const PB = 'regel/plattformbericht.js'; const DA = 'regel/plattformbericht-daten.js'; const AK = 'regel/plattformbericht-aktionen.js'; const EK = 'regel/erstattung-korrektur.js';
const TEXT = Object.fromEntries([Z, ZF, PL, FO, PB, DA, AK, EK].map((d) => [d, readFileSync(join(wurzel, d), 'utf8')]));

function lauf(datei, text) {
  writeFileSync(join(dir, datei), text);
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', ...TESTS], { env, encoding: 'utf8', cwd: dir });
  writeFileSync(join(dir, datei), TEXT[datei]);
  return r;
}
function mutiere(datei, ersetzungen) {
  let t = TEXT[datei];
  for (const [anker, ersatz] of ersetzungen) { assert.equal(t.split(anker).length - 1, 1, `Anker genau einmal in ${datei}: ${anker}`); t = t.replace(anker, () => ersatz); }
  return t;
}
test('Gegenprobe: die unveränderten Kopien bestehen die Tests', () => {
  const r = lauf(Z, TEXT[Z]);
  assert.equal(r.status, 0, r.stdout.slice(-2000));
});
const MUTANTEN = [
  ['M01 Paket-Prüfsumme wird nicht geprüft', Z, [["if ((await sha256Hex(pd.zeilen)) !== pd.sha256) return fehl(c, 409, 'PAKET_UNECHT', { grund: 'pruefsumme' });", '']]],
  ['M02 Paket-Signatur wird nicht geprüft', Z, [['if (!sig.ok) return sig.grund', 'if (false) return sig.grund']]],
  ['M03 Erlaubte Entscheidungen werden nicht geprüft', Z, [["if (!p.erlaubt.includes(e.art)) return", 'if (false) return']]],
  ['M04 Einnahme ohne zweite Bestätigung ausnehmbar', Z, [["if (e.einnahme_ausnehmen_bestaetigt !== true) return fehl(c, 400, 'FORM', { feld: 'einnahme_ausnehmen_bestaetigt' });", '']]],
  ['M05 Beleg darf mehreren Zeilen zugeordnet werden', Z, [["if (m) { const md = istObjekt(m.daten) ? m.daten : {}; return fehl(c, 409, 'BELEG_SCHON_ZUGEORDNET',", "if (false) { const md = istObjekt(m.daten) ? m.daten : {}; return fehl(c, 409, 'BELEG_SCHON_ZUGEORDNET',"]]],
  ['M06 Betrag der Belege wird nicht gegen die Zeile geprüft', Z, [["if (e.betrag_abweichung_bestaetigt !== true) return fehl(c, 409, 'BELEG_BETRAG_ABWEICHUNG', { soll_cent: soll, ist_cent: ist });", '']]],
  ['M07 Gelöschte oder stornierte Belege zählen als erfasst', Z, [['d.daten.deleted === true || d.daten.storniert === true) return fehl(c, 409, \'BELEG_UNBEKANNT\'', 'false) return fehl(c, 409, \'BELEG_UNBEKANNT\'']]],
  ['M08 Gegenbelege des Berichts zählen als erfasst', Z, [["if (/^beleg_pbs?_/.test(id)) return fehl(c, 409, 'BELEG_UNBEKANNT', { beleg_id: id });", '']]],
  ['M09 Zusatzspalten müssen nicht genau stimmen', Z, [["if (!gleich(erwartet, [...e.spalten].sort())) return", 'if (false) return']]],
  ['M10 Falsche Variante wird akzeptiert (erste Zeile statt der gewählten)', Z, [["case 'variante_waehlen': {\n      const gewaehlt = p.rows.find((r) => r.variante_sha === e.variante_sha);", "case 'variante_waehlen': {\n      const gewaehlt = p.rows[0];"]]], // Anker seit Nachlesung BS (Muss A: zweite Fundstelle in schon_erfasst) eindeutig gemacht
  ['M11 Fehlende Bestätigung (Einnahme, Steuerart) wird übergangen', Z, [["if (e.wirkung.ergebnis === 'wartet') return fehl(c, 409, 'BESTAETIGUNG_FEHLT'", "if (false) return fehl(c, 409, 'BESTAETIGUNG_FEHLT'"]]],
  ['M12 Zeile, die nach der Entscheidung unter Prüfen bleibt, wird trotzdem gebucht', Z, [["if (e.wirkung.ergebnis === 'bleibt_offen') return fehl(c, 409, 'ZEILE_BLEIBT_OFFEN'", "if (false) return fehl(c, 409, 'ZEILE_BLEIBT_OFFEN'"]]],
  ['M13 Zweite andere Entscheidung überschreibt die erste', Z, [["if (!gleich(ohneZeit(p.vorhanden), normal)) return fehl(c, 409, 'ZEILE_SCHON_ENTSCHIEDEN');", '']]],
  ['M14 Normal gebuchte Zeile lässt sich nachträglich entscheiden', Z, [["if (!p.vorhanden) return fehl(c, 409, 'ZEILE_NICHT_OFFEN');", '']]],
  ['M15 Zeile mit offener Rückbuchung lässt sich entscheiden', Z, [["if (zustand === 'o') return fehl(c, 409, 'ZEILE_NICHT_OFFEN');", '']]],
  ['M16 Import wird nicht gegen die Kennung geprüft', Z, [["if (iid !== a.import_id) return fehl(c, 404, 'IMPORT_UNBEKANNT');", '']]],
  ['M18 Hilfsregel wird als gespeicherte Regel im Protokoll geführt', PB, [["plan.regeln_angewandt = plan.regeln_angewandt.filter((x) => !c.zeilenEnt.regel_ids.includes(x.regel_id));", '']]],
  ['M19 Originaldatei wird bei der Entscheidung erneut verlangt (Archivprüfung)', PB, [["const arch = c.zeilenEnt ? null : await archivPruefen(c, k, importIdWert);", 'const arch = await archivPruefen(c, k, importIdWert);']]],
  ['M20 Aktionen gelten auch ohne Schalter', FO, [["const zeilenAktion = opts && opts.zeilen === true &&", 'const zeilenAktion = true &&']]],
  ['M21 Entscheidung ohne Bestätigung des Nutzers wird angenommen', ZF, [["if (streng && e.bestaetigt !== true) return fe('FORM', 'bestaetigt');", '']]],
  ['M22 Protokoll verliert frühere Entscheidungen bei einem späteren Aufruf', DA, [["p.entscheidungen = { ...(istObjekt(p0.entscheidungen) ? p0.entscheidungen : {}),", "p.entscheidungen = { ..."]]],
  ['M23 Zeile trägt keinen Vermerk der Entscheidung', PL, [["if (c.ent) { o.entscheidung = c.ent.art;", "if (false) { o.entscheidung = c.ent.art;"]]],
  ['M24 Entscheidung schon_erfasst bucht trotzdem (Plan überspringt die Sonderbehandlung nicht)', PL, [["if (ent && ent.art === 'schon_erfasst') {", "if (false) {"]]],
  ['M24b Entscheidung nicht_buchen bucht trotzdem', PL, [["if (ent && ent.art === 'nicht_buchen') { c.main = 'nicht_gebucht'; return c; }", '']]],
  ['M40 BQ Muss 1: schon_erfasst bucht die Gebühr der Zeile nicht', PL, [["if (fb > 0 && c.prior !== 'f') {", 'if (false) {']]],
  ['M41 BQ Muss 1: schon_erfasst bucht die Gebühr auch bei Index f (doppelt)', PL, [["if (fb > 0 && c.prior !== 'f') {", 'if (fb > 0) {']]],
  ['M42 BQ Muss 2: Kennung vom Nutzer nur am gleichen Tag gegen Erstattungen zum Original geprüft', 'regel/plattformbericht.js', [["(vomNutzer || (tagVon(d.daten) === a.tag", "((tagVon(d.daten) === a.tag"]]],
  ['M43 BQ Muss 2: Form der Kennung ungeprüft', Z, [["if (form && !form.test(e.objekt_ref)) return", 'if (false) return']]],
  ['M44 BQ Muss 3: Merker nicht geprüft', Z, [["const m = docs.get(PF.zuordnung(uid, id));", 'const m = null;']]],
  ['M45 BQ Muss 3: Merker nicht geschrieben', Z, [["writes: [...br.writes, ...aufbau.zeilenEnt.merker.map((m) => schreibe.setzen(m.pfad, m.daten, { exists: false }))],", 'writes: br.writes,']]],
  ['M46 BQ Muss 3: Webhook-Beleg einer anderen Zahlung zuordenbar', Z, [["if (typeof d.daten.plattform_ref === 'string' && d.daten.plattform_ref && !passt(d.daten.plattform_ref) && !passt(d.daten.plattform_ref_alt) && !v6OhneAlt(d.daten)) {", 'if (false) {']]],
  ['M50 BS Muss A: mehrdeutige Zeile ohne gewählte Variante angenommen', Z, [["if (e.variante_sha === undefined) return fehl(c, 409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', { erlaubt: p.erlaubt, pruefen_code: p.code, grund: 'variante_fehlt' });", '']]],
  ['M51 BS Muss A: Gebühr aller Varianten gebucht (Replay ohne Wahl)', Z, [['basisZeilen = [x]; replay = [x];', 'basisZeilen = [x];']]],
  ['M52 BS Muss A: Betrag gegen alle Varianten geprüft', Z, [['const soll = basisZeilen.reduce(', 'const soll = alle.reduce(']]],
  ['M53 BS Muss B: plattform_ref_alt nicht geprüft', Z, [['!passt(d.daten.plattform_ref) && !passt(d.daten.plattform_ref_alt) && !v6OhneAlt(d.daten)) {', '!passt(d.daten.plattform_ref) && !v6OhneAlt(d.daten)) {']]],
  ['M54 BS Soll D: Original des Korrekturbelegs nicht geprüft', Z, [["|| !originalRefs.has(refNorm(oo.plattform_ref))) return", ') return']]],
  ['M55 BS Soll E: Fund erstattung_vorhanden ohne Bestätigung übergangen', PB, [['deckung[z.z] = entZ.deckung_bestaetigt === true ?', 'deckung[z.z] = true ?']]],
  ['M56 BS Hinweis 3: Erstattung eines anderen Verkaufs deckt die Zeile', PB, [['if (vomNutzer && w.length === 1 && eigene.size &&', 'if (false && w.length === 1 && eigene.size &&']]],
  ['M57 BS Hinweis 1: Webhook neben Bericht-Korrektur mit anderer Kennung ohne Rückfrage', EK, [["einstufung === 'bericht_andere_ref' ? GRUND_MOEGLICHES_DUPLIKAT : null", 'null']]],
  ['M47 BQ Hinweis 1: Rückzug gibt Merker nicht frei', AK, [["writes.push(schreibe.loeschen(pf, { updateTime: d.updateTime }));", '{}']]],
  ['M48 BQ Soll 1: Entscheidung zählt als Teil', 'regel/plattformbericht-daten.js', [["const zaehlt = tagGebucht && !ausgenommen && !entscheidung;", 'const zaehlt = tagGebucht && !ausgenommen;']]],
  ['M25 Zusatzbetrag bleibt auch nach der Klärung unter Prüfen', PL, [["&& !(ent && ent.art === 'zusatz_geklaert')) return pr('ZUSATZBETRAG')", ") return pr('ZUSATZBETRAG')"]]],
  ['M26 Ausnahmen werden nicht dedupliziert (zweiter Aufruf vermerkt erneut)', Z, [['if (da.has(s) || gesehen.has(s)) continue;', '']]],
  ['M27 Ausnahme für einen Tag, der nicht zum Import gehört', Z, [["if (!(Array.isArray(alt.tage_erwartet) ? alt.tage_erwartet : []).includes(a.tag)) return fehl(c, 400, 'FORM', { feld: 'tag' });", '']]],
  ['M28 Grund nicht_betrieblich bei Summenprobe-Zeile erlaubt', ZF, [["if (x.grund === 'nicht_betrieblich' && LOKAL_OHNE_NICHT_BETRIEBLICH.includes(x.code)) return fe('FORM', 'grund');", '']]],
  ['M29 Fehlt-buchen überschreibt auch gedeckte Zeilen', PB, [["if (d && d.ergebnis === 'moeglicherweise_gedeckt') eingabe", "if (d) eingabe"]]],
  ['M31 deckung_bestaetigt bei buchen_als hat keine Wirkung', Z, [['if (e.deckung_bestaetigt === true) deckung.push(a.z);', '']]],
  ['M32 Einnahme wird trotz möglicher Doppelzählung ohne Bestätigung gebucht (Deckung für buchen_als immer überschrieben)', Z, [['if (e.deckung_bestaetigt === true) deckung.push(a.z);', 'deckung.push(a.z);']]],
  ['M35 S5: überholte Entscheidungen blockieren weiter die Belegzuordnung', Z, [["v.tag === a.tag && !/^\\d+:[go]$/", "false && !/^\\d+:[go]$/"]]],
  ['M36 S2: Gebühr ohne zweite Bestätigung ausnehmbar', Z, [["if (gebuehrOffen && e.gebuehr_ausnehmen_bestaetigt !== true) return fehl(c, 400, 'FORM', { feld: 'gebuehr_ausnehmen_bestaetigt' });", '']]],
  ['M37 S1: Richtung des Belegs wird nicht geprüft', Z, [["!richtungen.has(d.daten.typ)) return fehl(c, 409, 'BELEG_RICHTUNG'", "false) return fehl(c, 409, 'BELEG_RICHTUNG'"]]],
  ['M33 M1: BETRAG_WEICHT_AB wird bei der Deckung überschrieben (zweiter Beleg)', PB, [["d.ergebnis === 'moeglicherweise_gedeckt') eingabe", "(d.ergebnis === 'moeglicherweise_gedeckt' || d.ergebnis === 'betrag_weicht_ab')) eingabe"]]],
  ['M34 M1: fehlt_buchen ist bei BETRAG_WEICHT_AB erlaubt', Z, [["code === 'MOEGLICHERWEISE_GEDECKT' || code === 'DECKUNG_FEHLT') a.push", "code === 'MOEGLICHERWEISE_GEDECKT' || code === 'BETRAG_WEICHT_AB' || code === 'DECKUNG_FEHLT') a.push"]]],
];
for (const [name, datei, ers] of MUTANTEN) {
  test(`Mutante ${name}: mindestens ein Test wird rot`, () => {
    const r = lauf(datei, mutiere(datei, ers));
    assert.notEqual(r.status, 0, `Mutante ${name} blieb grün`);
  });
}
