// Klärungsweg P6: Fremdwährung (Konzept docs/klaerung-p6-konzept.md). Worker-Aktion POST /migration { aktion: 'beleg_fremd_klaeren' } samt Rücknahme, Rechenhilfe fremdEuroBerechnen,
// Kurs-Vergleich, Vorbelegung aus Plattformdaten, Nachbildung des Felds fremd bei Altbelegen (F7), Kontenliste. Echter Kern, In-Memory-Firestore, keine Netzzugriffe, keine echten Daten.
// Zahlen von Hand nachgerechnet: 35,70 USD (19 %) + 23,80 USD (7 %) zum Oktoberkurs 1,1202: 31,87 EUR (26,78 + 5,09) und 21,25 EUR (19,86 + 1,39), zusammen 53,12 EUR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as K from '../steuerkern/index.js';
import {
  regelBelegFremdKlaeren, regelBelegFremdKlaerungZuruecknehmen, fremdEuroBerechnen, kursTextLesen, kursVergleich, kursAusPlattform, vorbelegungFremd, fremdNachbilden,
  FREMD_KLAEREN_AKTION, FREMD_ZURUECK_AKTION, KLAERUNG_ART_FREMD,
} from '../regel/fremd-klaeren.js';
import { configBereinigen, configFuerKonto, featureAktiv, FEATURES_KONTEN_NAMEN, FEATURE_KLAERUNG_FREMD } from '../regel/gemeinsam.js';
import { nachtragVorpruefung } from '../regel/kurs-nachtrag.js';
import { steuerGueltig } from '../regel/drift.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { signiert, TEST_ENV } from './plattform-signatur-hilfe.mjs';

const UID = 'nutzerFremdKlaeren000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU_PROFIL = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const TABELLE = { jahr: 2026, lizenz: 'DL-DE-BY-2.0', ausgesetzt: ['RUB'], monate: {
  '2026-09': { kurse: { USD: '1.1513', GBP: '0.86828', JPY: '163.45' }, gz: 'III C 3 - 142', datum_schreiben: '2026-10-01', url: 'https://www.bundesfinanzministerium.de/x.csv?__blob=publicationFile&v=12', version_param: '12', abruf: '2026-10-03T03:00:00.000Z', sha256: 'ab'.repeat(32) },
  '2026-10': { kurse: { USD: '1.1202', GBP: '0.86828', JPY: '163.45' }, gz: 'III C 3 - 143', datum_schreiben: '2026-11-02', url: 'https://www.bundesfinanzministerium.de/x.csv?__blob=publicationFile&v=13', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'cd'.repeat(32) },
} };
const HINWEIS_FREMD = 'Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.';
const HINWEIS_OFFEN = 'Steuersatz offen: Betrag in Fremdwährung, Satz und Euro-Betrag folgen mit der Umrechnung (nicht im Beleg änderbar).';
const fremd = (extra = {}) => ({ version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'mischsatz', plattform: { euro_brutto_cent: 5100, quelle_feld: 'settlementAmount' }, ...extra });
// Mischsatz-Beleg in USD, wie der Webhook ihn schreibt (Kern-Modus aus: nur Altfelder, Fremdbetrag als Zahl)
const BELEG = (extra = {}, fx = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook',
  plattform_ref: 'mollie:tr_1', name: 'Mollie: Workshop (USD)', buchungstext: `tr_1 · ${HINWEIS_FREMD} · ${HINWEIS_OFFEN}`, createdAt: '2026-10-15T09:00:00.000Z', fremd: fremd(fx), ...extra });
const POS = [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }];
const ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-15', positionen: POS, ...extra });
const BEST = { kurs_bestaetigt: true };
let n = 0;

