// Stufe 3, B6: Korrektur nach der Opus-Gegenlesung AW (Baustein C): H-B6-1, H-B6-2, M-B6-1, M-B6-2, M-B6-3, M-B6-4, niedrige Befunde, zwei Testlücken.
// ERFUNDENE Daten. Wahrheit ist der Datenvertrag Version 3 (docs/plattformbericht-vertrag.md). Diese Tests wurden VOR dem Code geschrieben (erst rot, dann grün).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAG, DATEI, zeile, eingabe, summenApp, regelIdOrakel, BEST_RC, GEDECKT, NICHT_GEDECKT, planBilden, deckungBenoetigt, unteranfragenBudget } from './integr-s3-plan-helfer.mjs';

const ANGELEGT = '2026-11-01T10:00:00Z';
function regelFuer(z, ziel, o = {}) {
  const vz = z.netto_cent > 0 ? '+' : z.netto_cent < 0 ? '-' : '0';
  const id = regelIdOrakel({ plattform: o.plattform ?? 'stripe', profil_id: o.profil_id ?? 'stripe_payout_itemized', profil_version: 1, art_roh: z.art_roh, netto_cent: z.netto_cent });
  return [id, { ziel, profil_id: o.profil_id ?? 'stripe_payout_itemized', profil_version: 1, art_roh: z.art_roh, vorzeichen: vz, angelegt_am: ANGELEGT, geaendert_am: ANGELEGT }];
}
const PP = { plattform: 'paypal', profil_id: 'paypal_aktivitaet' };
const bestSt = (wert, summe) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });

// ── H-B6-1: Gebühr je Steuerart richtig an den Kern ───────────────────────────────────────────────────────────────────────────────────
test('H-B6-1 DE_UST_AUSGEWIESEN: die Berichtsgebühr geht BRUTTO an den Kern (11,90 brutto = 10,00 netto + 1,90 Vorsteuer), nicht als netto_cent', async () => {
  const v = zeile({ ref: 'txn_TEST_K001', brutto: 5950, gebuehr: -1190 });
  const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, bestaetigungen: bestSt('DE_UST_AUSGEWIESEN', 1190) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  const k = p.belege[0].kern;
  assert.deepEqual(k, { steuerwahl: 'inland_19', steuerfall: 'E_INLAND_VORSTEUER', brutto_cent: 1190 });
  assert.equal('netto_cent' in k, false, 'kein netto_cent: der Kern würde 19 % auf den Bruttobetrag setzen (Kz 66 zu hoch)');
  // Handrechnung des Kerns aus dem Brutto: netto 10,00, Vorsteuer 1,90 (nicht 19 % von 11,90 = 2,26)
  const netto = Math.round(k.brutto_cent / 1.19);
  assert.deepEqual([netto, k.brutto_cent - netto], [1000, 190]);
});

test('H-B6-1 je Steuerart: nur RC_13B_EU hat "Netto = Gebühr" (netto_cent); alle anderen Arten brutto_cent', async () => {
  // Version 4 (Vertrag Abschnitt 8, AU B-1): die RC_13B_EU-Gebühr trägt zusätzlich gegenpartei.land (Stripe: IE); die anderen Steuerarten bleiben unverändert
  const faelle = [['RC_13B_EU', { netto_cent: 114, gegenpartei: { land: 'IE' } }], ['STEUERFREI_LAUT_ANBIETER', { brutto_cent: 114 }], ['DE_UST_AUSGEWIESEN', { brutto_cent: 114 }], ['UNKLAR', { brutto_cent: 114 }]];
  for (const [wert, erwartet] of faelle) {
    const v = zeile({ ref: 'txn_TEST_K002', brutto: 5950, gebuehr: -114 });
    const p = await planBilden(eingabe([v], { kontext: { deckung: { [v.z]: GEDECKT() } }, einstellungen: { gebuehr_steuerart: wert }, bestaetigungen: bestSt(wert, 114) }));
    const { steuerwahl, steuerfall, ...betrag } = p.belege[0].kern;
    assert.ok(steuerwahl && steuerfall, wert);
    assert.deepEqual(betrag, erwartet, wert);
  }
});

