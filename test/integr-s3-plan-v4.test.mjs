// Stufe 3, B6: Nachzug auf den Datenvertrag Version 4 (docs/plattformbericht-vertrag.md, Abschnitte 2, 2a, 3, 5, 7.2, 7.8, 8, 12 Nr. 29 bis 43, 17 "Folgen für die Bausteine, B6").
// ERFUNDENE Daten. Diese Tests wurden VOR dem Code geschrieben (erst rot, dann grün). Alle Beträge von Hand gerechnet (Kommentar je Fall).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { UID, TAG, zeile, eingabe, summenApp, regelIdOrakel, BEST_RC, GEDECKT, NICHT_GEDECKT, plan, planBilden, deckungBenoetigt } from './integr-s3-plan-helfer.mjs';

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const kanon = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(kanon).join(',') + ']'
  : '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + kanon(v[k])).join(',') + '}');
const ANGELEGT = '2026-11-01T10:00:00Z';
function regelFuer(z, ziel, o = {}) {
  const plattform = o.plattform ?? 'stripe'; const profil_id = plattform === 'stripe' ? 'stripe_payout_itemized' : 'paypal_aktivitaet';
  const vz = z.netto_cent > 0 ? '+' : z.netto_cent < 0 ? '-' : '0';
  const id = regelIdOrakel({ plattform, profil_id, profil_version: 1, art_roh: z.art_roh, netto_cent: z.netto_cent });
  return [id, { ziel, profil_id, profil_version: 1, art_roh: z.art_roh, vorzeichen: vz, angelegt_am: ANGELEGT, geaendert_am: ANGELEGT }];
}
const PP_EINST = { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' };
const bestSt = (wert, summe) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });
const nichts = (p) => { assert.equal(p.ok, false); assert.equal(p.schreibt, false); assert.deepEqual([p.belege.length, p.pakete.length, Object.keys(p.index_eintraege).length, p.tagesbewegung.eintraege.length], [0, 0, 0, 0]); };
const gebuehrHinweise = (p) => p.hinweise.filter((h) => h.code === 'GEBUEHR_BEI_PRUEFEN');
/** PayPal-Verkauf mit Gebühr 1,14 (gedeckt); Gebührenbestätigung STEUERFREI. */
const ppZeile = (ref, o = {}) => zeile({ ref, art_roh: 't0006', brutto: 5000, gebuehr: -114, bezug_ref: 'CAP_TEST_V4', saldo_wirkung: 'credit', ...o }, 'paypal');
const ppPlan = (zeilen, o = {}) => planBilden(eingabe(zeilen, { plattform: 'paypal', kontext: { deckung: Object.fromEntries(zeilen.map((z) => [z.z, GEDECKT()])), ...(o.kontext || {}) }, einstellungen: PP_EINST, bestaetigungen: o.best ?? bestSt('STEUERFREI_LAUT_ANBIETER', o.summe ?? 0) }));
const stripeVerkauf = (ref, o = {}) => zeile({ ref, brutto: 5950, gebuehr: -114, ...o });
const stripePlan = (zeilen, o = {}) => planBilden(eingabe(zeilen, { kontext: { deckung: Object.fromEntries(zeilen.map((z) => [z.z, GEDECKT()])), ...(o.kontext || {}) }, einstellungen: o.einstellungen, bestaetigungen: o.best ?? BEST_RC(o.summe ?? 114) }));

// ── PLAN_VERTRAG_VERSION (Abschnitt 7.8, 12 Nr. 40) ───────────────────────────────────────────────────────────────────────────────────
test('PLAN_VERTRAG_VERSION ist 4 und gleich vertrag_version in der Vertragsdatei', () => {
  const text = readFileSync(new URL('../docs/plattformbericht-vertrag.md', import.meta.url), 'utf8');
  const m = /^vertrag_version: (\d+)$/m.exec(text);
  assert.ok(m, 'Kopfzeile vertrag_version fehlt');
  assert.equal(plan.PLAN_VERTRAG_VERSION, Number(m[1]));
  assert.equal(plan.PLAN_VERTRAG_VERSION, 4);
});

// ── steuer_einbehalt_cent statt extra.withheld_tax (Abschnitt 2, 3, 12 Nr. 30) ────────────────────────────────────────────────────────
test('steuer_einbehalt_cent ungleich 0 (auch negativ): ganze Zeile GEBUEHR_MIT_STEUER unter Prüfen; 0 und fehlend: normale Buchung', async () => {
  for (const wert of [20, -20, 1]) {
    const v = stripeVerkauf('txn_TEST_ST1', { steuer_einbehalt_cent: wert });
    const p = await stripePlan([v], { summe: 0 });
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s, p.zeilen_plan[0].klasse, p.belege.length], ['GEBUEHR_MIT_STEUER', 'p', 'pruefen', 0], String(wert));
  }
  for (const o of [{ steuer_einbehalt_cent: 0 }, {}]) {
    const v = stripeVerkauf('txn_TEST_ST2', o);
    const p = await stripePlan([v]);
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.belege.length], [null, 1], JSON.stringify(o));
  }
});

