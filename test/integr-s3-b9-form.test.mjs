// Stufe 3, B9 (S9): Formprüfung des Endpunkts (regel/plattformbericht-form.js), Daten der Listen, Wertfilter, Währungstabelle. Alles erfunden.
// Wahrheit: docs/plattformbericht-vertrag.md Version 5, Abschnitte 2, 2a, 4, 7.1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { zeile, anfrage, UID } from './integr-s3-b9-helfer.mjs';
import { POSITIVLISTE } from '../regel/plattformbericht-positivliste-daten.js';
import { NEGATIVLISTE } from '../regel/plattformbericht-negativliste-daten.js';
import { anfrageFormPruefen, zeilenFormPruefen, ibanPruefzifferOk, wertfilter, waehrungsStellen, WAEHRUNG_STELLEN_TABELLE, ZEILEN_SCHLUESSEL } from '../regel/plattformbericht-form.js';

const vertrag = readFileSync(new URL('../docs/plattformbericht-vertrag.md', import.meta.url), 'utf8');
const bloecke = [...vertrag.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => m[1]).map((t) => { try { return JSON.parse(t); } catch { return null; } }).filter(Boolean);
const clone = (x) => JSON.parse(JSON.stringify(x));

test('Daten: Positivliste und Negativliste sind gleich den JSON-Blöcken des Vertrags (Tiefenvergleich, Version 5)', () => {
  const pos = bloecke.find((b) => b && b.zusatz_version !== undefined && b.profile);
  const neg = bloecke.find((b) => b && b.negativliste_version !== undefined);
  assert.ok(pos && neg, 'beide Blöcke gefunden');
  assert.deepEqual(clone(POSITIVLISTE), pos);
  assert.deepEqual(clone(NEGATIVLISTE), neg);
  assert.equal(POSITIVLISTE.zusatz_version, 1);
  assert.equal(NEGATIVLISTE.negativliste_version, 5);
  assert.equal(Object.keys(POSITIVLISTE.profile.stripe_payout_itemized.spalten).length, 29);
  assert.equal(Object.keys(POSITIVLISTE.profile.paypal_aktivitaet.spalten).length, 32);
});

test('IBAN-Prüfziffer mod 97: Vektoren aus dem Vertrag (Abschnitt 18)', () => {
  assert.equal(ibanPruefzifferOk('DE89370400440532013000'), true);
  assert.equal(ibanPruefzifferOk('GB82WEST12345698765432'), true);
  assert.equal(ibanPruefzifferOk('DE89 3704 0044 0532 0130 00'), true);
  assert.equal(ibanPruefzifferOk('DE00370400440532013000'), false);
  assert.equal(ibanPruefzifferOk(42), false);
  assert.equal(ibanPruefzifferOk('txn_1AbCdEf'), false);
});

test('Wertfilter: E-Mail, IBAN, Kartengruppen, Telefon, lange Ziffern; ISO-Datum und Dezimalbetrag bleiben; Kappung bei 2000 Zeichen', () => {
  const alle = ['regex_email', 'regex_iban', 'regex_kartengruppen', 'regex_telefon', 'regex_ziffern'];
  assert.deepEqual(wertfilter('Kurs fuer erika@example.com', alle), { text: 'Kurs fuer [entfernt]', treffer: 1, gekappt: false });
  assert.equal(wertfilter('IBAN DE89370400440532013000 Rest', alle).treffer >= 1, true);
  assert.equal(wertfilter('4111 1111 1111 1111', alle).text.includes('4111'), false);
  assert.equal(wertfilter('2026-10-14T09:12:44Z', alle).treffer, 0, 'ISO-Datum ist keine Telefonnummer');
  assert.equal(wertfilter('1234.56', alle).treffer, 0, 'Dezimalbetrag bleibt');
  assert.equal(wertfilter('x'.repeat(2500), alle).gekappt, true);
  assert.equal(wertfilter('x'.repeat(2500), alle).text.length, 2000);
  // Typ id: nur E-Mail und IBAN als ganzer Wert mit Prüfziffer; zufällige Plattform-IDs bleiben
  assert.equal(wertfilter('DE89370400440532013000', ['regex_email', 'regex_iban_ganz']).treffer, 1);
  assert.equal(wertfilter('DE00370400440532013000', ['regex_email', 'regex_iban_ganz']).treffer, 0);
  assert.equal(wertfilter('txn_3Pq9XyZ12345678901', ['regex_email', 'regex_iban_ganz']).treffer, 0);
});

