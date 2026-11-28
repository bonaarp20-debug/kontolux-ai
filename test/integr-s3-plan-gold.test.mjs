// Stufe 3, B6: Goldfälle des Plan-Moduls, alle Beträge VON HAND gerechnet (Kommentar je Fall). Datenvertrag v2 (docs/plattformbericht-vertrag.md).
// ERFUNDENE Daten (TEST, @example.com). Das Plan-Modul ist rein: keine Firestore-, keine Netz-Aufrufe; Deckung und Altbestand kommen als Parameter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planBilden } from '../regel/plattformbericht-plan.js';
import { UID, TAG, zeile, eingabe, belegIdOrakel, BEST_RC, GEDECKT, NICHT_GEDECKT } from './integr-s3-plan-helfer.mjs';

// ── Fall 1: Stripe-Zahlung mit Gebühr und Teilerstattung (Beispiel aus dem Vertrag 7.2) ───────────────────────────────────────────────
// Verkauf 59,50 brutto, Gebühr 1,14, netto 58,36 (Webhook-Beleg vorhanden = gedeckt). Erstattung 20,00 ohne Webhook.
// Auszahlung po_TEST_0001: 58,36 - 20,00 = 38,36.
const V = () => zeile({ ref: 'txn_TEST_0001', brutto: 5950, gebuehr: -114, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', land: { code: 'DE', quelle: 'karte' } });
const E = () => zeile({ ref: 'txn_TEST_0002', art: 'erstattung', art_roh: 'refund', brutto: -2000, bezug_ref: 'pi_TEST_0001', objekt_ref: 're_TEST_0001', auszahlung_ref: 'po_TEST_0001', zeit: '2026-10-14T15:40:02Z' });
const kontextFall1 = (v, e) => ({ deckung: { [v.z]: GEDECKT(), [e.z]: NICHT_GEDECKT } });

test('Fall 1 ohne Bestätigungen: nichts gebucht, Vorschau wie im Vertrag (Gebühr ohne Steuerart, Erstattung ohne Tagesbestätigung)', async () => {
  const v = V(); const e = E();
  const p = await planBilden(eingabe([v, e], { kontext: kontextFall1(v, e) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.schreibt, false, 'beide Zeilen warten auf Bestätigungen, nichts wird gepackt oder indexiert');
  assert.deepEqual(p.zeilen, { gesamt: 2, neu: 2, schon_gebucht: 0, dubletten: 0, offen: 2, pruefen: 0 });
  assert.deepEqual(p.deckung, { gedeckt: 1, moeglicherweise_gedeckt: 0, fehlt_im_webhook: 0, betrag_weicht_ab: 0 });
  const korrId = belegIdOrakel({ bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', zs: [e.z] });
  assert.deepEqual(p.belege_geplant, [
    { beleg_id: null, bericht_art: 'gebuehr', gebuehr_art: 'transaktion', steuerschluessel: 'gebuehr/-/transaktion/-', land: '-', waehrung: 'EUR', anzahl: 1, summe_cent: 114, buchbar: false, grund_offen: 'GEBUEHR_STEUERART_FEHLT' },
    { beleg_id: korrId, bericht_art: 'korrektur', gebuehr_art: null, steuerschluessel: 'korrektur/-/-/-', land: '-', waehrung: 'EUR', anzahl: 1, summe_cent: 2000, buchbar: false, grund_offen: 'BESTAETIGUNG_FEHLT' },
  ]);
  assert.deepEqual(p.gebuehren_offen, [{ code: 'GEBUEHR_STEUERART_FEHLT', summe_cent: 114 }]);
  assert.deepEqual(p.auszahlungen, [{ auszahlung_ref: 'po_TEST_0001', summe_netto_cent: 3836, betrag_cent: null, differenz_cent: null }]);
  assert.deepEqual(p.summenprobe, { ok: true, abweichung_cent: 0 });
  assert.deepEqual(p.belege, []);
  assert.equal(p.ergebnis, 'nichts_zu_buchen');
});

test('Fall 1 mit Bestätigungen: Gebührenbeleg 1,14 (RC) und Korrekturbeleg 20,00 brutto, Tagesbewegung Ausgaben 21,14, Paket mit beiden Zeilen', async () => {
  const v = V(); const e = E();
  const p = await planBilden(eingabe([v, e], { kontext: kontextFall1(v, e), bestaetigungen: { ...BEST_RC(114), erstattung_tag: true },
    auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 3836, waehrung: 'EUR' }] }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.schreibt, true);
  assert.equal(p.ergebnis, 'zu_buchen');
  const gebId = belegIdOrakel({ bericht_art: 'gebuehr', steuerschluessel: 'gebuehr/RC_13B_EU/transaktion/-', zs: [v.z] });
  const korrId = belegIdOrakel({ bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', zs: [e.z] });
  assert.deepEqual(p.belege.map((b) => [b.beleg_id, b.bericht_art, b.summe_cent]).sort(), [[gebId, 'gebuehr', 114], [korrId, 'korrektur', 2000]].sort());
  assert.deepEqual(p.belege_geplant.map((b) => [b.beleg_id, b.buchbar, b.grund_offen]).sort(), [[gebId, true, null], [korrId, true, null]].sort());
  // von Hand: Einnahmen 0; Ausgaben = Gebühr 114 + Korrektur |-2000| = 2114 (die Gebühr wird nie mit der Erstattung verrechnet)
  assert.equal(p.tagesbewegung.einnahmen_cent, 0);
  assert.equal(p.tagesbewegung.ausgaben_cent, 2114);
  assert.deepEqual(p.tagesbewegung.eintraege.map((x) => [x.beleg_id, x.richtung, x.cent]).sort(), [[gebId, 'ausgabe', 114], [korrId, 'ausgabe', 2000]].sort());
  // Auszahlung: Σ netto 5836 - 2000 = 3836, Betrag laut Datei 3836, Differenz 0
  assert.deepEqual(p.auszahlungen_commit, [{ auszahlung_ref: 'po_TEST_0001', summe_netto_cent: 3836 }]);
  assert.deepEqual(p.auszahlungen, [{ auszahlung_ref: 'po_TEST_0001', summe_netto_cent: 3836, betrag_cent: 3836, differenz_cent: 0 }]);
  assert.equal(p.pakete.length, 1);
  assert.equal(p.pakete[0].zeilen_anzahl, 2);
  assert.deepEqual(p.pakete[0].beleg_ids.slice().sort(), [gebId, korrId].sort());
  const zv = p.zeilen_plan.find((x) => x.z === v.z); const ze = p.zeilen_plan.find((x) => x.z === e.z);
  assert.deepEqual([zv.klasse, zv.klasse_plan, zv.s, zv.beleg_id, zv.gebuehr_beleg_id], ['gedeckt', 'gedeckt', 'g', 'beleg_TESTWEBHOOK_0001', gebId]);
  assert.deepEqual([ze.klasse, ze.klasse_plan, ze.s, ze.beleg_id], ['gebucht', 'erstattung', 'g', korrId]);
  const korr = p.belege.find((b) => b.beleg_id === korrId);
  // Schnittstelle zu korrekturBauen (Vertrag 9.2): cent = |brutto|, bezug_ref, objekt_ref, art
  assert.equal(korr.korrektur.cent, 2000);
  assert.equal(korr.korrektur.art, 'erstattung');
  assert.equal(korr.korrektur.bezug_ref, 'pi_TEST_0001');
  assert.equal(korr.korrektur.objekt_ref, 're_TEST_0001');
  assert.equal(korr.korrektur.tag, TAG);
  assert.equal(korr.name, 'Stripe'); assert.equal(korr.absender, 'Stripe');
  assert.equal(korr.quelle, 'plattformbericht_stripe');
});

// ── Fall 1b: Einnahme fehlt im Webhook: Σ BRUTTO (nie netto), Steuerfall UNBEKANNT ───────────────────────────────────────────────────
// DE 59,50 (Gebühr 1,14) + DE 10,00 (Gebühr 0,59) + AT 20,00 (Gebühr 0,88). Einnahme DE = 5950 + 1000 = 6950, AT = 2000. Gebühren 114 + 59 + 88 = 261.
test('Einnahme fehlt: Sammelbeleg je Land über die Bruttobeträge (6950 DE, 2000 AT), Gebühren getrennt 261; Tagesbewegung Einnahmen 8950', async () => {
  const a = zeile({ ref: 'txn_TEST_1001', brutto: 5950, gebuehr: -114, land: { code: 'DE', quelle: 'karte' } });
  const b = zeile({ ref: 'txn_TEST_1002', brutto: 1000, gebuehr: -59, land: { code: 'DE', quelle: 'karte' } });
  const c = zeile({ ref: 'txn_TEST_1003', brutto: 2000, gebuehr: -88, land: { code: 'AT', quelle: 'karte' } });
  const kontext = { deckung: { [a.z]: NICHT_GEDECKT, [b.z]: NICHT_GEDECKT, [c.z]: NICHT_GEDECKT } };
  const p = await planBilden(eingabe([a, b, c], { kontext, bestaetigungen: { ...BEST_RC(261), einnahme_fehlt: true } }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  const de = belegIdOrakel({ bericht_art: 'einnahme', steuerschluessel: 'einnahme/-/-/-', land: 'DE', zs: [a.z, b.z] });
  const at = belegIdOrakel({ bericht_art: 'einnahme', steuerschluessel: 'einnahme/-/-/-', land: 'AT', zs: [c.z] });
  const einn = p.belege.filter((x) => x.bericht_art === 'einnahme');
  assert.deepEqual(einn.map((x) => [x.beleg_id, x.land, x.summe_cent, x.anzahl]).sort(), [[de, 'DE', 6950, 2], [at, 'AT', 2000, 1]].sort());
  assert.equal(einn[0].kern.steuerfall, 'UNBEKANNT');
  assert.equal(p.belege.filter((x) => x.bericht_art === 'gebuehr').reduce((s, x) => s + x.summe_cent, 0), 261);
  assert.equal(p.tagesbewegung.einnahmen_cent, 8950);
  assert.equal(p.tagesbewegung.ausgaben_cent, 261);
  assert.deepEqual(p.deckung, { gedeckt: 0, moeglicherweise_gedeckt: 0, fehlt_im_webhook: 3, betrag_weicht_ab: 0 });
  assert.ok(p.hinweise.some((h) => h.code === 'EINNAHME_STEUERFALL_UNBEKANNT'));
});

test('Einnahme fehlt ohne Bestätigung: Zeile bleibt offen (weder Paket noch Index), Vorschau buchbar:false BESTAETIGUNG_FEHLT', async () => {
  const a = zeile({ ref: 'txn_TEST_1001', brutto: 5950, gebuehr: -114, land: { code: 'DE', quelle: 'karte' } });
  const p = await planBilden(eingabe([a], { kontext: { deckung: { [a.z]: NICHT_GEDECKT } }, bestaetigungen: BEST_RC(114) }));
  assert.equal(p.schreibt, false);
  assert.equal(p.zeilen.offen, 1);
  assert.deepEqual(p.pakete, []);
  assert.deepEqual(p.index_eintraege, {});
  const einn = p.belege_geplant.find((x) => x.bericht_art === 'einnahme');
  assert.equal(einn.buchbar, false); assert.equal(einn.grund_offen, 'BESTAETIGUNG_FEHLT'); assert.equal(einn.summe_cent, 5950);
  assert.equal(p.belege.length, 0, 'auch die Gebühr der offenen Zeile wird nicht einzeln gebucht (sonst Doppelbuchung beim nächsten Aufruf)');
});

// ── Fall 2: Teilerstattung ──────────────────────────────────────────────────────────────────────────────────────────────────────────
// Verkauf 119,00 (Gebühr 3,65, gedeckt). Teilerstattung 50,00 mit objekt_ref, ohne Webhook. Ausgaben = 365 + 5000 = 5365.
test('Teilerstattung: Korrekturbeleg über 50,00 (|brutto|), Gebühr 3,65 separat; ohne erstattung_tag bleibt nur die Erstattung offen, die Gebühr der anderen Zeile wird gebucht', async () => {
  const v = zeile({ ref: 'txn_TEST_2001', brutto: 11900, gebuehr: -365, bezug_ref: 'pi_TEST_2001' });
  const e = zeile({ ref: 'txn_TEST_2002', art: 'erstattung', art_roh: 'refund', brutto: -5000, bezug_ref: 'pi_TEST_2001', objekt_ref: 're_TEST_2001' });
  const kontext = { deckung: { [v.z]: GEDECKT(), [e.z]: NICHT_GEDECKT } };
  const mit = await planBilden(eingabe([v, e], { kontext, bestaetigungen: { ...BEST_RC(365), erstattung_tag: true } }));
  assert.equal(mit.tagesbewegung.ausgaben_cent, 5365);
  assert.equal(mit.belege.find((b) => b.bericht_art === 'korrektur').summe_cent, 5000);
  const ohne = await planBilden(eingabe([v, e], { kontext, bestaetigungen: BEST_RC(365) }));
  assert.equal(ohne.zeilen.offen, 1);
  assert.equal(ohne.tagesbewegung.ausgaben_cent, 365);
  assert.equal(ohne.pakete[0].zeilen_anzahl, 1);
  const k = ohne.belege_geplant.find((b) => b.bericht_art === 'korrektur');
  assert.equal(k.buchbar, false); assert.equal(k.grund_offen, 'BESTAETIGUNG_FEHLT');
});

test('Erstattung mit Gebührenanteil (PayPal-Entgelt zurück +0,50 auf -20,00): Korrekturbeleg 20,00 brutto, Rückgabebeleg -0,50 nur wenn der Kern die negative Position kann', async () => {
  const e = zeile({ ref: 'TXN_TEST_PP1', art: 'erstattung', art_roh: 't1107', brutto: -2000, gebuehr: 50, bezug_ref: 'CAP_TEST_PP1', objekt_ref: 'TXN_TEST_PP1', saldo_wirkung: 'debit' }, 'paypal');
  assert.equal(e.netto_cent, -1950);
  const roh = (moeglich) => eingabe([e], { plattform: 'paypal', kontext: { deckung: { [e.z]: NICHT_GEDECKT } }, einstellungen: { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER', gebuehr_rueckgabe_moeglich: moeglich },
    bestaetigungen: { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 0, ...(moeglich ? { gebuehr_rueckgabe_summe_cent: 50 } : {}) }, erstattung_tag: true } });
  const nein = await planBilden(roh(false));
  const z0 = nein.zeilen_plan[0];
  assert.deepEqual([z0.klasse, z0.pruefen, z0.s], ['pruefen', 'GEBUEHR_RUECKGABE', 'p'], 'Q28 offen: ganze Zeile unter Prüfen, keine Teilbuchung');
  assert.equal(nein.belege.length, 0);
  const ja = await planBilden(roh(true));
  assert.equal(ja.ok, true, JSON.stringify(ja.fehler));
  const rueck = ja.belege.find((b) => b.gebuehr_art === 'rueckgabe');
  assert.equal(rueck.summe_cent, -50);
  assert.equal(ja.belege.find((b) => b.bericht_art === 'korrektur').summe_cent, 2000);
  assert.equal(ja.tagesbewegung.ausgaben_cent, 1950, 'von Hand: 2000 (Erstattung) + (-50) (Gebührenrückgabe)');
  assert.equal(rueck.steuerschluessel, 'gebuehr/STEUERFREI_LAUT_ANBIETER/rueckgabe/-');
});

// ── Fall 3: Fremdwährung "Prüfen" (v1) ──────────────────────────────────────────────────────────────────────────────────────────────
test('Fremdwährung: Zeile in USD vollständig unter Prüfen (auch ihre Gebühr), nichts gebucht, Index p', async () => {
  const u = zeile({ ref: 'txn_TEST_3001', brutto: 1000, gebuehr: -59, waehrung: 'USD' });
  const p = await planBilden(eingabe([u], { bestaetigungen: BEST_RC(0) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual(p.zeilen_plan.map((x) => [x.klasse, x.pruefen, x.s]), [['pruefen', 'FREMDWAEHRUNG', 'p']]);
  assert.equal(p.belege.length, 0);
  assert.equal(p.tagesbewegung.ausgaben_cent, 0);
  assert.deepEqual(p.gebuehren_offen, []);
  assert.deepEqual(Object.values(p.index_eintraege), ['0:p']);
  assert.equal(p.pruefen[0].code, 'FREMDWAEHRUNG');
  assert.deepEqual(p.pruefen[0].beispiele[0], { z: u.z, tag: TAG, art_roh: 'charge', netto_cent: 941 });
});

// 10,00 EUR brutto, Gebühr 0,30, Kunde zahlte 11,00 USD. Nur der Verkaufsteil unter Prüfen (f), die Gebühr 30 wird gebucht.
test('EUR-Zeile mit abweichender Kundenwährung (fremd): Verkaufsteil unter Prüfen, Gebührenteil gebucht, Index f; beim erneuten Planen nicht noch einmal', async () => {
  const f = zeile({ ref: 'txn_TEST_3002', brutto: 1000, gebuehr: -30, fremd: { waehrung: 'USD', betrag_cent: 1100 } });
  const p = await planBilden(eingabe([f], { bestaetigungen: BEST_RC(30) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual(p.zeilen_plan.map((x) => [x.klasse, x.pruefen, x.s]), [['pruefen', 'FREMDWAEHRUNG', 'f']]);
  assert.equal(p.belege.length, 1);
  assert.equal(p.belege[0].summe_cent, 30);
  assert.equal(p.tagesbewegung.ausgaben_cent, 30);
  // erneute Planung mit Indexstatus f: die Gebühr wird nicht noch einmal gebucht, der Status bleibt f
  const idx = { zeilen: { [f.z.slice(0, 16)]: '0:f' }, pakete_anzahl: 1 };
  const zwei = await planBilden(eingabe([f], { bestaetigungen: BEST_RC(0), kontext: { index: idx } }));
  assert.equal(zwei.belege.length, 0);
  assert.equal(zwei.zeilen_plan[0].s, 'f');
});

test('Währung mit Nachkommastellen (Code der App WAEHRUNG_STELLEN) bleibt fest unter Prüfen', async () => {
  const j = zeile({ ref: 'txn_TEST_3003', brutto: 5000, gebuehr: 0, waehrung: 'JPY', pruefen: 'WAEHRUNG_STELLEN' });
  const p = await planBilden(eingabe([j]));
  assert.deepEqual(p.zeilen_plan.map((x) => [x.pruefen, x.s]), [['WAEHRUNG_STELLEN', 'p']]);
});

// ── Fall 4: Kleinunternehmer § 13b ─────────────────────────────────────────────────────────────────────────────────────────────────
test('Kleinunternehmer mit Steuerart RC_13B_EU ohne Banner-Bestätigung: Gebühr bleibt offen (KU_13B_HINWEIS_FEHLT), Zeile wartet', async () => {
  const v = zeile({ ref: 'txn_TEST_4001', brutto: 5950, gebuehr: -114 });
  const k = { steuerstatus: 'ku', deckung: { [v.z]: GEDECKT() } };
  const ohne = await planBilden(eingabe([v], { kontext: k, bestaetigungen: BEST_RC(114) }));
  assert.equal(ohne.ok, true, JSON.stringify(ohne.fehler));
  assert.deepEqual(ohne.gebuehren_offen, [{ code: 'KU_13B_HINWEIS_FEHLT', summe_cent: 114 }]);
  assert.equal(ohne.belege.length, 0);
  assert.equal(ohne.schreibt, false);
  assert.equal(ohne.belege_geplant[0].grund_offen, 'KU_13B_HINWEIS_FEHLT');
  assert.equal(ohne.belege_geplant[0].buchbar, false);
  // Banner bestätigt (und Goldentest B3 grün): die Gebühr wird gebucht
  const mit = await planBilden(eingabe([v], { kontext: k, bestaetigungen: BEST_RC(114), einstellungen: { ku_13b_hinweis_bestaetigt_am: '2026-11-28T08:00:00Z' } }));
  assert.deepEqual(mit.gebuehren_offen, []);
  assert.equal(mit.belege[0].summe_cent, 114);
  assert.equal(mit.belege[0].gebuehr_steuerart, 'RC_13B_EU');
});

test('Kleinunternehmer: bleibt der Goldentest B3 rot oder unbekannt, bleibt die Sperre dauerhaft an (auch mit Banner)', async () => {
  const v = zeile({ ref: 'txn_TEST_4001', brutto: 5950, gebuehr: -114 });
  const p = await planBilden(eingabe([v], { kontext: { steuerstatus: 'ku', deckung: { [v.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114),
    einstellungen: { ku_13b_hinweis_bestaetigt_am: '2026-11-28T08:00:00Z', ku_13b_goldentest_gruen: false } }));
  assert.deepEqual(p.gebuehren_offen, [{ code: 'KU_13B_GOLDENTEST_OFFEN', summe_cent: 114 }]);
  assert.equal(p.belege.length, 0);
});

test('Kleinunternehmer mit STEUERFREI_LAUT_ANBIETER (PayPal) bleibt frei, die Sperre trifft nur RC_13B_EU; Regelbesteuerte sind nicht betroffen', async () => {
  const v = zeile({ ref: 'TXN_TEST_PP2', art_roh: 't0006', brutto: 5950, gebuehr: -214, bezug_ref: 'CAP_TEST_PP2', saldo_wirkung: 'credit' }, 'paypal');
  const best = { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 214 } };
  const ku = await planBilden(eingabe([v], { plattform: 'paypal', kontext: { steuerstatus: 'ku', deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' }, bestaetigungen: best }));
  assert.equal(ku.belege[0].summe_cent, 214);
  assert.equal(ku.belege[0].kern.steuerwahl, 'ohne_ust_ausgewiesen');
  assert.equal(ku.belege[0].kern.steuerfall, 'E_INLAND_OHNE_VORSTEUER');
  const regel = await planBilden(eingabe([v], { plattform: 'paypal', kontext: { steuerstatus: 'regel', deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' }, bestaetigungen: best }));
  assert.equal(regel.belege[0].summe_cent, 214);
});

test('Abbildung der Steuerarten auf die Kern-Eingabe (Vertrag Abschnitt 8)', async () => {
  const faelle = [['RC_13B_EU', 'reverse_charge_eu', 'E_13B_EU_DL'], ['STEUERFREI_LAUT_ANBIETER', 'ohne_ust_ausgewiesen', 'E_INLAND_OHNE_VORSTEUER'],
    ['DE_UST_AUSGEWIESEN', 'inland_19', 'E_INLAND_VORSTEUER'], ['UNKLAR', 'weiss_nicht', 'UNBEKANNT']];
  for (const [wert, wahl, fall] of faelle) {
    const v = zeile({ ref: 'txn_TEST_5001', brutto: 5950, gebuehr: -114 });
    const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: wert },
      bestaetigungen: { gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: 114 } } }));
    assert.equal(p.belege.length, 1, wert);
    assert.deepEqual([p.belege[0].kern.steuerwahl, p.belege[0].kern.steuerfall, p.belege[0].gebuehr_steuerart], [wahl, fall, wert]);
    assert.equal(p.belege[0].steuerschluessel, `gebuehr/${wert}/transaktion/-`);
  }
});

test('Streitgebühr erbt die Steuerart, eigener Beleg gebuehr_art streit; Gebührenzeile (art gebuehr) bucht -netto als Gebühr', async () => {
  const d = zeile({ ref: 'txn_TEST_6001', art: 'gebuehr', art_roh: 'dispute_fee', brutto: -1500, objekt_ref: 'dp_TEST_6001' });
  const s = zeile({ ref: 'txn_TEST_6002', art: 'gebuehr', art_roh: 'stripe_fee', brutto: -250 });
  const p = await planBilden(eingabe([d, s], { bestaetigungen: BEST_RC(1750) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  const arten = p.belege.map((b) => [b.gebuehr_art, b.summe_cent, b.gebuehr_steuerart]).sort();
  assert.deepEqual(arten, [['sonstige', 250, 'RC_13B_EU'], ['streit', 1500, 'RC_13B_EU']]);
  assert.equal(p.tagesbewegung.ausgaben_cent, 1750);
  assert.deepEqual(p.zeilen_plan.map((x) => x.klasse_plan), ['gebuehr', 'gebuehr']);
});

test('Gebühren-Altbestand stripe_fee_<ref> (Weg G): Gebührenteil gedeckt, nicht noch einmal gebucht; Bestätigungssumme zählt ihn nicht', async () => {
  const v = zeile({ ref: 'txn_TEST_7001', brutto: 5950, gebuehr: -114 });
  const g = zeile({ ref: 'txn_TEST_7002', art: 'gebuehr', art_roh: 'stripe_fee', brutto: -300 });
  const p = await planBilden(eingabe([v, g], { kontext: { deckung: { [v.z]: GEDECKT() }, gebuehr_altbestand: ['txn_TEST_7002'] }, bestaetigungen: BEST_RC(114) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.belege.length, 1);
  assert.equal(p.belege[0].summe_cent, 114);
  const zg = p.zeilen_plan.find((x) => x.z === g.z);
  assert.deepEqual([zg.klasse, zg.klasse_plan, zg.s], ['gedeckt', 'gedeckt', 'g']);
  assert.ok(!p.belege_geplant.some((b) => b.summe_cent === 300 || b.summe_cent === 414));
});

test('Falsche Gebührensumme in der Bestätigung: SUMME_ABWEICHUNG, nichts gebucht; Steuerart weicht von den Einstellungen ab: Gebühren offen GEBUEHR_STEUERART_ABWEICHT', async () => {
  const v = zeile({ ref: 'txn_TEST_8001', brutto: 5950, gebuehr: -114 });
  const k = { deckung: { [v.z]: GEDECKT() } };
  const falsch = await planBilden(eingabe([v], { kontext: k, bestaetigungen: BEST_RC(115) }));
  assert.equal(falsch.ok, false);
  assert.equal(falsch.fehler[0].code, 'SUMME_ABWEICHUNG');
  assert.equal(falsch.schreibt, false);
  const abw = await planBilden(eingabe([v], { kontext: k, einstellungen: { gebuehr_steuerart: 'UNKLAR' }, bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(abw.gebuehren_offen, [{ code: 'GEBUEHR_STEUERART_ABWEICHT', summe_cent: 114 }]);
  assert.equal(abw.belege.length, 0);
});