test('steuer_einbehalt_cent: Rangfolge. Parser-Code geht vor, ART_UNBEKANNT ohne Regel bleibt, mit Regel gilt GEBUEHR_MIT_STEUER', async () => {
  const st = await stripePlan([stripeVerkauf('txn_TEST_ST3', { steuer_einbehalt_cent: 20, pruefen: 'STATUS_UNBEKANNT' })], { summe: 0 });
  assert.equal(st.zeilen_plan[0].pruefen, 'STATUS_UNBEKANNT');
  const u = zeile({ ref: 'txn_TEST_ST4', art: 'sonstiges', art_roh: 'sonderposten_x', brutto: -300, pruefen: 'ART_UNBEKANNT', steuer_einbehalt_cent: 5 });
  const ohne = await planBilden(eingabe([u]));
  assert.equal(ohne.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
  const [id, regel] = regelFuer(u, 'gebuehr');
  const mit = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } }, bestaetigungen: BEST_RC(0) }));
  assert.deepEqual([mit.zeilen_plan[0].pruefen, mit.belege.length], ['GEBUEHR_MIT_STEUER', 0]);
});

test('Form: steuer_einbehalt_cent muss eine ganze Zahl sein (|x| <= 10^12), sonst FORM; das entfallene Feld extra ist FORM (Version 3 las daraus withheld_tax)', async () => {
  for (const wert of [1.5, '20', null, NaN, 10 ** 12 + 1, [], {}]) {
    const v = { ...stripeVerkauf('txn_TEST_ST5'), steuer_einbehalt_cent: wert };
    const p = await planBilden(eingabe([v]));
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', 'steuer_einbehalt_cent', 0], String(wert));
    nichts(p);
  }
  const alt = { ...stripeVerkauf('txn_TEST_ST6'), extra: { withheld_tax: '0.20' } };
  const p = await planBilden(eingabe([alt]));
  assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', 'extra', 0]);
  nichts(p);
});

// ── ZUSATZBETRAG aus zusatz (Abschnitt 3, 4.2, 12 Nr. 37) ─────────────────────────────────────────────────────────────────────────────
const SPALTEN = ['campaign fee', 'credit transactional fee', 'installment fee', 'sales tax', 'tip'];
test('ZUSATZBETRAG: jede der fünf PayPal-Spalten ungleich 0 (auch negativ) stellt die ganze Zeile unter Prüfen, kein Gebührenbeleg', async () => {
  for (const sp of SPALTEN) for (const wert of ['0.30', '-0.30', '1', '0.000001']) {
    const z = ppZeile('TXN_TEST_ZB1', { zusatz: { [sp]: wert } });
    const p = await ppPlan([z]);
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s, p.zeilen_plan[0].klasse, p.belege.length, p.zeilen_plan[0].beleg_id], ['ZUSATZBETRAG', 'p', 'pruefen', 0, null], `${sp} ${wert}`);
  }
});

test('ZUSATZBETRAG: Wert 0 in jeder Schreibweise und alle anderen Zusatzspalten lösen nichts aus', async () => {
  for (const sp of SPALTEN) for (const wert of ['0', '0.00', '-0.00', '0.000000', '00']) {
    const p = await ppPlan([ppZeile('TXN_TEST_ZB2', { zusatz: { [sp]: wert } })], { summe: 114 });
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.belege.length], [null, 1], `${sp} ${wert}`);
  }
  const andere = { 'shipping and handling amount': '3.00', 'insurance amount': '1.00', discount: '1.00', 'installment amount': '5', 'credit promotional fee': '0.50', 'campaign discount': '2', 'payment source': 'paypal', 'campaign name': 'x', 'item id': 'A1' };
  const p = await ppPlan([ppZeile('TXN_TEST_ZB3', { zusatz: andere })], { summe: 114 });
  assert.deepEqual([p.zeilen_plan[0].pruefen, p.belege.length], [null, 1]);
});

test('ZUSATZBETRAG vorsichtig: ein nicht lesbarer Wert in einer der fünf Spalten (kein Betragstext) gilt als ungleich 0', async () => {
  for (const wert of ['abc', '0,50', '', ' 0', 0.5, 0, null, true, '1e3', '+1']) {
    const p = await ppPlan([ppZeile('TXN_TEST_ZB4', { zusatz: { tip: wert } })]);
    assert.equal(p.zeilen_plan[0].pruefen, 'ZUSATZBETRAG', JSON.stringify(wert));
  }
});

test('ZUSATZBETRAG gilt nur für die Spalten des Profils: bei Stripe (leere Liste) bleibt zusatz ohne Wirkung; zusatz muss ein Objekt sein (sonst FORM)', async () => {
  const s = stripeVerkauf('txn_TEST_ZB5', { zusatz: { tip: '1.00', 'campaign fee': '2.00' } });
  const p = await stripePlan([s]);
  assert.deepEqual([p.zeilen_plan[0].pruefen, p.belege.length], [null, 1]);
  for (const wert of ['x', [], 5, null]) {
    const v = { ...stripeVerkauf('txn_TEST_ZB6'), zusatz: wert };
    const f = await planBilden(eingabe([v]));
    assert.deepEqual([f.fehler[0].code, f.fehler[0].feld, f.fehler[0].zeile], ['FORM', 'zusatz', 0], JSON.stringify(wert));
  }
});

