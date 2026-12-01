// Projekt Integrationen, Phase 1, Pakete 2 und 3: Mischsteuersätze, Variante B (ein Beleg, Positionen je Satz, Sätze laut Shopify).
// Reine Entscheidung (regel/mischsatz-b.js) und Ende-zu-Ende über den echten Router (In-Memory-Firestore, Kern-Modus 'an').
// Entscheidungen: docs/integrationen-analyse/BN3-entscheidungen-variante-b.md. Rückfall auf Variante A: test/mischsatz-b-rueckfall.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as WK from '../worker.js';
import * as MB from '../regel/mischsatz-b.js';
import { plattformAuswerten } from '../regel/plattform.js';
import { steuerGueltig } from '../regel/drift.js';
import { korrekturBauen } from '../regel/erstattung-korrektur.js';
import { datevMischsatzGruppen } from '../regel/datev-mischsatz.js';
import {
  einrichten, sendeShopify, bestellungB, versandZeile, zeile, ersterBeleg, dekodiert, belege, S, config, featureSetzen, docs, USER, Steuerkern, PROFIL, FREIGABE_VERSION, kodiereFelder, shopifySigniert, post,
} from './mischsatz-b-helfer.mjs';

const daten = (payload, tag = '2026-10-26') => plattformAuswerten('shopify', payload, { ref: 'shopify:1', waehrung: payload.currency || 'EUR', leistungDatum: tag, leistungHerkunft: 'bestelldatum' }).daten;
const entscheide = (payload, tag) => MB.mischsatzBEntscheiden({ payload, daten: daten(payload, tag) });
const mitVersand = (preis, steuer, rate, gesamt, extra = {}) => bestellungB({ shipping_lines: [versandZeile(preis, steuer, rate)], total_price: gesamt, ...extra });

// ── Konstanten und Hilfsfunktionen ────────────────────────────────────────────────────────────────────────────
test('Freigabe: Fassung des Hinweises im Worker gleich der der Tests; Hinweistexte kurz, laienverständlich, ohne verbotene Wörter, mit Datum', () => {
  assert.equal(MB.MISCHSATZ_B_FREIGABE_VERSION, FREIGABE_VERSION);
  for (const t of [MB.MISCHSATZ_B_HINWEIS, MB.KU_STEUER_HINWEIS, MB.KU_FIRMA_HINWEIS]) {
    assert.ok(t.length > 20 && t.length < 460, t);
    for (const re of [/\bbeta\b/i, /steuerberat/i, /ersetzt/i, /garant/i, /rechtssicher/i, /\bgeprüft\b/i, /\bkorrekt/i, /\bdu musst\b/i, /\bsie müssen\b/i, /\bberater\b/i, /kontierung/i]) assert.ok(!re.test(t), `${re} in ${t}`);
    assert.match(t, /30\.11\.2026/, 'Hinweistexte tragen ein Datum (die Rechtslage ändert sich)');
  }
  assert.match(MB.MISCHSATZ_B_HINWEIS, /Sätze laut Shopify/);
  // M2: kein Rat, der in eine Sackgasse führt ("bitte dort ändern und den Beleg anpassen"): Änderung in Shopify gilt nur für künftige Bestellungen, für diese gilt die ausgewiesene Steuer, Erstattungen
  assert.ok(!/den Beleg anpassen/.test(MB.MISCHSATZ_B_HINWEIS));
  assert.match(MB.MISCHSATZ_B_HINWEIS, /künftige Bestellungen/);
  assert.match(MB.MISCHSATZ_B_HINWEIS, /von Shopify ausgewiesene Steuer/);
  assert.match(MB.MISCHSATZ_B_HINWEIS, /Erstattungen zu dieser Bestellung bleibt die Umsatzsteuer vorerst voll stehen/);
  // S6: der Firmen-Hinweis verspricht keine Klärung, die es nicht gibt
  assert.ok(!/geklärt hast/.test(MB.KU_FIRMA_HINWEIS));
  assert.match(MB.KU_FIRMA_HINWEIS, /noch nicht möglich/);
  assert.match(MB.KU_STEUER_HINWEIS, /Steuer in Shopify ausschalten|Steuer im Shop ausschalten/);
  assert.ok(!MB.MISCHSATZ_B_HINWEIS.startsWith(WK.SATZ_OFFEN_PRAEFIX));
});

test('Satzliste datumsabhängig: 2021 und später 19/7, zweite Jahreshälfte 2020 16/5, davor 19/7, vor 2007 keine Liste', () => {
  assert.deepEqual(MB.saetzeAm('2026-10-26'), [1900, 700]);
  assert.deepEqual(MB.saetzeAm('2021-01-01'), [1900, 700]);
  assert.deepEqual(MB.saetzeAm('2020-12-31'), [1600, 500]);
  assert.deepEqual(MB.saetzeAm('2020-07-01'), [1600, 500]);
  assert.deepEqual(MB.saetzeAm('2020-06-30'), [1900, 700]);
  assert.deepEqual(MB.saetzeAm('2007-01-01'), [1900, 700]);
  assert.equal(MB.saetzeAm('2006-12-31'), null);
  assert.equal(MB.saetzeAm('kaputt'), null);
});

