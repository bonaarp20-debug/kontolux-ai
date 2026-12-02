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
  const w = RC.slice(RC.indexOf('2 oder 3'), RC.indexOf('Bleibt die Ware in Deutschland →'));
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
  assert.match(RC, /Bleibt die Ware in Deutschland → wie bei einem deutschen Kunden[^.]*empfaenger_ust_id und art weglassen/);
  assert.match(RC, /doch Dienstleistung → wie 1/);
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