test('ZUSATZBETRAG Rangfolge: Parser-Code und GEBUEHR_MIT_STEUER gehen vor, REGEL_* vor ZUSATZBETRAG, nach einer Regel für ART_UNBEKANNT gilt ZUSATZBETRAG, ohne Regel bleibt ART_UNBEKANNT', async () => {
  const mitCode = await ppPlan([ppZeile('TXN_TEST_ZB7', { zusatz: { tip: '1.00' }, pruefen: 'STATUS_UNBEKANNT' })]);
  assert.equal(mitCode.zeilen_plan[0].pruefen, 'STATUS_UNBEKANNT');
  const steuer = await ppPlan([ppZeile('TXN_TEST_ZB8', { zusatz: { tip: '1.00' }, steuer_einbehalt_cent: 3 })]);
  assert.equal(steuer.zeilen_plan[0].pruefen, 'GEBUEHR_MIT_STEUER');
  const u = zeile({ ref: 'TXN_TEST_ZB9', art: 'sonstiges', art_roh: 'abbuchung_x', brutto: -300, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'debit', zusatz: { 'campaign fee': '0.10' } }, 'paypal');
  const ohne = await ppPlan([u]);
  assert.equal(ohne.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
  const [id, regel] = regelFuer(u, 'gebuehr', { plattform: 'paypal' });
  const mit = await ppPlan([u], { kontext: { regeln: { [id]: regel } }, summe: 0 });
  assert.deepEqual([mit.zeilen_plan[0].pruefen, mit.belege.length, mit.regeln_angewandt.length], ['ZUSATZBETRAG', 0, 1]);
  const falsch = zeile({ ref: 'TXN_TEST_ZB10', art: 'sonstiges', art_roh: 'gutschrift_x', brutto: 300, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'credit', zusatz: { tip: '1.00' } }, 'paypal');
  const [id2, regel2] = regelFuer(falsch, 'gebuehr', { plattform: 'paypal' });
  const vz = await ppPlan([falsch], { kontext: { regeln: { [id2]: regel2 } }, summe: 0 });
  assert.equal(vz.zeilen_plan[0].pruefen, 'REGEL_VORZEICHEN');
});

test('Handrechnung PayPal: Verkauf 50,00 mit Gebühr 1,14 und Campaign Fee 0,30: ganze Zeile unter Prüfen, nichts gebucht, Hinweis GEBUEHR_BEI_PRUEFEN über 1,14 (nicht 1,44)', async () => {
  const z = ppZeile('TXN_TEST_HR1', { zusatz: { 'campaign fee': '0.30', 'payment source': 'paypal' } });
  const p = await ppPlan([z]);
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual([p.belege.length, p.tagesbewegung.ausgaben_cent, p.tagesbewegung.einnahmen_cent, p.pakete[0].zeilen_anzahl], [0, 0, 0, 1]);
  assert.deepEqual(gebuehrHinweise(p), [{ code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'ZUSATZBETRAG', waehrung: 'EUR', anzahl: 1, summe_cent: 114 }]);
  assert.equal(p.index_eintraege[z.z.slice(0, 16)], '0:p');
});

// ── hinweise[] GEBUEHR_BEI_PRUEFEN (Abschnitt 3, 7.2, 12 Nr. 36) ──────────────────────────────────────────────────────────────────────
const z16 = (z) => z.z.slice(0, 16);
function hinweisTag() {
  const dk = {};
  const z = (o, d) => { const x = zeile(o); if (d) dk[x.z] = d; return x; };
  const zeilen = [
    z({ ref: 'txn_TEST_H01', brutto: 5000, gebuehr: -114 }, { ergebnis: 'moeglicherweise_gedeckt', quelle: 'beleg' }), // 1,14 MOEGLICHERWEISE_GEDECKT
    z({ ref: 'txn_TEST_H02', brutto: 3000, gebuehr: -50 }, { ergebnis: 'moeglicherweise_gedeckt', quelle: 'beleg' }), // 0,50 gleiche Gruppe: zusammen 1,64
    z({ ref: 'txn_TEST_H03', brutto: 2000, gebuehr: -30 }, { ergebnis: 'betrag_weicht_ab', quelle: 'beleg' }), // 0,30 BETRAG_WEICHT_AB
    z({ ref: 'txn_TEST_H04', brutto: 1000, gebuehr: -59, waehrung: 'USD' }), // 0,59 FREMDWAEHRUNG USD
    z({ ref: 'txn_TEST_H05', brutto: 500, gebuehr: -1, waehrung: 'USD' }), // 0,01 FREMDWAEHRUNG USD (zusammen 0,60)
    z({ ref: 'txn_TEST_H06', brutto: 400, gebuehr: -11, waehrung: 'GBP' }), // 0,11 FREMDWAEHRUNG GBP (eigener Eintrag)
    z({ ref: 'txn_TEST_H07', brutto: 1000, gebuehr: -40, fremd: { waehrung: 'USD', betrag_cent: 1100 } }), // EUR mit fremd: Gebührenteil gebucht, Index f: kein Hinweis
    z({ ref: 'txn_TEST_H08', art: 'erstattung', art_roh: 'refund', brutto: -1000, gebuehr: 30, objekt_ref: 're_TEST_H08' }), // Gebührenrückgabe: GEBUEHR_RUECKGABE, zählt nicht
    z({ ref: 'txn_TEST_H09', art: 'sonstiges', art_roh: 'posten_x', brutto: -700, pruefen: 'ART_UNBEKANNT' }), // Prüfen ohne Gebühr: kein Hinweis
    z({ ref: 'txn_TEST_H10', art: 'rueckbuchung_zurueck', art_roh: 'dispute_reversal', brutto: 2500, gebuehr: -20 }), // 0,20 WIEDERGUTSCHRIFT (Index w)
    z({ ref: 'txn_TEST_H11', art: 'sonstiges', art_roh: 'posten_y', brutto: -500, gebuehr: -25, pruefen: 'ART_UNBEKANNT' }), // sonstiges: -gebuehr_cent = 0,25 (nicht netto 5,25)
    z({ ref: 'txn_TEST_H12', art: 'gebuehr', art_roh: 'stripe_fee', brutto: -80, steuer_einbehalt_cent: 5 }), // Gebührenzeile: -netto = 0,80 GEBUEHR_MIT_STEUER
    z({ ref: 'txn_TEST_H13', brutto: 1000, gebuehr: -10 }, GEDECKT()), // normal gebucht: Gebühr 0,10
    z({ ref: 'txn_TEST_H14', art: 'auszahlung', art_roh: 'payout', brutto: -4000, gebuehr: -15, auszahlung_ref: 'po_TEST_H14' }), // 0,15 AUSZAHLUNG_MIT_GEBUEHR
  ];
  return { zeilen, dk };
}
const ERWARTET_HINWEISE = [
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'ART_UNBEKANNT', waehrung: 'EUR', anzahl: 1, summe_cent: 25 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'AUSZAHLUNG_MIT_GEBUEHR', waehrung: 'EUR', anzahl: 1, summe_cent: 15 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'BETRAG_WEICHT_AB', waehrung: 'EUR', anzahl: 1, summe_cent: 30 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'FREMDWAEHRUNG', waehrung: 'GBP', anzahl: 1, summe_cent: 11 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'FREMDWAEHRUNG', waehrung: 'USD', anzahl: 2, summe_cent: 60 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'GEBUEHR_MIT_STEUER', waehrung: 'EUR', anzahl: 1, summe_cent: 80 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'MOEGLICHERWEISE_GEDECKT', waehrung: 'EUR', anzahl: 2, summe_cent: 164 },
  { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'WIEDERGUTSCHRIFT', waehrung: 'EUR', anzahl: 1, summe_cent: 20 },
];
test('hinweise: je Prüfen-Code und Währung Anzahl und Summe der Gebühren > 0 (Index p oder w), nicht f, keine Rückgaben, Gebührenzeile -netto, sonstiges -gebuehr_cent', async () => {
  const { zeilen, dk } = hinweisTag();
  // gebucht werden: H07 (Gebührenteil 0,40) und H13 (0,10) = 0,50
  const e = (best) => eingabe(zeilen, { kontext: { deckung: dk }, bestaetigungen: best });
  const p = await planBilden(e(BEST_RC(50)));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual(gebuehrHinweise(p), ERWARTET_HINWEISE);
  // Zeilen: Index f für H07, w für H10; die Rückgabezeile steht unter Prüfen und ist in keinem Hinweis
  const s = (ref) => p.zeilen_plan.find((x) => x.z === zeilen.find((y) => y.ref === ref).z);
  assert.deepEqual([s('txn_TEST_H07').s, s('txn_TEST_H10').s, s('txn_TEST_H08').pruefen], ['f', 'w', 'GEBUEHR_RUECKGABE']);
  // der Hinweis ist kein Fehler: gebucht wird weiter, buchbar und Ergebnis unverändert
  assert.equal(p.ergebnis, 'zu_buchen');
  assert.equal(p.belege.length, 1);
  assert.equal(p.belege[0].summe_cent, 50);
  assert.deepEqual(p.belege_geplant.map((b) => b.buchbar), [true]);
  // die Vorschau (ohne Bestätigungen) meldet dieselben Hinweise
  const v = await planBilden(e({}));
  assert.deepEqual(gebuehrHinweise(v), ERWARTET_HINWEISE);
});

