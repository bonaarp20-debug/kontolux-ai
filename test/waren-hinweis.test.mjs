// Waren-Hinweis (02.12.2026, Fixrunde nach Gegenlesung BU): Der Chat fragte bei jeder Firma im EU-Ausland nach Reverse Charge und dem Hinweis
// „Steuerschuldnerschaft des Leistungsempfängers“, ohne Ware und Dienstleistung zu unterscheiden. Für Waren (innergemeinschaftliche Lieferung,
// Ausfuhr) gelten andere Pflichtangaben (§ 14a Abs. 3, § 14 Abs. 4 Satz 1 Nr. 8 UStG, App-Repo docs/quellen), Kontolux rechnet die Fälle nicht.
// Neu: bei jeder Firma außerhalb Deutschlands (EU und Drittland, Entscheidung Jona „Safety first“) erst die feste Auswahl
// Dienstleistung/Ware/beides; bei Ware kein Befehl, sondern Ausweg mit den wörtlichen Auswahlen im Belegarchiv (M1); Folgewege (S4);
// art direkt hinter rechnungsnummer (S2: alte App-Tabs verwerfen den Schlüssel dort und verhalten sich wie bisher).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kiPromptTeile, detectRequiredModules, erkennungsText, kiNummernPruefen } from '../worker.js';

const T = kiPromptTeile();
const ALLES = T.bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools']);
const A = ALLES.indexOf('REVERSE CHARGE BEI EU-AUSLANDSKUNDEN');
const RC = ALLES.slice(A, ALLES.indexOf('Alles vorhanden → antworte SO', A));
const VORLAGE = ALLES.slice(ALLES.indexOf('RECHNUNG_ERSTELLEN:absender_name='), ALLES.indexOf('\n', ALLES.indexOf('RECHNUNG_ERSTELLEN:absender_name=')));
// Feste Frage: muss wörtlich zur Verlaufsprüfung der App passen (index.html rechnungWarenAbbruch: „1) Dienstleistung 2) Ware“)
const FRAGE = 'Was stellst du deinem Kunden im Ausland in Rechnung? 1) Dienstleistung 2) Ware (Lieferung von Gegenständen) 3) beides';

test('WH1 jede Firma außerhalb Deutschlands: erst die feste Auswahl, nie aus der Beschreibung abgeleitet, vor der (j/n)-Frage', () => {
  assert.ok(A > 0);
  const frage = RC.indexOf(`"${FRAGE}"`);
  assert.ok(frage > 0, RC);
  assert.ok(frage < RC.indexOf('(j/n)'), 'Auswahl kommt vor der Reverse-Charge-Frage');
  assert.match(RC, /nie aus der Beschreibung/);
  assert.match(RC, /Unternehmen mit Sitz außerhalb Deutschlands/);
  assert.match(RC, /wörtlich/);
});

test('WH2 Ware oder beides: kein RECHNUNG_ERSTELLEN, Fundstellen, Ausweg mit den wörtlichen Auswahlen (M1), EU und Ausfuhr', () => {
  const w = RC.slice(RC.indexOf('2 oder 3'), RC.indexOf('Ware bleibt in Deutschland →'));
  assert.ok(w.length > 50, RC);
  assert.match(w, /keinen RECHNUNG_ERSTELLEN-Befehl/);
  assert.match(w, /§ 14a Abs\. 3/); assert.match(w, /§ 14 Abs\. 4 Satz 1 Nr\. 8/);
  assert.match(w, /Belegarchiv/); assert.match(w, /„Sonderfall, den Kontolux nicht berechnet“/);
  assert.match(w, /„Warenlieferung in ein anderes EU-Land“/); assert.match(w, /„Warenlieferung in ein Land außerhalb der EU \(Ausfuhr\)“/);
  assert.match(w, /„0% \(steuerbefreit \/ Reverse Charge\)“/);
  assert.match(w, /Zeile 19, Kz 41/); assert.match(w, /Zeile 22, Kz 43/); assert.match(w, /Zusammenfassende Meldung/);
  assert.match(w, /Bleibt die Ware in Deutschland, sag es mir, dann erstelle ich die Rechnung mit 19 % oder 7 %/);
  assert.match(w, /Geht es doch um eine Dienstleistung, antworte mit 1\./, 'N1: sichtbarer Ausweg');
  assert.doesNotMatch(w, /Steuerberater|korrekt|geprüft|du musst/i);
});

