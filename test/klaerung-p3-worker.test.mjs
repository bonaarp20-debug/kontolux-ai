// Klärungsweg P3, Worker-Teil: (1) Versand-Datenquelle K1 (plattform_steuer.versand aus shipping_lines, signiert; beleg_klaeren liefert versand_vorschlag ohne Zutun des Aufrufers),
// (2) Kategorie in angaben (Whitelist, Rücknahme), (3) update_time in der Vorschau-Antwort und beleg_geaendert, (4) Notaus: Rücknahme läuft auch bei Schalter aus und Kern-Notaus,
// Klärung stoppt bei Kern-Notaus. In-Memory-Firestore, keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, versandAusPlattform, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { plattformDatenSignieren } from '../regel/plattform-signatur.js';
import { plattformAuswerten, plattformSteuerAusEvent, PLATTFORM_STEUER_SCHLUESSEL, VERSAND_SCHLUESSEL } from '../regel/plattform.js';
import { steuerGueltig } from '../regel/drift.js';
import { featureAktiv, configBereinigen, configFuerKonto, FEATURES_KONTEN_NAMEN } from '../regel/gemeinsam.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerKlaerenP3W0000000001';
const FREMD = 'nutzerKlaerenP3W0000000099';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU_PROFIL = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const P = (id, uid = UID) => `users/${uid}/dokumente/${id}`;
const HINWEIS_A = 'Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.';
const BELEG = (betrag, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag, betrag_netto: betrag, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99001',
  buchungstext: `Shopify-Bestellung #4001 · ${HINWEIS_A}`, createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }], ...extra });
// Buch 7 % (15,00) + T-Shirt 19 % (20,00) + Versand nur 19 % (5,00), brutto 40,00
const ANG_BUCH = (extra = {}) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2500 }, { satz_bp: 700, brutto_cent: 1500 }], ...extra });
const SHOP_BUCH = (extra = {}) => ({
  id: 7001, name: '#7001', currency: 'EUR', total_price: '40.00', total_tax: '4.97', taxes_included: true, processed_at: '2026-10-26T10:00:00+01:00',
  billing_address: { country_code: 'DE' }, shipping_address: { country_code: 'DE' },
  line_items: [
    { title: 'Buch', price: '15.00', quantity: 1, tax_lines: [{ title: 'MwSt', price: '0.98', rate: 0.07 }] },
    { title: 'T-Shirt', price: '20.00', quantity: 1, tax_lines: [{ title: 'MwSt', price: '3.19', rate: 0.19 }] },
  ],
  shipping_lines: [{ title: 'DHL', price: '5.00', discount_allocations: [], tax_lines: [{ title: 'MwSt', price: '0.80', rate: 0.19 }] }],
  tax_lines: [{ title: 'MwSt', price: '3.99', rate: 0.19 }, { title: 'MwSt', price: '0.98', rate: 0.07 }],
  ...extra,
});
let n = 0;
const ENV = { PLATTFORM_DATEN_HMAC_KEY: 'k'.repeat(40) };
function umgebung(belege, { features = { klaerungsdialog: 'an' }, kern = 'schatten', profil = PROFIL, fremd = {}, fest = [] } = {}) {
  const fs = fakeFirestore();
  if (features) fs.setze('config/features', { kern_max: kern, features });
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const [id, d] of Object.entries(fremd)) fs.setze(P(id, FREMD), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (beleg_id, angaben, extra = {}) => {
    const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `kl-${String(++n).padStart(6, '0')}`, beleg_id, angaben, bestaetigt: true, ...extra }, ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  const vorschau = (beleg_id, angaben, extra = {}) => rufe(beleg_id, angaben, { modus: 'vorschau', bestaetigt: undefined, ...extra });
  const zurueck = async (beleg_id, extra = {}) => {
    const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `zu-${String(++n).padStart(6, '0')}`, beleg_id, bestaetigt: true, ...extra }, ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe, vorschau, zurueck, deps };
}
const grund = (r) => r.json.grund;
const kanon = (x) => (Array.isArray(x) ? x.map(kanon) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, kanon(x[k])])) : x);
const ohneAudit = (fs, id) => JSON.stringify(kanon(fs.lies(P(id))));
const auditListe = (fs) => fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p));
async function updateTimeVon(fs, id) {
  const r = await fs.fetchFn(`https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents/${P(id)}`, { headers: { Authorization: 'Bearer t' } });
  return (await r.json()).updateTime;
}
async function signiertAus(pd, id, betrag, extra = {}) {
  const sig = await plattformDatenSignieren(ENV, UID, id, pd);
  assert.ok(sig);
  return BELEG(betrag, { plattform_daten: pd, plattform_daten_sig: sig, ...extra });
}
const pdBuch = (mitVersand = true, payload = SHOP_BUCH()) => {
  const r = plattformAuswerten('shopify', payload, { waehrung: 'EUR', leistungDatum: '2026-10-26', mitVersand });
  assert.equal(r.fall, 'inland');
  return r.daten;
};

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Versand-Datenquelle (K1): plattform.js
// ═══════════════════════════════════════════════════════════════════════════════
test('K1 Quelle: mit mitVersand steht der Versandanteil je Satz (Brutto, Netto, Steuer) in plattform_steuer.versand; Positionen und alles andere unverändert', () => {
  const mit = pdBuch(true);
  const ohne = pdBuch(false);
  assert.deepEqual(mit.plattform_steuer.versand, [{ satz_bp: 1900, brutto_cent: 500, netto_cent: 420, ust_cent: 80 }]);
  assert.deepEqual(mit.plattform_steuer.positionen, [{ satz_bp: 1900, brutto_cent: 2500, netto_cent: 2101, ust_cent: 399 }, { satz_bp: 700, brutto_cent: 1500, netto_cent: 1402, ust_cent: 98 }]);
  const { versand, ...restMit } = mit.plattform_steuer;
  assert.deepEqual(restMit, ohne.plattform_steuer);
  assert.deepEqual({ ...mit, plattform_steuer: restMit }, ohne);
  assert.ok(PLATTFORM_STEUER_SCHLUESSEL.includes('versand'));
  assert.deepEqual([...VERSAND_SCHLUESSEL].sort(), ['brutto_cent', 'netto_cent', 'satz_bp', 'ust_cent']);
});