test('hinweise: ohne Prüfen-Zeile mit Gebührenteil leer; Zeile mit schon gebuchtem Gebührenteil (Index f) und Zeilen eines festgeschriebenen Tages zählen nicht', async () => {
  const n = await stripePlan([stripeVerkauf('txn_TEST_H20')]);
  assert.deepEqual(gebuehrHinweise(n), []);
  const fr = zeile({ ref: 'txn_TEST_H21', brutto: 1000, gebuehr: -40, fremd: { waehrung: 'USD', betrag_cent: 1100 } });
  const schon = await planBilden(eingabe([fr], { kontext: { index: { zeilen: { [z16(fr)]: '0:f' }, pakete_anzahl: 1 } }, bestaetigungen: BEST_RC(0) }));
  assert.deepEqual([schon.zeilen_plan[0].pruefen, schon.zeilen_plan[0].s], ['FREMDWAEHRUNG', 'f']);
  assert.deepEqual(gebuehrHinweise(schon), []);
  const fest = await stripePlan([stripeVerkauf('txn_TEST_H22', { pruefen: 'STATUS_UNBEKANNT' })], { kontext: { festschreibung: { festgeschrieben: true, zeitraum: 'euer-2026-10' } } });
  assert.equal(fest.zeilen_plan[0].pruefen, 'ZEITRAUM_FESTGESCHRIEBEN');
  assert.deepEqual(gebuehrHinweise(fest), []);
  // eine Prüfen-Zeile mit Gebühr und Zeile ohne Gebühr: nur die mit Gebühr zählt
  const a = stripeVerkauf('txn_TEST_H23', { pruefen: 'STATUS_UNBEKANNT' });
  const b = zeile({ ref: 'txn_TEST_H24', brutto: 700, pruefen: 'STATUS_UNBEKANNT' });
  const p = await stripePlan([a, b], { summe: 0 });
  assert.deepEqual(gebuehrHinweise(p), [{ code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'STATUS_UNBEKANNT', waehrung: 'EUR', anzahl: 1, summe_cent: 114 }]);
});

