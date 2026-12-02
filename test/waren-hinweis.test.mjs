// Waren-Hinweis (02.12.2026): Der Chat fragte bei jeder Firma im EU-Ausland nach Reverse Charge und dem Hinweis
// „Steuerschuldnerschaft des Leistungsempfängers“, ohne Ware und Dienstleistung zu unterscheiden. Für Waren (innergemeinschaftliche
// Lieferung) gelten andere Pflichtangaben (§ 14a Abs. 3, § 14 Abs. 4 Satz 1 Nr. 8 UStG, App-Repo docs/quellen), Kontolux rechnet den Fall
// nicht. Neu: erst Auswahl Dienstleistung/Ware/beides (nie aus der Beschreibung ableiten), bei Ware kein Befehl, sondern Ausweg;
// bei Dienstleistung wie bisher (j/n), der Befehl trägt art=dienstleistung (die App bricht ohne dieses Feld ab).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kiPromptTeile, detectRequiredModules, erkennungsText, kiNummernPruefen } from '../worker.js';

const T = kiPromptTeile();
const ALLES = T.bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools']);
const A = ALLES.indexOf('REVERSE CHARGE BEI EU-AUSLANDSKUNDEN');
const RC = ALLES.slice(A, ALLES.indexOf('Alles vorhanden → antworte SO', A));
const VORLAGE = ALLES.slice(ALLES.indexOf('RECHNUNG_ERSTELLEN:absender_name='), ALLES.indexOf('\n', ALLES.indexOf('RECHNUNG_ERSTELLEN:absender_name=')));

test('WH1 erst die Auswahl Dienstleistung/Ware/beides, nie aus der Beschreibung abgeleitet, und zwar vor der (j/n)-Frage', () => {
  assert.ok(A > 0);
  const frage = RC.indexOf('1) Dienstleistung 2) Ware');
  assert.ok(frage > 0, RC);
  assert.ok(RC.includes('3) beides'));
  assert.ok(frage < RC.indexOf('(j/n)'), 'Auswahl kommt vor der Reverse-Charge-Frage');
  assert.match(RC, /nie aus der (Leistungs)?[Bb]eschreibung/);
});

test('WH2 Ware oder beides: kein RECHNUNG_ERSTELLEN, ehrlicher Text mit Fundstellen und Ausweg', () => {
  const w = RC.slice(RC.indexOf('2 oder 3'), RC.indexOf('1 →'));
  assert.ok(w.length > 50, RC);
  assert.match(w, /keinen RECHNUNG_ERSTELLEN-Befehl/);
  assert.match(w, /§ 14a Abs\. 3/); assert.match(w, /§ 14 Abs\. 4 Satz 1 Nr\. 8/);
  assert.match(w, /Belegarchiv/); assert.match(w, /Kz 41/); assert.match(w, /Zusammenfassende Meldung/); assert.match(w, /19 % oder 7 %/);
  assert.doesNotMatch(w, /Steuerberater|korrekt|geprüft|du musst/i);
});

test('WH3 Dienstleistung: (j/n) wie bisher, Befehl mit empfaenger_ust_id UND art=dienstleistung', () => {
  assert.match(RC, /Nur nach 1, j und mit USt-IdNr\./);
  assert.match(RC, /art=dienstleistung/);
  assert.match(RC, /Bei Dienstleistungen an Unternehmer im EU-Ausland/);
  assert.match(VORLAGE, /,empfaenger_ust_id=\[[^\]]+\],art=\[[^\]]*dienstleistung[^\]]*\]$/, VORLAGE);
});

test('WH4 Antwort "2" auf die Auswahl lädt das Modul rechnungen (Frage enthält "Rechnung")', () => {
  const frage = RC.match(/"([^"]*1\) Dienstleistung 2\) Ware[^"]*)"/);
  assert.ok(frage, 'Auswahlfrage in Anführungszeichen');
  assert.match(frage[1], /Rechnung/);
  const verlauf = `Nutzer: Rechnung an Huber GmbH in Linz | Assistent: ${frage[1]}`;
  assert.ok(detectRequiredModules(erkennungsText('2', verlauf), null, false).includes('rechnungen'));
});

test('WH5 Nummernprüfung kennt art (Rechnungsnummer am Ende vor art bleibt sauber)', () => {
  const r = kiNummernPruefen('RECHNUNG_ERSTELLEN:empfaenger_name=Dupont,rechnungsnummer=RE-7,art=dienstleistung');
  assert.deepEqual(r.ungueltig, []);
  assert.match(r.text, /rechnungsnummer=RE-7,art=dienstleistung$/);
});