test('K1 Rückfall: ohne mitVersand (auch ohne opts) kein Feld versand, Ergebnis Byte für Byte gleich zum bisherigen Aufruf', () => {
  const a = JSON.stringify(plattformAuswerten('shopify', SHOP_BUCH(), { waehrung: 'EUR' }));
  const b = JSON.stringify(plattformAuswerten('shopify', SHOP_BUCH(), { waehrung: 'EUR', mitVersand: false }));
  assert.equal(a, b);
  assert.ok(!a.includes('versand"'), 'kein Versandfeld');
  assert.ok(!JSON.stringify(plattformSteuerAusEvent('shopify', SHOP_BUCH())).includes('versand'));
});

test('K1 Quelle: kein Versand, Gratisversand, Summe passt nicht, Netto-Preise (taxes_included false), zwei Versandsätze, Erstattung', () => {
  const ohne = SHOP_BUCH({ shipping_lines: [], total_price: '35.00', total_tax: '4.17' });
  assert.equal(plattformAuswerten('shopify', ohne, { mitVersand: true }).daten.plattform_steuer.versand, undefined);
  const gratis = SHOP_BUCH({ shipping_lines: [{ title: 'frei', price: '0.00', tax_lines: [] }], total_price: '35.00' });
  assert.equal(plattformAuswerten('shopify', gratis, { mitVersand: true }).daten.plattform_steuer.versand, undefined);
  const falsch = SHOP_BUCH({ total_price: '99.00' });
  const f = plattformAuswerten('shopify', falsch, { mitVersand: true }).daten.plattform_steuer;
  assert.equal(f.versand, undefined, 'Summe passt nicht: keine Positionen, kein Versand');
  assert.equal(f.summe_passt, false);
  const netto = SHOP_BUCH({ taxes_included: false, total_price: '45.80',
    line_items: [{ title: 'Buch', price: '15.00', quantity: 1, tax_lines: [{ price: '1.05', rate: 0.07 }] }, { title: 'Shirt', price: '20.00', quantity: 1, tax_lines: [{ price: '3.80', rate: 0.19 }] }],
    shipping_lines: [{ title: 'DHL', price: '5.00', tax_lines: [{ price: '0.95', rate: 0.19 }] }] });
  assert.deepEqual(plattformAuswerten('shopify', netto, { mitVersand: true }).daten.plattform_steuer.versand, [{ satz_bp: 1900, brutto_cent: 595, netto_cent: 500, ust_cent: 95 }]);
  const zwei = SHOP_BUCH({ shipping_lines: [{ title: 'A', price: '3.00', tax_lines: [{ price: '0.48', rate: 0.19 }] }, { title: 'B', price: '2.00', tax_lines: [{ price: '0.13', rate: 0.07 }] }] });
  assert.equal(plattformAuswerten('shopify', zwei, { mitVersand: true }).daten.plattform_steuer.versand.length, 2);
  const erst = plattformAuswerten('shopify', { refund_line_items: [{ line_item: { tax_lines: [{ rate: 0.19 }] }, subtotal: '10.00', total_tax: '1.90' }], shipping_lines: [{ price: '5.00' }] }, { mitVersand: true });
  assert.equal(JSON.stringify(erst).includes('"versand":'), false, 'Erstattung trägt keinen Versand');
  const mollie = plattformAuswerten('mollie', { lines: [{ totalAmount: { value: '10.00' }, vatAmount: { value: '1.60' }, vatRate: '19.00' }], shipping_lines: [{ price: '5.00' }] }, { mitVersand: true });
  assert.equal(JSON.stringify(mollie.daten).includes('"versand":'), false, 'nur Shopify');
});