// ── OBJEKT_REF_FEHLT bei Regelzeilen (Abschnitt 2, 5 Nr. 3, 12 Nr. 38) ────────────────────────────────────────────────────────────────
const regelErstattung = (ref, o = {}) => zeile({ ref, art: 'sonstiges', art_roh: 'rueckzahlung_x', brutto: -500, pruefen: 'ART_UNBEKANNT', ...o });
test('Regel erstattung ohne objekt_ref: OBJEKT_REF_FEHLT, die Regel gilt als nicht angewandt; mit objekt_ref greift sie (Korrekturbeleg)', async () => {
  const ohne = regelErstattung('txn_TEST_OR1');
  const [id, regel] = regelFuer(ohne, 'erstattung');
  const p = await planBilden(eingabe([ohne], { kontext: { regeln: { [id]: regel }, deckung: { [ohne.z]: NICHT_GEDECKT } }, bestaetigungen: { erstattung_tag: true } }));
  assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s, p.belege.length, p.regeln_angewandt.length], ['OBJEKT_REF_FEHLT', 'p', 0, 0]);
  const mit = regelErstattung('txn_TEST_OR2', { objekt_ref: 're_TEST_OR2' });
  const [id2, regel2] = regelFuer(mit, 'erstattung');
  const q = await planBilden(eingabe([mit], { kontext: { regeln: { [id2]: regel2 }, deckung: { [mit.z]: NICHT_GEDECKT } }, bestaetigungen: { erstattung_tag: true } }));
  assert.deepEqual([q.zeilen_plan[0].pruefen, q.belege.map((b) => b.bericht_art), q.regeln_angewandt.length], [null, ['korrektur'], 1]);
});

test('OBJEKT_REF_FEHLT bei Regelzeilen kommt vor FREMDWAEHRUNG und GEBUEHR_MIT_STEUER (gesetzt in der Regelprüfung); REGEL_VORZEICHEN geht vor', async () => {
  const faelle = [
    [{ waehrung: 'USD' }, 'OBJEKT_REF_FEHLT'],
    [{ steuer_einbehalt_cent: 20 }, 'OBJEKT_REF_FEHLT'],
    [{ zusatz: { tip: '1' } }, 'OBJEKT_REF_FEHLT'],
    [{ brutto: 500 }, 'REGEL_VORZEICHEN'],
  ];
  for (const [o, erwartet] of faelle) {
    const z = regelErstattung('txn_TEST_OR3', o);
    const [id, regel] = regelFuer(z, 'erstattung');
    const p = await planBilden(eingabe([z], { kontext: { regeln: { [id]: regel } }, bestaetigungen: { erstattung_tag: true } }));
    assert.equal(p.zeilen_plan[0].pruefen, erwartet, JSON.stringify(o));
    assert.equal(p.belege.length, 0);
  }
});

