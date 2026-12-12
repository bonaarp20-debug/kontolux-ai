// Gesamtcheck rest-1 (12.12.2026), GC-A09-01: Zahlen in KI-Befehlszeilen über den gemeinsamen Leser (regel/euro-parser.js, bytegleich mit der App).
// „1.500“ ist mehrdeutig (1.500 € oder 1,50 €) und wird abgelehnt statt still als 1,50 € gelesen; „1.234,56“ wird ganz gelesen (Wert bis zum nächsten „,schlüssel=“).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { pruefeBetragZeile as f, kiZahlWert } from '../worker.js';
import { zahlTextLesen } from '../regel/euro-parser.js';

const wurzel = new URL('..', import.meta.url);
const APP = new URL('../Kontolux/', wurzel);

test('regel/euro-parser.js ist bytegleich mit der App (wenn das App-Repo daneben liegt)', (t) => {
  const app = new URL('regel/euro-parser.js', APP);
  if (!existsSync(app)) { t.skip('App-Repo nicht daneben'); return; }
  assert.equal(readFileSync(app, 'utf8'), readFileSync(new URL('regel/euro-parser.js', wurzel), 'utf8'));
});

test('zahlTextLesen: deutsch, Dezimalpunkt, mehrdeutig', () => {
  assert.equal(zahlTextLesen('1.234,56'), 1234.56);
  assert.equal(zahlTextLesen('1500.50'), 1500.5);
  assert.equal(zahlTextLesen('1.500'), 1500, 'Eingabefelder: Tausenderpunkt');
  assert.equal(zahlTextLesen('1.500', { mehrdeutig: 'ablehnen' }), null, 'Befehlszeilen und Kurse: abgelehnt');
  assert.equal(zahlTextLesen('0.125'), null, 'drei Nachkommastellen bei Beträgen');
  assert.equal(zahlTextLesen('1,500'), null);
  assert.equal(kiZahlWert('1.500'), NaN);
  assert.equal(kiZahlWert('1.500,00'), 1500);
});

test('RECHNUNG_ERSTELLEN: betrag_netto=1.500 wird abgelehnt (vorher 1,50 €), 1.234,56 und 1500.00 gehen durch', () => {
  const R = (b) => `RECHNUNG_ERSTELLEN:empfaenger_name=Kunde,leistung=Beratung,leistungsdatum=1. Dezember 2026,betrag_netto=${b},rechnungsnummer=auto,format=pdf`;
  assert.ok(!f(R('1.500')).includes('RECHNUNG_ERSTELLEN:'), 'mehrdeutig');
  assert.match(f(R('1.500')), /nicht eindeutig/);
  assert.ok(f(R('1.234,56')).includes('RECHNUNG_ERSTELLEN:'));
  assert.ok(f(R('1500.00')).includes('RECHNUNG_ERSTELLEN:'));
  assert.ok(!f(R('0')).includes('RECHNUNG_ERSTELLEN:'));
});

test('DOKUMENT_SPEICHERN, AUSGABE_UPDATE, MAHNUNG_ERSTELLEN: mehrdeutiger Betrag wird abgelehnt', () => {
  assert.ok(!f('DOKUMENT_SPEICHERN:typ=rechnung_eingehend,name=R,betrag=1.190,absender=A,datum=2026-11-01,kategorie=Bürobedarf,mwst_satz=19').includes('DOKUMENT_SPEICHERN:'));
  assert.ok(f('DOKUMENT_SPEICHERN:typ=rechnung_eingehend,name=R,betrag=1190.00,absender=A,datum=2026-11-01,kategorie=Bürobedarf,mwst_satz=19').includes('DOKUMENT_SPEICHERN:'));
  assert.ok(!f('AUSGABE_UPDATE:datum=2026-11-01,betrag=2.500,beschreibung=x,kategorie=Bürobedarf').includes('AUSGABE_UPDATE:'));
  assert.ok(!f('MAHNUNG_ERSTELLEN:empfaenger_name=K,rechnungsnummer=RE-1,betrag=1.500,mahnstufe=1').includes('MAHNUNG_ERSTELLEN:'));
  assert.ok(f('MAHNUNG_ERSTELLEN:empfaenger_name=K,rechnungsnummer=RE-1,betrag=1500,mahnstufe=1').includes('MAHNUNG_ERSTELLEN:'));
});

test('ANGEBOT_ERSTELLEN: mehrdeutiger Einzelpreis wird abgelehnt', () => {
  assert.ok(!f('ANGEBOT_ERSTELLEN:kunde=K,positionen=Beratung:1:1.500,mwst_satz=19').includes('ANGEBOT_ERSTELLEN:'));
  assert.ok(f('ANGEBOT_ERSTELLEN:kunde=K,positionen=Beratung:1:1500,mwst_satz=19').includes('ANGEBOT_ERSTELLEN:'));
});

test('Gegenlesung rest-1 N2: Prompt nennt das Zahlenformat bei betrag, betrag_netto, stunden, stundensatz und Einzelpreis', () => {
  const q = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const Z = '[Zahl: Dezimalpunkt ohne Tausenderpunkt max. 2 Nachkommastellen]';
  for (const f of ['betrag_netto=', 'stunden=', 'stundensatz=']) assert.ok(q.includes(f + Z), f);
  assert.ok(!/(^|,|:)betrag=\[Zahl\]/m.test(q), 'kein betrag=[Zahl] ohne Format');
  assert.match(q, /Einzelpreis\/Menge nur Zahl ohne €, Dezimalpunkt nicht Komma, ohne Tausenderpunkt, max\. 2 Nachkommastellen/);
});