// ═══════════════════════════════════════════════════════════════════════════════
// 1b. versandAusPlattform (rein) und beleg_klaeren
// ═══════════════════════════════════════════════════════════════════════════════
test('versandAusPlattform: Ware je Satz = Positionen minus Versand; Grenzfälle liefern null', () => {
  const pd = pdBuch(true);
  assert.deepEqual(versandAusPlattform(pd, 4000), { versand_brutto_cent: 500, versand_satz_bp: 1900, ware: [{ satz_bp: 1900, brutto_cent: 2000 }, { satz_bp: 700, brutto_cent: 1500 }] });
  assert.equal(versandAusPlattform(pd, 4001), null, 'Summe der Positionen passt nicht zum Betrag des Belegs');
  assert.equal(versandAusPlattform(pdBuch(false), 4000), null, 'kein Versandfeld (Altbeleg)');
  assert.equal(versandAusPlattform(null, 4000), null);
  const klon = (f) => { const c = structuredClone(pd); f(c.plattform_steuer); return c; };
  assert.equal(versandAusPlattform(klon((s) => { s.versand = [...s.versand, { satz_bp: 700, brutto_cent: 100, netto_cent: 93, ust_cent: 7 }]; }), 4000), null, 'Versand mit zwei Sätzen ist schon aufgeteilt');
  assert.equal(versandAusPlattform(klon((s) => { s.versand = [{ satz_bp: 1900, brutto_cent: 2600, netto_cent: 2185, ust_cent: 415 }]; }), 4000), null, 'Versand größer als die Summe des Satzes');
  assert.equal(versandAusPlattform(klon((s) => { s.versand = [{ satz_bp: 0, brutto_cent: 500, netto_cent: 500, ust_cent: 0 }]; }), 4000), null, '0 %');
  assert.equal(versandAusPlattform(klon((s) => { s.versand = [{ satz_bp: 1900, brutto_cent: 0, netto_cent: 0, ust_cent: 0 }]; }), 4000), null);
  // Ware nur in dem Satz, den der Versand schon trägt: nichts zu entscheiden
  const einSatz = klon((s) => { s.positionen = [{ satz_bp: 1900, brutto_cent: 4000, netto_cent: 3361, ust_cent: 639 }]; });
  assert.equal(versandAusPlattform(einSatz, 4000), null);
});

