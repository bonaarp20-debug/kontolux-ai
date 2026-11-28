// Stufe 3, B6: Regeln für unbekannte Zeilenarten (Vertrag Abschnitt 5), feste Prüfen-Codes, Rückbuchung, Wiedergutschrift, festgeschriebene Tage.
// ERFUNDENE Daten. Regeln wirken NUR bei ART_UNBEKANNT (AS H3); jede andere Kennung bleibt fest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAG, zeile, eingabe, summenApp, belegIdOrakel, regelIdOrakel, BEST_RC, GEDECKT, NICHT_GEDECKT, planBilden } from './integr-s3-plan-helfer.mjs';

const ANGELEGT = '2026-11-01T10:00:00Z';
function regelFuer(z, ziel, o = {}) {
  const vz = z.netto_cent > 0 ? '+' : z.netto_cent < 0 ? '-' : '0';
  const id = regelIdOrakel({ plattform: o.plattform ?? 'stripe', profil_id: o.profil_id ?? 'stripe_payout_itemized', profil_version: o.profil_version ?? 1, art_roh: z.art_roh, netto_cent: z.netto_cent });
  return [id, { ziel, profil_id: o.profil_id ?? 'stripe_payout_itemized', profil_version: o.profil_version ?? 1, art_roh: z.art_roh, vorzeichen: vz, angelegt_am: ANGELEGT, geaendert_am: ANGELEGT }];
}
const unbekannt = (ref, o = {}) => zeile({ ref, art: 'sonstiges', art_roh: o.art_roh ?? 'zusatzprodukt_x', brutto: o.brutto ?? -300, gebuehr: o.gebuehr ?? 0, pruefen: o.pruefen ?? 'ART_UNBEKANNT', ...(o.rest || {}) }, o.plattform);

test('ART_UNBEKANNT ohne Regel: Prüfen, nichts gebucht, Index p', async () => {
  const u = unbekannt('txn_TEST_R001');
  const p = await planBilden(eingabe([u]));
  assert.deepEqual(p.zeilen_plan.map((x) => [x.klasse, x.klasse_plan, x.pruefen, x.s]), [['pruefen', 'pruefen', 'ART_UNBEKANNT', 'p']]);
  assert.equal(p.belege.length, 0);
  assert.deepEqual(p.regeln_angewandt, []);
});

test('Regel gebuehr auf ART_UNBEKANNT: Zeile wird Gebühr (-netto = 3,00), erscheint in regeln_angewandt mit Anzahl, Summe und Anlagezeitpunkt', async () => {
  const u = unbekannt('txn_TEST_R002');
  const [id, regel] = regelFuer(u, 'gebuehr');
  const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } }, bestaetigungen: BEST_RC(300) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.deepEqual(p.regeln_angewandt, [{ regel_id: id, ziel: 'gebuehr', anzahl: 1, summe_netto_cent: -300, angelegt_am: ANGELEGT }]);
  assert.equal(p.belege.length, 1);
  assert.equal(p.belege[0].summe_cent, 300);
  assert.equal(p.zeilen_plan[0].klasse_plan, 'gebuehr');
  assert.equal(p.tagesbewegung.ausgaben_cent, 300);
});

test('Regel gebuehr läuft über die Gebührenbestätigung: ohne Steuerart bleibt die Zeile offen (GEBUEHR_STEUERART_FEHLT)', async () => {
  const u = unbekannt('txn_TEST_R003');
  const [id, regel] = regelFuer(u, 'gebuehr');
  const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } } }));
  assert.deepEqual(p.gebuehren_offen, [{ code: 'GEBUEHR_STEUERART_FEHLT', summe_cent: 300 }]);
  assert.equal(p.schreibt, false);
});