function umgebung(belege, { features = { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' }, kern = 'an', profil = PROFIL, agb = true, tabelle = TABELLE, fest = [], konten } = {}) {
  const fs = fakeFirestore();
  if (features) fs.setze('config/features', { kern_max: kern, features, ...(konten ? { features_konten: konten } : {}) });
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  if (agb) fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (tabelle) fs.setze('config/ust_kurse_2026', tabelle);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), signiert(UID, id, d));
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (beleg_id, angaben, extra = {}) => {
    const r = await regelBelegFremdKlaeren({ userId: UID, aktion: FREMD_KLAEREN_AKTION, anfrage_id: `fk-${String(++n).padStart(6, '0')}`, beleg_id, angaben, bestaetigt: true, ...extra }, TEST_ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  const vorschau = (beleg_id, angaben, extra = {}) => rufe(beleg_id, angaben, { modus: 'vorschau', bestaetigt: undefined, ...extra });
  const zurueck = async (beleg_id, extra = {}) => {
    const r = await regelBelegFremdKlaerungZuruecknehmen({ userId: UID, aktion: FREMD_ZURUECK_AKTION, anfrage_id: `fz-${String(++n).padStart(6, '0')}`, beleg_id, bestaetigt: true, ...extra }, TEST_ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe, vorschau, zurueck };
}
const grund = (r) => r.json.grund;
const OPT = { regeln: { fremdwaehrung: true } };
const wirkungen = (d, id, profil = PROFIL) => K.alleWirkungen([K.belegFuerKern({ ...d, id }, profil, OPT).beleg], profil, OPT);

// ---------------------------------------------------------------------------------------------
// Rechenhilfe (rein)
// ---------------------------------------------------------------------------------------------
test('Rechenhilfe fremdEuroBerechnen: je Position kaufmännisch gerundet, Summe = Summe der Positionen; JPY ohne Nachkommastellen; nicht unterstützte Währungen nie', () => {
  const r = fremdEuroBerechnen({ waehrung: 'USD', kurs: '1.1202', positionen: POS });
  assert.deepEqual(r.positionen, [{ satz_bp: 1900, fremd_cent: 3570, brutto_cent: 3187, netto_cent: 2678, ust_cent: 509 }, { satz_bp: 700, fremd_cent: 2380, brutto_cent: 2125, netto_cent: 1986, ust_cent: 139 }]);
  assert.deepEqual([r.euro_cent, r.netto_cent, r.ust_cent], [5312, 4664, 648]);
  const jpy = fremdEuroBerechnen({ waehrung: 'JPY', kurs: '163.45', positionen: [{ satz_bp: 1900, betrag_cent: 1000000 }] });
  assert.equal(jpy.euro_cent, 6118, '10.000 JPY / 163,45 = 61,18 EUR');
  assert.equal(fremdEuroBerechnen({ waehrung: 'USD', kurs: '1.1202', positionen: [{ satz_bp: 0, betrag_cent: 100 }] }).positionen[0].ust_cent, 0, '0 % rechnet ohne Steuer');
  for (const w of ['KWD', 'BHD', 'AED', 'EUR', 'usd', '']) assert.equal(fremdEuroBerechnen({ waehrung: w, kurs: '1.1', positionen: POS }).fehler, 'waehrung_nicht_unterstuetzt', w);
  assert.equal(fremdEuroBerechnen({ waehrung: 'RUB', kurs: '90', positionen: POS }).fehler, 'waehrung_ausgesetzt');
  for (const k of ['0', '-1', '1,1202', 1.1202, '1.1234567', '', null]) assert.equal(fremdEuroBerechnen({ waehrung: 'USD', kurs: k, positionen: POS }).fehler, 'kurs_ungueltig', String(k));
  for (const pos of [[], [{ satz_bp: 1900, betrag_cent: 0 }], [{ satz_bp: 1600, betrag_cent: 10 }], [{ satz_bp: 1900, betrag_cent: 1.5 }], null]) assert.equal(fremdEuroBerechnen({ waehrung: 'USD', kurs: '1.1', positionen: pos }).fehler, 'positionen_ungueltig', JSON.stringify(pos));
});

test('kursTextLesen: Komma oder Punkt, bis sechs Nachkommastellen, größer 0, nie eine Zahl mit Gleitkomma', () => {
  assert.equal(kursTextLesen('1,1202'), '1.1202');
  assert.equal(kursTextLesen(' 0.86828 '), '0.86828');
  assert.equal(kursTextLesen('163,45'), '163.45');
  assert.equal(kursTextLesen('1.123456'), '1.123456');
  for (const x of ['1.1234567', '0', '0,0', '-1,1', '1.1.1', 'abc', '', '1e3', '1234567', 1.12, null]) assert.equal(kursTextLesen(x), null, String(x));
});

test('kursVergleich: Zusatzbestätigung über 5 % Abweichung oder ohne Vergleichswert (Z1); genau 5 % noch ohne', () => {
  assert.equal(kursVergleich('1.1593', []).noetig, true, 'kein Vergleichswert');
  const v = kursVergleich('1.1593', [{ art: 'vormonat', kurs: '1.1513' }]);
  assert.equal(v.noetig, false);
  assert.deepEqual(v.werte.map((w) => [w.art, w.kurs]), [['vormonat', '1.1513']]);
  assert.equal(kursVergleich('1.05', [{ art: 'vormonat', kurs: '1.0' }]).noetig, false, 'genau 5 %');
  assert.equal(kursVergleich('1.050001', [{ art: 'vormonat', kurs: '1.0' }]).noetig, true, 'knapp über 5 %');
  assert.equal(kursVergleich('0.95', [{ art: 'vormonat', kurs: '1.0' }]).noetig, false);
  assert.equal(kursVergleich('0.949999', [{ art: 'vormonat', kurs: '1.0' }]).noetig, true);
  assert.equal(kursVergleich('1.1593', [{ art: 'vormonat', kurs: '1.1513' }, { art: 'plattform', kurs: '1.40' }]).noetig, true, 'ein Wert weit daneben genügt');
});

test('kursAusPlattform: Kurs aus Kundenbetrag und Euro-Gutschrift vor Gebühr; ohne belastbare Euro-Angabe null', () => {
  assert.equal(kursAusPlattform(fremd()), '1.166667', '59,50 / 51,00');
  assert.equal(kursAusPlattform(fremd({ plattform: { euro_netto_cent: 5000, gebuehr_euro_cent: 100 } })), '1.166667');
  assert.equal(kursAusPlattform(fremd({ plattform: { euro_netto_cent: 5000 } })), null, 'Netto ohne Gebühr reicht nicht');
  assert.equal(kursAusPlattform(fremd({ plattform: undefined })), null);
  assert.equal(kursAusPlattform(fremd({ plattform: { euro_brutto_cent: 0 } })), null);
});

test('vorbelegungFremd: nur aus gültig signierten Plattformdaten; Fremd-Anteile direkt, Euro-Anteile anteilig nach größtem Rest; sonst null', () => {
  const pdFremd = { plattform: 'mollie', fall: 'inland', plattform_steuer: { quelle: 'mollie', saetze: [1900, 700], positionen: [{ satz_bp: 1900, brutto_cent: 3570, netto_cent: 3000, ust_cent: 570 }, { satz_bp: 700, brutto_cent: 2380, netto_cent: 2224, ust_cent: 156 }] } };
  assert.deepEqual(vorbelegungFremd(BELEG({ plattform_daten: pdFremd }), true), { quelle: 'plattform_fremd', positionen: POS });
  assert.equal(vorbelegungFremd(BELEG({ plattform_daten: pdFremd }), false), null, 'ohne gültige Signatur keine Vorbelegung');
  // Shopify: Positionen in Shop-Euro, Summe = shop_money (euro_brutto_cent): anteilig auf den Kundenbetrag
  const pdEuro = { plattform: 'shopify', fall: 'inland', plattform_steuer: { quelle: 'shopify', saetze: [1900, 700], positionen: [{ satz_bp: 1900, brutto_cent: 3060, netto_cent: 2571, ust_cent: 489 }, { satz_bp: 700, brutto_cent: 2040, netto_cent: 1907, ust_cent: 133 }] } };
  assert.deepEqual(vorbelegungFremd(BELEG({ quelle: 'shopify_webhook', plattform_daten: pdEuro }), true), { quelle: 'plattform_euro_anteile', positionen: [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }] });
  assert.equal(vorbelegungFremd(BELEG({ plattform_daten: { ...pdEuro, plattform_steuer: { ...pdEuro.plattform_steuer, positionen: [pdEuro.plattform_steuer.positionen[0]] } } }), true), null, 'Summe passt zu nichts');
  assert.equal(vorbelegungFremd(BELEG({ plattform_daten: { ...pdFremd, plattform_steuer: { ...pdFremd.plattform_steuer, summe_passt: false } } }), true), null);
  const mitNull = { ...pdFremd, plattform_steuer: { ...pdFremd.plattform_steuer, positionen: [{ satz_bp: 1900, brutto_cent: 3570 }, { satz_bp: 0, brutto_cent: 2380 }] } };
  assert.equal(vorbelegungFremd(BELEG({ plattform_daten: mitNull }), true), null, '0 % nie vorbelegt');
});

test('fremdNachbilden (F7): Altbeleg ohne Feld fremd aus Text und Betrag; beide müssen passen, Währung auf der BMF-Liste, signierte Plattformwährung darf nicht widersprechen', () => {
  const alt = BELEG({ fremd: undefined, quelle: 'stripe_webhook', buchungstext: `pi_1 · ${HINWEIS_FREMD} · ${HINWEIS_OFFEN}` });
  delete alt.fremd;
  const f = fremdNachbilden(alt, null);
  assert.deepEqual(f, { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', kurs: null, kurs_quelle: 'bmf_monat', status: 'nachgebildet' });
  assert.equal(fremdNachbilden({ ...alt, betrag: 60 }, null), null, 'Text und Betrag widersprechen sich');
  assert.equal(fremdNachbilden({ ...alt, buchungstext: 'pi_1' }, null), null, 'ohne Hinweistext');
  assert.equal(fremdNachbilden({ ...alt, buchungstext: 'Fremdwährung: 12,345 KWD, nicht in Euro umgerechnet, bitte prüfen.', betrag: 12.345 }, null), null, 'drei Nachkommastellen nie');
  assert.equal(fremdNachbilden({ ...alt, buchungstext: 'Fremdwährung: 10000 JPY, nicht in Euro umgerechnet, bitte prüfen.', betrag: 10000 }, null).betrag_cent, 1000000, 'JPY in 1/100');
  assert.equal(fremdNachbilden(alt, { waehrung: 'GBP' }), null, 'signierte Plattformwährung widerspricht');
  assert.equal(fremdNachbilden({ ...alt, fremd: fremd() }, null), null, 'Beleg mit Feld fremd: nichts nachbilden');
  assert.equal(fremdNachbilden({ ...alt, typ: 'rechnung_eingehend' }, null), null);
});

// ---------------------------------------------------------------------------------------------
// Schalter (fail-closed) und Kontenliste
// ---------------------------------------------------------------------------------------------
test('Schalter: klaerung_fremd fehlt oder aus, klaerungsdialog aus, kern_max aus, fremdwaehrung aus oder ohne Zustimmung: 503, nichts geschrieben', async () => {
  const faelle = [
    [{ features: { klaerungsdialog: 'an', fremdwaehrung: 'an' } }, 'klaerung_fremd fehlt'],
    [{ features: { klaerungsdialog: 'an', klaerung_fremd: 'aus', fremdwaehrung: 'an' } }, 'klaerung_fremd aus'],
    [{ features: { klaerungsdialog: 'aus', klaerung_fremd: 'an', fremdwaehrung: 'an' } }, 'klaerungsdialog aus'],
    [{ kern: 'aus' }, 'kern_max aus'],
    [{ features: { klaerungsdialog: 'an', klaerung_fremd: 'an' } }, 'fremdwaehrung fehlt'],
    [{ agb: false }, 'ohne Zustimmung keine Kern-Option fremdwaehrung'],
    [{ features: null }, 'config nicht lesbar'],
  ];
  for (const [opt, name] of faelle) {
    const { fs, rufe, vorschau } = umgebung({ b1: BELEG() }, opt);
    const vorher = JSON.stringify(fs.lies(P('b1')));
    for (const r of [await rufe('b1', ANG(), BEST), await vorschau('b1', ANG())]) {
      assert.equal(r.status, 503, name);
      assert.equal(r.json.fehler[0].grund, 'FEATURE_AUS', name);
    }
    assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher, name);
    assert.equal(fs.pfade(`users/${UID}/audit_v2/`).length, 0, name);
  }
});

test('Kontenliste: klaerung_fremd gehört zu den Funktionen mit Kontenliste; ohne Eintrag des Kontos gilt sie als aus', async () => {
  assert.equal(FEATURE_KLAERUNG_FREMD, 'klaerung_fremd');
  assert.ok(FEATURES_KONTEN_NAMEN.includes('klaerung_fremd'));
  const c = configBereinigen({ kern_max: 'an', features: { klaerung_fremd: 'an' }, features_konten: { klaerung_fremd: [UID] } });
  assert.equal(featureAktiv(configFuerKonto(c, UID), 'klaerung_fremd'), true);
  assert.equal(featureAktiv(configFuerKonto(c, 'anderesKonto0000000000001'), 'klaerung_fremd'), false);
  const { rufe } = umgebung({ b1: BELEG() }, { konten: { klaerung_fremd: ['anderesKonto0000000000001'] } });
  assert.equal((await rufe('b1', ANG(), BEST)).status, 503);
  const ok = umgebung({ b1: BELEG() }, { konten: { klaerung_fremd: [UID] } });
  assert.equal((await ok.rufe('b1', ANG(), BEST)).status, 200);
});

test('Router: zwei Einhängestellen in worker.js (Klärung und Rücknahme), Import aus regel/fremd-klaeren.js', () => {
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /import \{[^}]*regelBelegFremdKlaeren[^}]*\} from '\.\/regel\/fremd-klaeren\.js'/);
  assert.match(w, /body\?\.aktion === 'beleg_fremd_klaeren'\) return regelBelegFremdKlaeren\(/);
  assert.match(w, /body\?\.aktion === 'beleg_fremd_klaerung_zuruecknehmen'\) return regelBelegFremdKlaerungZuruecknehmen\(/);
});