test('Währungstabelle: 0, 3 und unsichere Stellen; gleiche Tabelle wie die App (wenn die App neben dem Worker liegt)', async () => {
  assert.deepEqual(waehrungsStellen('JPY'), { stellen: 0, pruefen: true });
  assert.deepEqual(waehrungsStellen('KWD'), { stellen: 3, pruefen: true });
  assert.deepEqual(waehrungsStellen('HUF'), { stellen: 2, pruefen: true });
  assert.deepEqual(waehrungsStellen('EUR'), { stellen: 2, pruefen: false });
  assert.equal(waehrungsStellen('eur'), null);
  assert.equal(waehrungsStellen('EURO'), null);
  assert.ok(WAEHRUNG_STELLEN_TABELLE.null.includes('JPY') && WAEHRUNG_STELLEN_TABELLE.drei.includes('KWD') && WAEHRUNG_STELLEN_TABELLE.unsicher.includes('TWD'));
  const appPfad = new URL('../../Kontolux/plattformbericht-betrag.js', import.meta.url);
  if (!existsSync(appPfad)) return; // saubere Kopie ohne App-Nachbar: der Paritätstest läuft im Arbeitsbaum
  const app = await import(appPfad.href);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of A) for (const b of A) for (const c of A) { const code = a + b + c; assert.deepEqual(waehrungsStellen(code), app.waehrungsStellen(code), code); }
});

test('Zeile: gültige Zeile geht durch, Ergebnis ist eine Kopie', () => {
  const z = zeile({ ref: 'txn_TEST_0001', brutto: 5950, gebuehr: -114, bezug_ref: 'pi_TEST_0001', land: { code: 'DE', quelle: 'karte' }, artikel: 'TEST Kurs Einsteiger', zusatz: { card_brand: 'visa' } });
  const r = zeilenFormPruefen([z], { profil_id: 'stripe_payout_itemized', zusatz_version: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.zeilen[0], z);
  assert.notEqual(r.zeilen[0], z);
  assert.equal(r.werte_nachgefiltert, 0);
});

test('Zeile: jedes unbekannte Feld ist SCHLUESSEL_UNBEKANNT, auch verschachtelt und das entfallene Feld extra', () => {
  const z0 = zeile({ ref: 'txn_TEST_0002', brutto: 1000 });
  const faelle = [
    [{ ...z0, extra: { a: '1' } }, 'extra'], [{ ...z0, kundenname: 'ERFUNDEN' }, 'kundenname'], [{ ...z0, land: { code: 'DE', quelle: 'karte', stadt: 'X' } }, 'land'],
    [{ ...z0, fremd: { waehrung: 'USD', betrag_cent: 100, kurs: '1.1' } }, 'fremd'],
  ];
  for (const [z, feld] of faelle) {
    const r = zeilenFormPruefen([z], { profil_id: 'stripe_payout_itemized', zusatz_version: 1 });
    assert.equal(r.ok, false, feld);
    assert.deepEqual([r.fehler.code, r.fehler.feld, r.fehler.zeile], ['SCHLUESSEL_UNBEKANNT', feld, 0]);
  }
});

test('Zusatz: Schlüssel gegen die Positivliste des Profils (nie nachfiltern), unbekannt = SCHLUESSEL_UNBEKANNT mit feld zusatz', () => {
  const z0 = zeile({ ref: 'txn_TEST_0003', brutto: 1000 });
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: { customer_email: 'e@example.com' } }], ctx).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: { customer_email: 'e@example.com' } }], ctx).fehler.feld, 'zusatz');
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: { 'sales tax': '1.00' } }], ctx).fehler.code, 'SCHLUESSEL_UNBEKANNT', 'PayPal-Spalte gehört nicht zum Stripe-Profil');
  // die vom Händler belegbaren Kennungen (BE-M3) stehen in keiner Liste
  for (const k of ['order_id', 'item id', 'payment tracking id', 'original invoice id']) {
    const pid = k === 'order_id' ? 'stripe_payout_itemized' : 'paypal_aktivitaet';
    assert.equal(zeilenFormPruefen([{ ...zeile({ ref: 'TXN_TEST_0003', brutto: 1000 }, pid === 'stripe_payout_itemized' ? 'stripe' : 'paypal'), zusatz: { [k]: 'Erika_Mustermann' } }], { profil_id: pid, zusatz_version: 1 }).fehler.code, 'SCHLUESSEL_UNBEKANNT', k);
  }
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: { card_brand: 'visa', payment_method_type: 'card' } }], ctx).ok, true);
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: 'x' }], ctx).fehler.code, 'FORM');
  assert.equal(zeilenFormPruefen([{ ...z0, zusatz: ['card_brand'] }], ctx).fehler.code, 'FORM');
});