// ── H-B6-2 und M-B6-3: fehlender Kontext lehnt ab (fail-closed) ───────────────────────────────────────────────────────────────────────
function mitKontext(mutiere, o = {}) {
  const v = zeile({ ref: 'txn_TEST_F001', brutto: 5950, gebuehr: -114 }, o.plattform);
  const e = eingabe([v], { plattform: o.plattform, kontext: { deckung: { [v.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114) });
  mutiere(e);
  return e;
}
const nichtsGeschrieben = (p) => { assert.equal(p.ok, false); assert.equal(p.schreibt, false); assert.deepEqual([p.belege.length, p.pakete.length, Object.keys(p.index_eintraege).length, p.tagesbewegung.eintraege.length], [0, 0, 0, 0]); };

test('H-B6-2 Gegenprobe: der vollständige Kontext wird angenommen', async () => {
  const p = await planBilden(mitKontext(() => {}));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.belege.length, 1);
});

test('H-B6-2 fehlender Kontext je Feld: FORM mit Feldname, nichts geschrieben (index, festschreibung, steuerstatus, gebuehr_altbestand)', async () => {
  const faelle = [
    ['kontext.index', (e) => { delete e.kontext.index; }],
    ['kontext.index', (e) => { e.kontext.index = null; }],
    ['kontext.index', (e) => { e.kontext.index = { pakete_anzahl: 0 }; }],
    ['kontext.index', (e) => { e.kontext.index = { zeilen: {} }; }],
    ['kontext.index', (e) => { e.kontext.index = { zeilen: {}, pakete_anzahl: -1 }; }],
    ['kontext.festschreibung', (e) => { delete e.kontext.festschreibung; }],
    ['kontext.festschreibung', (e) => { e.kontext.festschreibung = {}; }],
    ['kontext.festschreibung', (e) => { e.kontext.festschreibung = { festgeschrieben: 'nein' }; }],
    ['kontext.steuerstatus', (e) => { delete e.kontext.steuerstatus; }],
    ['kontext.steuerstatus', (e) => { e.kontext.steuerstatus = 'irgendwas'; }],
    ['kontext.gebuehr_altbestand', (e) => { delete e.kontext.gebuehr_altbestand; }],
    ['kontext.gebuehr_altbestand', (e) => { e.kontext.gebuehr_altbestand = {}; }],
  ];
  for (const [feld, f] of faelle) {
    const p = await planBilden(mitKontext(f));
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld], ['FORM', feld], feld);
    nichtsGeschrieben(p);
  }
});

test('H-B6-2 Kleinunternehmer-Sperre wird nicht durch fehlenden steuerstatus umgangen; PayPal braucht kein gebuehr_altbestand (nur Stripe-Altbestand)', async () => {
  const e = mitKontext((x) => { delete x.kontext.steuerstatus; });
  assert.equal((await planBilden(e)).fehler[0].feld, 'kontext.steuerstatus');
  const pp = await planBilden(mitKontext((x) => { delete x.kontext.gebuehr_altbestand; x.kontext.einstellungen.gebuehr_steuerart = 'STEUERFREI_LAUT_ANBIETER'; x.bestaetigungen = bestSt('STEUERFREI_LAUT_ANBIETER', 114); }, { plattform: 'paypal' }));
  assert.equal(pp.ok, true, JSON.stringify(pp.fehler));
  const ku = await planBilden(mitKontext((x) => { x.kontext.steuerstatus = 'ku'; }));
  assert.equal(ku.gebuehren_offen[0].code, 'KU_13B_HINWEIS_FEHLT');
});

test('M-B6-3 summen_app fehlt: FORM (Übertragungsprobe ist Pflicht), nichts geschrieben; null und Nicht-Objekt ebenso', async () => {
  for (const wert of [undefined, null, 'x', []]) {
    const p = await planBilden(mitKontext((e) => { if (wert === undefined) delete e.summen_app; else e.summen_app = wert; }));
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld], ['FORM', 'summen_app'], String(wert));
    nichtsGeschrieben(p);
  }
});