// ---------------------------------------------------------------------------------------------
// F1: Mischsatz in Fremdwährung
// ---------------------------------------------------------------------------------------------
test('F1 Vorschau: Euro je Satz nach dem Monatskurs der Tabelle, Kursmonat aus dem Kern (Soll = Leistungsmonat), Kursdifferenz zur Gutschrift, nichts geschrieben', async () => {
  const { fs, vorschau } = umgebung({ b1: BELEG() });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  const r = await vorschau('b1', ANG());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const v = r.json.vorschau;
  assert.equal(v.steuerfall, 'A_INLAND_19');
  assert.deepEqual([v.waehrung, v.fremd_betrag_cent, v.kurs, v.kurs_monat, v.kurs_bezug, v.kurs_quelle], ['USD', 5950, '1.1202', '2026-10', 'leistung', 'tabelle']);
  assert.deepEqual(v.positionen.map((p) => [p.satz_bp, p.fremd_cent, p.brutto_cent, p.netto_cent, p.ust_cent]), [[1900, 3570, 3187, 2678, 509], [700, 2380, 2125, 1986, 139]]);
  assert.deepEqual(v.summe, { netto_cent: 4664, ust_cent: 648, brutto_cent: 5312 });
  assert.equal(v.plattform_euro_cent, 5100);
  assert.equal(v.kursdifferenz_cent, -212);
  assert.equal(v.kurs_eigener_bestaetigung_noetig, false);
  assert.equal(v.kurs_abweichung_bestaetigung_noetig, false);
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});