test('Profilversion +1 macht jede Regel unwirksam (andere regel_id, auch eine hineinkopierte Regel mit alter Version wirkt nicht)', async () => {
  const alt = unbekannt('txn_TEST_R004');
  const [idAlt, regelAlt] = regelFuer(alt, 'gebuehr');
  const neu = { ...alt, profil_version: 2 };
  const e = eingabe([neu], { kontext: { regeln: { [idAlt]: regelAlt } } });
  e.profil_version = 2;
  const p = await planBilden(e);
  assert.equal(p.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
  assert.deepEqual(p.regeln_angewandt, []);
  // Manipulation: Regel unter der neuen ID abgelegt, aber mit der alten Version im Inhalt
  const idNeu = regelIdOrakel({ profil_version: 2, art_roh: alt.art_roh, netto_cent: alt.netto_cent });
  const e2 = eingabe([neu], { kontext: { regeln: { [idNeu]: regelAlt } } });
  e2.profil_version = 2;
  const p2 = await planBilden(e2);
  assert.equal(p2.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
  assert.deepEqual(p2.regeln_angewandt, []);
});

// Version 4 (Abschnitt 2, 2a): In der Anfrage sind nur die sieben Parser-Codes zulässig; ZEITZONE_UNBEKANNT, SUMMENPROBE_ZEILE und GEBUEHR_MIT_STEUER setzt der Plan nicht aus der Anfrage
// (die beiden ersten sind App-Codes, der dritte kommt aus steuer_einbehalt_cent, siehe integr-s3-plan-v4.test.mjs). Die Schleife nennt deshalb die zulässigen festen Parser-Codes.
test('Regeln ändern nie einen festen Code: STATUS_UNBEKANNT, STATUS_FEHLT, SALDO_ABWEICHUNG, WAEHRUNG_STELLEN, OBJEKT_REF_FEHLT, ZEILE_MEHRDEUTIG bleiben trotz passender Regel', async () => {
  for (const code of ['STATUS_UNBEKANNT', 'STATUS_FEHLT', 'SALDO_ABWEICHUNG', 'WAEHRUNG_STELLEN', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG']) {
    const u = unbekannt('txn_TEST_R005', { pruefen: code });
    const [id, regel] = regelFuer(u, 'gebuehr');
    const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } }, bestaetigungen: BEST_RC(300) }));
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s, p.belege.length], [code, 'p', 0], code);
    assert.deepEqual(p.regeln_angewandt, [], code);
  }
});

test('Ziel "ignorieren" gibt es nicht: eine solche Regel (auch von Hand eingetragen) wirkt nicht', async () => {
  const u = unbekannt('txn_TEST_R006');
  const [id, regel] = regelFuer(u, 'ignorieren');
  const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } } }));
  assert.equal(p.zeilen_plan[0].pruefen, 'ART_UNBEKANNT');
  assert.deepEqual(p.regeln_angewandt, []);
});

test('Regelvorzeichen: gebuehr braucht netto<0, verkauf brutto>0, erstattung brutto<0; sonst REGEL_VORZEICHEN', async () => {
  const faelle = [['gebuehr', 300], ['verkauf', -300], ['erstattung', 300]];
  for (const [ziel, brutto] of faelle) {
    const u = unbekannt('txn_TEST_R007', { brutto });
    const [id, regel] = regelFuer(u, ziel);
    const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } }, bestaetigungen: { ...BEST_RC(0), einnahme_fehlt: true, erstattung_tag: true } }));
    assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s], ['REGEL_VORZEICHEN', 'p'], ziel);
    assert.equal(p.belege.length, 0, ziel);
  }
});

test('Regel verkauf bleibt bestätigungspflichtig (einnahme_fehlt) und läuft durch die Deckung; Regel erstattung braucht erstattung_tag', async () => {
  const v = unbekannt('txn_TEST_R008', { brutto: 2500 });
  const [id, regel] = regelFuer(v, 'verkauf');
  const k = { regeln: { [id]: regel }, deckung: { [v.z]: NICHT_GEDECKT } };
  const ohne = await planBilden(eingabe([v], { kontext: k }));
  assert.equal(ohne.zeilen.offen, 1);
  const mit = await planBilden(eingabe([v], { kontext: k, bestaetigungen: { einnahme_fehlt: true } }));
  assert.equal(mit.belege.length, 1);
  assert.equal(mit.belege[0].bericht_art, 'einnahme');
  assert.equal(mit.belege[0].summe_cent, 2500);
  const e = unbekannt('txn_TEST_R009', { brutto: -700, rest: { objekt_ref: 're_TEST_R009', bezug_ref: 'pi_TEST_R009' } });
  const [id2, regel2] = regelFuer(e, 'erstattung');
  const k2 = { regeln: { [id2]: regel2 }, deckung: { [e.z]: NICHT_GEDECKT } };
  assert.equal((await planBilden(eingabe([e], { kontext: k2 }))).zeilen.offen, 1);
  const m2 = await planBilden(eingabe([e], { kontext: k2, bestaetigungen: { erstattung_tag: true } }));
  assert.equal(m2.belege[0].bericht_art, 'korrektur');
  assert.equal(m2.belege[0].summe_cent, 700);
});