test('WH3 S4 Folgewege: Ware bleibt in Deutschland, doch Dienstleistung, Dienstleistung ins Drittland', () => {
  assert.match(RC, /Ware bleibt in Deutschland, Ort nach Ausnahme in Deutschland, n, keine USt-IdNr\. oder kein Auslandsbezug → wie Inland, ohne empfaenger_ust_id und art/);
  assert.match(RC, /Doch Dienstleistung → wie 1/);
  // „1 und Kunde außerhalb der EU“: seit Zweig drittland-leistung kein Befehl (test/drittland-leistung.test.mjs)
});

test('WH4 Dienstleistung an EU-Firma: (j/n) wie bisher, § 14a Abs. 1 statt § 13b (H6), Befehl mit empfaenger_ust_id UND art=dienstleistung', () => {
  assert.match(RC, /Nur nach 1, j und mit USt-IdNr\./);
  assert.match(RC, /empfaenger_ust_id und art=dienstleistung mitschicken/);
  assert.match(RC, /Bei Dienstleistungen an Unternehmer im EU-Ausland kann die Steuer vom Kunden geschuldet werden \(§ 14a Abs\. 1 UStG\)/);
  assert.doesNotMatch(RC, /§ 13b UStG vom Kunden/);
});

test('WH5 S2: art steht in der Vorlage direkt hinter rechnungsnummer', () => {
  assert.match(VORLAGE, /,rechnungsnummer=\[Nummer\],art=\[[^\]]*dienstleistung[^\]]*\],steuernummer=/, VORLAGE);
  assert.ok(!/,art=/.test(VORLAGE.slice(VORLAGE.indexOf('empfaenger_ust_id='))), 'art nicht mehr am Ende');
});

test('WH6 Antwort "2" auf die Auswahl lädt das Modul rechnungen (Frage enthält "Rechnung")', () => {
  const verlauf = `Nutzer: Rechnung an Huber GmbH in Linz | Assistent: ${FRAGE}`;
  assert.ok(detectRequiredModules(erkennungsText('2', verlauf), null, false).includes('rechnungen'));
});

test('WH7 Nummernprüfung kennt art (Rechnungsnummer vor art bleibt sauber, art bleibt erhalten)', () => {
  const r = kiNummernPruefen('RECHNUNG_ERSTELLEN:empfaenger_name=Dupont,rechnungsnummer=RE-7,art=dienstleistung,betrag_netto=5');
  assert.deepEqual(r.ungueltig, []);
  assert.match(r.text, /rechnungsnummer=RE-7,art=dienstleistung,betrag_netto=5$/);
});

// S4 (Nachlesung BZ, Entscheidung Jona): Die App erkennt P1 (EU-Firma ohne USt-IdNr.) und die Auswahl-Antwort nur am Wortlaut dieses Systemtexts
// (index.html rechnungRcNein, rechnungArtAntwort). Kürzt eine spätere Prompt-Runde einen dieser Sätze, fällt die Prüfung still aus (wieder 19 %).
const JN = "Bei Dienstleistungen an Unternehmer im EU-Ausland kann die Steuer vom Kunden geschuldet werden (§ 14a Abs. 1 UStG); die Rechnung enthält dann keine deutsche Umsatzsteuer, aber beide USt-IdNr. und den Hinweis 'Steuerschuldnerschaft des Leistungsempfängers'. Ob das für diese Leistung gilt, entscheidest du. Soll ich die Rechnung so erstellen? Dann brauche ich die USt-IdNr. deines Kunden (z.B. ATU12345678). (j/n)";
test('WH8 S4: (j/n)-Frage wörtlich und genau einmal; passt zum Anker der App (falls der App-Checkout daneben liegt)', async () => {
  assert.equal(RC.split(`"${JN}"`).length, 2, 'die ganze (j/n)-Frage steht genau einmal wörtlich im Systemtext');
  const { existsSync, readFileSync } = await import('node:fs');
  const app = new URL('../../Kontolux/index.html', import.meta.url);
  if (!existsSync(app)) { console.log('# Hinweis: App-Checkout ../Kontolux fehlt, Ankervergleich übersprungen'); return; }
  const H = readFileSync(app, 'utf8');
  const f = H.slice(H.indexOf('function rechnungRcNein('), H.indexOf('function ustIdPraefix('));
  const m = f.match(/if \((\/Soll ich die Rechnung[^\n]*?\/)\.test\(x\.text\)\)/);
  assert.ok(m, 'Anker in rechnungRcNein gefunden');
  const anker = new Function(`return ${m[1]};`)();
  assert.ok(anker.test(JN) && anker.test(RC), 'App-Anker trifft die (j/n)-Frage des Systemtexts');
  const g = H.slice(H.indexOf('function rechnungArtAntwort('), H.indexOf('function rechnungWarenAbbruch('));
  const m2 = g.match(/if \((\/1\\\)[^\n]*?\/)\.test\(x\.text\) \|\| x\.text\.includes\('([^']+)'\)\)/);
  assert.ok(m2, 'Anker in rechnungArtAntwort gefunden');
  assert.ok(new Function(`return ${m2[1]};`)().test(RC) && RC.includes(m2[2]), 'Auswahlfrage und Waren-Text passen zum App-Anker');
});