test('K1 beleg_klaeren Vorschau: Buch 7 % + T-Shirt 19 % + Versand nur 19 %: Vorschlag anteilig nach Warenwert, Summe auf den Cent, ohne dass der Aufrufer die Ware mitliefert; nichts geschrieben', async () => {
  const { fs, vorschau } = umgebung({ b1: await signiertAus(pdBuch(true), 'b1', 40) });
  const vorher = ohneAudit(fs, 'b1');
  const r = await vorschau('b1', ANG_BUCH());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const v = r.json.versand_vorschlag;
  assert.ok(v, 'versand_vorschlag fehlt');
  assert.deepEqual(v.positionen, [{ satz_bp: 1900, brutto_cent: 286 }, { satz_bp: 700, brutto_cent: 214 }]);
  assert.equal(v.positionen.reduce((a, p) => a + p.brutto_cent, 0), 500);
  assert.equal(v.quelle, 'plattform');
  assert.deepEqual(v.versand, { satz_bp: 1900, brutto_cent: 500 });
  assert.deepEqual(v.ware, [{ satz_bp: 1900, brutto_cent: 2000 }, { satz_bp: 700, brutto_cent: 1500 }]);
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  assert.equal(auditListe(fs).length, 0);
});

test('K1: der Vorschlag wird nie gebucht: die geklärte Antwort und das Dokument tragen keinen Versandvorschlag und keine Versandzahlen', async () => {
  const { fs, rufe } = umgebung({ b1: await signiertAus(pdBuch(true), 'b1', 40) });
  const r = await rufe('b1', ANG_BUCH());
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(r.json.versand_vorschlag, undefined);
  const d = fs.lies(P('b1'));
  assert.deepEqual(d.steuer.positionen.map((p) => [p.satz_bp, p.netto_cent + p.ust_cent]), [[1900, 2500], [700, 1500]], 'gebucht wird, was der Nutzer geschickt hat');
  assert.equal(JSON.stringify(d.steuer).includes('versand'), false);
});

test('K1 Rückfall: Beleg ohne Versandfeld (Altbeleg, gültig signiert) oder ohne Plattformdaten: Antwort ohne versand_vorschlag, alles wie vorher', async () => {
  const alt = await signiertAus(pdBuch(false), 'b1', 40);
  const { vorschau } = umgebung({ b1: alt, b2: BELEG(40) });
  const a = await vorschau('b1', ANG_BUCH());
  assert.equal(a.status, 200);
  assert.ok(!('versand_vorschlag' in a.json));
  const b = await vorschau('b2', ANG_BUCH());
  assert.ok(!('versand_vorschlag' in b.json));
  // vom Aufrufer gelieferter Versand gilt wie bisher (nur Vorschlag, ohne quelle)
  const c = await vorschau('b2', ANG_BUCH(), { versand: { brutto_cent: 500, ware: [{ satz_bp: 1900, brutto_cent: 2000 }, { satz_bp: 700, brutto_cent: 1500 }] } });
  assert.equal(c.json.versand_vorschlag.quelle, undefined);
  assert.equal(c.json.versand_vorschlag.positionen.reduce((s, p) => s + p.brutto_cent, 0), 500);
});

test('K1 Signatur: Versandfeld nachträglich geändert oder ohne Signatur = keine Plattformdaten, kein Vorschlag (nur Nutzerwerte); mit Signatur über die neue Form gültig', async () => {
  const pd = pdBuch(true);
  const sig = await plattformDatenSignieren(ENV, UID, 'b1', pd);
  const gefaelscht = structuredClone(pd);
  gefaelscht.plattform_steuer.versand[0].brutto_cent = 100;
  gefaelscht.plattform_steuer.versand[0].netto_cent = 84;
  gefaelscht.plattform_steuer.versand[0].ust_cent = 16;
  const { vorschau } = umgebung({ b1: BELEG(40, { plattform_daten: gefaelscht, plattform_daten_sig: sig }), b2: BELEG(40, { plattform_daten: pd }), b3: await signiertAus(pd, 'b3', 40) });
  for (const id of ['b1', 'b2']) {
    const r = await vorschau(id, ANG_BUCH());
    assert.equal(r.status, 200, id);
    assert.equal(r.json.vorschau.nur_nutzerwerte, true, id);
    assert.ok(!('versand_vorschlag' in r.json), id);
  }
  const ok = await vorschau('b3', ANG_BUCH());
  assert.equal(ok.json.vorschau.nur_nutzerwerte, false);
  assert.ok(ok.json.versand_vorschlag);
});