// ── Regel auszahlung: nur bei grüner Dateiprobe UND grüner Übertragungsprobe ───────────────────────────────────────────────────────────
const payout = (o = {}) => zeile({ ref: 'txn_TEST_AUS1', art: 'sonstiges', art_roh: 'payout', brutto: -3836, pruefen: 'ART_UNBEKANNT', auszahlung_ref: 'po_TEST_0001', ...o });
test('Regel auszahlung Stripe: grüne Probe (netto = -Auszahlungsbetrag) ordnet zu (ohne_buchung, g), rote bleibt Prüfen REGEL_AUSZAHLUNG_ABGELEHNT', async () => {
  const a = payout();
  const [id, regel] = regelFuer(a, 'auszahlung');
  const gruen = await planBilden(eingabe([a], { kontext: { regeln: { [id]: regel } }, auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 3836, waehrung: 'EUR' }] }));
  assert.deepEqual([gruen.zeilen_plan[0].klasse, gruen.zeilen_plan[0].klasse_plan, gruen.zeilen_plan[0].s], ['ohne_buchung', 'auszahlung', 'g']);
  assert.equal(gruen.regeln_angewandt[0].ziel, 'auszahlung');
  assert.deepEqual(gruen.auszahlungen_commit, [], 'die Auszahlungszeile selbst zählt nicht in die Summe der Berichtszeilen');
  const rot = await planBilden(eingabe([a], { kontext: { regeln: { [id]: regel } }, auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 3837, waehrung: 'EUR' }] }));
  assert.deepEqual([rot.zeilen_plan[0].pruefen, rot.zeilen_plan[0].s], ['REGEL_AUSZAHLUNG_ABGELEHNT', 'p']);
  assert.deepEqual(rot.regeln_angewandt, []);
  const ohne = await planBilden(eingabe([a], { kontext: { regeln: { [id]: regel } } }));
  assert.equal(ohne.zeilen_plan[0].pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT', 'ohne Auszahlungsangabe der Datei gibt es keine grüne Dateiprobe');
});

test('Regel auszahlung: rote Übertragungsprobe (summen_app weicht ab) lehnt ab und der Aufruf scheitert mit SUMME_ABWEICHUNG', async () => {
  const a = payout();
  const [id, regel] = regelFuer(a, 'auszahlung');
  const falsch = { 'sonstiges|EUR': { n: 1, brutto_cent: -3836, gebuehr_cent: 0, netto_cent: -3000 } };
  const p = await planBilden(eingabe([a], { summen_app: falsch, kontext: { regeln: { [id]: regel } }, auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 3836, waehrung: 'EUR' }] }));
  assert.equal(p.ok, false);
  assert.equal(p.fehler[0].code, 'SUMME_ABWEICHUNG');
  assert.equal(p.zeilen_plan[0].pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT');
  assert.equal(p.summenprobe.ok, false);
  assert.equal(p.summenprobe.abweichung_cent, 836);
  assert.equal(p.schreibt, false);
});