test('Zusatz: Typverletzungen sind FORM (betrag, datum, id mit @, id als IBAN, wert zu lang oder gefiltert, text zu lang)', () => {
  const z0 = zeile({ ref: 'txn_TEST_0004', brutto: 1000 });
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  const fehlerMit = (zusatz) => zeilenFormPruefen([{ ...z0, zusatz }], ctx);
  assert.equal(fehlerMit({ exchange_rate: '1.0123456789' }).ok, true, 'betrag mit 10 Nachkommastellen (BE-N3)');
  assert.equal(fehlerMit({ exchange_rate: '1.01234567891' }).fehler.code, 'FORM', '11 Nachkommastellen');
  assert.equal(fehlerMit({ exchange_rate: '1,5' }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ exchange_rate: 'abc' }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ available_on: '2026-10-16 00:00:00' }).ok, true);
  assert.equal(fehlerMit({ available_on: '16.10.2026' }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ invoice_id: 'in_TEST_0001' }).ok, true);
  assert.equal(fehlerMit({ invoice_id: 'erika@example.com' }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ invoice_id: 'DE89370400440532013000' }).fehler.code, 'FORM', 'ganze IBAN mit Prüfziffer (BE-M2)');
  assert.equal(fehlerMit({ invoice_id: 'DE00370400440532013000' }).ok, true, 'ohne Prüfziffer bleibt es eine ID');
  assert.equal(fehlerMit({ card_brand: 'x'.repeat(41) }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ card_brand: 'visa@x' }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ card_brand: '0049 123 4567890' }).fehler.code, 'FORM', 'Telefonnummer im Typ wert');
  assert.equal(fehlerMit({ statement_descriptor: 'x'.repeat(81) }).fehler.code, 'FORM');
  assert.equal(fehlerMit({ card_brand: 42 }).fehler.code, 'FORM', 'Wert ist kein Text');
});