test('K1: Versand und Positionen passen nicht zum Betrag des Belegs: kein Vorschlag (nie raten)', async () => {
  const { vorschau } = umgebung({ b1: await signiertAus(pdBuch(true), 'b1', 41) });
  const r = await vorschau('b1', { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2600 }, { satz_bp: 700, brutto_cent: 1500 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!('versand_vorschlag' in r.json));
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Kategorie
// ═══════════════════════════════════════════════════════════════════════════════
test('Kategorie: Einnahmen 19 % und 7 % werden geschrieben (Beleg und Steuerteil), Drift gültig, Rücknahme stellt den Vorzustand genau her (ohne und mit alter Kategorie)', async () => {
  for (const alt of [undefined, 'Einnahmen']) {
    const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5, alt ? { kategorie: alt } : {}) });
    const vorher = ohneAudit(fs, 'b1');
    const r = await rufe('b1', ANG({ kategorie: 'Einnahmen 19%' }));
    assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
    const d = fs.lies(P('b1'));
    assert.equal(d.kategorie, 'Einnahmen 19%');
    assert.equal(d.steuer.kategorie, 'Einnahmen 19%');
    assert.equal(steuerGueltig(d, 'b1', PROFIL).gueltig, true);
    assert.equal(d.steuer.migration.legacy_hash, K.legacyHash(d));
    assert.equal(d.steuer.migration.klaerung.legacy_vorher.kategorie, alt === undefined ? null : alt);
    assert.equal((await zurueck('b1')).json.code, 'zurueckgenommen');
    assert.equal(ohneAudit(fs, 'b1'), vorher, `Rundreise mit alter Kategorie ${alt}`);
  }
  const { fs, rufe } = umgebung({ b1: BELEG(10.7) });
  const r7 = await rufe('b1', { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 700, brutto_cent: 1070 }], kategorie: 'Einnahmen 7%' });
  assert.equal(r7.json.code, 'geklaert', JSON.stringify(r7.json));
  assert.equal(fs.lies(P('b1')).kategorie, 'Einnahmen 7%');
});

test('Kategorie ohne Angabe: Dokument und Rücknahmedaten genau wie bisher (kein Feld kategorie, kein Schlüssel in legacy_vorher), alte Kategorie bleibt', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5), b2: BELEG(34.5, { kategorie: 'Einnahmen' }) });
  await rufe('b1', ANG());
  const d = fs.lies(P('b1'));
  assert.equal('kategorie' in d, false);
  assert.equal('kategorie' in d.steuer.migration.klaerung.legacy_vorher, false);
  await rufe('b2', ANG());
  assert.equal(fs.lies(P('b2')).kategorie, 'Einnahmen');
  assert.equal((await zurueck('b2')).json.code, 'zurueckgenommen');
  assert.equal(fs.lies(P('b2')).kategorie, 'Einnahmen');
});

test('Kategorie Whitelist: nur Einnahmen 19 % / 7 % (Regelbesteuerung) und nur passend zu den Sätzen; alles andere 409 kategorie_unzulaessig bzw. kategorie_passt_nicht_zum_satz, nichts geschrieben', async () => {
  const schlecht = ['Wareneinkauf 19%', 'Einnahmen steuerfrei', 'Einnahmen EU-Privatkunden (OSS)', 'Vereinnahmte Umsatzsteuer', 'Umsatzsteuer-Erstattung', 'Kassendifferenz (Überschuss)', 'Sonstiges', 'einnahmen 19%', 'Einnahmen 19% ', 'Frei erfundene Kategorie', 'Einnahmen'];
  const { fs, rufe, vorschau } = umgebung({ b1: BELEG(34.5) });
  const vorher = ohneAudit(fs, 'b1');
  for (const k of schlecht) {
    const r = await rufe('b1', ANG({ kategorie: k }));
    assert.equal(r.status, 409, k); assert.equal(grund(r), 'kategorie_unzulaessig', k);
    const v = await vorschau('b1', ANG({ kategorie: k }));
    assert.equal(grund(v), 'kategorie_unzulaessig', `Vorschau ${k}`);
  }
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  assert.equal(auditListe(fs).length, 0);
  // Satz passt nicht: nur 7 % im Beleg, Kategorie Einnahmen 19 %
  const e7 = umgebung({ e7: BELEG(10.7) });
  const r = await e7.rufe('e7', { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 700, brutto_cent: 1070 }], kategorie: 'Einnahmen 19%' });
  assert.equal(r.status, 409); assert.equal(grund(r), 'kategorie_passt_nicht_zum_satz');
  assert.equal(e7.fs.lies(P('e7')).steuer, undefined);
  // Form: kein Text
  for (const k of [5, null, '', ['Einnahmen 19%'], {}]) assert.equal((await rufe('b1', ANG({ kategorie: k }))).status, 400, JSON.stringify(k));
});