// ── Parser-Codes in der Anfrage (Abschnitt 2, 2a, 12 Nr. 31) ──────────────────────────────────────────────────────────────────────────
test('Anfrage: die sieben Parser-Codes sind zulässig und bleiben fest (kein FORM)', async () => {
  for (const code of ['STATUS_FEHLT', 'STATUS_UNBEKANNT', 'WAEHRUNG_STELLEN', 'SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG']) {
    const p = await stripePlan([stripeVerkauf('txn_TEST_PC1', { pruefen: code })], { summe: 0 });
    assert.equal(p.ok, true, `${code} ${JSON.stringify(p.fehler)}`);
    assert.equal(p.zeilen_plan[0].pruefen, code);
  }
  const u = zeile({ ref: 'txn_TEST_PC2', art: 'sonstiges', art_roh: 'x_y', brutto: -50, pruefen: 'ART_UNBEKANNT' });
  const p = await planBilden(eingabe([u]));
  assert.equal(p.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
});

test('Anfrage: jeder andere Code in pruefen ist FORM (feld pruefen, zeile); SUMMENPROBE_ZEILE ist ein reiner App-Code; nichts wird geschrieben', async () => {
  const andere = ['SUMMENPROBE_ZEILE', 'ZEITZONE_UNBEKANNT', 'FREMDWAEHRUNG', 'UMRECHNUNG', 'GEBUEHR_MIT_STEUER', 'ZUSATZBETRAG', 'GEBUEHR_RUECKGABE', 'WIEDERGUTSCHRIFT', 'DECKUNG_FEHLT', 'MOEGLICHERWEISE_GEDECKT',
    'BETRAG_WEICHT_AB', 'OHNE_SALDOWIRKUNG', 'AUSZAHLUNG_MIT_GEBUEHR', 'ZEITRAUM_FESTGESCHRIEBEN', 'REGEL_AUSZAHLUNG_ABGELEHNT', 'REGEL_VORZEICHEN', 'KORREKTUR_NICHT_GEFUNDEN', 'ZEIT_UNLESBAR', 'IRGENDWAS', 'status_fehlt', '', 5, true, {}];
  for (const code of andere) {
    const ok = stripeVerkauf('txn_TEST_PC3');
    const bad = { ...stripeVerkauf('txn_TEST_PC4'), pruefen: code };
    const e = eingabe([ok, bad]);
    const p = await planBilden(e);
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', 'pruefen', 1], JSON.stringify(code));
    nichts(p);
    const d = await deckungBenoetigt(e);
    assert.equal(d.fehler[0].code, 'FORM', JSON.stringify(code));
  }
});

// ── Dubletten (Abschnitt 2 "Doppelter Schlüssel", 12 Nr. 35, 23) ──────────────────────────────────────────────────────────────────────
test('Dublette: abweichendes saldo_wirkung (debit/credit, memo/fehlt) ergibt ZEILE_MEHRDEUTIG für alle betroffenen Zeilen', async () => {
  const basis = stripeVerkauf('txn_TEST_DU1');
  for (const [a, b] of [['debit', 'credit'], ['memo', undefined], [undefined, 'debit']]) {
    const r1 = { ...basis, ...(a ? { saldo_wirkung: a } : {}) };
    const r2 = { ...basis, ...(b ? { saldo_wirkung: b } : {}) };
    const p = await planBilden(eingabe([r1, r2], { kontext: { deckung: { [basis.z]: GEDECKT() } } }));
    assert.deepEqual(p.zeilen_plan.map((x) => x.pruefen), ['ZEILE_MEHRDEUTIG', 'ZEILE_MEHRDEUTIG'], `${a} ${b}`);
    assert.equal(p.zeilen.dubletten, 0);
    assert.equal(p.belege.length, 0);
  }
});

test('Dublette: gleiche Schlüsselfelder, übrige Felder verschieden: es bleibt die Zeile mit dem bytegenau kleinsten kanonischen JSON, in jeder Reihenfolge', async () => {
  const basis = stripeVerkauf('txn_TEST_DU2');
  // UTF-8: U+FF21 = EF BC A1, U+1F600 = F0 9F 98 80, also ist FF21 bytegenau kleiner; nach UTF-16-Einheiten (FF21 gegen D83D) wäre es umgekehrt
  assert.ok(Buffer.compare(Buffer.from('XＡ'), Buffer.from('X\u{1F600}')) < 0);
  assert.ok('X\u{1F600}' < 'XＡ');
  const klein = { ...basis, artikel: 'XＡ' };
  const gross = { ...basis, artikel: 'X\u{1F600}' };
  for (const reihe of [[klein, gross], [gross, klein]]) {
    const p = await planBilden(eingabe(reihe, { kontext: { deckung: { [basis.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114), summen_app: summenApp([basis]) }));
    assert.equal(p.ok, true, JSON.stringify(p.fehler));
    assert.deepEqual([p.zeilen.gesamt, p.zeilen.dubletten], [1, 1]);
    assert.equal(p.zeilen_plan.length, 1);
    const zeilen = p.pakete[0].zeilen.split('\n').slice(0, -1).map((t) => JSON.parse(t));
    assert.deepEqual(zeilen.map((x) => x.artikel), ['XＡ']);
  }
  // übrige Felder: zusatz, land, rechnung_nr; die kanonisch kleinere Zeile bleibt (hier von Hand verglichen)
  const a = { ...basis, zusatz: { card_brand: 'visa' }, land: { code: 'DE', quelle: 'karte' } };
  const b = { ...basis, zusatz: { card_brand: 'amex' }, land: { code: 'AT', quelle: 'karte' } };
  const text = (x) => kanon(x);
  const erwartet = Buffer.compare(Buffer.from(text(a)), Buffer.from(text(b))) < 0 ? a : b;
  for (const reihe of [[a, b], [b, a]]) {
    const p = await planBilden(eingabe(reihe, { kontext: { deckung: { [basis.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114), summen_app: summenApp([basis]) }));
    const zeilen = p.pakete[0].zeilen.split('\n').slice(0, -1).map((t) => JSON.parse(t));
    assert.deepEqual([zeilen[0].zusatz, zeilen[0].land], [erwartet.zusatz, erwartet.land]);
  }
});

test('summen_app wird über die entdoppelten Zeilen nachgerechnet: drei gleiche Zeilen (2 Dubletten) passen zu n=1, nicht zu n=3; mehrdeutige Zeilen zählen alle', async () => {
  const basis = stripeVerkauf('txn_TEST_DU3');
  const drei = [basis, { ...basis }, { ...basis }];
  const gut = await planBilden(eingabe(drei, { kontext: { deckung: { [basis.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114), summen_app: summenApp([basis]) }));
  assert.equal(gut.ok, true, JSON.stringify(gut.fehler));
  assert.deepEqual([gut.zeilen.gesamt, gut.zeilen.dubletten, gut.summenprobe.ok], [1, 2, true]);
  const roh = await planBilden(eingabe(drei, { kontext: { deckung: { [basis.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114), summen_app: summenApp(drei) }));
  assert.equal(roh.fehler[0].code, 'SUMME_ABWEICHUNG', 'Summen über Dubletten sind ein Fehler der App (Vertrag 2, 12 Nr. 23)');
  nichts(roh);
  const abw = { ...basis, brutto_cent: 900, netto_cent: 786 };
  const mehr = await planBilden(eingabe([basis, abw]));
  assert.equal(mehr.summenprobe.ok, true, 'beide mehrdeutigen Zeilen bleiben in der Summe');
});

// ── Gebührenrückgaben: Schalter und Summe entfernt (Abschnitt 7.8, 12 Nr. 18) ────────────────────────────────────────────────────────
test('Rückgabeschalter und gebuehr_rueckgabe_summe_cent sind aus dem Plan entfernt (Modultext, Ausgabe, Wirkung)', async () => {
  const pfad = process.env.PLAN_MODUL_PFAD || fileURLToPath(new URL('../regel/plattformbericht-plan.js', import.meta.url));
  const quelle = readFileSync(pfad, 'utf8');
  assert.equal(/gebuehr_rueckgabe_summe_cent|gebuehr_rueckgabe_moeglich|rueckgabeMoeglich/.test(quelle), false);
  const a = stripeVerkauf('txn_TEST_RG1');
  const r = zeile({ ref: 'txn_TEST_RG2', art: 'erstattung', art_roh: 'refund', brutto: -1000, gebuehr: 30, objekt_ref: 're_TEST_RG2' });
  const p = await planBilden(eingabe([a, r], { kontext: { deckung: { [a.z]: GEDECKT(), [r.z]: GEDECKT() } }, einstellungen: { gebuehr_rueckgabe_moeglich: true }, bestaetigungen: BEST_RC(114) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.gebuehr_erwartet.summe_cent, 114);
  assert.equal(JSON.stringify(p).includes('rueckgabe_summe'), false);
  assert.equal(p.zeilen_plan.find((x) => x.z === r.z).pruefen, 'GEBUEHR_RUECKGABE');
  assert.equal(p.belege.some((b) => b.gebuehr_art === 'rueckgabe'), false);
});

// ── Storno-Rechnungsnummer (Abschnitt 8, 7.7, 12 Nr. 33) ──────────────────────────────────────────────────────────────────────────────
test('Storno-Gegenbeleg: ID beleg_pbs_<sha256(uid|beleg_id|storno)[0:32]>, Rechnungsnummer PBS-<JJJJMMTT>-<beleg_pbs-ID[10:22]>', async () => {
  const belegId = `beleg_pb_${'0123456789abcdef'.repeat(2)}`;
  const id = await plan.stornoBelegId({ uid: UID, beleg_id: belegId });
  assert.equal(id, 'beleg_pbs_' + sha([UID, belegId, 'storno'].join('|')).slice(0, 32));
  const nr = plan.stornoRechnungsnr({ storno_beleg_id: id, datum: '2026-10-14' });
  assert.equal(nr, `PBS-20261014-${id.slice(10, 22)}`);
  assert.match(nr, /^PBS-\d{8}-[0-9a-f]{12}$/);
  assert.equal(nr.length, 25, 'PBS- (4) + 8 + - + 12');
  // eindeutig je Storno-Beleg, nie gleich der Nummer eines Originals (PB-…)
  const id2 = await plan.stornoBelegId({ uid: UID, beleg_id: belegId.replace('0123', '1123') });
  assert.notEqual(plan.stornoRechnungsnr({ storno_beleg_id: id2, datum: '2026-10-14' }), nr);
  assert.equal(nr.startsWith('PB-'), false);
  // ungültige Eingaben ergeben null (kein Raten)
  for (const bad of [{ storno_beleg_id: belegId, datum: '2026-10-14' }, { storno_beleg_id: id, datum: '14.10.2026' }, { storno_beleg_id: 'beleg_pbs_zz', datum: '2026-10-14' }, { storno_beleg_id: undefined, datum: '2026-10-14' }]) assert.equal(plan.stornoRechnungsnr(bad), null, JSON.stringify(bad));
  assert.equal(await plan.stornoBelegId({ uid: '', beleg_id: belegId }), null);
  assert.equal(await plan.stornoBelegId({ uid: UID, beleg_id: 'beleg_pbs_' + 'a'.repeat(32) }), null, 'nur Originalbelege (beleg_pb_) werden storniert');
});

// ── RC_EINGANG_AUS (Abschnitt 7.3, 8, 12 Nr. 20) ──────────────────────────────────────────────────────────────────────────────────────
test('RC_13B_EU bei ausgeschalteter Kern-Option rc_eingang (aus, fehlend, nicht boolesch): Gebühren offen mit RC_EINGANG_AUS, nichts gebucht, die ganze Zeile wartet; für Regelbesteuerte und Kleinunternehmer', async () => {
  for (const status of ['regel', 'ku']) for (const wert of [false, undefined, null, 'true', 1, 0]) {
    const v = stripeVerkauf('txn_TEST_RC1');
    const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() }, steuerstatus: status }, einstellungen: { rc_eingang: wert, ku_13b_hinweis_bestaetigt_am: '2026-11-01T10:00:00Z' }, bestaetigungen: BEST_RC(114) }));
    const tag = `${status} ${JSON.stringify(wert)}`;
    assert.equal(p.ok, true, tag);
    assert.deepEqual(p.gebuehren_offen, [{ code: 'RC_EINGANG_AUS', summe_cent: 114 }], tag);
    assert.deepEqual(p.belege_geplant.map((b) => [b.bericht_art, b.buchbar, b.grund_offen, b.summe_cent]), [['gebuehr', false, 'RC_EINGANG_AUS', 114]], tag);
    assert.deepEqual([p.belege.length, p.pakete.length, p.zeilen.offen, p.tagesbewegung.ausgaben_cent], [0, 0, 1, 0], tag);
  }
});

test('RC_EINGANG_AUS geht vor den Kleinunternehmer-Sperren; mit rc_eingang an gelten sie wie vorher; abweichende Steuerart geht vor', async () => {
  const mk = (st, einst, best = BEST_RC(114)) => { const v = stripeVerkauf('txn_TEST_RC2'); return planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() }, steuerstatus: st }, einstellungen: einst, bestaetigungen: best })); };
  assert.equal((await mk('ku', { rc_eingang: false, ku_13b_hinweis_bestaetigt_am: null })).gebuehren_offen[0].code, 'RC_EINGANG_AUS');
  assert.equal((await mk('ku', { rc_eingang: true, ku_13b_hinweis_bestaetigt_am: null })).gebuehren_offen[0].code, 'KU_13B_HINWEIS_FEHLT');
  assert.equal((await mk('ku', { rc_eingang: true, ku_13b_hinweis_bestaetigt_am: ANGELEGT, ku_13b_goldentest_gruen: false })).gebuehren_offen[0].code, 'KU_13B_GOLDENTEST_OFFEN');
  const gut = await mk('ku', { rc_eingang: true, ku_13b_hinweis_bestaetigt_am: ANGELEGT });
  assert.deepEqual([gut.gebuehren_offen, gut.belege.length], [[], 1]);
  const abw = await mk('regel', { rc_eingang: false, gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  assert.equal(abw.gebuehren_offen[0].code, 'GEBUEHR_STEUERART_ABWEICHT');
});

test('rc_eingang betrifft nur RC_13B_EU: die anderen drei Steuerarten werden mit rc_eingang aus gebucht', async () => {
  for (const wert of ['STEUERFREI_LAUT_ANBIETER', 'DE_UST_AUSGEWIESEN', 'UNKLAR']) {
    const v = stripeVerkauf('txn_TEST_RC3');
    const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, einstellungen: { rc_eingang: false, gebuehr_steuerart: wert }, bestaetigungen: bestSt(wert, 114) }));
    assert.deepEqual([p.gebuehren_offen, p.belege.length], [[], 1], wert);
  }
});