test('Zusatz: text mit Filtertreffer wird ersetzt und gezählt (werte_nachgefiltert), keine Werte im Zähler', () => {
  const z0 = zeile({ ref: 'txn_TEST_0005', brutto: 1000 });
  const r = zeilenFormPruefen([{ ...z0, zusatz: { statement_descriptor: 'Kurs von erika@example.com' }, artikel: 'Kurs fuer max@example.com', rechnung_nr: 'RE-1 an max@example.com' }], { profil_id: 'stripe_payout_itemized', zusatz_version: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.zeilen[0].zusatz.statement_descriptor, 'Kurs von [entfernt]');
  assert.equal(r.zeilen[0].artikel, 'Kurs fuer [entfernt]');
  assert.equal(Object.hasOwn(r.zeilen[0], 'rechnung_nr'), false, 'rechnung_nr mit E-Mail wird verworfen');
  assert.equal(r.werte_nachgefiltert, 3);
  assert.equal(typeof r.werte_nachgefiltert, 'number');
});

test('Zusatz: höchstens 40 Schlüssel, Schlüssel höchstens 60 Zeichen; artikel höchstens 80, rechnung_nr höchstens 40', () => {
  const z0 = zeile({ ref: 'txn_TEST_0006', brutto: 1000 });
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  const viele = {}; for (let i = 0; i < 41; i++) viele[`k${i}`] = '1';
  const r41 = zeilenFormPruefen([{ ...z0, zusatz: viele }], ctx);
  assert.deepEqual([r41.fehler.code, r41.fehler.feld], ['FORM', 'zusatz'], 'mehr als 40 Schlüssel');
  assert.deepEqual(zeilenFormPruefen([{ ...z0, zusatz: { ['k'.repeat(61)]: '1' } }], ctx).fehler.code, 'FORM', 'Schlüssel über 60 Zeichen');
  // PayPal-Profil: alle 32 Spalten der Liste sind zulässig (Werte je Typ)
  const pp = zeile({ ref: 'PAYPAL_TEST_0001', brutto: 1000 }, 'paypal');
  const alle = {}; const T = { betrag: '1.50', datum: '2026-10-14', id: 'ID_TEST_1', wert: 'wert', text: 'Text' };
  for (const [k, typ] of Object.entries(POSITIVLISTE.profile.paypal_aktivitaet.spalten)) alle[k] = T[typ];
  assert.equal(Object.keys(alle).length, 32);
  assert.equal(zeilenFormPruefen([{ ...pp, zusatz: alle }], { profil_id: 'paypal_aktivitaet', zusatz_version: 1 }).ok, true);
  assert.equal(zeilenFormPruefen([{ ...z0, artikel: 'a'.repeat(81) }], ctx).fehler.code, 'FORM');
  assert.equal(zeilenFormPruefen([{ ...z0, artikel: 'a'.repeat(80) }], ctx).ok, true);
  assert.equal(zeilenFormPruefen([{ ...z0, rechnung_nr: 'r'.repeat(41) }], ctx).fehler.code, 'FORM');
  assert.equal(zeilenFormPruefen([{ ...z0, rechnung_nr: 'r'.repeat(40) }], ctx).ok, true);
});

test('Zusatzversion: unbekannte Version ist FORM, bekannte Version 1 geht', () => {
  const body = anfrage('vorschau', [zeile({ ref: 'txn_TEST_0007', brutto: 1000 })]);
  assert.equal(anfrageFormPruefen({ ...body, zusatz_version: 2 }).fehler.feld, 'zusatz_version');
  assert.equal(anfrageFormPruefen({ ...body, zusatz_version: 0 }).fehler.code, 'FORM');
  assert.equal(anfrageFormPruefen({ ...body, zusatz_version: '1' }).fehler.code, 'FORM');
  const ohne = { ...body }; delete ohne.zusatz_version;
  assert.equal(anfrageFormPruefen(ohne).fehler.feld, 'zusatz_version', 'Pflichtfeld (Vertrag 7.2)');
  assert.equal(anfrageFormPruefen(body).ok, true);
});

test('Parser-Codes: nur die sieben zulässigen; jeder andere Code in pruefen ist FORM (feld pruefen)', () => {
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  for (const c of ['STATUS_FEHLT', 'STATUS_UNBEKANNT', 'WAEHRUNG_STELLEN', 'SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG']) assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0008', brutto: 1000, pruefen: c })], ctx).ok, true, c);
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0008', brutto: 1000, art: 'sonstiges', pruefen: 'ART_UNBEKANNT' })], ctx).ok, true);
  for (const c of ['SUMMENPROBE_ZEILE', 'ZEITZONE_UNBEKANNT', 'FREMDWAEHRUNG', 'GEBUEHR_MIT_STEUER', 'ZUSATZBETRAG', 'KORREKTUR_NICHT_GEFUNDEN', 'x', '', 5]) {
    const r = zeilenFormPruefen([zeile({ ref: 'txn_TEST_0008', brutto: 1000, pruefen: c })], ctx);
    assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld, r.fehler.zeile], [false, 'FORM', 'pruefen', 0], String(c));
  }
});

test('WAEHRUNG_STELLEN setzt die Formprüfung selbst (JPY, KWD, HUF, TWD), vor dem Plan; STATUS_* gehen vor, niedrigere Codes weichen', () => {
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  for (const w of ['JPY', 'KWD', 'HUF', 'TWD']) {
    const r = zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, waehrung: w })], ctx);
    assert.equal(r.zeilen[0].pruefen, 'WAEHRUNG_STELLEN', w);
  }
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, waehrung: 'JPY', pruefen: 'STATUS_UNBEKANNT' })], ctx).zeilen[0].pruefen, 'STATUS_UNBEKANNT');
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, waehrung: 'JPY', pruefen: 'STATUS_FEHLT' })], ctx).zeilen[0].pruefen, 'STATUS_FEHLT');
  for (const c of ['SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG']) assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, waehrung: 'JPY', pruefen: c })], ctx).zeilen[0].pruefen, 'WAEHRUNG_STELLEN', c);
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, art: 'sonstiges', waehrung: 'JPY', pruefen: 'ART_UNBEKANNT' })], ctx).zeilen[0].pruefen, 'WAEHRUNG_STELLEN', 'keine Regel ändert den Code');
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000, waehrung: 'USD' })], ctx).zeilen[0].pruefen, undefined, 'USD hat 2 Stellen');
  assert.equal(zeilenFormPruefen([zeile({ ref: 'txn_TEST_0009', brutto: 1000 })], ctx).zeilen[0].pruefen, undefined);
});