test('H-B6-2 deckungBenoetigt (der Endpunkt hat deckung, Altbestand und Summen noch nicht): braucht nur den Tagesindex, lehnt ohne ihn ab', async () => {
  const v = zeile({ ref: 'txn_TEST_F010', brutto: 5950, gebuehr: -114 });
  const roh = eingabe([v]);
  delete roh.kontext.deckung; delete roh.kontext.gebuehr_altbestand; delete roh.summen_app; delete roh.kontext.festschreibung; delete roh.kontext.steuerstatus;
  const r = await deckungBenoetigt(roh);
  assert.equal(r.fehler, undefined, JSON.stringify(r.fehler));
  assert.deepEqual([r.verkauf, r.gebuehr_refs], [[v.z], ['txn_TEST_F010']]);
  delete roh.kontext.index;
  const kaputt = await deckungBenoetigt(roh);
  assert.deepEqual([kaputt.fehler[0].code, kaputt.fehler[0].feld], ['FORM', 'kontext.index']);
});

// ── M-B6-1: Rechnungsnummer eindeutig und deterministisch ─────────────────────────────────────────────────────────────────────────────
test('M-B6-1 rechnungsnr: eindeutig über Teilaufrufe und spätere Aufrufe derselben Datei, deterministisch, höchstens 36 Zeichen', async () => {
  const a = zeile({ ref: 'txn_TEST_N001', brutto: 5950, gebuehr: -114 });
  const b = zeile({ ref: 'txn_TEST_N002', brutto: 2000, gebuehr: -60 });
  const dk = { [a.z]: GEDECKT(), [b.z]: NICHT_GEDECKT };
  // Aufruf 1: nur a (Gebührenbeleg). Aufruf 2 (später, a steht im Index): b mit Einnahme und Gebühr.
  const e1 = eingabe([a, b], { kontext: { deckung: dk }, bestaetigungen: BEST_RC(174) }); // Summe der Bestätigung zählt alle neuen Gebühren (114 + 60), b wartet als ganze Zeile
  const p1 = await planBilden(e1);
  const idx = { zeilen: p1.index_eintraege, pakete_anzahl: p1.index_pakete.length };
  const e2 = eingabe([a, b], { kontext: { deckung: dk, index: idx }, bestaetigungen: { ...BEST_RC(60), einnahme_fehlt: true } });
  const p2 = await planBilden(e2);
  // Teil 2 desselben Tages (andere Zeilen, gleiche Datei und damit gleiche import_id)
  const c = zeile({ ref: 'txn_TEST_N003', brutto: 1000, gebuehr: -30 });
  const e3 = { ...eingabe([c], { kontext: { deckung: { [c.z]: GEDECKT() } }, bestaetigungen: BEST_RC(30) }), teil: 2, teile: 2 };
  const p3 = await planBilden(e3);
  const alle = [...p1.belege, ...p2.belege, ...p3.belege];
  assert.ok(p1.belege.length >= 1 && p2.belege.length === 2 && p3.belege.length === 1, JSON.stringify(alle.map((x) => x.bericht_art)));
  const nrn = alle.map((x) => x.rechnungsnr);
  assert.equal(new Set(nrn).size, nrn.length, `doppelte Belegnummer: ${nrn.join(' ')}`);
  for (const n of nrn) { assert.match(n, /^PB-20261014-[0-9a-f]{6}-[0-9a-f]{12}$/); assert.ok(n.length <= 36); }
  const wieder = await planBilden(e2);
  assert.deepEqual(wieder.belege.map((x) => x.rechnungsnr), p2.belege.map((x) => x.rechnungsnr), 'gleiche Eingabe gleiche Nummern');
  assert.deepEqual(nrn.map((n) => n.split('-')[3]), alle.map((x) => x.beleg_id.slice(9, 21)), 'laufender Teil stammt aus der Beleg-ID');
});