// ── gegenpartei.land aus dem Plattformprofil (Abschnitt 8, AU B-1) ────────────────────────────────────────────────────────────────────
test('RC_13B_EU: kern.gegenpartei.land = Sitzland des Anbieters aus dem Profil (stripe_payout_itemized IE, paypal_aktivitaet LU); Steuerschlüssel-land bleibt -', async () => {
  const s = stripeVerkauf('txn_TEST_LA1');
  const ps = await planBilden(eingabe([s], { kontext: { deckung: { [s.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(ps.belege[0].kern, { steuerwahl: 'reverse_charge_eu', steuerfall: 'E_13B_EU_DL', netto_cent: 114, gegenpartei: { land: 'IE' } });
  assert.equal(ps.belege[0].land, '-');
  const z = ppZeile('TXN_TEST_LA2');
  const pp = await planBilden(eingabe([z], { plattform: 'paypal', kontext: { deckung: { [z.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: 'RC_13B_EU' }, bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(pp.belege[0].kern, { steuerwahl: 'reverse_charge_eu', steuerfall: 'E_13B_EU_DL', netto_cent: 114, gegenpartei: { land: 'LU' } });
  assert.deepEqual(plan.ANBIETER_LAND, { stripe_payout_itemized: 'IE', paypal_aktivitaet: 'LU' });
  assert.equal(Object.isFrozen(plan.ANBIETER_LAND), true);
});

test('gegenpartei.land nur bei RC_13B_EU: die anderen Steuerarten tragen kein gegenpartei im Kern', async () => {
  for (const wert of ['STEUERFREI_LAUT_ANBIETER', 'DE_UST_AUSGEWIESEN', 'UNKLAR']) {
    const v = stripeVerkauf('txn_TEST_LA3');
    const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: wert }, bestaetigungen: bestSt(wert, 114) }));
    assert.equal('gegenpartei' in p.belege[0].kern, false, wert);
  }
});

test('Profil und Plattform müssen zusammenpassen und bekannt sein (sonst gäbe es kein Anbieterland): FORM profil_id', async () => {
  const v = stripeVerkauf('txn_TEST_LA4');
  const e1 = eingabe([v]); e1.profil_id = 'shopify_payments_x';
  const p1 = await planBilden(e1);
  assert.deepEqual([p1.fehler[0].code, p1.fehler[0].feld], ['FORM', 'profil_id']);
  const z = ppZeile('TXN_TEST_LA5');
  const e2 = eingabe([z], { plattform: 'paypal' }); e2.plattform = 'stripe';
  const p2 = await planBilden(e2);
  assert.deepEqual([p2.fehler[0].code, p2.fehler[0].feld], ['FORM', 'profil_id']);
});

// ── zusatz_version am Paket (Abschnitt 10.2) ──────────────────────────────────────────────────────────────────────────────────────────
test('zusatz_version der Anfrage steht am Paket; fehlt sie, bleibt das Paket wie bisher; ungültig ist FORM', async () => {
  const v = stripeVerkauf('txn_TEST_ZV1');
  const mk = (zv) => { const e = eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114) }); if (zv !== undefined) e.zusatz_version = zv; return planBilden(e); };
  assert.equal((await mk(1)).pakete[0].zusatz_version, 1);
  assert.equal('zusatz_version' in (await mk(undefined)).pakete[0], false);
  for (const bad of [0, -1, 1.5, '1', null]) {
    const p = await mk(bad);
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld], ['FORM', 'zusatz_version'], String(bad));
  }
});

// ── Korrekturbeleg trägt |brutto|, nie |netto| (Abschnitt 3; die Gegenprobe der Mutante M02, seit die Rückgabe-Zeile ganz unter Prüfen steht) ────────────────────────────────────
test('Erstattung -10,00 mit Gebührenanteil 0,30 (gebuehr -30, netto -10,30): Korrekturbeleg 10,00 brutto, Gebührenbeleg 0,30, Ausgaben zusammen 10,30', async () => {
  const e = zeile({ ref: 'txn_TEST_KB1', art: 'erstattung', art_roh: 'refund', brutto: -1000, gebuehr: -30, bezug_ref: 'pi_TEST_KB1', objekt_ref: 're_TEST_KB1' });
  assert.equal(e.netto_cent, -1030);
  const p = await planBilden(eingabe([e], { kontext: { deckung: { [e.z]: NICHT_GEDECKT } }, bestaetigungen: { ...BEST_RC(30), erstattung_tag: true } }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual(p.belege.map((b) => [b.bericht_art, b.summe_cent]).sort(), [['gebuehr', 30], ['korrektur', 1000]]);
  assert.equal(p.tagesbewegung.ausgaben_cent, 1030);
});
