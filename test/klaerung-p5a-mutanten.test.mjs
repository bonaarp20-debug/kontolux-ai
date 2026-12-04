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
for (const f of ['worker.js', 'vpn-netze.js', 'wegwerf-domains.js']) if (existsSync(join(wurzel, f))) cpSync(join(wurzel, f), join(dir, f)); // test/integr-s1-helfer.mjs lädt den Worker
if (existsSync(join(wurzel, 'node_modules'))) symlinkSync(join(wurzel, 'node_modules'), join(dir, 'node_modules'));
const TESTS = ['klaerung-p5a-worker', 'klaerung-p5a2-worker', 'klaerung-p5a3-worker', 'klaerung-p5a4-worker', 'klaerung-p2-aktion'].map((n) => join(dir, 'test', `${n}.test.mjs`));
const TEXT = { 'regel/beleg-klaeren.js': readFileSync(join(wurzel, 'regel/beleg-klaeren.js'), 'utf8'), 'regel/klaerung-bericht.js': readFileSync(join(wurzel, 'regel/klaerung-bericht.js'), 'utf8'), 'regel/plattformbericht-aktionen.js': readFileSync(join(wurzel, 'regel/plattformbericht-aktionen.js'), 'utf8'), 'worker.js': readFileSync(join(wurzel, 'worker.js'), 'utf8') };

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
const A = 'regel/plattformbericht-aktionen.js';
const W = 'worker.js';
const MUTANTEN = [
  ['M01 Echtheit des Sammelbelegs wird nicht geprüft', B, [['if (!echt.echt) {', 'if (false) {']]],
  ['M02 Zurückgezogener Tag im Protokoll wird übersehen', B, [["(Array.isArray(proto.tage_zurueckgezogen) ? proto.tage_zurueckgezogen : []).includes(tag) ||", '']]],
  ['M03 Vorhandener Storno-Gegenbeleg wird übersehen', B, [['|| docs.get(pfade[1])) return nein(\'bericht_zurueckgezogen\')', ') return nein(\'bericht_zurueckgezogen\')']]],
  ['M04 Korrekturen der App auf den Beleg werden übersehen', B, [["for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id'])", 'for (const feld of [])']]],
  ['M05 Land wird immer als Deutschland angenommen', B, [["const land = laender.size === 1 ? [...laender][0] : 'gemischt';", "const land = 'DE';"]]],
  ['M06 Summe der Paketzeilen wird nicht gegen den Beleg geprüft', B, [['|| zeilen.reduce((a, z) => a + betragVon(z), 0) !== brutto) return', ') return']]],
  ['M07 Zahl der Paketzeilen wird nicht gegen den Beleg geprüft', B, [['zeilen.length !== b.zeilen_anzahl ||', '']]],
  ['M08 Signatur des Pakets wird nicht geprüft', B, [['if (!sig.ok) return', 'if (false) return']]],
  ['M09 Prüfsumme des Pakets wird nicht geprüft', B, [["if ((await sha256Hex(p.zeilen)) !== p.sha256) return nein('bericht_nicht_pruefbar');", '']]],
  ['M10 Weitere Sperren am Beleg (Festschreibung) werden übersehen (Prüfung und Entscheidung)', B, [["daten.gesperrt_durch.length !== 1 || daten.gesperrt_durch[0] !== BERICHT_SPERRE) return nein('zeitraum_festgeschrieben')", "false) return nein('zeitraum_festgeschrieben')"]], [K, [["&& Array.isArray(d.gesperrt_durch) && d.gesperrt_durch.length === 1 && d.gesperrt_durch[0] === 'plattformbericht' && !(gespeichert", '&& !(gespeichert']]]],
  ['M11 Summe der Sätze wird nicht gegen den Betrag geprüft', K, [["if (pos.reduce((a, p) => a + p.brutto_cent, 0) !== restBrutto) return nein('summe_passt_nicht');", '']]],
  ['M12 Satzliste am Tag wird nicht geprüft', K, [["if (!liste || !listeRe || liste[0] !== 1900 || liste[1] !== 700 || listeRe[0] !== 1900 || listeRe[1] !== 700) return nein('satzliste_datum');", '']]],
  ['M13 Kleinunternehmer-Konto darf Sätze eintragen', K, [["if (!ku && status === 'ku') return nein('status_kleinunternehmer');", '']]],
  ['M14 Festschreibung der Zeiträume wird ignoriert', K, [['if ([...vorher, ...nachher, ...geschw].some((p) => festPerioden.includes(p))) return nein(\'zeitraum_festgeschrieben\'', 'if (false) return nein(\'zeitraum_festgeschrieben\'']]],
  ['M15 Idempotenz fehlt', K, [["k.anfrage_id === anfrageId && !g.code && g.quelle === 'v2' && !vorschau) return { code: 'bereits_geklaert' };", 'false) return { code: \'bereits_geklaert\' };']]],
  ['M16 Vorhandene Webhook-Einzelbelege zu den Zahlungen werden nicht gesucht', B, [['if (einzelbelege && !schonGeklaert) {', 'if (false) {']]],
  ['M17 Gelöschte oder stornierte Einzelbelege blockieren', B, [["d.typ !== 'rechnung_ausgehend' || d.deleted === true || d.storniert === true ||", "d.typ !== 'rechnung_ausgehend' ||"]]],
  ['M29 Zurückgezogener Sammelbeleg gilt weiter als wirksam (Webhook wird fälschlich markiert)', B, [['return !(await fs.get(PF.beleg(uid, stornoId)));', 'return true;']]],
  ['M30 Später eintreffender Webhook-Beleg wird nie als doppelt erkannt', B, [['if (await sammelbelegAktiv(fs, uid, sid)) return { sammelbeleg_id: sid, art };', 'if (false) return { sammelbeleg_id: sid, art };']]],
  ['M31 Zahlungsverweise werden bei der Klärung nicht gespeichert', K, [['...(zahlungsrefs ? { bericht_zahlungsrefs: zahlungsrefs } : {}), ...(zahlungsnetz', '...(zahlungsnetz']]],
  ['M32 Markierter Webhook-Beleg ist trotz wirksamem Sammelbeleg klärbar', K, [["if (doppeltAktiv && !doppeltNetz) return nein('einzelbeleg_doppelt');", '']]],
  ['M33 Rücknahme entfernt die Zahlungsverweise nicht', K, [["...(k.bericht_sammelbeleg === true ? ['bericht_zahlungsrefs', 'bericht_zahlungsnetz'] : []), ...w6Felder]", ', ...w6Felder]']]],
  ['M34 Gebührenbeleg nimmt jede Steuerart an', K, [["if (!GEBUEHR_STEUERART".replace('GEBUEHR_STEUERART','GEBUEHR_STEUERARTEN') + ".includes(angaben.gebuehr_steuerart)) return nein('steuerart_nicht_unterstuetzt');", '']]],
  ['M35 Gebührenbeleg im Kleinunternehmer-Konto klärbar', K, [["if (geb && status !== 'regel') return nein('status_nicht_regel');", '']]],
  ['M36 Wirkdatum des Gegenbelegs folgt nicht dem Leistungstag (Paar bricht bei freiem Datum)', A, [['wirkdatum: paarTag(os, tag), korrektur_grund', 'wirkdatum: tag, korrektur_grund']]],
  ['M37 Warntext § 14c für Berichtszahlungen fällt auf den Shop-Text zurück', K, [['const warn14 = istBerichtPraefix(id) ? KU_WARNUNG_BERICHT : KU_WARNUNG;', 'const warn14 = KU_WARNUNG;']]],
  ['M38 Steuerart darf auch an Einnahmebelegen angegeben werden', K, [["if (angaben.gebuehr_steuerart !== undefined && !geb) return nein('steuerart_nur_bei_gebuehr');", '']]],
  ['M40 Korrektur der App auf einem Gebührenbeleg wird übersehen (falscher Vorsteuerabzug)', B, [["for (const feld of ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id']) {\n      const treffer = await fs.runQuery(`users/${uid}`, verweisAbfrage", "for (const feld of art === 'gebuehr' ? [] : ['steuer.bezug.storniert_beleg_id', 'steuer.bezug.korrigiert_beleg_id']) {\n      const treffer = await fs.runQuery(`users/${uid}`, verweisAbfrage"]]],
  ['M41 Harte Grenze der Zahlungsverweise fehlt', B, [["if (refs.length > refsMax) return nein('bericht_zu_viele_zahlungen');", '']]],
  ['M42 Treffer nur über Tag und Betrag blockiert ohne Bestätigung nicht', B, [["else return nein('bericht_einzelbelege_moeglich', { anzahl: e.netz });", 'else netzBestaetigt = true;']]],
  ['M43 Zweite Referenz (Shopify-Bestellnummer) wird beim Abgleich ignoriert', B, [[' || refSet.has(d.plattform_ref_alt)', '']]],
  ['M44 Abfragefehler beim Webhook zählt die Zahlung normal', B, [['    return { fehler: true };\n  }\n}', '    return null;\n  }\n}']]],
  ['M45 Konfiguration wird nicht zwischengespeichert', B, [['if (z && Date.now() - z.zeit < KONFIG_MS) return z.wert;', '']]],
  ['M46 Gebühr mit deutscher Umsatzsteuer bei Anbieter im Ausland ohne Bestätigung', K, [["if (anbieterAusland && anbieterBestaetigt !== true) return nein('anbieter_ausland_bestaetigung_fehlt', { anbieter_land: anbieterLand });", '']]],
  ['M47 Markierter Beleg (Netz) ohne Bestätigung „anderer Verkauf“ klärbar', K, [["if (doppeltAktiv && doppeltNetz && !vorschau && doppeltAnderer !== true) return nein('doppelt_bestaetigung_fehlt');", '']]],
  ['M48 Beleg mit Marke „Prüfung nicht möglich“ bleibt gesperrt', K, [['&& !doppeltMarke && d.pruefung_doppelt_unmoeglich !== true))', '&& !doppeltMarke))']]],
  ['M49 Erstattungen werden gegen Sammelbelege geprüft', W, [["!belegData.erstattungInfo && KLAER_QUELLEN", "KLAER_QUELLEN"]]],
  ['M50 Shopify speichert die Bestellnummer nicht als zweite Referenz', W, [["belegData.plattformRefAlt = refBereinigen('shopify', payload.name || payload.order_number); }", "}"]]],
  ['M60 Doppelt-Prüfung läuft auch für Quellen, die nicht klärbar sind (Sackgasse, nur Löschen)', W, [['KLAER_QUELLEN.includes(belegData.quelle) && plattformRefGueltig', 'plattformRefGueltig']]],
  ['M61 Netz-Marke trägt den Text „dieselbe Zahlung“', W, [["dup.art === 'netz' ? DOPPELT_NETZ_HINWEIS : DOPPELT_HINWEIS", 'DOPPELT_HINWEIS']]],
  ['M62 Marke „Prüfung nicht möglich“ wird beim Klären nicht erneut geprüft (Treffer ignoriert)', K, [['if (nach) { marke = nach; doppelt = { aktiv: true }; }', '']]],
  ['M63 Abfragefehler bei der erneuten Prüfung wird übergangen', K, [["if (nach && nach.fehler) return fehlerAntwort(409, 'KLAERUNG_ABGELEHNT', cors, { grund: 'doppelt_pruefung_nicht_moeglich' });", '']]],
  ['M64 Netz-Prüfung beim Webhook auch für Fremdwährung', W, [['fremdFeld === null && !belegData.fremdInfo && !istFremdwaehrungsText(belegData.buchungstext) ?', 'true ?']]],
  ['M65 Offen-Hinweis „Prüfung nicht möglich“ bleibt nach der Klärung stehen', K, [[", 'Prüfung auf Doppelzählung nicht möglich'];", '];']]],
  ['M18 Zahlungen aus dem Ausland werden mit deutscher Steuer geklärt', K, [["if (einnahmeOk && bericht.land !== 'DE' && bericht.land !== '-') return nein('ausland');", '']]],
  ['M19 Unbekanntes Land ohne ausdrückliche Bestätigung', K, [["if (landUnbekannt && landBestaetigt !== true) return nein('land_bestaetigung_fehlt');", '']]],
  ['M20 Land-Bestätigung gilt immer', K, [['landBestaetigt: body.land_unbekannt_bestaetigt === true,', 'landBestaetigt: true,']]],
  ['M21 Jeder gesperrte Beleg darf geklärt werden', K, [["    if (!berichtOk) return nein('beleg_gesperrt', { gesperrt: true });\n  }\n  // Idempotenz", "  }\n  // Idempotenz"]]],
  ['M22 Weg des Steuerteils geht verloren (Kern erkennt das Paar nicht mehr)', K, [["g.quelle === 'v2' && istObjekt(d.steuer.herkunft) && nichtLeer(d.steuer.herkunft.weg) ? d.steuer.herkunft.weg : 'klaerungsdialog')", "'klaerungsdialog')"]]],
  ['M23 Rücknahme ohne Prüfung des Sammelbelegs (nach dem Rückzug erlaubt)', K, [["festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, bericht };", "festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, bericht: { ok: true, tag: l.dok.daten.bezahlt_am, plattform: 'stripe', land: 'DE', zahlungen: 1 } };"]]],
  ['M24 Klärung ohne Prüfung des Sammelbelegs (nach dem Rückzug erlaubt)', K, [["const bericht = await berichtSammelbelegPruefen({ fs, env, uid, id, daten: dok.daten, einzelbelege: true, einzelbelegeOk: body.einzelbelege_ok === true, vorschau }); // P5a", "const bericht = istBerichtPraefix(id) ? { ok: true, tag: dok.daten.bezahlt_am, plattform: 'stripe', land: 'DE', zahlungen: 1 } : null; // P5a"]]],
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