test('Kategorie Kleinunternehmer: nur Einnahmen steuerfrei, Rücknahme stellt her', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5) }, { profil: KU_PROFIL });
  const vorher = ohneAudit(fs, 'b1');
  const falsch = await rufe('b1', { rechnungsdatum: '2026-10-26', ku_einnahme: true, kategorie: 'Einnahmen 19%' }, { ku_warnung_bestaetigt: true });
  assert.equal(falsch.status, 409); assert.equal(grund(falsch), 'kategorie_unzulaessig');
  const ok = await rufe('b1', { rechnungsdatum: '2026-10-26', ku_einnahme: true, kategorie: 'Einnahmen steuerfrei' }, { ku_warnung_bestaetigt: true });
  assert.equal(ok.json.code, 'geklaert', JSON.stringify(ok.json));
  assert.equal(fs.lies(P('b1')).kategorie, 'Einnahmen steuerfrei');
  assert.equal((await zurueck('b1')).json.code, 'zurueckgenommen');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
});

test('Kategorie: Vorschau meldet die gewählte Kategorie und schreibt nichts', async () => {
  const { fs, vorschau } = umgebung({ b1: BELEG(34.5) });
  const vorher = ohneAudit(fs, 'b1');
  const r = await vorschau('b1', ANG({ kategorie: 'Einnahmen 7%' }));
  assert.equal(r.json.vorschau.kategorie, 'Einnahmen 7%');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  assert.ok(!('kategorie' in (await vorschau('b1', ANG())).json.vorschau));
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. update_time
// ═══════════════════════════════════════════════════════════════════════════════
test('update_time: die Vorschau-Antwort liefert die Versionskennung des Belegs; Speichern damit klappt', async () => {
  const { fs, vorschau, rufe } = umgebung({ b1: BELEG(34.5) });
  const v = await vorschau('b1', ANG());
  assert.equal(typeof v.json.update_time, 'string');
  assert.equal(v.json.update_time, await updateTimeVon(fs, 'b1'));
  const r = await rufe('b1', ANG(), { update_time: v.json.update_time });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
});

test('update_time: Beleg zwischen Vorschau und Speichern geändert = 409 beleg_geaendert, nichts geschrieben, kein Audit; Idempotenz mit anfrage_id hat Vorrang', async () => {
  const { fs, vorschau, rufe } = umgebung({ b1: BELEG(34.5) });
  const v = await vorschau('b1', ANG());
  fs.setze(P('b1'), { ...BELEG(34.5), buchungstext: `Shopify-Bestellung #4001 · ${HINWEIS_A} · geändert` });
  const stand = ohneAudit(fs, 'b1');
  const r = await rufe('b1', ANG(), { update_time: v.json.update_time });
  assert.equal(r.status, 409); assert.equal(grund(r), 'beleg_geaendert');
  assert.equal(ohneAudit(fs, 'b1'), stand);
  assert.equal(auditListe(fs).length, 0);
  // neue Vorschau, speichern, Wiederholung mit derselben anfrage_id und der alten update_time: bereits_geklaert
  const v2 = await vorschau('b1', ANG());
  const id = 'kl-p3w-wiederholung';
  assert.equal((await rufe('b1', ANG(), { anfrage_id: id, update_time: v2.json.update_time })).json.code, 'geklaert');
  const wieder = await rufe('b1', ANG(), { anfrage_id: id, update_time: v2.json.update_time });
  assert.equal(wieder.status, 200); assert.equal(wieder.json.code, 'bereits_geklaert');
  // andere anfrage_id mit der alten update_time: der Beleg hat sich geändert
  const andere = await rufe('b1', ANG(), { update_time: v2.json.update_time });
  assert.equal(andere.status, 409); assert.equal(grund(andere), 'beleg_geaendert');
});

test('update_time: Änderung zwischen Lesen und Schreiben (Vorbedingung im Commit) = 409 PARALLELER_AUFRUF, nichts geschrieben', async () => {
  const { fs, vorschau, rufe } = umgebung({ b1: BELEG(34.5) });
  const v = await vorschau('b1', ANG());
  let einmal = false;
  fs.haken.vorCommit = () => { if (!einmal) { einmal = true; fs.setze(P('b1'), { ...BELEG(34.5), name: 'x' }); } };
  const r = await rufe('b1', ANG(), { update_time: v.json.update_time });
  assert.equal(r.status, 409);
  assert.equal(r.json.fehler[0].code, 'PARALLELER_AUFRUF');
  assert.equal(fs.lies(P('b1')).steuer, undefined);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Notaus: Rücknahme läuft immer, Klärung hängt am Schalter und am Kern
// ═══════════════════════════════════════════════════════════════════════════════
test('Notaus: Schalter klaerungsdialog aus (oder Konfiguration weg): Rücknahme eines geklärten Belegs = 200 und Dokument im Vorzustand; Klärung = 503', async () => {
  for (const wie of ['aus', 'fehlt', 'konfig_weg']) {
    const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5), b2: BELEG(34.5) });
    const vorher = ohneAudit(fs, 'b1');
    assert.equal((await rufe('b1', ANG())).json.code, 'geklaert');
    if (wie === 'aus') fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'aus' } });
    else if (wie === 'fehlt') fs.setze('config/features', { kern_max: 'schatten', features: {} });
    else fs.docs.delete('config/features');
    const sperre = await rufe('b2', ANG());
    assert.equal(sperre.status, 503, wie); assert.equal(sperre.json.fehler[0].grund, 'FEATURE_AUS');
    const r = await zurueck('b1');
    assert.equal(r.status, 200, `${wie}: ${JSON.stringify(r.json)}`);
    assert.equal(r.json.code, 'zurueckgenommen');
    assert.equal(ohneAudit(fs, 'b1'), vorher, `${wie}: byte-gleich im Vorzustand`);
    assert.ok(auditListe(fs).some((x) => x.aktion === 'beleg_klaerung_zuruecknehmen'));
  }
});