// ── M-B6-2: Erstattungen über Regeln zählen für die Grenze und das Budget ───────────────────────────────────────────────────────────────
const regelErstattungen = (n) => {
  const zs = Array.from({ length: n }, (_, i) => zeile({ ref: `txn_TEST_RE${String(i).padStart(3, '0')}`, art: 'sonstiges', art_roh: 'rueckzahlung_x', brutto: -500, pruefen: 'ART_UNBEKANNT', objekt_ref: `re_TEST_RE${i}` }));
  const [id, regel] = regelFuer(zs[0], 'erstattung');
  return { zs, regeln: { [id]: regel } };
};
test('M-B6-2 mehr als 40 Erstattungen über eine Regel: FORM zeilen; genau 40 sind zulässig', async () => {
  const viel = regelErstattungen(41);
  const p = await planBilden(eingabe(viel.zs, { kontext: { regeln: viel.regeln } }));
  assert.deepEqual([p.fehler[0].code, p.fehler[0].feld], ['FORM', 'zeilen']);
  const genau = regelErstattungen(40);
  const q = await planBilden(eingabe(genau.zs, { kontext: { regeln: genau.regeln } }));
  assert.equal(q.fehler.some((f) => f.code === 'FORM'), false, JSON.stringify(q.fehler));
  assert.deepEqual(q.budget, { u: unteranfragenBudget(40, 0, 40), max: 400, ok: true });
});

test('M-B6-2 Budget zählt Regel-Erstattungen (K) und Regel-Gebühren (G); eine Regel mit falschem Vorzeichen zählt nicht', async () => {
  const r = regelErstattungen(20);
  const p = await planBilden(eingabe(r.zs, { kontext: { regeln: r.regeln } }));
  assert.equal(p.budget.u, unteranfragenBudget(20, 0, 20), 'K = 20 über die Regel');
  const gz = Array.from({ length: 60 }, (_, i) => zeile({ ref: `txn_TEST_RG${String(i).padStart(3, '0')}`, art: 'sonstiges', art_roh: 'zusatzgebuehr_x', brutto: -50, pruefen: 'ART_UNBEKANNT' }));
  const [gid, greg] = regelFuer(gz[0], 'gebuehr');
  const g = await planBilden(eingabe(gz, { kontext: { regeln: { [gid]: greg } } }));
  assert.equal(g.budget.u, unteranfragenBudget(60, 60, 0), 'G = 60 über die Regel (ceil(60/50) = 2)');
  assert.equal(g.budget.u, 24);
  const falsch = Array.from({ length: 41 }, (_, i) => zeile({ ref: `txn_TEST_RV${String(i).padStart(3, '0')}`, art: 'sonstiges', art_roh: 'gutschrift_x', brutto: 500, pruefen: 'ART_UNBEKANNT' }));
  const [fid, freg] = regelFuer({ ...falsch[0], netto_cent: 500 }, 'erstattung');
  const f = await planBilden(eingabe(falsch, { kontext: { regeln: { [fid]: freg } } }));
  assert.equal(f.fehler.some((x) => x.code === 'FORM'), false, 'positive Zeilen werden nie zu Erstattungen, die Grenze greift nicht');
});