test('Freigabe der Integration gilt nur mit Zeitpunkt und der aktuellen Fassung des Hinweises', () => {
  assert.equal(MB.freigabeGueltig('2026-11-30T10:00:00.000Z', FREIGABE_VERSION), true);
  assert.equal(MB.freigabeGueltig('2026-11-30T10:00:00.000Z', '2020-01-01-1'), false);
  assert.equal(MB.freigabeGueltig('2026-11-30T10:00:00.000Z', undefined), false);
  assert.equal(MB.freigabeGueltig(undefined, FREIGABE_VERSION), false);
  assert.equal(MB.freigabeGueltig('', FREIGABE_VERSION), false);
  assert.equal(MB.freigabeGueltig('kein Datum', FREIGABE_VERSION), false);
  assert.equal(MB.freigabeGueltig(true, FREIGABE_VERSION), false);
});

// ── Reine Entscheidung ────────────────────────────────────────────────────────────────────────────────────────
test('Entscheidung: Buch 7 % plus T-Shirt 19 % ohne Versand: Positionen je Satz aus Shopify (netto, Steuer), Bestelltag, Summe gleich total_price', () => {
  const r = entscheide(bestellungB());
  assert.equal(r.b, true, JSON.stringify(r));
  assert.deepEqual(r.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.equal(r.tag, '2026-10-26');
  assert.equal(r.netto_cent, 3000);
  assert.equal(r.brutto_cent, 3450);
});

test('Entscheidung: kostenloser Versand (Zeile mit 0,00) stört nicht; bezahlter Versand mit 19 % bei 7-%-Ware: offen (BN3 E4)', () => {
  assert.equal(entscheide(bestellungB({ shipping_lines: [versandZeile('0.00', '0.00', 0.19)] })).b, true, 'Versand 0,00');
  assert.equal(entscheide(bestellungB({ shipping_lines: [versandZeile('0.00', null, 0)] })).b, true, 'Versand 0,00 ohne Steuerzeile');
  const r = entscheide(mitVersand('5.95', '0.95', 0.19, '40.45'));
  assert.deepEqual([r.b, r.grund], [false, 'versand_satz']);
});

test('M1 Entscheidung: bezahlter Versand mit nur EINEM Satz in einer Mischbestellung bleibt offen, auch mit nur 7 % (der 19-%-Anteil des Versands fehlte sonst)', () => {
  const r = entscheide(mitVersand('5.35', '0.35', 0.07, '39.85'));
  assert.deepEqual([r.b, r.grund], [false, 'versand_satz']);
  // Probe des Gegenlesers: Versand 15,00 netto mit 1,05 Steuer (7 %) neben 19-%- und 7-%-Ware
  const p = bestellungB({ shipping_lines: [versandZeile('16.05', '1.05', 0.07)], total_price: '50.55' });
  const r2 = entscheide(p);
  assert.deepEqual([r2.b, r2.grund], [false, 'versand_satz']);
});

test('Entscheidung: Versand mit zwei Steuerzeilen (7 und 19): offen (die gespeicherte Position addiert die Sätze einer Zeile, Aufteilung braucht eine echte Nutzlast)', () => {
  const p = bestellungB({ shipping_lines: [{ title: 'DHL', price: '5.95', discount_allocations: [], tax_lines: [{ price: '0.57', rate: 0.19 }, { price: '0.13', rate: 0.07 }] }], total_price: '40.45' });
  const r = entscheide(p);
  assert.deepEqual([r.b, r.grund], [false, 'saetze']);
});

test('Entscheidung: Rabatt auf die 7-%-Position wird auf den Satz verteilt (Buch 10,70 minus 1,07)', () => {
  const p = bestellungB({
    total_price: '33.43', total_tax: '4.43',
    line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.63', 0.07, { discount_allocations: [{ amount: '1.07', discount_application_index: 0 }] }), zeile(2, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)],
    tax_lines: [{ price: '3.80', rate: 0.19 }, { price: '0.63', rate: 0.07 }],
  });
  const r = entscheide(p);
  assert.equal(r.b, true, JSON.stringify(r));
  assert.deepEqual(r.positionen.map((x) => [x.satz_bp, x.netto_cent, x.ust_cent]), [[1900, 2000, 380], [700, 900, 63]]);
  assert.equal(r.brutto_cent, 3343);
});

test('Entscheidung: Preise ohne Steuer (taxes_included false): Brutto = Preis plus Steuer', () => {
  const p = bestellungB({
    taxes_included: false, total_price: '34.50',
    line_items: [zeile(1, 'BUCH', 'Buch', '10.00', '0.70', 0.07), zeile(2, 'SHIRT', 'T-Shirt', '20.00', '3.80', 0.19)],
  });
  const r = entscheide(p);
  assert.equal(r.b, true, JSON.stringify(r));
  assert.deepEqual(r.positionen.map((x) => [x.satz_bp, x.netto_cent, x.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
});

test('Entscheidung: mehrere Zeilen mit Rundung (Steuer je Zeile 0,32, aus der Gruppe 0,95): innerhalb der Rundungstoleranz übernommen; bei 0,15 Abweichung offen', () => {
  const drei = (steuerJeZeile) => bestellungB({
    total_price: '16.67', total_tax: '1.65',
    line_items: [zeile(1, 'B', 'Buch', '10.70', '0.70', 0.07), zeile(2, 'A', 'A', '1.99', steuerJeZeile, 0.19), zeile(3, 'B2', 'B', '1.99', steuerJeZeile, 0.19), zeile(4, 'C', 'C', '1.99', steuerJeZeile, 0.19)],
  });
  // 3 mal 1,99 = 5,97 brutto, Kern: 5,97 * 19/119 = 0,95; Shopify je Zeile 0,32 = 0,96 -> 1 Cent
  const ok = entscheide(drei('0.32'));
  assert.equal(ok.b, true, JSON.stringify(ok));
  const schlecht = entscheide(drei('0.50'));
  assert.deepEqual([schlecht.b, schlecht.grund], [false, 'rundung']);
});

const ABLEHNUNGEN = [
  ['Kein Datensatz der Plattform', (p) => MB.mischsatzBEntscheiden({ payload: p, daten: null }), 'keine_daten'],
  ['Auslandskunde (FR)', (p) => entscheide({ ...p, shipping_address: { country_code: 'FR' }, billing_address: { country_code: 'FR' } }), 'nicht_inland'],
  ['Land fehlt', (p) => entscheide({ ...p, shipping_address: undefined, billing_address: undefined }), 'nicht_inland'],
  ['Shop in Fremdwährung', (p) => entscheide({ ...p, currency: 'USD' }), 'fremdwaehrung'],
  ['Kunde zahlt in Fremdwährung (presentment_currency)', (p) => entscheide({ ...p, presentment_currency: 'USD' }), 'fremdwaehrung'],
  ['channel_liable an einer Steuerzeile', (p) => entscheide({ ...p, line_items: [{ ...p.line_items[0], tax_lines: [{ title: 'MwSt', price: '0.70', rate: 0.07, channel_liable: true }] }, p.line_items[1]] }), 'channel_liable'],
  ['Summe weicht um 1 Cent von total_price ab (die Probe beim Speichern toleriert das, B nicht)', (p) => entscheide({ ...p, total_price: '34.51' }), 'summe'],
  ['Summe weicht stark ab', (p) => entscheide({ ...p, total_price: '40.00' }), 'summe'],
  ['Position ohne Steuerzeile (0 %)', (p) => entscheide({ ...p, total_price: '39.50', line_items: [...p.line_items, { id: 3, sku: 'X', title: 'Gutschein', price: '5.00', quantity: 1, tax_lines: [] }] }), 'null_prozent'],
  ['Satz 16 % (nicht 19/7)', (p) => entscheide({ ...p, line_items: [{ ...p.line_items[0], tax_lines: [{ price: '0.70', rate: 0.16 }] }, p.line_items[1]] }), 'saetze'],
  ['nur ein Satz in der Bestellung', (p) => entscheide({ ...p, total_price: '47.60', line_items: [p.line_items[1], { ...p.line_items[1], id: 9, sku: 'SHIRT2' }] }), 'keine_mischung'],
  ['Zahlart manuell (Rechnung, Nachnahme, Überweisung)', (p) => entscheide({ ...p, payment_gateway_names: ['manual'] }), 'zahlart'],
  ['Zahlart unbekannt (Klarna)', (p) => entscheide({ ...p, payment_gateway_names: ['klarna'] }), 'zahlart'],
  ['Zahlart fehlt', (p) => entscheide({ ...p, payment_gateway_names: undefined }), 'zahlart'],
  ['Zahlart Shopify Payments plus Rechnung', (p) => entscheide({ ...p, payment_gateway_names: ['shopify_payments', 'Rechnung'] }), 'zahlart'],
  ['Abo (selling_plan_allocation)', (p) => entscheide({ ...p, line_items: [{ ...p.line_items[0], selling_plan_allocation: { selling_plan: { id: 1 } } }, p.line_items[1]] }), 'abo'],
  ['Abo (selling_plan_id an der Position, REST seit API 2026-10)', (p) => entscheide({ ...p, line_items: [{ ...p.line_items[0], selling_plan_id: 123 }, p.line_items[1]] }), 'abo'],
  ['Abo (source_name)', (p) => entscheide({ ...p, source_name: 'subscription_contract' }), 'abo'],
  ['steuerbefreiter Kunde (tax_exempt)', (p) => entscheide({ ...p, customer: { tax_exempt: true } }), 'befreit'],
  ['Steuerbefreiung am Kunden (tax_exemptions)', (p) => entscheide({ ...p, customer: { tax_exemptions: ['EU_REVERSE_CHARGE_EXEMPTION_RULE'] } }), 'befreit'],
  ['Paket zum Festpreis (components)', (p) => entscheide({ ...p, line_items: [{ ...p.line_items[0], components: [{ id: 1 }] }, p.line_items[1]] }), 'paket'],
  ['gleiche SKU mit zwei Sätzen in einer Bestellung', (p) => entscheide({ ...p, line_items: [p.line_items[0], { ...p.line_items[1], sku: 'BUCH' }] }), 'sku'],
  ['Bestelltag in der zweiten Hälfte 2020 (Sätze 16/5, Kern kennt sie nicht)', (p) => entscheide(p, '2020-09-01'), 'satzliste_datum'],
  ['Bestelltag vor 2007', (p) => entscheide(p, '2006-05-01'), 'satzliste_datum'],
  ['Preise inklusive/exklusive Steuer unklar (taxes_included fehlt)', (p) => entscheide({ ...p, taxes_included: undefined }), 'inklusive_unklar'],
];
for (const [name, fn, grund] of ABLEHNUNGEN) {
  test(`Entscheidung offen (Variante A): ${name}`, () => {
    const r = fn(bestellungB());
    assert.deepEqual([r.b, r.grund], [false, grund], JSON.stringify(r));
    assert.equal(r.positionen, undefined, 'im Zweifel keine Positionen');
  });
}

test('S3 Rundungstoleranz je Satzgruppe: 7-%-Zeile mit Steuer 0,66 statt 0,70 neben sieben 19-%-Zeilen ist offen (je Bestellung gerechnet wäre es durchgegangen)', () => {
  const sieben = (steuer7) => bestellungB({
    total_price: '17.70', total_tax: '1.82',
    line_items: [zeile(1, 'B', 'Buch', '10.70', steuer7, 0.07), ...[2, 3, 4, 5, 6, 7, 8].map((i) => zeile(i, 'A' + i, 'A', '1.00', '0.16', 0.19))],
  });
  const ok = entscheide(sieben('0.70'));
  assert.equal(ok.b, true, JSON.stringify(ok));
  const r = entscheide(sieben('0.66'));
  assert.deepEqual([r.b, r.grund], [false, 'rundung']);
});

test('Entscheidung: zwei bekannte Gateways (Shopify Payments, PayPal) sind zulässig', () => {
  assert.equal(entscheide(bestellungB({ payment_gateway_names: ['shopify_payments', 'paypal'] })).b, true);
  assert.equal(entscheide(bestellungB({ payment_gateway_names: ['PayPal'] })).b, true);
});

test('Entscheidung wirft nie (kaputte Nutzlasten) und liefert dann offen', () => {
  for (const p of [null, undefined, 5, 'x', [], {}, { line_items: 'x', shipping_lines: 3 }]) {
    const r = MB.mischsatzBEntscheiden({ payload: p, daten: { plattform: 'shopify', fall: 'inland', plattform_steuer: { quelle: 'shopify', summe_passt: true, positionen: [{ satz_bp: 1900, brutto_cent: 1, netto_cent: 1, ust_cent: 0 }, { satz_bp: 700, brutto_cent: 1, netto_cent: 1, ust_cent: 0 }] }, leistung: { datum: '2026-10-26', herkunft: 'bestelldatum' } } });
    assert.equal(r.b, false);
  }
});

test('Entscheidung: negativer Positionsbetrag (Rabatt über dem Preis) und Zahltag ungleich Bestelltag: offen', () => {
  const p = bestellungB();
  const d = daten(p);
  const neg = { ...d, plattform_steuer: { ...d.plattform_steuer, positionen: [{ satz_bp: 1900, brutto_cent: 3550, netto_cent: 2983, ust_cent: 567 }, { satz_bp: 700, brutto_cent: -100, netto_cent: -93, ust_cent: -7 }] } };
  assert.deepEqual(MB.mischsatzBEntscheiden({ payload: p, daten: neg }), { b: false, grund: 'negativ' });
  assert.deepEqual(MB.mischsatzBEntscheiden({ payload: p, daten: d, bezahltAm: '2026-10-27' }), { b: false, grund: 'tag' });
  assert.equal(MB.mischsatzBEntscheiden({ payload: p, daten: d, bezahltAm: '2026-10-26' }).b, true);
  const ohneTag = { ...d, leistung: { datum: '2026-10-26', herkunft: 'zahlungsdatum' } };
  assert.deepEqual(MB.mischsatzBEntscheiden({ payload: p, daten: ohneTag }), { b: false, grund: 'tag' });
});

// ── Kern-Eingabe ──────────────────────────────────────────────────────────────────────────────────────────────
test('Kern-Eingabe: ohne Entscheidung unverändert (gleiches Objekt); mit Entscheidung Positionen, Steuerwahl, Rechnungs- und Leistungsdatum', () => {
  const basis = { weg: 'shopify_webhook', richtung: 'ausgang', steuerwahl: 'weiss_nicht', betrag: { cent: 3450, art: 'brutto' }, herkunft: 'plattform', erfasst_am: '2026-11-30' };
  assert.equal(MB.mischsatzBEingabe(basis, undefined), basis);
  assert.equal(MB.mischsatzBEingabe(basis, null), basis);
  assert.equal(MB.mischsatzBEingabe(basis, { positionen: [] }), basis);
  const r = entscheide(bestellungB());
  const e = MB.mischsatzBEingabe(basis, r);
  assert.notEqual(e, basis);
  assert.equal(e.steuerwahl, 'inland_19');
  assert.equal(e.rechnungsdatum, '2026-10-26');
  assert.equal(e.leistungsdatum, '2026-10-26');
  assert.deepEqual(e.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.deepEqual(e.betrag, basis.betrag, 'der Gesamtbetrag bleibt');
  assert.equal(basis.steuerwahl, 'weiss_nicht', 'das Eingabeobjekt wird nicht verändert');
});

// ── Ende zu Ende ──────────────────────────────────────────────────────────────────────────────────────────────
async function lauf(opt, bestellung = bestellungB()) {
  einrichten(opt);
  const r = await sendeShopify(bestellung, 'b-' + Math.random());
  assert.equal(r.status, 200, r.text);
  return ersterBeleg();
}
const wirkung = (steuer, kz) => Steuerkern.belegWirkungen({ schema_version: 2, steuer }, PROFIL).filter((w) => w.welt === 'ust' && w.kz === kz && w.status === 'berechnet');

test('Ende zu Ende: ein Beleg, Altfeld gemischt mit Plattform-Netto und Bestelltag, Kern-Positionen je Satz, Hinweis "Sätze laut Shopify", keine Kategorie', async () => {
  const d = dekodiert(await lauf({}));
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.betrag, 34.5);
  assert.equal(d.betrag_netto, 30);
  assert.equal(d.datum, '2026-10-26');
  assert.equal(d.kategorie, undefined);
  assert.ok(!d.sachkonto);
  assert.equal(d.buchungstext, `Shopify-Bestellung #4001 · ${MB.MISCHSATZ_B_HINWEIS}`);
  assert.ok(!d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
  assert.equal(belege('shopify_webhook').length, 1);
  assert.equal(d.schema_version, 2);
  const s = d.steuer;
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.equal(s.entwurf_blocker, undefined);
  assert.deepEqual(s.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.deepEqual(s.summe, { netto_cent: 3000, ust_cent: 450, brutto_cent: 3450 });
  assert.equal(s.rechnungsdatum, '2026-10-26');
  assert.deepEqual([s.leistung.von, s.leistung.bis], ['2026-10-26', '2026-10-26']);
  assert.equal(s.zahlungen[0].betrag_cent, 3450);
  // Voranmeldung: Kz 81 (19 %) und Kz 86 (7 %) getrennt
  const [k81] = wirkung(s, 81); const [k86] = wirkung(s, 86);
  assert.deepEqual([k81.netto_cent, k81.ust_cent, k86.netto_cent, k86.ust_cent], [2000, 380, 1000, 70]);
  assert.equal(k81.periode, '2026-Q4');
  // EÜR: Netto und Steuer getrennt wie bei jedem Beleg mit Steuer
  const euer = Steuerkern.belegWirkungen({ schema_version: 2, steuer: s }, PROFIL).filter((w) => w.welt === 'euer' && w.status === 'berechnet');
  assert.deepEqual(euer.map((w) => [w.kz, w.betrag_cent]).sort(), [[112, 3000], [140, 450]]);
  // DATEV: der Steuerteil ist für den Export eindeutig aufteilbar (zwei Gruppen, Summe = Belegbrutto)
  const ms = datevMischsatzGruppen(s, 3450);
  assert.ok(ms && !ms.offen, JSON.stringify(ms));
  assert.equal(ms.gruppen.length, 2);
});

test('Ende zu Ende: das gespeicherte steuer ist gültig (Drift-Wächter), auch wenn der Bestelltag nicht der Tag des Schreibens ist (processed_at 26.10., geschrieben heute)', async () => {
  const d = dekodiert(await lauf({}));
  const r = steuerGueltig({ ...d }, 'beleg_x', PROFIL);
  assert.equal(r.gueltig, true, r.quelle);
  assert.equal(r.quelle, 'v2');
  assert.equal(d.steuer.migration.legacy_hash, Steuerkern.legacyHash(d));
  // Gegenprobe Mutation: ohne das Altfeld datum wäre der Drift-Wächter bei verspäteter Zustellung 'veraltet'
  const ohneDatum = { ...d }; delete ohneDatum.datum;
  assert.notEqual(steuerGueltig(ohneDatum, 'beleg_x', PROFIL).gueltig, true);
});

for (const setting of ['19', '7', 'offen', undefined]) {
  test(`Ende zu Ende: Einstellung ${setting} ändert nichts (die Sätze kommen aus der Bestellung)`, async () => {
    const d = dekodiert(await lauf({ setting }));
    assert.deepEqual(d.steuer.positionen.map((p) => p.satz_bp), [1900, 700]);
    assert.equal(d.mwst_satz, 'gemischt');
    assert.equal(d.kategorie, undefined);
  });
}

test('Ende zu Ende: Rabatt und taxes_included false laufen durch den Kern, Summe der Wirkungen gleich total_price', async () => {
  const p = bestellungB({
    id: 99010, taxes_included: false, total_price: '34.50',
    line_items: [zeile(1, 'BUCH', 'Buch', '10.00', '0.70', 0.07), zeile(2, 'SHIRT', 'T-Shirt', '20.00', '3.80', 0.19)],
  });
  const d = dekodiert(await lauf({}, p));
  assert.deepEqual(d.steuer.summe, { netto_cent: 3000, ust_cent: 450, brutto_cent: 3450 });
  assert.equal(d.betrag_netto, 30);
});

test('Ende zu Ende: Versand nur mit 19 % bei 7-%-Ware: Variante A (offen, A-Hinweis, Kern UNBEKANNT), nicht B', async () => {
  const d = dekodiert(await lauf({}, mitVersand('5.95', '0.95', 0.19, '40.45', { id: 99011 })));
  assert.equal(d.mwst_satz, 'gemischt');
  assert.ok(d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
  assert.ok(!d.buchungstext.includes(MB.MISCHSATZ_B_HINWEIS));
  assert.equal(d.datum, undefined);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.betrag_netto, 40.45);
});

test('Ende zu Ende: Kauf auf Rechnung (Gateway manual): Variante A', async () => {
  const d = dekodiert(await lauf({}, bestellungB({ id: 99012, payment_gateway_names: ['manual'] })));
  assert.ok(d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
});

test('Ende zu Ende: Auslandskunde (FR) mit Mischbestellung bleibt im Auslandsweg, nicht B', async () => {
  const d = dekodiert(await lauf({}, bestellungB({ id: 99013, shipping_address: { country_code: 'FR' }, billing_address: { country_code: 'FR' } })));
  assert.equal(d.mwst_satz, 'keine');
  assert.ok(d.buchungstext.includes('Kunde im Ausland'));
  assert.ok(!d.buchungstext.includes(MB.MISCHSATZ_B_HINWEIS));
  assert.equal(d.steuer.unbekannt_grund, 'auslandskunde');
});

test('Ende zu Ende: Fremdwährung bleibt im Fremdwährungsweg', async () => {
  const d = dekodiert(await lauf({}, bestellungB({ id: 99014, currency: 'USD' })));
  assert.ok(!d.buchungstext.includes(MB.MISCHSATZ_B_HINWEIS));
  assert.ok(d.buchungstext.includes('Fremdwährung:'));
});

test('Ende zu Ende: Zustellung zweimal (anderer Zustellweg, gleiche Bestellung): ein Beleg, kein zweiter', async () => {
  einrichten({});
  await sendeShopify(bestellungB(), 'doppelt-1');
  const r2 = await sendeShopify(bestellungB(), 'doppelt-2');
  assert.equal(r2.status, 200);
  assert.match(r2.text, /dedup/);
  assert.equal(belege('shopify_webhook').length, 1);
});

test('Ende zu Ende: config/features nicht lesbar: Rückfall auf den Stand ohne Schalter (Satz der Einstellung)', async () => {
  einrichten({});
  docs.set('config/features', { kern_max: { integerValue: 'kaputt' }, features: { stringValue: 'x' } });
  await sendeShopify(bestellungB(), 'kaputt');
  const d = dekodiert(ersterBeleg());
  assert.deepEqual([d.mwst_satz, d.kategorie], ['19', 'Einnahmen 19%']);
});

test('Ende zu Ende: Mollie-Mischbestellung bleibt Variante A (keine Positionen, offen), auch mit allen B-Einstellungen', async () => {
  einrichten({});
  config('mollie', { api_key: S('live_mollie_misch_b') }, '19');
  const { api } = await import('./integr-s1-helfer.mjs');
  const l = (rate, betrag, ust) => ({ type: 'physical', description: 'x', quantity: 1, unitPrice: { value: betrag, currency: 'EUR' }, totalAmount: { value: betrag, currency: 'EUR' }, vatRate: rate, vatAmount: { value: ust, currency: 'EUR' } });
  api.mollie.set('tr_b1', { id: 'tr_b1', status: 'paid', mode: 'live', countryCode: 'DE', amount: { value: '34.50', currency: 'EUR' }, description: 'B', paidAt: '2026-10-20T10:00:00+02:00', metadata: {}, _links: {}, lines: [l('7.00', '10.70', '0.70'), l('19.00', '23.80', '3.80')] });
  const r = await post('mollie', new URLSearchParams({ id: 'tr_b1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 200, r.text);
  const d = dekodiert(belege('mollie_webhook')[0]);
  assert.equal(d.mwst_satz, 'gemischt');
  assert.ok(d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.datum, undefined);
});

// ── Kleinunternehmer (E7) ─────────────────────────────────────────────────────────────────────────────────────
test('E7 Schalter an: Kleinunternehmer, Shopify weist Steuer aus: Kleinunternehmer-Einnahme wie bisher, dazu Hinweis "Steuer im Shop ausschalten", kein Aufteilen', async () => {
  const d = dekodiert(await lauf({ setting: 'keine' }, bestellungB({ id: 99020 })));
  assert.equal(d.mwst_satz, 'keine');
  assert.equal(d.kategorie, 'Einnahmen steuerfrei');
  assert.ok(d.buchungstext.includes(MB.KU_STEUER_HINWEIS), d.buchungstext);
  assert.ok(!d.buchungstext.includes(MB.MISCHSATZ_B_HINWEIS));
  assert.notEqual(d.ust_unklar, true);
  assert.equal(d.betrag_netto, 34.5, 'der volle Betrag ist Erlös');
});

test('E7 Schalter an: erkennbarer Firmenkunde (Firmenname): Beleg offen (ust_unklar, keine Kategorie), Hinweis', async () => {
  const d = dekodiert(await lauf({ setting: 'keine' }, bestellungB({ id: 99021, billing_address: { country_code: 'DE', company: 'Muster GmbH' } })));
  assert.equal(d.ust_unklar, true);
  assert.equal(d.kategorie, undefined);
  assert.ok(d.buchungstext.includes(MB.KU_STEUER_HINWEIS));
  assert.ok(d.buchungstext.includes(MB.KU_FIRMA_HINWEIS));
});

test('E7/S6 mit Kleinunternehmer-Profil: Altfelder wie ohne Profil; der offene Firmen-Beleg ist in der Sammelklärung NICHT auflösbar (Sackgasse, im Text ehrlich benannt)', async () => {
  const { klaerungEinheit } = await import('../regel/klaerung.js');
  const KU = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
  einrichten({ setting: 'keine' });
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(KU));
  await sendeShopify(bestellungB({ id: 99025, billing_address: { country_code: 'DE', company: 'Muster GmbH' } }), 'ku-firma');
  const d = dekodiert(ersterBeleg());
  assert.deepEqual([d.mwst_satz, d.ust_unklar, d.kategorie], ['keine', true, undefined]);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  for (const wahl of ['inland_19', 'inland_7', 'ohne_ust_ausgewiesen']) {
    const r = klaerungEinheit(USER, 'x', { daten: d, updateTime: 't' }, { profil: KU, steuerwahl: wahl, zeit: 'z', stichtag: '2026-11-30', anfrage_id: 'a' });
    assert.notEqual(r.code, 'geklaert', wahl);
  }
  // ohne Firma: Kleinunternehmer-Einnahme, nicht offen
  einrichten({ setting: 'keine' });
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(KU));
  await sendeShopify(bestellungB({ id: 99026 }), 'ku-privat');
  const p = dekodiert(ersterBeleg());
  assert.deepEqual([p.mwst_satz, p.kategorie, p.ust_unklar], ['keine', 'Einnahmen steuerfrei', undefined]);
  assert.ok(p.buchungstext.includes(MB.KU_STEUER_HINWEIS));
});

test('E7: Kleinunternehmer ohne ausgewiesene Steuer (total_tax 0): unverändert, kein Hinweis', async () => {
  const p = bestellungB({ id: 99022, total_price: '34.50', total_tax: '0.00', line_items: [{ id: 1, sku: 'A', title: 'A', price: '34.50', quantity: 1, tax_lines: [] }], tax_lines: [] });
  const d = dekodiert(await lauf({ setting: 'keine' }, p));
  assert.deepEqual([d.mwst_satz, d.kategorie, d.ust_unklar], ['keine', 'Einnahmen steuerfrei', undefined]);
  assert.ok(!d.buchungstext.includes(MB.KU_STEUER_HINWEIS));
});

test('E7 Schalter mischsatz_b aus: Kleinunternehmer byte-gleich zu vorher (kein Hinweis, kein ust_unklar), auch beim Firmenkunden', async () => {
  const firma = bestellungB({ id: 99023, billing_address: { country_code: 'DE', company: 'Muster GmbH' } });
  const d1 = dekodiert(await lauf({ setting: 'keine', schalterB: false }, firma));
  assert.deepEqual([d1.mwst_satz, d1.kategorie, d1.ust_unklar], ['keine', 'Einnahmen steuerfrei', undefined]);
  assert.ok(!d1.buchungstext.includes(MB.KU_STEUER_HINWEIS));
  const d2 = dekodiert(await lauf({ setting: 'keine', schalterB: false }, bestellungB({ id: 99024 })));
  assert.ok(!d2.buchungstext.includes(MB.KU_STEUER_HINWEIS));
});

// ── S1: Der Steuerteil kommt nicht zustande ──────────────────────────────────────────────────────────────────
test('S1: liefert der Kern-Schreibweg kein steuer (Lesefehler bei den Festschreibungen), bleiben die A-Felder (A-Hinweis, Netto = Brutto, kein datum), nicht "übernommen" mit Netto 30,00', async () => {
  const { api } = await import('./integr-s1-helfer.mjs');
  einrichten({});
  api.fsFehler = (url) => (url.includes('/festschreibung') ? new Response('kaputt', { status: 500 }) : null);
  const r = await sendeShopify(bestellungB({ id: 99040 }), 's1');
  assert.equal(r.status, 200, r.text);
  const d = dekodiert(ersterBeleg());
  assert.equal(d.steuer, undefined);
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.betrag_netto, 34.5);
  assert.equal(d.datum, undefined);
  assert.equal(d.buchungstext, `Shopify-Bestellung #4001 · ${WK.MISCHSATZ_HINWEIS}`);
  assert.ok(!d.buchungstext.includes('übernommen'));
});

// ── P3: Erstattung zu einem Original in Variante B ───────────────────────────────────────────────────────────
test('P3: Korrekturbeleg zu einem B-Original (gemischt, Positionen je Satz): original_satz_unklar, kein Satz geraten (Aufteilung der Erstattung ist nicht gebaut)', async () => {
  const orig = dekodiert(await lauf({}));
  assert.equal(orig.steuer.steuerfall, 'A_INLAND_19');
  const r = await korrekturBauen({ fs: null, uid: USER, profil: PROFIL, docId: 'e1', tag: '2026-10-28', cent: 1070, art: 'erstattung', bezugRef: 'shopify:99001',
    orig: { id: 'o1', daten: { ...orig } }, erst: { betrag: 10.7, quelle: 'shopify_webhook' }, felder: {}, zeit: '2026-10-28T10:00:00Z', basis: {}, optionen: {} });
  assert.equal(r.grund, 'original_satz_unklar');
  assert.equal(r.steuer, undefined);
});

test('P3: Original in Variante B, Teilerstattung über die Webhook-Strecke: Beleg ohne Bezug, kein steuer, kein geratener Satz', async () => {
  einrichten({});
  featureSetzen(['plattform', 'mischsatz', 'mischsatz_b', 'erstattung_korrektur'], 'an', 'an');
  docs.set(`users/${USER}/agb_zustimmung/z2`, kodiereFelder({ version: '2026-11-25-1' }));
  await sendeShopify(bestellungB(), 'p3-orig');
  const refund = { id: 7001, order_id: 99001, processed_at: '2026-10-28T09:00:00+01:00', transactions: [{ kind: 'refund', status: 'success', amount: '10.70', currency: 'EUR' }],
    refund_line_items: [{ subtotal: '10.00', total_tax: '0.70', line_item: { tax_lines: [{ rate: 0.07 }] } }] };
  const sh = shopifySigniert('refunds/create', refund, 'shopify_geheimnis_misch_b', 'p3-ref');
  const r = await post('shopify', sh.body, sh.headers);
  assert.equal(r.status, 200, r.text);
  const alle = belege('shopify_webhook');
  assert.equal(alle.length, 2);
  const e = dekodiert(alle.find((b) => b.typ.stringValue === 'rechnung_eingehend'));
  assert.equal(e.mwst_satz, 'keine');
  assert.equal(e.kategorie, undefined);
  assert.ok(e.steuer === undefined || e.steuer.beleg_art !== 'gutschrift_erteilt', 'kein Korrekturbeleg ohne sicheres Original');
});

test('Ende zu Ende: Rundungsunterschied von 2 Cent (drei Zeilen, Steuer 0,32 + 0,32 + 0,33 gegen 0,95 aus der Gruppe): Beleg bleibt gültig, Shopify-Steuer gilt, Hinweis des Kerns W_UST_ABWEICHUNG, kein Blocker', async () => {
  const p = bestellungB({
    id: 99030, total_price: '16.67', total_tax: '1.67',
    line_items: [zeile(1, 'B', 'Buch', '10.70', '0.70', 0.07), zeile(2, 'A', 'A', '1.99', '0.32', 0.19), zeile(3, 'B2', 'B', '1.99', '0.32', 0.19), zeile(4, 'C', 'C', '1.99', '0.33', 0.19)],
  });
  const d = dekodiert(await lauf({}, p));
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(d.steuer.entwurf_blocker, undefined);
  assert.deepEqual(d.steuer.positionen.map((x) => [x.satz_bp, x.ust_cent]), [[1900, 97], [700, 70]], 'die Steuer von Shopify gilt (ausgewiesene Steuer)');
  assert.equal(d.steuer.summe.brutto_cent, 1667);
  assert.deepEqual(d.steuer.status_hinweise, ['W_UST_ABWEICHUNG']);
  assert.equal(steuerGueltig({ ...d }, 'beleg_x', PROFIL).gueltig, true);
});