test('Zeilentypen: Beträge ganzzahlig, ref-Muster, Währung, art, Felder als falscher Typ sind FORM mit Feldname und Zeile', () => {
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  const z0 = zeile({ ref: 'txn_TEST_0010', brutto: 1000 });
  const kaputt = [['brutto_cent', 10.5], ['brutto_cent', '1000'], ['ref', 'txn TEST'], ['waehrung', 'eur'], ['art', 'erfunden'], ['art_roh', 5], ['zeit_utc', 'gestern'], ['tag', 20261014],
    ['z', 'xyz'], ['saldo_wirkung', 'kredit'], ['profil_version', 0], ['steuer_einbehalt_cent', 'x']];
  for (const [feld, wert] of kaputt) {
    const r = zeilenFormPruefen([{ ...z0, [feld]: wert }], ctx);
    assert.equal(r.ok, false, feld);
    assert.deepEqual([r.fehler.code, r.fehler.feld, r.fehler.zeile], ['FORM', feld, 0], feld);
  }
  const r2 = zeilenFormPruefen([z0, { ...z0, ref: 'txn_TEST_0011', art: 'erfunden' }], ctx);
  assert.equal(r2.fehler.zeile, 1, 'zweite Zeile');
  assert.equal(zeilenFormPruefen('x', ctx).ok, false);
  assert.equal(zeilenFormPruefen([null], ctx).fehler.code, 'FORM');
});