test('WH9 H1/H2 (ohne Prompt-Verlängerung): Waren-Ausweg nennt „ausgehend“, Platzhalter art nennt die Auswahl', () => {
  assert.match(RC, /im Belegarchiv \(ausgehend\) wählst du/);
  assert.match(VORLAGE, /art=\[nur nach Auswahl 1: dienstleistung\]/);
});

// H6a (Gegenlesung CA): die drei Kontextzeilen für Auslandskunden (App, ohne IDs) sind eigene Abschnitte im Modulfilter
test('WH10 H6a: Auslands-Kontextzeilen werden wie ihre Inlandszeilen nach Modul gefiltert und nie mit einer anderen Zeile mitentfernt', async () => {
  const { filterProfilForModules } = await import('../worker.js');
  const ZI = 'Offene (nicht abgerechnete) Zeiteinträge pro Kunde: Inland GmbH: 2h offen, 160€ (IDs: z3)';
  const ZA = 'Offene Zeiteinträge an Kunden mit USt-IdNr. aus dem Ausland (nicht per Chat abrechenbar, nur als neue Rechnung mit Leistung und Betrag): Muster AG: 2h offen, 200€';
  const RA = 'Offene Reisekosten an Kunden mit USt-IdNr. aus dem Ausland (nicht per Chat abrechenbar, nur als neue Rechnung mit Leistung und Betrag): Muster AG: 30€ noch nicht weiterberechnet';
  const AA = 'Akzeptierte Angebote an Kunden mit USt-IdNr. aus dem Ausland (nicht per Chat abrechenbar, nur als neue Rechnung mit Leistung und Betrag): Muster AG über 1000€ (Nr. AN-1)';
  const AI = 'Akzeptierte, noch nicht zu Rechnung konvertierte Angebote: Inland GmbH über 700€ (ID: a3, Nr. AN-3)';
  const p = [AI, AA, ZI, ZA, RA, 'Jahresprognose x'].join('. ');
  const nurRechnung = filterProfilForModules(p, ['rechnungen']);
  assert.ok(nurRechnung.includes(AA) && nurRechnung.includes(AI), nurRechnung);
  assert.ok(!nurRechnung.includes('Muster AG: 2h') && !nurRechnung.includes('noch nicht weiterberechnet'), nurRechnung);
  const nurTools = filterProfilForModules(p, ['tools']);
  assert.ok(nurTools.includes(ZA) && nurTools.includes(RA) && nurTools.includes(ZI), nurTools);
  assert.ok(!nurTools.includes('AN-1') && !nurTools.includes('AN-3'), nurTools);
  const nurZi = filterProfilForModules([ZI, AA].join('. '), ['tools']);
  assert.ok(nurZi.includes(ZI) && !nurZi.includes('AN-1'), 'Angebotszeile hing nicht mehr an der Zeitenzeile: ' + nurZi);
  for (const [zeile, mod] of [[ZA, 'tools'], [RA, 'tools']]) {
    const r = filterProfilForModules([AA, zeile].join('. '), [mod]);
    assert.ok(r.includes(zeile) && !r.includes('AN-1'), 'eigener Abschnitt, nicht mit dem Angebot entfernt: ' + r);
  }
  const r2 = filterProfilForModules([ZA, AA].join('. '), ['rechnungen']);
  assert.ok(r2.includes(AA) && !r2.includes('Muster AG: 2h'), r2);
});