test('F1 Buchen: Pflichtbestätigung des Kurses; danach Euro in den Altfeldern, fremd endgültig mit Positionen, Steuerteil je Satz, Hinweise ersetzt, Kern rechnet (Kz 81/86, EÜR, Kursdifferenz)', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG() });
  const ohne = await rufe('b1', ANG());
  assert.equal(ohne.status, 409);
  assert.equal(grund(ohne), 'kurs_bestaetigung_fehlt');
  const r = await rufe('b1', ANG(), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'geklaert');
  const d = fs.lies(P('b1'));
  assert.equal(d.schema_version, 2);
  assert.equal(d.betrag, 53.12);
  assert.equal(d.betrag_netto, 46.64);
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.datum, '2026-10-15');
  assert.equal(d.ust_unklar, undefined);
  assert.equal(d.fremd.status, 'endgueltig');
  assert.deepEqual([d.fremd.kurs, d.fremd.kurs_monat, d.fremd.kurs_bezug, d.fremd.euro_cent], ['1.1202', '2026-10', 'leistung', 5312]);
  assert.deepEqual(d.fremd.positionen, POS);
  assert.equal(d.fremd.satz_bp, undefined, 'bei mehreren Sätzen tragen die Positionen den Satz');
  assert.deepEqual(d.fremd.kurs_beleg, { quelle: 'tabelle', gz: 'III C 3 - 143', datum_schreiben: '2026-11-02', url: TABELLE.monate['2026-10'].url, version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'cd'.repeat(32) });
  assert.deepEqual(d.fremd.plattform, { euro_brutto_cent: 5100, quelle_feld: 'settlementAmount' }, 'Plattformangaben bleiben (Kontrollzahl)');
  assert.ok(!d.buchungstext.includes('nicht in Euro umgerechnet'), d.buchungstext);
  assert.ok(!d.buchungstext.includes('Steuersatz offen'), d.buchungstext);
  assert.match(d.buchungstext, /^tr_1 · /);
  assert.match(d.buchungstext, /Umgerechnet aus 59,50 USD zum Monatskurs des Bundesfinanzministeriums für Oktober 2026 \(1 EUR = 1,1202 USD\)/);
  assert.match(d.buchungstext, /Von dir bestätigt am 30\.11\.2026: 19 % \(35,70 USD\) und 7 % \(23,80 USD\)/);
  for (const w of ['Steuerberater', 'korrekt', 'geprüft', 'du musst']) assert.ok(!d.buchungstext.includes(w), w);
  const s = d.steuer;
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.equal(s.steuerfall_herkunft, 'nutzer');
  assert.deepEqual(s.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2678, 509], [700, 1986, 139]]);
  assert.deepEqual(s.zahlungen.filter((z) => z.status !== 'rueckgaengig').map((z) => [z.datum, z.betrag_cent]), [['2026-10-15', 5312]]);
  assert.equal(s.migration.klaerung.art, KLAERUNG_ART_FREMD);
  assert.equal(s.migration.legacy_hash, K.legacyHash(d));
  assert.equal(steuerGueltig(d, 'b1', PROFIL).gueltig, true);
  const ws = wirkungen(d, 'b1');
  const z = (welt, kz) => ws.filter((w) => w.welt === welt && w.kz === kz && w.status === 'berechnet');
  assert.deepEqual(z('ust', 81).map((w) => [w.netto_cent, w.ust_cent]), [[2678, 509]]);
  assert.deepEqual(z('ust', 86).map((w) => [w.netto_cent, w.ust_cent]), [[1986, 139]]);
  assert.equal(z('euer', 183)[0].betrag_cent, 212, 'Kursdifferenz als Ausgabe');
  assert.ok(!ws.some((w) => w.status === 'ausgeschlossen'));
  // Der Kursnachtrag fasst den Beleg nicht mehr an
  assert.equal(nachtragVorpruefung(d, 'b1', PROFIL).aktion, 'nichts');
  // Audit: nur IDs und Zähler, keine Beträge
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'beleg_fremd_klaeren');
  assert.ok(audit);
  assert.equal(audit.details.beleg_id, 'b1');
  assert.equal(/5312|53[.,]12|3570|2380|1[.,]1202/.test(JSON.stringify(audit.details)), false, JSON.stringify(audit.details));
});