test('Keine Werte in Fehlern: kein Fehler enthält den Wert eines Feldes', () => {
  const z0 = zeile({ ref: 'txn_TEST_0012', brutto: 1000 });
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  for (const z of [{ ...z0, zusatz: { invoice_id: 'ERFUNDEN_Erika@example.com' } }, { ...z0, artikel: ['ERFUNDEN_Name'] }, { ...z0, ref: 'ERFUNDEN Erika Mustermann' }]) {
    const r = zeilenFormPruefen([z], ctx);
    assert.equal(r.ok, false);
    assert.equal(JSON.stringify(r.fehler).includes('ERFUNDEN'), false);
  }
  // auch ein unbekannter Schlüssel mit Sonderzeichen wird nicht roh zurückgegeben
  const r = zeilenFormPruefen([{ ...z0, 'Erika Mustermann <x@example.com>': 1 }], ctx);
  assert.equal(r.fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(JSON.stringify(r.fehler).includes('Erika'), false);
});

test('Anfrage: Positivliste je Aktion, rekursiv; unbekannte Felder SCHLUESSEL_UNBEKANNT, unbekannte Aktion AKTION_UNBEKANNT', () => {
  const z = zeile({ ref: 'txn_TEST_0013', brutto: 1000 });
  const v = anfrage('vorschau', [z]);
  assert.equal(anfrageFormPruefen(v).ok, true);
  assert.equal(anfrageFormPruefen({ ...v, extra: 1 }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(anfrageFormPruefen({ ...v, original: {} }).fehler.code, 'SCHLUESSEL_UNBEKANNT', 'original gehört nur zu buchen');
  assert.equal(anfrageFormPruefen({ ...v, spalten: { ...v.spalten, namen: ['a'] } }).fehler.code, 'SCHLUESSEL_UNBEKANNT', 'verschachtelt: spalten');
  assert.equal(anfrageFormPruefen({ ...v, summen_app: { 'verkauf|EUR': { n: 1, brutto_cent: 1000, gebuehr_cent: 0, netto_cent: 1000, extra: 1 } } }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(anfrageFormPruefen({ ...v, aktion: 'loeschen' }).fehler.code, 'AKTION_UNBEKANNT');
  assert.equal(anfrageFormPruefen({ ...v, aktion: undefined }).fehler.code, 'AKTION_UNBEKANNT');
  const b = anfrage('buchen', [z]);
  assert.equal(anfrageFormPruefen(b).ok, true);
  assert.equal(anfrageFormPruefen({ ...b, bestaetigungen: { gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: 'x', gebuehr_summe_cent: 1, meinung: 1 } } }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(anfrageFormPruefen({ ...b, original: { ...b.original, ort: 'x' } }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
});

test('Anfrage: Pflichtfelder, summen_app Pflicht (FORM feld summen_app), spalten-Summe, teil/teile, Zeilenzahl', () => {
  const z = zeile({ ref: 'txn_TEST_0014', brutto: 1000 });
  const v = anfrage('vorschau', [z]);
  const ohne = (k) => { const c = { ...v }; delete c[k]; return anfrageFormPruefen(c); };
  for (const k of ['plattform', 'profil_id', 'profil_version', 'datei_sha256', 'datei_groesse', 'tag', 'zeilen', 'summen_app', 'spalten', 'zusatz_version', 'anfrage_id']) assert.equal(ohne(k).ok, false, k);
  assert.equal(ohne('summen_app').fehler.feld, 'summen_app');
  for (const bad of [null, 'x', [], 5]) assert.equal(anfrageFormPruefen({ ...v, summen_app: bad }).fehler.feld, 'summen_app');
  assert.equal(anfrageFormPruefen({ ...v, spalten: { ...v.spalten, gesamt: 99 } }).fehler.feld, 'spalten', 'gesamt = rollen + zusatz + ignoriert');
  assert.equal(anfrageFormPruefen({ ...v, spalten: { ...v.spalten, kopf_sha256: 'zz' } }).fehler.feld, 'spalten');
  assert.equal(anfrageFormPruefen({ ...v, teil: 3, teile: 2 }).fehler.feld, 'teil');
  assert.equal(anfrageFormPruefen({ ...v, teile: 201 }).fehler.feld, 'teile');
  assert.equal(anfrageFormPruefen({ ...v, zeilen: Array.from({ length: 2001 }, () => z) }).fehler.feld, 'zeilen');
  assert.equal(anfrageFormPruefen({ ...v, plattform: 'etsy' }).fehler.feld, 'plattform');
  assert.equal(anfrageFormPruefen({ ...v, konto_ref: 'Ungültig!' }).fehler.feld, 'konto_ref');
  assert.equal(anfrageFormPruefen({ ...v, datei_sha256: 'abc' }).fehler.feld, 'datei_sha256');
  assert.equal(anfrageFormPruefen({ ...v, zeitzone_datei: 'pst' }).fehler.feld, 'zeitzone_datei');
  assert.equal(anfrageFormPruefen({ ...v, saldo_vor_cent: { EUR: 1.5 } }).fehler.feld, 'saldo_vor_cent');
  const r = anfrageFormPruefen({ ...v }); assert.equal(r.anfrage.konto_ref, 'standard');
  const o2 = { ...v }; delete o2.konto_ref; delete o2.teil; delete o2.teile; const r2 = anfrageFormPruefen(o2);
  assert.deepEqual([r2.anfrage.konto_ref, r2.anfrage.teil, r2.anfrage.teile], ['standard', 1, 1], 'Standardwerte');
});

test('Anfrage buchen: original, tage_erwartet, zeitraum, tage_ausnehmen, auszahlungen, bestaetigungen werden geprüft', () => {
  const z = zeile({ ref: 'txn_TEST_0015', brutto: 1000 });
  const b = anfrage('buchen', [z]);
  const mit = (c) => anfrageFormPruefen({ ...b, ...c });
  assert.equal(mit({ original: { ...b.original, modus: 'cloud' } }).fehler.feld, 'original');
  assert.equal(mit({ original: { ...b.original, original_sha256: 'x' } }).fehler.feld, 'original');
  assert.equal(mit({ tage_erwartet: [] }).fehler.feld, 'tage_erwartet');
  assert.equal(mit({ tage_erwartet: ['2026-10-15'] }).fehler.feld, 'tage_erwartet', 'enthält den Tag des Aufrufs');
  assert.equal(mit({ tage_erwartet: Array.from({ length: 401 }, (_, i) => `2025-01-${String((i % 28) + 1).padStart(2, '0')}`) }).fehler.feld, 'tage_erwartet');
  assert.equal(mit({ zeitraum: { von: '2026-10-20', bis: '2026-10-14' } }).fehler.feld, 'zeitraum');
  assert.equal(mit({ tage_ausnehmen: ['kein Datum'] }).fehler.feld, 'tage_ausnehmen');
  assert.equal(mit({ auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 3836, waehrung: 'EUR', extra: 1 }] }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(mit({ auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 38.5, waehrung: 'EUR' }] }).fehler.feld, 'auszahlungen');
  assert.equal(mit({ auszahlungen: Array.from({ length: 51 }, (_, i) => ({ auszahlung_ref: `po_TEST_${i}`, datum: '2026-10-16', betrag_cent: 1, waehrung: 'EUR' })) }).fehler.feld, 'auszahlungen');
  assert.equal(mit({ bestaetigungen: { gebuehr_steuerart: { wert: 'GEFAELLT_MIR', hinweis_version: 'x', gebuehr_summe_cent: 1 } } }).fehler.feld, 'bestaetigungen');
  assert.equal(mit({ bestaetigungen: { einnahme_fehlt: 'ja' } }).fehler.feld, 'bestaetigungen');
  assert.equal(mit({ bestaetigungen: { rueckbuchungen: Array.from({ length: 41 }, () => ({ z: 'a'.repeat(32), bestritten: null })) } }).fehler.feld, 'bestaetigungen');
  assert.equal(mit({ bestaetigungen: { rueckbuchungen: [{ z: 'a'.repeat(32), bestritten: 'ja' }] } }).fehler.feld, 'bestaetigungen');
  assert.equal(mit({ bestaetigungen: { einnahme_fehlt: true, erstattung_tag: true, rueckbuchungen: [{ z: 'a'.repeat(32), bestritten: null }], gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: '2026-11-1', gebuehr_summe_cent: 0 } } }).ok, true);
  const ohne = (k) => { const c = { ...b }; delete c[k]; return anfrageFormPruefen(c); };
  for (const k of ['original', 'tage_erwartet', 'zeitraum', 'zeilen_gesamt', 'app_version', 'kern_version']) assert.equal(ohne(k).ok, false, k);
});

test('Anfrage nachtrag, auszahlung_bank, monat_vollstaendig, zurueckziehen, einstellungen: Felder und Typen', () => {
  const k = { userId: UID, token: 'T', anfrage_id: 'TEST_form_0001', plattform: 'stripe', konto_ref: 'standard' };
  const imp = '5c1e0a9d7b3f48268e0d4a1c9b7f3e52'; const zz = '8d21f6a0c3b94e57d0a18f2b6c7e4953';
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'nachtrag', import_id: imp, tag: '2026-10-20', z: zz, bestritten: false }).ok, true);
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'nachtrag', import_id: imp, tag: '2026-10-20', z: zz, bestritten: null }).fehler.feld, 'bestritten', 'null ist hier nicht erlaubt');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'nachtrag', import_id: imp, tag: '2026-10-20', z: zz, bestritten: true, extra: 1 }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'zurueckziehen', import_id: imp, tag: '2026-10-14' }).ok, true);
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'zurueckziehen', import_id: 'xyz', tag: '2026-10-14' }).fehler.feld, 'import_id');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'auszahlung_bank', auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 3836, fingerabdruck: '7a3k9x2m4q' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true }).ok, true);
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'auszahlung_bank', auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 3836, fingerabdruck: 'DE89 3704' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true }).fehler.feld, 'bank', 'keine IBAN als Fingerabdruck');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'auszahlung_bank', auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 3836, fingerabdruck: 'abc' }, zugeordnet_durch: 'nutzer' }).fehler.feld, 'nutzer_bestaetigt');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'monat_vollstaendig', monat: '2026-10', vollstaendig: true, import_ids: [imp] }).ok, true);
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'monat_vollstaendig', monat: '2026-13', vollstaendig: true, import_ids: [imp] }).fehler.feld, 'monat');
  assert.equal(anfrageFormPruefen({ ...k, aktion: 'monat_vollstaendig', monat: '2026-10', vollstaendig: true, import_ids: Array.from({ length: 11 }, () => imp) }).fehler.feld, 'import_ids');
  const e = { userId: UID, token: 'T', anfrage_id: 'TEST_form_0002', aktion: 'einstellungen' };
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_mail: true, erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1' }).ok, true, 'Kontofeld ohne plattform');
  assert.equal(anfrageFormPruefen({ ...e, original_archiv: 'kontolux', hinweis_version: '2026-11-1' }).fehler.feld, 'plattform', 'Plattformfeld braucht plattform');
  assert.equal(anfrageFormPruefen({ ...e, plattform: 'stripe', original_archiv: 'kontolux', hinweis_version: '2026-11-1' }).ok, true);
  assert.equal(anfrageFormPruefen({ ...e }).fehler.code, 'FORM', 'mindestens ein Änderungsfeld');
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_mail: true }).fehler.feld, 'erinnerung_hinweis_version', 'bei true Pflicht');
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_mail: true, erinnerung_hinweis_version: 'frei-erfunden-v9' }).fehler.feld, 'erinnerung_hinweis_version', 'feste Liste');
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_mail: 'ja', erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1' }).fehler.feld, 'erinnerung_mail');
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_mail: true, erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1', erinnerung_mail_zustimmung_am: '2020-01-01T00:00:00Z' }).fehler.code, 'SCHLUESSEL_UNBEKANNT', 'kein Zeitfeld in der Positivliste');
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_hinweis_gesehen: true }).ok, true);
  assert.equal(anfrageFormPruefen({ ...e, erinnerung_hinweis_gesehen: false }).fehler.feld, 'erinnerung_hinweis_gesehen');
  assert.equal(anfrageFormPruefen({ ...e, plattform: 'stripe', regeln_setzen: Array.from({ length: 51 }, () => ({})) }).fehler.feld, 'regeln_setzen');
  assert.equal(anfrageFormPruefen({ ...e, plattform: 'stripe', regeln_loeschen: Array.from({ length: 51 }, () => 'a'.repeat(24)) }).fehler.feld, 'regeln_loeschen');
  assert.equal(anfrageFormPruefen({ ...e, plattform: 'stripe', konto_ref_liste: ['a', 'b', 'c', 'd', 'e', 'f'] }).fehler.feld, 'konto_ref_liste');
  assert.equal(ZEILEN_SCHLUESSEL.includes('extra'), false);
});