test('Notaus: ohne Rücknahmedaten bleibt es 409 nicht_geklaert (auch bei Schalter aus); Besitz, Festschreibung, update_time und Profil gelten weiter', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5), b3: BELEG(34.5) }, { fremd: { f1: BELEG(34.5) } });
  await rufe('b1', ANG());
  fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'aus' } });
  const nie = await zurueck('b3');
  assert.equal(nie.status, 409); assert.equal(grund(nie), 'nicht_geklaert');
  assert.equal((await zurueck('f1')).status, 404, 'fremder Beleg sieht aus wie fehlend');
  const alt = await zurueck('b1', { update_time: '2020-01-01T00:00:00.000000Z' });
  assert.equal(alt.status, 409); assert.equal(grund(alt), 'beleg_geaendert');
  fs.setze(`users/${UID}/festschreibung/ust-2026-Q4`, { status: 'festgeschrieben' });
  const stand = ohneAudit(fs, 'b1');
  const fest = await zurueck('b1');
  assert.equal(fest.status, 409); assert.equal(fest.json.fehler[0].code, 'GESPERRT');
  assert.equal(ohneAudit(fs, 'b1'), stand);
  const ohneProfil = umgebung({ b1: BELEG(34.5) }, { profil: null });
  assert.equal((await ohneProfil.zurueck('b1')).json.fehler[0].code, 'PROFIL_NICHT_BESTAETIGT');
});