test('F1 Eingaben: Summe muss auf den kleinsten Betrag passen, nur 19 und 7 %, jeder Satz einmal, 0 % nicht', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG() });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  const f = async (pos) => grund(await rufe('b1', ANG({ positionen: pos }), BEST));
  assert.equal(await f([{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2379 }]), 'summe_passt_nicht');
  assert.equal(await f([{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 1900, betrag_cent: 2380 }]), 'satz_doppelt');
  assert.equal(await f([{ satz_bp: 1600, betrag_cent: 5950 }]), 'satz_unzulaessig');
  assert.equal(await f([{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 0, betrag_cent: 2380 }]), 'null_prozent_nicht_unterstuetzt');
  assert.equal((await rufe('b1', { rechnungsdatum: '2026-10-15' }, BEST)).json.grund, 'positionen_fehlen', 'Mischsatz braucht Beträge je Satz');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});

test('Form der Anfrage: unbekannte Schlüssel, Kurs als Zahl, Bestätigungen ohne Wahrheitswert: 400', async () => {
  const { rufe } = umgebung({ b1: BELEG() });
  assert.equal((await rufe('b1', ANG(), { ...BEST, fremd: {} })).status, 400);
  assert.equal((await rufe('b1', ANG({ kurs: 1.1202 }), BEST)).status, 400);
  assert.equal((await rufe('b1', ANG({ euro_cent: 5312 }), BEST)).status, 400, 'nie ein Euro-Betrag vom Browser');
  assert.equal((await rufe('b1', ANG(), { kurs_bestaetigt: 'ja' })).status, 400);
  assert.equal((await rufe('b1', ANG(), { bestaetigt: false, ...BEST })).status, 400);
});

test('Idempotenz und Vorbedingung: dieselbe Anfrage = bereits_geklaert ohne Schreiben; veraltete update_time = beleg_geaendert', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG(), b2: BELEG() });
  const id = 'fk-wiederholung-1';
  assert.equal((await rufe('b1', ANG(), { ...BEST, anfrage_id: id })).json.code, 'geklaert');
  const stand = JSON.stringify(fs.lies(P('b1')));
  const r2 = await rufe('b1', ANG(), { ...BEST, anfrage_id: id });
  assert.equal(r2.json.code, 'bereits_geklaert');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), stand);
  assert.equal(grund(await rufe('b1', ANG(), BEST)), 'nicht_offen');
  assert.equal(grund(await rufe('b2', ANG(), { ...BEST, update_time: '2020-01-01T00:00:00.000000Z' })), 'beleg_geaendert');
});