test('Testpflicht 4.6 Nr. 4: kein Kopf der Positivliste und keine Profilrolle trifft ein Verbotsmuster der Negativliste (Ausnahmen: ausser_immer, ausser je Muster, rollen_ausnahmen)', () => {
  const mm = NEGATIVLISTE.muster_auf_normierten_kopf;
  const immer = mm.ausser_immer.map((r) => new RegExp(r));
  const muster = mm.verbotene_muster.map((m) => ({ name: m.name, norm: m.regex ? new RegExp(m.regex) : null, kompakt: m.regex_kompakt ? new RegExp(m.regex_kompakt) : null, ausser: (m.ausser || []).map((r) => new RegExp(r)) }));
  const trifft = (kopf) => {
    const kompakt = kopf.replace(/[^a-z0-9]/g, '');
    if (immer.some((r) => r.test(kopf))) return null;
    for (const m of muster) if (((m.norm && m.norm.test(kopf)) || (m.kompakt && m.kompakt.test(kompakt))) && !m.ausser.some((r) => r.test(kopf))) return m.name;
    return null;
  };
  for (const [profil, p] of Object.entries(POSITIVLISTE.profile)) for (const kopf of Object.keys(p.spalten)) assert.equal(trifft(kopf), null, `${profil}: ${kopf}`);
  // das Prüfwerkzeug schlägt an, wenn es soll
  for (const kopf of ['customer_email', 'payer id', 'billing address', 'note', 'phone number']) assert.notEqual(trifft(kopf), null, kopf);
});

test('Testpflicht 4.6 Nr. 8b: 10.000 zufällige Plattform-IDs im Typ id werden nie verworfen; eine echte IBAN (ganzer Wert) schon', () => {
  const ctx = { profil_id: 'stripe_payout_itemized', zusatz_version: 1 };
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let saat = 12345; const zufall = () => { saat = (saat * 1103515245 + 12345) & 0x7fffffff; return saat; };
  let verworfen = 0;
  for (let i = 0; i < 10000; i++) {
    const laenge = 8 + (zufall() % 40);
    let id = ['txn_', 'in_', 'sub_', 'ch_', 'acct_', 'po_'][zufall() % 6];
    for (let k = 0; k < laenge; k++) id += alphabet[zufall() % alphabet.length];
    if (!zeilenFormPruefen([{ ...zeile({ ref: 'txn_TEST_RND', brutto: 100 }), zusatz: { invoice_id: id } }], ctx).ok) verworfen++;
  }
  assert.equal(verworfen, 0);
  assert.equal(zeilenFormPruefen([{ ...zeile({ ref: 'txn_TEST_RND', brutto: 100 }), zusatz: { invoice_id: 'GB82WEST12345698765432' } }], ctx).ok, false);
});