test('Kern-Notaus: kern_max aus stoppt Klärung und Vorschau (503, nichts geschrieben); kern_max schatten und an klären; Rücknahme läuft bei kern_max aus', async () => {
  const cfg = configBereinigen({ kern_max: 'aus', features: { klaerungsdialog: 'an' } });
  assert.equal(featureAktiv(cfg, 'klaerungsdialog'), false);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'schatten', features: { klaerungsdialog: 'an' } }), 'klaerungsdialog'), true);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'an', features: { klaerungsdialog: 'an' } }), 'klaerungsdialog'), true);
  const aus = umgebung({ b1: BELEG(34.5) }, { kern: 'aus' });
  const vorher = ohneAudit(aus.fs, 'b1');
  for (const f of [aus.rufe, aus.vorschau]) {
    const r = await f('b1', ANG());
    assert.equal(r.status, 503); assert.equal(r.json.fehler[0].grund, 'FEATURE_AUS');
  }
  assert.equal(ohneAudit(aus.fs, 'b1'), vorher);
  assert.equal(auditListe(aus.fs).length, 0);
  for (const kern of ['schatten', 'an']) {
    const e = umgebung({ b1: BELEG(34.5) }, { kern });
    assert.equal((await e.rufe('b1', ANG())).json.code, 'geklaert', kern);
  }
  // Rücknahme bei kern_max aus: stellt nur den Vorzustand her
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG(34.5) });
  const v0 = ohneAudit(fs, 'b1');
  await rufe('b1', ANG());
  fs.setze('config/features', { kern_max: 'aus', features: { klaerungsdialog: 'an' } });
  const r = await zurueck('b1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(ohneAudit(fs, 'b1'), v0);
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Kontenliste für klaerungsdialog (Pilotkonto-Gate)
// ═══════════════════════════════════════════════════════════════════════════════
test('Kontenliste: features_konten.klaerungsdialog gilt nur für das genannte Konto; ohne Eintrag alle; Name fehlt = aus; Rücknahme bleibt für jedes Konto offen', async () => {
  assert.ok(FEATURES_KONTEN_NAMEN.includes('klaerungsdialog'));
  const cfg = (liste) => configBereinigen({ kern_max: 'schatten', features: { klaerungsdialog: 'an' }, ...(liste === undefined ? {} : { features_konten: { klaerungsdialog: liste } }) });
  assert.equal(featureAktiv(configFuerKonto(cfg([UID]), UID), 'klaerungsdialog'), true);
  assert.equal(featureAktiv(configFuerKonto(cfg([UID]), FREMD), 'klaerungsdialog'), false);
  assert.equal(featureAktiv(configFuerKonto(cfg([]), UID), 'klaerungsdialog'), false, 'leere Liste = niemand');
  assert.equal(featureAktiv(configFuerKonto(cfg(undefined), FREMD), 'klaerungsdialog'), true, 'ohne Eintrag: alle (wie bisher)');
  assert.equal(featureAktiv(configFuerKonto(configBereinigen({ kern_max: 'schatten', features: {}, features_konten: { klaerungsdialog: [UID] } }), UID), 'klaerungsdialog'), false, 'Name fehlt = aus');
  // Aktion: Konto auf der Liste klärt, Konto nicht auf der Liste 503
  const auf = umgebung({ b1: BELEG(34.5) });
  auf.fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an' }, features_konten: { klaerungsdialog: [UID] } });
  assert.equal((await auf.rufe('b1', ANG())).json.code, 'geklaert');
  const nicht = umgebung({ b1: BELEG(34.5) });
  nicht.fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an' }, features_konten: { klaerungsdialog: [FREMD] } });
  const r = await nicht.rufe('b1', ANG());
  assert.equal(r.status, 503); assert.equal(r.json.fehler[0].grund, 'FEATURE_AUS');
  // Rücknahme eines geklärten Belegs läuft auch, wenn das Konto von der Liste genommen wurde
  auf.fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an' }, features_konten: { klaerungsdialog: [FREMD] } });
  assert.equal((await auf.zurueck('b1')).json.code, 'zurueckgenommen');
});