// ── M-B6-4: PayPal-Saldenkette unabhängig von der Reihenfolge, saldo_vor_cent ──────────────────────────────────────────────────────────
const permutationen = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => permutationen([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
function paypalTag(o = {}) {
  const r1 = zeile({ ref: 'TXN_TEST_PK1', art: 'verkauf', art_roh: 't0006', brutto: 10000, saldo_wirkung: 'credit', saldo_cent: 10000, zeit: '2026-10-14T08:00:00Z', bezug_ref: 'CAP_TEST_PK1' }, 'paypal');
  const r2 = zeile({ ref: 'TXN_TEST_PK2', art: 'verkauf', art_roh: 't0006', brutto: 2000, saldo_wirkung: 'credit', saldo_cent: 12000, zeit: o.zeit2 ?? '2026-10-14T09:00:00Z', bezug_ref: 'CAP_TEST_PK2' }, 'paypal');
  const a = zeile({ ref: 'TXN_TEST_PKA', art: 'sonstiges', art_roh: 'abbuchung_x', brutto: -5000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'debit', saldo_cent: 7000, zeit: o.zeitA ?? '2026-10-14T10:00:00Z' }, 'paypal');
  const [id, regel] = regelFuer(a, 'auszahlung', PP);
  return { r1, r2, a, kontext: { regeln: { [id]: regel }, deckung: { [r1.z]: GEDECKT(), [r2.z]: GEDECKT() } } };
}
const ppEinst = { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' };

test('M-B6-4 PayPal-Saldenkette: jede Reihenfolge der Zeilen (aufsteigend, absteigend, gemischt) liefert dasselbe Ergebnis', async () => {
  const { r1, r2, a, kontext } = paypalTag();
  for (const reihe of permutationen([r1, r2, a])) {
    const p = await planBilden(eingabe(reihe, { plattform: 'paypal', kontext, einstellungen: ppEinst }));
    assert.equal(p.dateiprobe.gruen, true, reihe.map((z) => z.ref).join(','));
    assert.equal(p.zeilen_plan.find((x) => x.z === a.z).klasse_plan, 'auszahlung', reihe.map((z) => z.ref).join(','));
  }
});

test('M-B6-4 Zeilen derselben Sekunde (Gleichstand): die Kette wird aus den Salden, nicht aus der Reihenfolge gebildet', async () => {
  const { r1, r2, a, kontext } = paypalTag({ zeit2: '2026-10-14T10:00:00Z', zeitA: '2026-10-14T10:00:00Z' });
  for (const reihe of permutationen([r1, r2, a])) {
    const p = await planBilden(eingabe(reihe, { plattform: 'paypal', kontext, einstellungen: ppEinst }));
    assert.equal(p.zeilen_plan.find((x) => x.z === a.z).klasse_plan, 'auszahlung');
  }
});

test('M-B6-4 gebrochene Kette bleibt in jeder Reihenfolge rot (1 Cent Abweichung); die Zeile ohne belegten Vorgänger gilt nie als belegt', async () => {
  const { r1, r2, a, kontext } = paypalTag();
  const kaputt = { ...a, saldo_cent: 7001 };
  const [id, regel] = regelFuer(kaputt, 'auszahlung', PP);
  for (const reihe of permutationen([r1, r2, kaputt])) {
    const p = await planBilden(eingabe(reihe, { plattform: 'paypal', kontext: { ...kontext, regeln: { [id]: regel } }, einstellungen: ppEinst }));
    assert.equal(p.dateiprobe.gruen, false);
    assert.equal(p.zeilen_plan.find((x) => x.z === kaputt.z).pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT');
  }
  // Abbuchung als erste Zeile des Tages ohne Saldo davor: nicht belegbar (kein Vorgänger)
  const erste = zeile({ ref: 'TXN_TEST_PKB', art: 'sonstiges', art_roh: 'abbuchung_x', brutto: -5000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'debit', saldo_cent: 0, zeit: '2026-10-14T07:00:00Z' }, 'paypal');
  const [id2, regel2] = regelFuer(erste, 'auszahlung', PP);
  const p = await planBilden(eingabe([erste], { plattform: 'paypal', kontext: { regeln: { [id2]: regel2 } }, einstellungen: ppEinst }));
  assert.equal(p.zeilen_plan[0].pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT');
});

test('M-B6-4 saldo_vor_cent (Saldo vor der ersten Zeile, je Währung): die Abbuchung am Tagesanfang wird belegbar; falscher Wert macht die Kette rot', async () => {
  const erste = zeile({ ref: 'TXN_TEST_PKB', art: 'sonstiges', art_roh: 'abbuchung_x', brutto: -5000, pruefen: 'ART_UNBEKANNT', saldo_wirkung: 'debit', saldo_cent: 0, zeit: '2026-10-14T07:00:00Z' }, 'paypal');
  const [id, regel] = regelFuer(erste, 'auszahlung', PP);
  const mit = async (vor) => { const e = eingabe([erste], { plattform: 'paypal', kontext: { regeln: { [id]: regel } }, einstellungen: ppEinst }); if (vor !== undefined) e.saldo_vor_cent = vor; return planBilden(e); };
  const ok = await mit({ EUR: 5000 });
  assert.deepEqual([ok.zeilen_plan[0].klasse_plan, ok.zeilen_plan[0].s, ok.dateiprobe.gruen], ['auszahlung', 'g', true]);
  const falsch = await mit({ EUR: 4999 });
  assert.deepEqual([falsch.zeilen_plan[0].pruefen, falsch.dateiprobe.gruen], ['REGEL_AUSZAHLUNG_ABGELEHNT', false]);
  const anderes = await mit({ USD: 5000 });
  assert.equal(anderes.zeilen_plan[0].pruefen, 'REGEL_AUSZAHLUNG_ABGELEHNT', 'nur die Währung der Zeile zählt');
  const kaputt = await mit({ EUR: 'x' });
  assert.deepEqual([kaputt.fehler[0].code, kaputt.fehler[0].feld], ['FORM', 'saldo_vor_cent']);
  // Eine Kette mit mehreren Zeilen und passendem Saldo davor: alle Zeilen belegt, auch die erste
  const { r1, r2, a, kontext } = paypalTag();
  const e = eingabe([a, r2, r1], { plattform: 'paypal', kontext: { ...kontext, regeln: { ...kontext.regeln, ...Object.fromEntries([regelFuer(r1, 'verkauf', PP)]) } }, einstellungen: ppEinst });
  e.saldo_vor_cent = { EUR: 0 };
  const p = await planBilden(e);
  assert.equal(p.dateiprobe.gruen, true);
  const e2 = { ...e, saldo_vor_cent: { EUR: 100 } };
  assert.equal((await planBilden(e2)).dateiprobe.gruen, false, 'Kette beginnt bei 0, nicht bei 100');
});

test('M-B6-4 getrennte Kreise (zwei Ketten ohne Verbindung) ergeben keine Kette, auch wenn jeder Saldo für sich aufgeht', async () => {
  const mk = (ref, brutto, saldo, zeit) => zeile({ ref, art: 'verkauf', art_roh: 't0006', brutto, saldo_wirkung: brutto > 0 ? 'credit' : 'debit', saldo_cent: saldo, zeit, bezug_ref: `CAP_${ref}` }, 'paypal');
  const kreisA = [mk('TXN_TEST_KA1', 100, 100, '2026-10-14T08:00:00Z'), mk('TXN_TEST_KA2', -100, 0, '2026-10-14T08:01:00Z')];
  const kreisB = [mk('TXN_TEST_KB1', 600, 1100, '2026-10-14T09:00:00Z'), mk('TXN_TEST_KB2', -600, 500, '2026-10-14T09:01:00Z')];
  const dk = Object.fromEntries([...kreisA, ...kreisB].map((z) => [z.z, GEDECKT()]));
  const nur = await planBilden(eingabe(kreisA, { plattform: 'paypal', kontext: { deckung: dk }, einstellungen: ppEinst }));
  assert.equal(nur.dateiprobe.gruen, true);
  const beide = await planBilden(eingabe([...kreisA, ...kreisB], { plattform: 'paypal', kontext: { deckung: dk }, einstellungen: ppEinst }));
  assert.equal(beide.dateiprobe.gruen, false);
});

// ── Niedrige Befunde ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('N-B6-1 widersprüchliche Eingabe (art verkauf mit pruefen ART_UNBEKANNT) wird als FORM abgelehnt und nie von einer Regel übersteuert', async () => {
  const w = zeile({ ref: 'txn_TEST_W001', art: 'verkauf', art_roh: 'charge', brutto: -300, pruefen: 'ART_UNBEKANNT' });
  const [id, regel] = regelFuer(w, 'gebuehr');
  const p = await planBilden(eingabe([w], { kontext: { regeln: { [id]: regel } } }));
  assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', 'pruefen', 0]);
  assert.equal(p.belege.length, 0);
});

test('N-B6-2 Dublette mit abweichendem pruefen, zeit_utc, art_roh oder saldo_cent ist keine Dublette: ZEILE_MEHRDEUTIG für alle', async () => {
  const basis = zeile({ ref: 'txn_TEST_D001', brutto: 5950, gebuehr: -114 });
  const abw = [{ pruefen: 'STATUS_UNBEKANNT' }, { zeit_utc: '2026-10-14T09:12:45Z' }, { art_roh: 'payment' }, { saldo_cent: 5 }];
  for (const w of abw) {
    const p = await planBilden(eingabe([basis, { ...basis, ...w }], { kontext: { deckung: { [basis.z]: GEDECKT() } } }));
    assert.deepEqual(p.zeilen_plan.map((x) => x.pruefen), ['ZEILE_MEHRDEUTIG', 'ZEILE_MEHRDEUTIG'], JSON.stringify(w));
    assert.equal(p.belege.length, 0);
  }
  // Version 4: summen_app über die entdoppelten Zeilen (Abschnitt 2, 12 Nr. 23)
  const gleich = await planBilden(eingabe([basis, { ...basis }], { summen_app: summenApp([basis]), kontext: { deckung: { [basis.z]: GEDECKT() } } }));
  assert.equal(gleich.zeilen.dubletten, 1);
});

test('N-B6-4 Streitmuster: partial_capture_reversal ist keine Streitgebühr; dispute, chargeback, Streit und Rückbuchung bleiben es', async () => {
  const art = async (art_roh) => {
    const g = zeile({ ref: 'txn_TEST_S001', art: 'gebuehr', art_roh, brutto: -250 });
    const p = await planBilden(eingabe([g], { bestaetigungen: BEST_RC(250) }));
    return p.belege[0].gebuehr_art;
  };
  assert.equal(await art('partial_capture_reversal'), 'sonstige');
  for (const roh of ['dispute_fee', 'chargeback', 'streitgebuehr', 'rueckbuchungsgebuehr']) assert.equal(await art(roh), 'streit', roh);
});

// ── Testlücken X02 und X15 (Mutanten aus der Gegenlesung) ─────────────────────────────────────────────────────────────────────────────
test('X02 Verkauf oder Erstattung ohne Saldowirkung (Memo, lauter Nullen) wird nie als Einnahme oder Korrektur gebucht: OHNE_SALDOWIRKUNG', async () => {
  const memo = zeile({ ref: 'TXN_TEST_X021', art: 'verkauf', art_roh: 't0006', brutto: 1000, saldo_wirkung: 'memo', saldo_cent: 5000 }, 'paypal');
  const nul = zeile({ ref: 'TXN_TEST_X022', art: 'erstattung', art_roh: 't1107', brutto: 0, objekt_ref: 'TXN_TEST_X022' }, 'paypal');
  const p = await planBilden(eingabe([memo, nul], { plattform: 'paypal', kontext: { deckung: { [memo.z]: NICHT_GEDECKT, [nul.z]: NICHT_GEDECKT } }, einstellungen: ppEinst, bestaetigungen: { einnahme_fehlt: true, erstattung_tag: true } }));
  assert.deepEqual(p.zeilen_plan.map((x) => [x.pruefen, x.s]), [['OHNE_SALDOWIRKUNG', 'p'], ['OHNE_SALDOWIRKUNG', 'p']]);
  assert.equal(p.belege.length, 0);
  assert.equal(p.tagesbewegung.einnahmen_cent, 0);
});

test('X15 Regel ohne_wirkung braucht die grüne Dateiprobe: eine Zeile mit SALDO_ABWEICHUNG im Aufruf macht die Probe rot, die Regel wird abgelehnt', async () => {
  const leer = zeile({ ref: 'txn_TEST_X151', art: 'sonstiges', art_roh: 'leerposten_x', brutto: 0, pruefen: 'ART_UNBEKANNT' });
  const [id, regel] = regelFuer(leer, 'ohne_wirkung');
  const gruen = await planBilden(eingabe([leer], { kontext: { regeln: { [id]: regel } } }));
  assert.deepEqual([gruen.dateiprobe.gruen, gruen.zeilen_plan[0].klasse_plan], [true, 'ohne_wirkung']);
  const marke = zeile({ ref: 'txn_TEST_X152', brutto: 100, pruefen: 'SALDO_ABWEICHUNG' });
  const rot = await planBilden(eingabe([leer, marke], { kontext: { regeln: { [id]: regel } } }));
  assert.equal(rot.dateiprobe.gruen, false);
  assert.equal(rot.zeilen_plan.find((x) => x.z === leer.z).pruefen, 'REGEL_VORZEICHEN');
});

// summenApp und DATEI sind Teil der gemeinsamen Hilfen; hier nur gegen unbenutzte Importe abgesichert
void summenApp; void DATEI; void TAG;