// ---------------------------------------------------------------------------------------------
// F2: Kurs fehlt in der Tabelle
// ---------------------------------------------------------------------------------------------
const AUG = (extra = {}, fx = {}) => BELEG({ bezahlt_am: '2026-08-10', createdAt: '2026-08-10T09:00:00.000Z', ...extra }, { status: 'vorlaeufig_kurs_fehlt', ...fx });
test('F2: Monat fehlt in der Tabelle: ohne Kurs Rückfrage mit Monat und Vergleichswerten; eigener Kurs mit Dreifach-Bestätigung, gespeichert als vom Nutzer eingetragen', async () => {
  const { fs, rufe, vorschau } = umgebung({ b1: AUG() });
  const ohne = await vorschau('b1', { rechnungsdatum: '2026-08-10' });
  assert.equal(ohne.status, 409);
  assert.equal(grund(ohne), 'kurs_eingabe_noetig');
  assert.equal(ohne.json.kurs_monat, '2026-08');
  assert.deepEqual(ohne.json.kurs_vergleich.map((w) => [w.art, w.kurs]), [['nachmonat', '1.1513'], ['plattform', '1.166667']]);
  const v = await vorschau('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.deepEqual([v.json.vorschau.kurs_quelle, v.json.vorschau.kurs_eigener_bestaetigung_noetig, v.json.vorschau.kurs_abweichung_bestaetigung_noetig], ['nutzer', true, false]);
  assert.deepEqual(v.json.vorschau.summe, { netto_cent: 4313, ust_cent: 819, brutto_cent: 5132 });
  assert.equal(grund(await rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, BEST)), 'kurs_eigener_bestaetigung_fehlt');
  const r = await rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, { ...BEST, kurs_eigener_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.deepEqual([d.betrag, d.betrag_netto, d.mwst_satz, d.kategorie], [51.32, 43.13, '19', 'Einnahmen 19%']);
  assert.deepEqual([d.fremd.status, d.fremd.kurs, d.fremd.kurs_monat, d.fremd.satz_bp], ['endgueltig', '1.1593', '2026-08', 1900]);
  assert.deepEqual(d.fremd.kurs_beleg, { quelle: 'nutzer', eingegeben_am: '2026-11-30T10:00:00.000Z' });
  assert.match(d.buchungstext, /Monatskurs des Bundesfinanzministeriums für August 2026 \(1 EUR = 1,1593 USD\), von dir eingetragen/);
  assert.equal(steuerGueltig(d, 'b1', PROFIL).gueltig, true);
  assert.ok(!wirkungen(d, 'b1').some((w) => w.status === 'ausgeschlossen'));
});

test('F2 Sperren (Z3): Tabelle hat Vorrang, laufender Monat nie, weit abweichender oder unvergleichbarer Kurs nur mit Zusatzbestätigung (Z1)', async () => {
  // Tabelle hat den Monat: ein abweichender eigener Kurs wird abgelehnt, der gleiche ist ohne Wirkung
  const t = umgebung({ b1: BELEG() });
  assert.equal(grund(await t.rufe('b1', ANG({ kurs: '1.2000' }), { ...BEST, kurs_eigener_bestaetigt: true })), 'kurs_tabelle_abweichend');
  assert.equal((await t.vorschau('b1', ANG({ kurs: '1.1202' }))).json.vorschau.kurs_quelle, 'tabelle');
  // laufender Monat: es gibt noch keinen BMF-Kurs
  const nov = umgebung({ b1: BELEG({ bezahlt_am: '2026-11-05', createdAt: '2026-11-05T09:00:00.000Z' }) });
  const rn = await nov.vorschau('b1', ANG({ rechnungsdatum: '2026-11-05', kurs: '1.10' }));
  assert.equal(grund(rn), 'kurs_monat_offen');
  assert.equal(rn.json.kurs_monat, '2026-11');
  // über 5 %
  const w = umgebung({ b1: AUG() });
  const weit = await w.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.3000' }, { ...BEST, kurs_eigener_bestaetigt: true });
  assert.equal(grund(weit), 'kurs_abweichung_bestaetigung_fehlt');
  assert.ok(Array.isArray(weit.json.kurs_vergleich) && weit.json.kurs_vergleich.length === 2);
  assert.equal((await w.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.3000' }, { ...BEST, kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true })).status, 200);
  // kein Vergleichswert (keine Tabelle, keine Euro-Angabe der Plattform)
  const leer = umgebung({ b1: AUG({}, { plattform: undefined }) }, { tabelle: null });
  assert.equal(grund(await leer.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, { ...BEST, kurs_eigener_bestaetigt: true })), 'kurs_abweichung_bestaetigung_fehlt');
  assert.equal(grund(await leer.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1,1593' }, { ...BEST, kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true })), undefined);
});

test('F2: Monat steht in der Tabelle = der Tageslauf trägt nach (kurs_automatisch); Kleinunternehmer im Einzelsatz-Fall = A_KU', async () => {
  const auto = umgebung({ b1: BELEG({}, { status: 'vorlaeufig_kurs_fehlt' }) });
  assert.equal(grund(await auto.vorschau('b1', { rechnungsdatum: '2026-10-15' })), 'kurs_automatisch');
  const ku = umgebung({ b1: AUG({}, { satz_bp: 0 }) }, { profil: KU_PROFIL });
  const r = await ku.rufe('b1', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, { ...BEST, kurs_eigener_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = ku.fs.lies(P('b1'));
  assert.equal(d.steuer.steuerfall, 'A_KU');
  assert.deepEqual([d.betrag, d.betrag_netto, d.mwst_satz, d.kategorie], [51.32, 51.32, 'keine', 'Einnahmen steuerfrei']);
  assert.ok(!wirkungen(d, 'b1', KU_PROFIL).some((w) => w.status === 'ausgeschlossen'));
  // Kleinunternehmer, aber Plattform hat mehrere Sätze berechnet: nur mit Bestätigung der § 14c-Warnung
  const kum = umgebung({ b1: BELEG({}, { satz_bp: 1900 }) }, { profil: KU_PROFIL });
  assert.equal(grund(await kum.rufe('b1', { rechnungsdatum: '2026-10-15' }, BEST)), 'ku_warnung_bestaetigung_fehlt');
  assert.equal((await kum.rufe('b1', { rechnungsdatum: '2026-10-15' }, { ...BEST, ku_warnung_bestaetigt: true })).status, 200);
});

// ---------------------------------------------------------------------------------------------
// Grenzen (F3, F4 und Ausschlüsse): nichts geschrieben, Grund für die Anleitung
// ---------------------------------------------------------------------------------------------
test('Grenzen: nicht unterstützte Währung, ausgesetzte Währung, Managed Markets, OSS, channel_liable, Ausland, Erstattung, gelöscht, gesperrt, keine Einnahme, Wiederverkäufer', async () => {
  const faelle = [
    [BELEG({}, { status: 'nicht_unterstuetzt', waehrung: 'AED' }), 'waehrung_nicht_unterstuetzt'],
    [BELEG({}, { status: 'nicht_unterstuetzt', waehrung: 'KWD', betrag_cent: null }), 'waehrung_nicht_unterstuetzt'],
    [BELEG({}, { waehrung: 'RUB' }), 'waehrung_ausgesetzt'],
    [BELEG({}, { status: 'klaerung_managed_markets' }), 'managed_markets'],
    [BELEG({}, { status: 'oss_ezb', kurs_quelle: 'ezb_periodenende_oss' }), 'oss_weg'],
    [BELEG({}, { status: 'endgueltig', kurs: '1.1202', kurs_monat: '2026-10' }), 'nicht_offen'],
    [BELEG({ plattform_daten: { plattform: 'mollie', fall: 'inland', plattform_steuer: { channel_liable: true } } }), 'channel_liable'],
    [BELEG({ plattform_daten: { plattform: 'mollie', fall: 'auslandskunde' } }), 'ausland'],
    [BELEG({ erstattung: true }), 'erstattung'],
    [BELEG({ deleted: true }), 'beleg_geloescht'],
    [BELEG({ typ: 'rechnung_eingehend' }), 'keine_einnahme'],
    [BELEG({ quelle: 'digistore24_webhook' }), 'quelle_nicht_unterstuetzt'],
    [BELEG({ moeglicherweise_doppelt: { sammelbeleg_id: 'beleg_pb_x', art: 'ref' } }), 'einzelbeleg_doppelt'],
  ];
  for (const [b, g] of faelle) {
    const { fs, rufe } = umgebung({ b1: b });
    const vorher = JSON.stringify(fs.lies(P('b1')));
    const r = await rufe('b1', ANG(), BEST);
    assert.equal(r.status, 409, g);
    assert.equal(grund(r), g, g);
    assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher, g);
  }
  const gesp = umgebung({ b1: BELEG({ gesperrt: true }) });
  const rg = await gesp.rufe('b1', ANG(), BEST);
  assert.equal(rg.json.fehler[0].code, 'GESPERRT');
});

test('Festschreibung: neuer oder alter Wirkzeitraum festgeschrieben = GESPERRT, nichts geschrieben (auch die Vorschau meldet es)', async () => {
  const { fs, rufe, vorschau } = umgebung({ b1: BELEG() }, { fest: ['ust-2026-Q4'] });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  for (const r of [await rufe('b1', ANG(), BEST), await vorschau('b1', ANG())]) {
    assert.equal(r.status, 409);
    assert.equal(r.json.fehler[0].code, 'GESPERRT');
    assert.equal(r.json.grund, 'zeitraum_festgeschrieben');
  }
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});

test('Datum in einem anderen Voranmeldungszeitraum als die Zahlung: Pflichtbestätigung; Datum in der Zukunft: abgelehnt', async () => {
  const { rufe } = umgebung({ b1: BELEG() });
  const r = await rufe('b1', ANG({ rechnungsdatum: '2026-09-28', leistungsdatum: '2026-09-28' }), BEST);
  assert.equal(grund(r), 'datum_abweichung_bestaetigung_fehlt');
  assert.equal(r.json.referenz_datum, '2026-10-15');
  assert.equal(grund(await rufe('b1', ANG({ rechnungsdatum: '2026-12-01' }), BEST)), 'datum_ungueltig');
  const ok = await rufe('b1', ANG({ rechnungsdatum: '2026-09-28', leistungsdatum: '2026-09-28' }), { ...BEST, datum_abweichung_bestaetigt: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('Vorbelegung (signiert): Vorschau nennt die Quelle; weniger 19 % als die Plattform meldet = Pflichtbestätigung; ungültige Signatur = nur Nutzerwerte mit Bestätigung', async () => {
  const pd = { plattform: 'mollie', fall: 'inland', plattform_steuer: { quelle: 'mollie', saetze: [1900, 700], positionen: [{ satz_bp: 1900, brutto_cent: 3570, netto_cent: 3000, ust_cent: 570 }, { satz_bp: 700, brutto_cent: 2380, netto_cent: 2224, ust_cent: 156 }] } };
  const { vorschau, rufe } = umgebung({ b1: BELEG({ plattform_daten: pd }) });
  const v = await vorschau('b1', ANG());
  assert.deepEqual(v.json.vorschau.vorbelegung, { quelle: 'plattform_fremd', positionen: POS });
  assert.equal(v.json.vorschau.abweichung_bestaetigung_noetig, false);
  const weniger = [{ satz_bp: 1900, betrag_cent: 2000 }, { satz_bp: 700, betrag_cent: 3950 }];
  assert.equal((await vorschau('b1', ANG({ positionen: weniger }))).json.vorschau.abweichung_bestaetigung_noetig, true);
  assert.equal(grund(await rufe('b1', ANG({ positionen: weniger }), BEST)), 'abweichung_bestaetigung_fehlt');
  assert.equal((await rufe('b1', ANG({ positionen: weniger }), { ...BEST, abweichung_bestaetigt: true })).status, 200);
  // Signatur ungültig (Plattformdaten nachträglich verändert)
  const u = umgebung({});
  u.fs.setze(P('b9'), { ...signiert(UID, 'b9', BELEG({ plattform_daten: pd })), plattform_daten: { ...pd, fall: 'inland', ref: 'x' } });
  const r = await u.rufe('b9', ANG(), BEST);
  assert.equal(grund(r), 'nur_nutzerwerte_bestaetigung_fehlt');
  const vu = await u.vorschau('b9', ANG());
  assert.equal(vu.json.vorschau.nur_nutzerwerte, true);
  assert.equal(vu.json.vorschau.vorbelegung, null);
  assert.equal((await u.rufe('b9', ANG(), { ...BEST, nur_nutzerwerte: true })).status, 200);
});

// ---------------------------------------------------------------------------------------------
// F7: Altbelege ohne Feld fremd
// ---------------------------------------------------------------------------------------------
test('F7: Altbeleg ohne Feld fremd (Text „nicht in Euro umgerechnet“): klärbar mit Beträgen je Satz; fremd wird nachgebildet und endgültig; Rücknahme entfernt es wieder', async () => {
  const alt = BELEG({ quelle: 'stripe_webhook', buchungstext: `pi_1 · ${HINWEIS_FREMD} · ${HINWEIS_OFFEN}` });
  delete alt.fremd;
  const { fs, rufe, zurueck } = umgebung({ b1: alt });
  const vorher = fs.lies(P('b1'));
  assert.equal(grund(await rufe('b1', { rechnungsdatum: '2026-10-15' }, BEST)), 'positionen_fehlen', 'ohne Satz am Beleg braucht es die Beträge je Satz');
  const r = await rufe('b1', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 5950 }] }, BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.deepEqual([d.betrag, d.betrag_netto, d.mwst_satz], [53.12, 44.64, '19']);
  assert.deepEqual([d.fremd.status, d.fremd.waehrung, d.fremd.betrag_cent, d.fremd.nachgebildet, d.fremd.satz_bp], ['endgueltig', 'USD', 5950, true, 1900]);
  assert.equal(K.fremdGueltig(d.fremd), true);
  assert.ok(!wirkungen(d, 'b1').some((w) => w.status === 'ausgeschlossen'));
  const z = await zurueck('b1');
  assert.equal(z.status, 200, JSON.stringify(z.json));
  assert.deepEqual(fs.lies(P('b1')), vorher);
});

// ---------------------------------------------------------------------------------------------
// Rücknahme
// ---------------------------------------------------------------------------------------------
test('Rücknahme: stellt den Beleg genau wie vorher her (Altfelder, fremd, kein Steuerteil), auch mit Schalter aus; zweiter Aufruf = nicht_geklaert', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG() });
  const vorher = fs.lies(P('b1'));
  assert.equal((await rufe('b1', ANG(), BEST)).status, 200);
  fs.setze('config/features', { kern_max: 'aus', features: {} }); // Notaus sperrt den Rückweg nie
  const r = await zurueck('b1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zurueckgenommen');
  assert.deepEqual(fs.lies(P('b1')), vorher);
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'beleg_fremd_klaerung_zuruecknehmen');
  assert.ok(audit);
  const r2 = await zurueck('b1');
  assert.equal(r2.status, 409);
  assert.equal(grund(r2), 'nicht_geklaert');
});

test('Rücknahme: nicht nach späterer Bearbeitung, nicht in festgeschriebenen Zeiträumen, nicht bei Klärungen anderer Art, nicht bei verknüpfter Erstattung', async () => {
  const a = umgebung({ b1: BELEG() });
  await a.rufe('b1', ANG(), BEST);
  const d = a.fs.lies(P('b1'));
  a.fs.setze(P('b1'), { ...d, kategorie: 'Einnahmen 7%' });
  assert.equal(grund(await a.zurueck('b1')), 'beleg_veraendert');
  const kurs = umgebung({ b1: BELEG() });
  await kurs.rufe('b1', ANG(), BEST);
  const dk = kurs.fs.lies(P('b1'));
  kurs.fs.setze(P('b1'), { ...dk, fremd: { ...dk.fremd, kurs: '1.1513', kurs_monat: '2026-09' } });
  assert.equal(grund(await kurs.zurueck('b1')), 'beleg_veraendert', 'fremd nach der Klärung geändert');
  const f = umgebung({ b1: BELEG() });
  await f.rufe('b1', ANG(), BEST);
  f.fs.setze(`users/${UID}/festschreibung/ust-2026-Q4`, { status: 'festgeschrieben' });
  const rf = await f.zurueck('b1');
  assert.equal(rf.json.fehler[0].code, 'GESPERRT');
  const e = umgebung({ b1: BELEG() });
  await e.rufe('b1', ANG(), BEST);
  e.fs.setze(P('e1'), { typ: 'rechnung_eingehend', betrag: 10, ursprung_id: 'b1', quelle: 'mollie_webhook' });
  assert.equal(grund(await e.zurueck('b1')), 'erstattung_verknuepft');
  // Klärung des P2-Dialogs (art klaerungsdialog) nimmt diese Aktion nicht zurück
  const p2 = umgebung({ b1: { ...BELEG(), schema_version: 2, steuer: { steuerfall: 'A_INLAND_19', migration: { klaerung: { art: 'klaerungsdialog', legacy_vorher: {} } } } } });
  assert.equal(grund(await p2.zurueck('b1')), 'nicht_geklaert');
});