test('Regel auszahlung: das Plattformguthaben muss sinken (saldo_wirkung debit und netto<0); credit oder positiver Betrag lehnt ab', async () => {
  const mk = (o) => zeile({ ref: 'TXN_TEST_PA1', art: 'sonstiges', art_roh: 'abbuchung_x', brutto: -5000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'debit', saldo_cent: 5000, ...o }, 'paypal');
  const vorher = zeile({ ref: 'TXN_TEST_PA0', art: 'verkauf', art_roh: 't0006', brutto: 10000, saldo_wirkung: 'credit', saldo_cent: 10000, zeit: '2026-10-14T08:00:00Z', bezug_ref: 'CAP_TEST_PA0' }, 'paypal');
  const a = mk({});
  const [id, regel] = regelFuer(a, 'auszahlung', { plattform: 'paypal', profil_id: 'paypal_aktivitaet' });
  const k = { regeln: { [id]: regel }, deckung: { [vorher.z]: GEDECKT() } };
  const gruen = await planBilden(eingabe([vorher, a], { plattform: 'paypal', kontext: k, einstellungen: { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' } }));
  assert.deepEqual(gruen.zeilen_plan.find((x) => x.z === a.z).klasse_plan, 'auszahlung', 'Saldenkette 10000 - 5000 = 5000 stimmt');
  const credit = mk({ saldo_wirkung: 'credit' });
  const [id2, regel2] = regelFuer(credit, 'auszahlung', { plattform: 'paypal', profil_id: 'paypal_aktivitaet' });
  const p2 = await planBilden(eingabe([vorher, credit], { plattform: 'paypal', kontext: { regeln: { [id2]: regel2 }, deckung: { [vorher.z]: GEDECKT() } } }));
  assert.equal(p2.zeilen_plan.find((x) => x.z === credit.z).pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT');
  const kaputt = mk({ saldo_cent: 5001 });
  const [id3, regel3] = regelFuer(kaputt, 'auszahlung', { plattform: 'paypal', profil_id: 'paypal_aktivitaet' });
  const p3 = await planBilden(eingabe([vorher, kaputt], { plattform: 'paypal', kontext: { regeln: { [id3]: regel3 }, deckung: { [vorher.z]: GEDECKT() } } }));
  assert.equal(p3.zeilen_plan.find((x) => x.z === kaputt.z).pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT', 'Saldenkette weicht um 1 Cent ab');
});

test('Regel ohne_wirkung: nur bei Memo-Zeile oder lauter Nullen; sonst REGEL_VORZEICHEN', async () => {
  const vorher = zeile({ ref: 'TXN_TEST_PM0', art: 'verkauf', art_roh: 't0006', brutto: 5000, saldo_wirkung: 'credit', saldo_cent: 5000, zeit: '2026-10-14T08:00:00Z', bezug_ref: 'CAP_TEST_PM0' }, 'paypal');
  const memo = zeile({ ref: 'TXN_TEST_PM1', art: 'sonstiges', art_roh: 'autorisierung', brutto: 1000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'memo', saldo_cent: 5000 }, 'paypal');
  const [id, regel] = regelFuer(memo, 'ohne_wirkung', { plattform: 'paypal', profil_id: 'paypal_aktivitaet' });
  const k = { regeln: { [id]: regel }, deckung: { [vorher.z]: GEDECKT() } };
  const p = await planBilden(eingabe([vorher, memo], { plattform: 'paypal', kontext: k }));
  const zm = p.zeilen_plan.find((x) => x.z === memo.z);
  assert.deepEqual([zm.klasse, zm.klasse_plan, zm.s], ['ohne_buchung', 'ohne_wirkung', 'g']);
  const echt = zeile({ ref: 'TXN_TEST_PM2', art: 'sonstiges', art_roh: 'autorisierung', brutto: 1000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'credit', saldo_cent: 6000 }, 'paypal');
  const [id2, regel2] = regelFuer(echt, 'ohne_wirkung', { plattform: 'paypal', profil_id: 'paypal_aktivitaet' });
  const p2 = await planBilden(eingabe([vorher, echt], { plattform: 'paypal', kontext: { regeln: { [id2]: regel2 }, deckung: { [vorher.z]: GEDECKT() } } }));
  assert.equal(p2.zeilen_plan.find((x) => x.z === echt.z).pruefen, 'REGEL_VORZEICHEN');
});

test('Regel umrechnung ordnet nur die Klasse zu (umrechnung, ohne Buchung); die Profilart umrechnung selbst bleibt in Version 2 unter Prüfen UMRECHNUNG', async () => {
  const u = unbekannt('txn_TEST_R010', { brutto: 450 });
  const [id, regel] = regelFuer(u, 'umrechnung');
  const p = await planBilden(eingabe([u], { kontext: { regeln: { [id]: regel } } }));
  assert.deepEqual([p.zeilen_plan[0].klasse_plan, p.zeilen_plan[0].klasse, p.zeilen_plan[0].s], ['umrechnung', 'ohne_buchung', 'g']);
  const prof = zeile({ ref: 'txn_TEST_R011', art: 'umrechnung', art_roh: 'currency_conversion', brutto: 450 });
  const q = await planBilden(eingabe([prof]));
  assert.deepEqual([q.zeilen_plan[0].pruefen, q.zeilen_plan[0].s], ['UMRECHNUNG', 'p']);
});

// ── Rückbuchung (Ä11) ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const RB = () => zeile({ ref: 'txn_TEST_RB1', art: 'rueckbuchung', art_roh: 'dispute', brutto: -9900, bezug_ref: 'pi_TEST_RB1', objekt_ref: 'dp_TEST_RB1' });
const normal = () => zeile({ ref: 'txn_TEST_RB2', brutto: 5950, gebuehr: -114 });

test('"Weiß ich noch nicht" (bestritten null oder keine Antwort): Rückbuchung steht als offen (Index o), der übrige Tag wird gebucht', async () => {
  const r = RB(); const n = normal();
  for (const bestaetigungen of [{ ...BEST_RC(114), rueckbuchungen: [{ z: r.z, bestritten: null }] }, BEST_RC(114)]) {
    const p = await planBilden(eingabe([r, n], { kontext: { deckung: { [r.z]: NICHT_GEDECKT, [n.z]: GEDECKT() } }, bestaetigungen }));
    assert.equal(p.ok, true, JSON.stringify(p.fehler));
    const zr = p.zeilen_plan.find((x) => x.z === r.z);
    assert.deepEqual([zr.klasse, zr.s, zr.beleg_id], ['offen', 'o', null]);
    assert.deepEqual(p.offene_rueckbuchungen, [r.z]);
    assert.equal(p.belege.length, 1, 'nur die Gebühr der anderen Zeile');
    assert.equal(p.tagesbewegung.ausgaben_cent, 114);
    assert.equal(p.schreibt, true);
    const plan = p.belege_geplant.find((b) => b.bericht_art === 'korrektur');
    assert.deepEqual([plan.buchbar, plan.grund_offen, plan.summe_cent], [false, 'BESTRITTEN_OFFEN', 9900]);
    assert.equal(p.index_eintraege[r.z.slice(0, 16)].endsWith(':o'), true);
  }
});

test('Rückbuchung mit Antwort (ja oder nein): Korrekturbeleg 99,00 brutto, bestritten wird mitgegeben; die Beleg-ID hängt nicht von der Antwort ab (Nachtrag erzeugt dieselbe ID)', async () => {
  const r = RB();
  const ids = [];
  for (const bestritten of [true, false, null]) {
    const p = await planBilden(eingabe([r], { kontext: { deckung: { [r.z]: NICHT_GEDECKT } }, bestaetigungen: { rueckbuchungen: [{ z: r.z, bestritten }] } }));
    ids.push(p.belege_geplant.find((b) => b.bericht_art === 'korrektur').beleg_id);
    if (bestritten !== null) {
      const b = p.belege[0];
      assert.deepEqual([b.summe_cent, b.korrektur.art, b.korrektur.bestritten, p.tagesbewegung.ausgaben_cent], [9900, 'rueckbuchung', bestritten, 9900]);
    }
  }
  assert.equal(new Set(ids).size, 1);
  assert.equal(ids[0], belegIdOrakel({ bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', zs: [r.z] }));
});

test('Wiedergutschrift: Prüfen WIEDERGUTSCHRIFT, Index w, keine Buchung, als offener Punkt gemeldet', async () => {
  const w = zeile({ ref: 'txn_TEST_WG1', art: 'rueckbuchung_zurueck', art_roh: 'dispute_reversal', brutto: 9900, objekt_ref: 'dp_TEST_RB1' });
  const p = await planBilden(eingabe([w]));
  assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s, p.zeilen_plan[0].klasse], ['WIEDERGUTSCHRIFT', 'w', 'pruefen']);
  assert.equal(p.belege.length, 0);
  assert.deepEqual(p.offene_wiedergutschriften, [w.z]);
  assert.deepEqual(Object.values(p.index_eintraege), ['0:w']);
});

test('Erstattung ohne objekt_ref: OBJEKT_REF_FEHLT (nie als offen gebucht); Deckung unsicher oder abweichend: Prüfen; Deckung fehlt: DECKUNG_FEHLT', async () => {
  const ohneRef = zeile({ ref: 'txn_TEST_OR1', art: 'erstattung', art_roh: 'refund', brutto: -1000, bezug_ref: 'pi_TEST_OR1' });
  const a = zeile({ ref: 'txn_TEST_OR2', brutto: 1000 }); const b = zeile({ ref: 'txn_TEST_OR3', brutto: 2000 }); const c = zeile({ ref: 'txn_TEST_OR4', brutto: 3000 });
  const p = await planBilden(eingabe([ohneRef, a, b, c], { bestaetigungen: { erstattung_tag: true, einnahme_fehlt: true }, kontext: { deckung: {
    [ohneRef.z]: NICHT_GEDECKT, [a.z]: { ergebnis: 'moeglicherweise_gedeckt', quelle: 'altbestand' }, [b.z]: { ergebnis: 'betrag_weicht_ab', quelle: 'beleg', betrag_cent: 1900 } } } }));
  const codes = Object.fromEntries(p.zeilen_plan.map((x) => [x.z, x.pruefen]));
  assert.equal(codes[ohneRef.z], 'OBJEKT_REF_FEHLT');
  assert.equal(codes[a.z], 'MOEGLICHERWEISE_GEDECKT');
  assert.equal(codes[b.z], 'BETRAG_WEICHT_AB');
  assert.equal(codes[c.z], 'DECKUNG_FEHLT');
  assert.equal(p.belege.length, 0);
  assert.deepEqual(p.deckung, { gedeckt: 0, moeglicherweise_gedeckt: 2, fehlt_im_webhook: 0, betrag_weicht_ab: 1 }, 'OBJEKT_REF_FEHLT zählt als möglicherweise gedeckt (Vertrag 9.1)');
});

test('Ergebnis von korrekturBauen (Grund) macht die Zeile zu KORREKTUR_<GRUND> unter Prüfen', async () => {
  const e = zeile({ ref: 'txn_TEST_KG1', art: 'erstattung', art_roh: 'refund', brutto: -1000, bezug_ref: 'pi_TEST_KG1', objekt_ref: 're_TEST_KG1' });
  const p = await planBilden(eingabe([e], { bestaetigungen: { erstattung_tag: true }, kontext: { deckung: { [e.z]: NICHT_GEDECKT }, korrektur: { [e.z]: { grund: 'nicht_gefunden' } } } }));
  assert.deepEqual([p.zeilen_plan[0].pruefen, p.zeilen_plan[0].s], ['KORREKTUR_NICHT_GEFUNDEN', 'p']);
  assert.equal(p.belege.length, 0);
});

test('Gebühr mit einbehaltener Steuer (steuer_einbehalt_cent != 0, Version 4): ganze Zeile GEBUEHR_MIT_STEUER unter Prüfen', async () => {
  const v = zeile({ ref: 'txn_TEST_WT1', brutto: 5950, gebuehr: -114, steuer_einbehalt_cent: 20 });
  const n = zeile({ ref: 'txn_TEST_WT2', brutto: 5950, gebuehr: -114, steuer_einbehalt_cent: 0 });
  const p = await planBilden(eingabe([v, n], { kontext: { deckung: { [v.z]: GEDECKT(), [n.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114) }));
  assert.equal(p.zeilen_plan.find((x) => x.z === v.z).pruefen, 'GEBUEHR_MIT_STEUER');
  assert.equal(p.zeilen_plan.find((x) => x.z === n.z).pruefen, null);
  assert.equal(p.belege.length, 1);
});

// ── Festgeschriebene Zeiträume, Entdoppelung ──────────────────────────────────────────────────────────────────────────────────────
test('Festgeschriebener Tag: FESTGESCHRIEBEN mit Zeitraum, alle Zeilen ZEITRAUM_FESTGESCHRIEBEN, nichts geschrieben, Belege buchbar:false', async () => {
  const v = zeile({ ref: 'txn_TEST_FS1', brutto: 5950, gebuehr: -114 });
  const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() }, festschreibung: { festgeschrieben: true, zeitraum: 'euer-2026-10' } }, bestaetigungen: BEST_RC(114) }));
  assert.equal(p.ok, false);
  assert.equal(p.fehler[0].code, 'FESTGESCHRIEBEN');
  assert.equal(p.fehler[0].zeitraum, 'euer-2026-10');
  assert.ok(['entsperren', 'ausnehmen'].includes(p.fehler[0].weg));
  assert.equal(p.schreibt, false);
  assert.deepEqual(p.pakete, []);
  assert.equal(p.zeilen_plan[0].pruefen, 'ZEITRAUM_FESTGESCHRIEBEN');
  assert.deepEqual(p.belege_geplant.map((b) => [b.buchbar, b.grund_offen]), [[false, 'FESTGESCHRIEBEN']]);
});

test('tage_ausnehmen: nur für festgeschriebene Tage zulässig; dann kein Fehler, nichts gebucht, Tag als ausgenommen gemeldet; sonst FORM', async () => {
  const v = zeile({ ref: 'txn_TEST_FS2', brutto: 5950, gebuehr: -114 });
  const fest = { deckung: { [v.z]: GEDECKT() }, festschreibung: { festgeschrieben: true, zeitraum: 'euer-2026-10' } };
  const ok = await planBilden(eingabe([v], { kontext: fest, tage_ausnehmen: [TAG] }));
  assert.equal(ok.ok, true, JSON.stringify(ok.fehler));
  assert.deepEqual([ok.ausgenommen, ok.schreibt, ok.ergebnis, ok.pakete.length, ok.belege.length], [true, false, 'ausgenommen', 0, 0]);
  const offen = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, tage_ausnehmen: [TAG] }));
  assert.equal(offen.ok, false);
  assert.deepEqual([offen.fehler[0].code, offen.fehler[0].feld], ['FORM', 'tage_ausnehmen']);
});

test('Doppelter Schlüssel: gleiche Beträge ergeben eine Zeile (Dublette), abweichende Beträge machen alle betroffenen Zeilen ZEILE_MEHRDEUTIG', async () => {
  const a = zeile({ ref: 'txn_TEST_DP1', brutto: 1000 });
  // Version 4: summen_app läuft über die gesendeten, entdoppelten Zeilen (Abschnitt 2, 12 Nr. 23), hier also über eine Zeile
  const dublette = await planBilden(eingabe([a, { ...a }], { summen_app: summenApp([a]), kontext: { deckung: { [a.z]: GEDECKT() } } }));
  assert.deepEqual([dublette.zeilen.gesamt, dublette.zeilen.dubletten, dublette.zeilen_plan.length], [1, 1, 1]);
  const b = { ...a, brutto_cent: 900, netto_cent: 900 };
  assert.equal(b.z, a.z);
  const mehr = await planBilden(eingabe([a, b]));
  assert.deepEqual(mehr.zeilen_plan.map((x) => x.pruefen), ['ZEILE_MEHRDEUTIG', 'ZEILE_MEHRDEUTIG']);
  assert.equal(mehr.belege.length, 0);
});

test('Auszahlung, Rück-Auszahlung: nur Auszahlungsdatensatz (ohne_buchung), nie Einnahme; Gebühr an einer Auszahlungszeile bleibt unter Prüfen', async () => {
  const a = zeile({ ref: 'txn_TEST_AU1', art: 'auszahlung', art_roh: 'payout', brutto: -5000, auszahlung_ref: 'po_TEST_AU1' });
  const z = zeile({ ref: 'txn_TEST_AU2', art: 'auszahlung_zurueck', art_roh: 'payout_failure', brutto: 5000, auszahlung_ref: 'po_TEST_AU1' });
  const m = zeile({ ref: 'txn_TEST_AU3', art: 'auszahlung', art_roh: 'payout', brutto: -5000, gebuehr: -25, auszahlung_ref: 'po_TEST_AU3' });
  const p = await planBilden(eingabe([a, z, m]));
  const k = Object.fromEntries(p.zeilen_plan.map((x) => [x.z, [x.klasse, x.klasse_plan, x.pruefen, x.s]]));
  assert.deepEqual(k[a.z], ['ohne_buchung', 'auszahlung', null, 'g']);
  assert.deepEqual(k[z.z], ['ohne_buchung', 'auszahlung', null, 'g']);
  assert.deepEqual(k[m.z], ['pruefen', 'pruefen', 'AUSZAHLUNG_MIT_GEBUEHR', 'p']);
  assert.equal(p.tagesbewegung.einnahmen_cent, 0);
  assert.deepEqual(p.auszahlungen, [], 'Auszahlungszeilen zählen nicht in die Summe der Berichtszeilen');
});
