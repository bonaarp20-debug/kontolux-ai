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
const TESTS = ['gold', 'regeln', 'pakete', 'korrektur', 'v4'].map((n) => join(wurzel, 'test', `integr-s3-plan-${n}.test.mjs`));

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
  ['M13 Dubletten bleiben als eigene Zeilen', 'zeilen.push(kleinste(g)); dubletten += g.length - 1;', 'zeilen.push(...g); dubletten += g.length - 1;'],
  ['M14 Zeile mit Status o wird erneut geplant', "if (s === 'g' || s === 'o') schonGebucht += 1;", "if (s === 'g') schonGebucht += 1;"],
  ['M15 Zeile mit Status p gilt als erledigt', "if (s === 'g' || s === 'o') schonGebucht += 1;", "if (s === 'g' || s === 'o' || s === 'p') schonGebucht += 1;"],
  ['M16 Budgetformel ohne Faktor 2', '8 + 2 * Math.ceil(Z / 30)', '8 + Math.ceil(Z / 30)'],
  ['M17 Tagesrand nach UTC statt Berlin', 'return Number.isFinite(ms) ? BERLIN_TAG.format(new Date(ms)) : null;', 'return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null;'],
  ['M18 Summenprobe ohne Wirkung', "if (!summenprobe.ok) fehler.push({ code: 'SUMME_ABWEICHUNG', feld: 'summen_app' });", ''],
  ['M19 Steuerart-Abweichung bleibt unbemerkt', "if (einst.gebuehr_steuerart !== bs.wert) feeGrund = 'GEBUEHR_STEUERART_ABWEICHT';", 'if (false) feeGrund = null;'],
  ['M20 Festgeschriebener Tag ohne Fehler', "if (fest && !ausgenommen) fehler.push({ code: 'FESTGESCHRIEBEN'", "if (false) fehler.push({ code: 'FESTGESCHRIEBEN'"],
  ['M21 Gebührenrückgabe wird immer gebucht', "if (betrag < 0) return pr('GEBUEHR_RUECKGABE');", ''],
  ['M22 Altbestand-Gebühr wird doppelt gebucht', "const gedeckt = plattform === 'stripe' && betrag > 0 && altbestand.has(z.ref);", 'const gedeckt = false;'],
  ['M23 Gebührensumme der Bestätigung wird nicht geprüft', 'if (bs.gebuehr_summe_cent !== erwartet.summe_cent)', 'if (false)'],
  ['M24 Auszahlungszeilen zählen in die Summe', "c.main === 'auszahlung' || z.art === 'auszahlung' || z.art === 'auszahlung_zurueck' ||", ''],
  ['M25 Wiedergutschrift mit Status p statt w', "return pr('WIEDERGUTSCHRIFT', 'w');", "return pr('WIEDERGUTSCHRIFT');"],
  ['M26 Streitgebühr nicht erkannt', 'const DISPUTE_MUSTER = /dispute|chargeback|streit|rueckbuch/;', 'const DISPUTE_MUSTER = /^$nomatch/;'],
  ['M27 Teilung nach Bytes fehlt', 'akt.bytes + b > paketBytesMax ||', 'false ||'],
  ['M28 Einnahme ohne Bestätigung wird gebucht', "if (c.main === 'einnahme' && !einnahmeOk) return 'BESTAETIGUNG_FEHLT';", ''],
  ['M29 Erstattung ohne Tagesbestätigung wird gebucht', "if (c.main === 'korrektur' && c.art === 'erstattung' && !erstattungOk) return 'BESTAETIGUNG_FEHLT';", ''],
  ['M30 Objekt-Ref fehlt: Zeile wird als offen gebucht', "if (korrekturArt && !z.objekt_ref) { zaehlDeckung.moeglicherweise_gedeckt += 1; return pr('OBJEKT_REF_FEHLT'); }", ''],
  ['M31 Beleg-ID hängt an der Antwort bestritten', "land: g.land, waehrung: 'EUR', zs: g.zs, generation: Number.isInteger(index.generation) ? index.generation : 0 });", "land: g.land, waehrung: 'EUR', zs: g.bericht_art === 'korrektur' ? [...g.zs, String(g.comps[0].c.bestritten)] : g.zs, generation: Number.isInteger(index.generation) ? index.generation : 0 });"],
  ['M32 Index ohne Paketposition', 'index_eintraege[g.o.z.slice(0, 16)] = `${g.c.paketPos}:${g.c.s}`;', 'index_eintraege[g.o.z.slice(0, 16)] = `0:${g.c.s}`;'],
  // Korrektur nach Gegenlesung AW (Baustein C)
  ['M33 Gebühr geht bei allen Steuerarten als netto_cent an den Kern', "...(steuerart === 'RC_13B_EU' ? { netto_cent: g.summe_cent, gegenpartei: { land: ANBIETER_LAND[e.profil_id] } } : { brutto_cent: g.summe_cent })", '...{ netto_cent: g.summe_cent }'],
  ['M34 Tagesindex fehlt ohne Folge', "if (!istObj(ix) || !istObj(ix.zeilen) || !ganz(ix.pakete_anzahl) || ix.pakete_anzahl < 0 || (ix.generation !== undefined && (!ganz(ix.generation) || ix.generation < 0))) return fe('kontext.index');", ''],
  ['M35 Festschreibung fehlt ohne Folge', "if (!istObj(ctx.festschreibung) || typeof ctx.festschreibung.festgeschrieben !== 'boolean') return fe('kontext.festschreibung');", ''],
  ['M36 Steuerstatus fehlt ohne Folge', "if (!['regel', 'ku', 'kleinunternehmer'].includes(ctx.steuerstatus)) return fe('kontext.steuerstatus');", ''],
  ['M37 Gebühr-Altbestand fehlt ohne Folge', "if (e.plattform === 'stripe' && !Array.isArray(ctx.gebuehr_altbestand)) return fe('kontext.gebuehr_altbestand');", ''],
  ['M38 summen_app fehlt ohne Folge', "if (!sammler && !istObj(e.summen_app)) return frueh([{ code: 'FORM', feld: 'summen_app' }]);", ''],
  ['M39 Rechnungsnummer mit Zähler ab 1 je Aufruf', 'rechnungsnr: `PB-${datumKurz}-${importIdWert.slice(0, 6)}-${g.beleg_id.slice(9, 21)}`,', 'rechnungsnr: `PB-${datumKurz}-${importIdWert.slice(0, 6)}-${tatsaechlich.indexOf(g) + 1}`,'],
  ['M40 Regel-Erstattungen zählen nicht für Grenze und K', 'const K = rohZeilen.filter((z) => { const a = artZaehlung(z);', 'const K = rohZeilen.filter((z) => { const a = z.art;'],
  ['M41 Regel-Gebühren zählen nicht für G', "const G = rohZeilen.filter((z) => artZaehlung(z) === 'gebuehr' ||", "const G = rohZeilen.filter((z) => z.art === 'gebuehr' ||"],
  ['M42 Saldenkette ohne Zusammenhangsprüfung', ' && wurzeln.size === 1;', ';'],
  ['M43 saldo_vor_cent wird ignoriert', 'if (ok && ganz(vor)) ok =', 'if (false) ok ='],
  ['M44 Anfang der Kette gilt als belegt', 'if (!ganz(vor)) for (const k of kanten) if (!starts.length || k.von === starts[0]) unbelegt.add(k.z);', ''],
  ['M45 saldo_vor_cent belegt den Anfang nicht', 'if (!ganz(vor)) for (const k of kanten)', 'for (const k of kanten)'],
  ['M46 Dublette ignoriert abweichendes pruefen', '&& (a.pruefen ?? null) === (b.pruefen ?? null) &&', '&&'],
  ['M47 widersprüchliches pruefen wird nicht abgelehnt', "if (z.pruefen === 'ART_UNBEKANNT' && z.art !== 'sonstiges') return fe('pruefen');", ''],
  ['M48 Verkauf ohne Saldowirkung wird gebucht (X02)', "    if (z.saldo_wirkung === 'memo' || nullZeile(z)) return pr('OHNE_SALDOWIRKUNG');\n", ''],
  ['M49 Regel ohne_wirkung ohne Dateiprobe (X15)', '&& probe.global && uebertragungOk ? null : \'REGEL_VORZEICHEN\'', "&& uebertragungOk ? null : 'REGEL_VORZEICHEN'"],
  ['M50 reversal gilt wieder als Streit', 'rueckbuch/; // ohne reversal', 'rueckbuch|reversal/; // ohne reversal'],
  // Nachzug auf Vertrag Version 4
  ['M51 PLAN_VERTRAG_VERSION bleibt 5', 'export const PLAN_VERTRAG_VERSION = 6;', 'export const PLAN_VERTRAG_VERSION = 5;'],
  ['M52 steuer_einbehalt_cent wird nicht gelesen', 'const steuerEinbehalt = (z) => z.steuer_einbehalt_cent !== undefined && z.steuer_einbehalt_cent !== 0;', 'const steuerEinbehalt = () => false;'],
  ['M53 steuer_einbehalt_cent nur positiv', 'z.steuer_einbehalt_cent !== undefined && z.steuer_einbehalt_cent !== 0;', 'z.steuer_einbehalt_cent !== undefined && z.steuer_einbehalt_cent > 0;'],
  ['M54 campaign fee fehlt in der Liste', "'campaign fee', ", ''],
  ['M55 credit transactional fee fehlt in der Liste', "'credit transactional fee', ", ''],
  ['M56 installment fee fehlt in der Liste', "'installment fee', ", ''],
  ['M57 sales tax fehlt in der Liste', "'sales tax', ", ''],
  ['M58 tip fehlt in der Liste', ", 'tip']", ']'],
  ['M59 Wert 0 gilt als ungleich 0', '&& NULL_TEXT.test(v));', '&& false);'],
  ['M60 unlesbarer Zusatzwert gilt als 0', 'return !(typeof v === \'string\' && BETRAG_TEXT.test(v) && NULL_TEXT.test(v));', 'return typeof v === \'string\' && BETRAG_TEXT.test(v) && !NULL_TEXT.test(v);'],
  ['M61 Liste gilt für alle Profile', 'ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL[profilId] || []', 'ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL.paypal_aktivitaet'],
  ['M62 ZUSATZBETRAG wird nie gesetzt', "if (zusatzBetrag(z, e.profil_id) && !(ent && ent.art === 'zusatz_geklaert')) return pr('ZUSATZBETRAG');", ''], // Anker seit P5b mit dem Zusatz für die Entscheidung zusatz_geklaert
  ['M63 ZUSATZBETRAG geht GEBUEHR_MIT_STEUER vor', "if (steuerEinbehalt(z)) return pr('GEBUEHR_MIT_STEUER');", "if (zusatzBetrag(z, e.profil_id)) return pr('ZUSATZBETRAG'); if (steuerEinbehalt(z)) return pr('GEBUEHR_MIT_STEUER');"],
  ['M64 Hinweis zählt Zeilen mit Index f', "(c.s !== 'p' && c.s !== 'w')", "(c.s !== 'p' && c.s !== 'w' && c.s !== 'f')"],
  ['M65 Hinweis zählt Rückgaben mit', 'if (betrag <= 0) continue;', 'if (betrag === 0) continue;'],
  ['M66 Hinweis ohne Währung im Schlüssel', 'const k = `${c.pruefen}|${c.z.waehrung}`;', 'const k = c.pruefen;'],
  ['M67 Hinweis sonstiges mit -netto', 'const betrag = gebuehrBetragCent(c.z, c.art);', 'const betrag = -c.z.netto_cent;'],
  ['M68 Hinweis auch am festgeschriebenen Tag', 'if (!fest) for (const c of cs) {', 'for (const c of cs) {'],
  ['M69 Hinweis ohne Prüfen-Code im Schlüssel', 'const k = `${c.pruefen}|${c.z.waehrung}`;', 'const k = c.z.waehrung;'],
  ['M70 Regelzeile ohne objekt_ref wird nicht erkannt', "z.objekt_ref ? null : 'OBJEKT_REF_FEHLT'", 'null'],
  ['M71 Parser-Code-Liste der Anfrage wird nicht geprüft', "if (z.pruefen !== undefined && z.pruefen !== null && !PARSER_CODES.includes(z.pruefen)) return fe('pruefen');", ''],
  ['M72 SUMMENPROBE_ZEILE in der Anfrage zulässig', "'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']", "'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT', 'SUMMENPROBE_ZEILE']"],
  ['M73 STATUS_FEHLT nicht zulässig', "['STATUS_FEHLT', 'STATUS_UNBEKANNT',", "['STATUS_UNBEKANNT',"],
  ['M74 STATUS_UNBEKANNT nicht zulässig', "'STATUS_UNBEKANNT', 'WAEHRUNG_STELLEN',", "'WAEHRUNG_STELLEN',"],
  ['M75 WAEHRUNG_STELLEN nicht zulässig', "'WAEHRUNG_STELLEN', 'SALDO_ABWEICHUNG', 'OBJEKT", "'SALDO_ABWEICHUNG', 'OBJEKT"],
  ['M76 SALDO_ABWEICHUNG nicht zulässig', "'SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE", "'OBJEKT_REF_FEHLT', 'ZEILE"],
  ['M77 OBJEKT_REF_FEHLT nicht zulässig', "'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']", "'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']"],
  ['M78 ZEILE_MEHRDEUTIG nicht zulässig', "'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']", "'ART_UNBEKANNT']"],
  ['M79 ART_UNBEKANNT nicht zulässig', "'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']", "'ZEILE_MEHRDEUTIG']"],
  ['M80 Dublette ignoriert saldo_wirkung', '&& (a.saldo_wirkung ?? null) === (b.saldo_wirkung ?? null);', ';'],
  ['M81 Dublette behält die erste statt der kleinsten Zeile', 'const t = g.map((z) => [z, utf8(z)]); return t.reduce((m, c) => (bytesKleiner(c[1], m[1]) ? c : m))[0];', 'return g[0];'],
  ['M82 Dublette vergleicht nach UTF-16 statt nach Bytes', '(bytesKleiner(c[1], m[1]) ? c : m)', '(kanonisch(c[0]) < kanonisch(m[0]) ? c : m)'],
  ['M83 Summenprobe über die Zeilen mit Dubletten', 'const summenRech = summenNachrechnen(zeilen);', 'const summenRech = summenNachrechnen(rohZeilen);'],
  ['M84 Dubletten werden falsch gezählt', 'dubletten += g.length - 1;', 'dubletten += 1;'],
  ['M85 RC_EINGANG_AUS fehlt', "else if (bs.wert === 'RC_13B_EU' && einst.rc_eingang !== true) feeGrund = 'RC_EINGANG_AUS';", 'else if (false) feeGrund = null;'],
  ['M86 rc_eingang gilt schon bei Wahrheitswert', "einst.rc_eingang !== true) feeGrund", "!einst.rc_eingang) feeGrund"],
  ['M87 RC_EINGANG_AUS nicht vor den KU-Sperren', "else if (bs.wert === 'RC_13B_EU' && einst.rc_eingang !== true)", "else if (!ku && bs.wert === 'RC_13B_EU' && einst.rc_eingang !== true)"],
  ['M88 RC_EINGANG_AUS nur für Kleinunternehmer', "else if (bs.wert === 'RC_13B_EU' && einst.rc_eingang", "else if (ku && bs.wert === 'RC_13B_EU' && einst.rc_eingang"],
  ['M89 RC_EINGANG_AUS bei allen Steuerarten', "else if (bs.wert === 'RC_13B_EU' && einst.rc_eingang !== true)", "else if (einst.rc_eingang !== true)"],
  ['M90 Anbieterland vertauscht', "{ stripe_payout_itemized: 'IE', paypal_aktivitaet: 'LU' }", "{ stripe_payout_itemized: 'LU', paypal_aktivitaet: 'IE' }"],
  ['M91 gegenpartei auch bei den anderen Steuerarten', ': { brutto_cent: g.summe_cent }) };', ': { brutto_cent: g.summe_cent, gegenpartei: { land: ANBIETER_LAND[e.profil_id] } }) };'],
  ['M92 Profil und Plattform müssen nicht passen', ' || PROFIL_PLATTFORM[e.profil_id] !== e.plattform) return fe(\'profil_id\');', ') return fe(\'profil_id\');'],
  ['M93 extra wird nicht abgelehnt', "if (Object.prototype.hasOwnProperty.call(z, 'extra')) return fe('extra');", ''],
  ['M94 steuer_einbehalt_cent wird nicht auf Form geprüft', "if (z.steuer_einbehalt_cent !== undefined && (!ganz(z.steuer_einbehalt_cent) || Math.abs(z.steuer_einbehalt_cent) > BETRAG_MAX)) return fe('steuer_einbehalt_cent');", ''],
  ['M95 steuer_einbehalt_cent ohne Obergrenze', ' || Math.abs(z.steuer_einbehalt_cent) > BETRAG_MAX)) return', ')) return'],
  ['M96 zusatz wird nicht auf Form geprüft', "if (z.zusatz !== undefined && !istObj(z.zusatz)) return fe('zusatz');", ''],
  ['M97 zusatz_version wird nicht geprüft', "if (e.zusatz_version !== undefined && (!ganz(e.zusatz_version) || e.zusatz_version < 1)) return fe('zusatz_version');", ''],
  ['M98 zusatz_version fehlt am Paket', '...(ganz(e.zusatz_version) ? { zusatz_version: e.zusatz_version } : {}), ', ''],
  ['M99 Storno-Rechnungsnummer mit PB-Präfix', 'return `PBS-${datum', 'return `PB-${datum'],
  ['M100 Storno-Rechnungsnummer mit falschem Ausschnitt', 'storno_beleg_id.slice(10, 22)', 'storno_beleg_id.slice(9, 21)'],
  ['M101 Storno-ID ohne Salz', "[uid, beleg_id, 'storno'].join('|')", "[uid, beleg_id].join('|')"],
  ['M102 REGEL_VORZEICHEN nicht vor OBJEKT_REF_FEHLT', "!(z.brutto_cent < 0) ? 'REGEL_VORZEICHEN' : z.objekt_ref ? null : 'OBJEKT_REF_FEHLT'", "z.objekt_ref ? (z.brutto_cent < 0 ? null : 'REGEL_VORZEICHEN') : 'OBJEKT_REF_FEHLT'"],
  ['M103 Hinweis meldet Gebühr 0 mit', 'if (betrag <= 0) continue;', ''],
];

for (const [name, anker, ersatz] of MUTANTEN) {
  test(`Mutante ${name} wird von den Tests getötet`, () => {
    const r = laufMit(name.split(' ')[0], mutiere(anker, ersatz));
    assert.notEqual(r.status, 0, `Mutante ${name} überlebt (Tests grün)`);
  });
}
