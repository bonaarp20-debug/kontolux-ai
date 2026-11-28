// Stufe 3, B6: Pakete (kanonische JSONL, SHA-256, Teilung nach Bytes), Tagesindex, Idempotenz, Reihenfolge, Tagesrand, Formprüfung, Unteranfragen-Budget
// und Eigenschaftstests (Summe der Pakete = Summe der Belege auf den Cent, gleiche Eingabe gleiche IDs, nie über Tag- oder Monatsgrenze). ERFUNDENE Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UID, TAG, DATEI, sha, zeile, eingabe, summenApp, belegIdOrakel, importIdOrakel, regelIdOrakel, zOrakel, BEST_RC, GEDECKT, NICHT_GEDECKT, planBilden, berlinTag, unteranfragenBudget, importId, regelId, zeilenSchluessel, deckungBenoetigt } from './integr-s3-plan-helfer.mjs';

// Unabhängiges Orakel der kanonischen Form: Schlüssel rekursiv aufsteigend, ohne Leerraum
const kanon = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(kanon).join(',') + ']'
  : '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + kanon(v[k])).join(',') + '}');
const bytes = (s) => new TextEncoder().encode(s).length;

test('Hilfsfunktionen folgen dem Vertrag: zeilenSchluessel, importId, regelId stimmen mit dem unabhängigen Orakel überein', async () => {
  const z = zeile({ ref: 'txn_TEST_H1', brutto: 5950, gebuehr: -114 });
  assert.equal(await zeilenSchluessel({ plattform: 'stripe', konto_ref: 'standard', ref: z.ref, waehrung: 'EUR', brutto_cent: 5950, netto_cent: 5836 }), z.z);
  assert.equal(z.z, zOrakel({ ref: 'txn_TEST_H1', brutto_cent: 5950, netto_cent: 5836 }));
  assert.equal(z.z.length, 32);
  assert.equal(await importId({ uid: UID, datei_sha256: DATEI, profil_id: 'stripe_payout_itemized', profil_version: 1 }), importIdOrakel({}));
  assert.equal(await regelId({ plattform: 'stripe', profil_id: 'stripe_payout_itemized', profil_version: 1, art_roh: 'x', netto_cent: -5 }), regelIdOrakel({ art_roh: 'x', netto_cent: -5 }));
  assert.equal(regelIdOrakel({ art_roh: 'x', netto_cent: -5 }).length, 24);
  // netto 0 bei z: Vorzeichen nach brutto; bei regel_id: 0
  assert.equal(await zeilenSchluessel({ plattform: 'stripe', konto_ref: 'standard', ref: 'r1', waehrung: 'EUR', brutto_cent: 100, netto_cent: 0 }), zOrakel({ ref: 'r1', brutto_cent: 100, netto_cent: 0 }));
  assert.notEqual(await regelId({ plattform: 'stripe', profil_id: 'p', profil_version: 1, art_roh: 'x', netto_cent: 0 }), await regelId({ plattform: 'stripe', profil_id: 'p', profil_version: 1, art_roh: 'x', netto_cent: 1 }));
});

test('Paket: kanonische JSONL (Schlüssel rekursiv sortiert, Zeilen aufsteigend nach z, LF-Ende), SHA-256 über die Bytes, Worker-Felder klasse/beleg_id/herkunft', async () => {
  const a = zeile({ ref: 'txn_TEST_P1', brutto: 5950, gebuehr: -114, zusatz: { statement_descriptor: 'b', card_brand: 'a' }, land: { quelle: 'karte', code: 'DE' }, artikel: 'TEST Kurs Einsteiger' });
  const b = zeile({ ref: 'txn_TEST_P2', brutto: 1000, gebuehr: -59 });
  const p = await planBilden(eingabe([b, a], { kontext: { deckung: { [a.z]: GEDECKT(), [b.z]: GEDECKT() } }, bestaetigungen: BEST_RC(173) }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.equal(p.pakete.length, 1);
  const pk = p.pakete[0];
  assert.ok(pk.zeilen.endsWith('\n'));
  const zeilenText = pk.zeilen.split('\n').slice(0, -1);
  assert.equal(zeilenText.length, 2);
  const gebId = belegIdOrakel({ bericht_art: 'gebuehr', steuerschluessel: 'gebuehr/RC_13B_EU/transaktion/-', zs: [a.z, b.z] });
  const erwartet = [a, b].sort((x, y) => (x.z < y.z ? -1 : 1)).map((x) => kanon({ ...x, klasse: 'gedeckt', beleg_id: 'beleg_TESTWEBHOOK_0001', gebuehr_beleg_id: gebId, herkunft: 'bericht' }));
  assert.deepEqual(zeilenText, erwartet);
  assert.equal(pk.sha256, sha(pk.zeilen));
  assert.equal(pk.herkunft, 'bericht');
  assert.equal(pk.quelle_ref, importIdOrakel({}));
  assert.equal(pk.id, `pp_stripe_20261014_${importIdOrakel({}).slice(0, 12)}_1_1`);
  assert.deepEqual([pk.plattform, pk.konto_ref, pk.tag, pk.monat, pk.teil, pk.zeilen_anzahl, pk.aufbewahrung_bis], ['stripe', 'standard', TAG, '2026-10', 1, 2, '2036-12-31']);
  assert.deepEqual(pk.summen, { 'verkauf|EUR': { n: 2, brutto_cent: 6950, gebuehr_cent: -173, netto_cent: 6777 } });
  assert.deepEqual(pk.beleg_ids, [gebId], 'nur eigene Bericht-Belege, nicht der deckende Webhook-Beleg');
  assert.equal('sig' in pk, false, 'die Signatur setzt der Endpunkt (B9) mit dem Schlüssel');
  // Belege kennen ihre Pakete und die SHA-256 über ihre Zeilenschlüssel
  const g = p.belege.find((x) => x.beleg_id === gebId);
  assert.deepEqual(g.bericht.paket_ids, [pk.id]);
  assert.equal(g.bericht.sha256, sha([a.z, b.z].sort().join(',')));
  assert.equal(g.bericht.import_id, importIdOrakel({}));
  assert.equal(g.bericht.zeilen_anzahl, 2);
  assert.deepEqual(p.paket_vorschau, { pakete: 1, bytes: bytes(pk.zeilen) });
  assert.deepEqual(p.index_pakete, [{ id: pk.id, herkunft: 'bericht', quelle_ref: importIdOrakel({}) }]);
  for (const x of [a, b]) assert.equal(p.index_eintraege[x.z.slice(0, 16)], '0:g');
});

test('Teilung nach Bytes: kein Paket über der Grenze, Zeilen lückenlos verteilt, Paketnummern aufsteigend, paket_zaehler_start verschiebt die Nummer', async () => {
  const zs = [];
  for (let i = 0; i < 40; i++) zs.push(zeile({ ref: `txn_TEST_B${String(i).padStart(3, '0')}`, brutto: 1000 + i, zusatz: { statement_descriptor: 'x'.repeat(60) } }));
  const k = { deckung: Object.fromEntries(zs.map((z) => [z.z, GEDECKT()])), grenzen: { paket_bytes: 4000, paket_zeilen: 2000 } };
  const p = await planBilden(eingabe(zs, { kontext: k }));
  assert.equal(p.ok, true, JSON.stringify(p.fehler));
  assert.ok(p.pakete.length > 3);
  let summe = 0; const alle = [];
  p.pakete.forEach((pk, i) => {
    assert.ok(bytes(pk.zeilen) <= 4000, `Paket ${i} hat ${bytes(pk.zeilen)} Bytes`);
    assert.equal(pk.id.endsWith(`_1_${i + 1}`), true);
    assert.equal(pk.sha256, sha(pk.zeilen));
    summe += pk.zeilen_anzahl; alle.push(...pk.zeilen.split('\n').slice(0, -1).map((t) => JSON.parse(t).z));
  });
  assert.equal(summe, 40);
  assert.deepEqual(alle, zs.map((z) => z.z).sort(), 'Pakete hintereinander gelesen bleiben nach z sortiert');
  assert.deepEqual(p.paket_vorschau, { pakete: p.pakete.length, bytes: p.pakete.reduce((s, x) => s + bytes(x.zeilen), 0) });
  // zweite Grenze: Zeilenzahl
  const q = await planBilden(eingabe(zs, { kontext: { ...k, grenzen: { paket_bytes: 700000, paket_zeilen: 15 } } }));
  assert.deepEqual(q.pakete.map((x) => x.zeilen_anzahl), [15, 15, 10]);
  // Nummernverschiebung (Ersatzpakete nach neuer Regel)
  const r = await planBilden(eingabe(zs, { kontext: { ...k, grenzen: { paket_bytes: 700000, paket_zeilen: 2000 }, paket_zaehler_start: 4 } }));
  assert.ok(r.pakete[0].id.endsWith('_1_4'));
  // Positionen im Tagesindex setzen die vorhandene Paketliste fort
  const s = await planBilden(eingabe(zs.slice(0, 2), { kontext: { deckung: { [zs[0].z]: GEDECKT(), [zs[1].z]: GEDECKT() }, index: { zeilen: {}, pakete_anzahl: 3 } } }));
  assert.equal(s.index_eintraege[zs[0].z.slice(0, 16)], '3:g');
});

// ── Idempotenz, Reihenfolge, Index ─────────────────────────────────────────────────────────────────────────────────────────────────────
function tag(rng, n) {
  const zs = []; const dk = {};
  for (let i = 0; i < n; i++) {
    const r = rng();
    const ref = `txn_TEST_E${i}`;
    let z;
    if (r < 0.45) { z = zeile({ ref, brutto: 500 + Math.floor(rng() * 20000), gebuehr: -Math.floor(rng() * 400), land: { code: rng() < 0.5 ? 'DE' : 'FR', quelle: 'karte' }, auszahlung_ref: 'po_TEST_E1' }); dk[z.z] = rng() < 0.5 ? GEDECKT() : NICHT_GEDECKT; }
    else if (r < 0.6) { z = zeile({ ref, art: 'gebuehr', art_roh: rng() < 0.3 ? 'dispute_fee' : 'stripe_fee', brutto: -(100 + Math.floor(rng() * 900)), auszahlung_ref: 'po_TEST_E1' }); }
    else if (r < 0.75) { z = zeile({ ref, art: 'erstattung', art_roh: 'refund', brutto: -(100 + Math.floor(rng() * 5000)), bezug_ref: `pi_TEST_E${i}`, objekt_ref: `re_TEST_E${i}`, auszahlung_ref: 'po_TEST_E1' }); dk[z.z] = rng() < 0.3 ? GEDECKT() : NICHT_GEDECKT; }
    else if (r < 0.82) { z = zeile({ ref, art: 'rueckbuchung', art_roh: 'dispute', brutto: -(100 + Math.floor(rng() * 5000)), bezug_ref: `pi_TEST_E${i}`, objekt_ref: `dp_TEST_E${i}` }); dk[z.z] = NICHT_GEDECKT; }
    else if (r < 0.88) z = zeile({ ref, art: 'auszahlung', art_roh: 'payout', brutto: -(1000 + Math.floor(rng() * 9000)), auszahlung_ref: 'po_TEST_E1' });
    else if (r < 0.94) z = zeile({ ref, brutto: 700 + Math.floor(rng() * 900), gebuehr: -20, waehrung: 'USD' });
    else z = zeile({ ref, art: 'sonstiges', art_roh: 'zusatz_x', brutto: -(50 + Math.floor(rng() * 50)), pruefen: 'ART_UNBEKANNT' });
    zs.push(z);
  }
  return { zs, dk };
}
const mulberry = (a) => () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// Erwartete Summen aus den Zeilen, ohne das Modul (Orakel): ausgaben = Σ Gebühren(>0 und <0) + Σ |brutto| der gebuchten Korrekturen; einnahmen = Σ brutto der gebuchten Einnahmen
function orakelSummen(zs, dk, best) {
  let einnahmen = 0; let ausgaben = 0;
  for (const z of zs) {
    if (z.waehrung !== 'EUR' || z.pruefen) continue;
    const fee = z.art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent;
    if (z.art === 'verkauf') {
      if (dk[z.z].ergebnis === 'nicht_gedeckt') { if (!best.einnahme_fehlt) continue; einnahmen += z.brutto_cent; }
      ausgaben += fee;
    } else if (z.art === 'gebuehr') ausgaben += fee;
    else if (z.art === 'erstattung') { if (dk[z.z].ergebnis === 'nicht_gedeckt') { if (!best.erstattung_tag) continue; ausgaben += -z.brutto_cent; } ausgaben += fee; }
  }
  return { einnahmen, ausgaben };
}

test('Eigenschaft: Summe der Pakete = Summe der Belege auf den Cent; Konsistenzprüfung grün; gleiche Eingabe in anderer Reihenfolge ergibt gleiche IDs und gleiche Paket-SHA (25 Zufallstage)', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rng = mulberry(seed);
    const { zs, dk } = tag(rng, 30 + Math.floor(rng() * 30));
    const alleFee = zs.filter((z) => z.waehrung === 'EUR' && !z.pruefen && z.art !== 'auszahlung' && z.art !== 'rueckbuchung').reduce((s, z) => s + (z.art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent), 0);
    const best = { einnahme_fehlt: true, erstattung_tag: true };
    const kontext = { deckung: dk };
    const e1 = eingabe(zs, { kontext, bestaetigungen: { ...BEST_RC(alleFee), ...best } });
    const p1 = await planBilden(e1);
    assert.equal(p1.ok, true, `seed ${seed}: ${JSON.stringify(p1.fehler)}`);
    assert.equal(p1.konsistenz.ok, true, `seed ${seed}: ${JSON.stringify(p1.konsistenz)}`);
    // Belege gegen Pakete (aus den verpackten Zeilen selbst gelesen)
    const verpackt = p1.pakete.flatMap((pk) => pk.zeilen.split('\n').slice(0, -1).map((t) => JSON.parse(t)));
    const ausPaket = {};
    for (const z of verpackt) {
      if (z.klasse === 'fehlt_im_webhook') ausPaket[z.beleg_id] = (ausPaket[z.beleg_id] || 0) + z.brutto_cent;
      if (z.gebuehr_beleg_id) { const f = z.art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent; ausPaket[z.gebuehr_beleg_id] = (ausPaket[z.gebuehr_beleg_id] || 0) + f; }
      if (z.klasse === 'gebucht' && (z.art === 'erstattung' || z.art === 'rueckbuchung') ) ausPaket[z.beleg_id] = Math.abs(z.brutto_cent);
    }
    for (const b of p1.belege) assert.equal(ausPaket[b.beleg_id], b.summe_cent, `seed ${seed}: ${b.bericht_art} ${b.steuerschluessel}`);
    assert.equal(Object.keys(ausPaket).length, p1.belege.length, `seed ${seed}: jeder gepackte Betrag gehört zu genau einem Beleg`);
    // Tagesbewegung gegen das Orakel (Rückgaben gibt es hier nicht, und keine positiven Gebührenzeilen)
    const o = orakelSummen(zs, dk, best);
    assert.deepEqual([p1.tagesbewegung.einnahmen_cent, p1.tagesbewegung.ausgaben_cent], [o.einnahmen, o.ausgaben], `seed ${seed}`);
    // Reihenfolge ändert nichts
    const gemischt = zs.slice().sort(() => rng() - 0.5);
    const p2 = await planBilden(eingabe(gemischt, { kontext, bestaetigungen: { ...BEST_RC(alleFee), ...best } }));
    assert.deepEqual(p2.belege.map((b) => b.beleg_id).sort(), p1.belege.map((b) => b.beleg_id).sort(), `seed ${seed}`);
    assert.deepEqual(p2.pakete.map((x) => [x.id, x.sha256]), p1.pakete.map((x) => [x.id, x.sha256]), `seed ${seed}`);
    assert.deepEqual(p2.index_eintraege, p1.index_eintraege, `seed ${seed}`);
    assert.equal(p2.import_id, p1.import_id);
    // Summe über die Pakete je Art und Währung = Summe über alle verpackten Zeilen
    const tot = {};
    for (const z of verpackt) { const k = `${z.art}|${z.waehrung}`; (tot[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); tot[k].n++; tot[k].brutto_cent += z.brutto_cent; tot[k].gebuehr_cent += z.gebuehr_cent; tot[k].netto_cent += z.netto_cent; }
    const ausP = {};
    for (const pk of p1.pakete) for (const [k, v] of Object.entries(pk.summen)) { const e = (ausP[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); for (const f of Object.keys(e)) e[f] += v[f]; }
    assert.deepEqual(ausP, tot, `seed ${seed}`);
  }
});

test('Beleg-IDs sind unabhängig von Import-ID, Aufrufteil, Datei und Profilversion (gleicher Inhalt, gleiche ID)', async () => {
  const a = zeile({ ref: 'txn_TEST_I1', brutto: 5950, gebuehr: -114 });
  const k = { deckung: { [a.z]: GEDECKT() } };
  const e1 = eingabe([a], { kontext: k, bestaetigungen: BEST_RC(114) });
  const e2 = eingabe([{ ...a, profil_version: 2 }], { kontext: k, bestaetigungen: BEST_RC(114) });
  e2.datei_sha256 = 'f'.repeat(64); e2.teil = 3; e2.teile = 5; e2.profil_version = 2;
  const p1 = await planBilden(e1); const p2 = await planBilden(e2);
  assert.notEqual(p1.import_id, p2.import_id);
  assert.deepEqual(p1.belege.map((b) => b.beleg_id), p2.belege.map((b) => b.beleg_id));
  assert.ok(p2.pakete[0].id.includes('_3_1'));
});

test('Idempotenz: ein zweiter Lauf mit dem Index des ersten bucht nichts (nichts_zu_buchen); Prüfen-Zeilen (p) werden erneut geplant, g und o nie', async () => {
  const rng = mulberry(7);
  const { zs, dk } = tag(rng, 50);
  const best = { ...BEST_RC(zs.filter((z) => z.waehrung === 'EUR' && !z.pruefen && z.art !== 'auszahlung' && z.art !== 'rueckbuchung').reduce((s, z) => s + (z.art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent), 0)), einnahme_fehlt: true, erstattung_tag: true };
  const p1 = await planBilden(eingabe(zs, { kontext: { deckung: dk }, bestaetigungen: best }));
  assert.equal(p1.schreibt, true);
  const idx = { zeilen: p1.index_eintraege, pakete_anzahl: p1.index_pakete.length };
  const best2 = { ...BEST_RC(0), einnahme_fehlt: true, erstattung_tag: true }; // die Gebührensumme zählt nur neue Zeilen, die erledigten stehen im Index
  const p2 = await planBilden(eingabe(zs, { kontext: { deckung: dk, index: idx }, bestaetigungen: best2 }));
  const nichtErledigt = Object.values(p1.index_eintraege).filter((s) => !/:[go]$/.test(s)).length;
  assert.equal(p2.zeilen.schon_gebucht, Object.keys(p1.index_eintraege).length - nichtErledigt);
  assert.equal(p2.belege.length, 0, 'keine Belege ein zweites Mal');
  assert.equal(p2.tagesbewegung.einnahmen_cent, 0);
  assert.equal(p2.tagesbewegung.ausgaben_cent, 0);
  assert.deepEqual(p2.auszahlungen_commit, []);
  // Prüfen-Zeilen werden erneut verpackt (neues Paket, Verweis wechselt)
  assert.equal(p2.zeilen_plan.filter((x) => x.s === 'p').length, nichtErledigt);
  // alles erledigt: nur g und o im Index
  const nurErledigt = await planBilden(eingabe(zs.filter((z) => !/:[^go]$/.test(p1.index_eintraege[z.z.slice(0, 16)] || 'x:g')), { kontext: { deckung: dk, index: idx }, bestaetigungen: best2 }));
  assert.equal(nurErledigt.schreibt, false);
  assert.equal(nurErledigt.ergebnis, 'nichts_zu_buchen');
});

test('Auszahlungssumme des Commits: nur Zeilen, die zum ersten Mal in den Index gelangen (ein Wechsel p nach g zählt nicht erneut), ohne Auszahlungszeilen', async () => {
  const a = zeile({ ref: 'txn_TEST_AZ1', brutto: 5950, gebuehr: -114, auszahlung_ref: 'po_TEST_AZ1' });
  const b = zeile({ ref: 'txn_TEST_AZ2', brutto: 1000, gebuehr: -59, auszahlung_ref: 'po_TEST_AZ1', waehrung: 'EUR', fremd: { waehrung: 'USD', betrag_cent: 1100 } });
  const c = zeile({ ref: 'txn_TEST_AZ3', art: 'auszahlung', art_roh: 'payout', brutto: -6000, auszahlung_ref: 'po_TEST_AZ1' });
  const k = { deckung: { [a.z]: GEDECKT() } };
  const erst = await planBilden(eingabe([a, b, c], { kontext: k, bestaetigungen: BEST_RC(173) }));
  assert.deepEqual(erst.auszahlungen_commit, [{ auszahlung_ref: 'po_TEST_AZ1', summe_netto_cent: 5836 + 941 }]);
  const idx = { zeilen: { [b.z.slice(0, 16)]: '0:f' }, pakete_anzahl: 1 };
  const zweit = await planBilden(eingabe([a, b, c], { kontext: { ...k, index: idx }, bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(zweit.auszahlungen_commit, [{ auszahlung_ref: 'po_TEST_AZ1', summe_netto_cent: 5836 }]);
});

// ── Tagesrand, Formprüfung, Budget, Summenprobe ───────────────────────────────────────────────────────────────────────────────────────
test('Berliner Kalendertag am Tagesrand: Jahreswechsel, Sommerzeit 29.03.2026 und 25.10.2026, Schaltjahr', () => {
  assert.equal(berlinTag('2026-12-31T23:30:00Z'), '2027-01-01');
  assert.equal(berlinTag('2026-12-31T22:59:59Z'), '2026-12-31');
  assert.equal(berlinTag('2026-03-28T23:30:00Z'), '2026-03-29', 'MEZ: 00:30');
  assert.equal(berlinTag('2026-03-29T00:30:00Z'), '2026-03-29');
  assert.equal(berlinTag('2026-03-29T21:59:59Z'), '2026-03-29', 'MESZ: 23:59');
  assert.equal(berlinTag('2026-03-29T22:00:00Z'), '2026-03-30');
  assert.equal(berlinTag('2026-10-24T21:59:59Z'), '2026-10-24');
  assert.equal(berlinTag('2026-10-24T22:00:00Z'), '2026-10-25', 'MESZ: 00:00');
  assert.equal(berlinTag('2026-10-25T22:59:59Z'), '2026-10-25');
  assert.equal(berlinTag('2026-10-25T23:00:00Z'), '2026-10-26', 'MEZ: 00:00');
  assert.equal(berlinTag('2028-02-28T23:30:00Z'), '2028-02-29', 'Schaltjahr');
  assert.equal(berlinTag('2028-02-29T23:30:00Z'), '2028-03-01');
  assert.equal(berlinTag('kein Datum'), null);
});

test('Nie über eine Tag- oder Monatsgrenze: Zeile mit anderem Tag, oder Tag, der nicht zum Zeitpunkt passt, ergibt FORM (Feld tag, Zeilenindex), nichts geplant', async () => {
  const a = zeile({ ref: 'txn_TEST_T1', brutto: 1000 });
  const naechster = zeile({ ref: 'txn_TEST_T2', brutto: 1000, tag: '2026-10-15', zeit: '2026-10-15T09:00:00Z' });
  const p = await planBilden(eingabe([a, naechster]));
  assert.equal(p.ok, false);
  assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', 'tag', 1]);
  assert.equal(p.schreibt, false);
  const silvester = zeile({ ref: 'txn_TEST_T3', brutto: 1000, tag: '2026-12-31', zeit: '2026-12-31T23:30:00Z' });
  const q = await planBilden(eingabe([silvester], { tag: '2026-12-31' }));
  assert.deepEqual([q.fehler[0].code, q.fehler[0].feld], ['FORM', 'tag'], '23:30 UTC ist in Berlin schon der 01.01.');
  const richtig = zeile({ ref: 'txn_TEST_T3', brutto: 1000, tag: '2027-01-01', zeit: '2026-12-31T23:30:00Z' });
  const r = await planBilden(eingabe([richtig], { tag: '2027-01-01', kontext: { deckung: { [richtig.z]: GEDECKT() } } }));
  assert.equal(r.ok, true, JSON.stringify(r.fehler));
  assert.equal(r.pakete[0].monat, '2027-01');
  assert.ok(r.pakete[0].id.includes('_20270101_'));
});

test('Formprüfung des Plans: Gleichung brutto + gebuehr = netto, ganze Zahlen, Zeilenschlüssel, Art, Währung, Grenzen je Aufruf', async () => {
  const gut = zeile({ ref: 'txn_TEST_F1', brutto: 1000, gebuehr: -30 });
  const faelle = [
    [{ ...gut, netto_cent: 971 }, 'netto_cent'],
    [{ ...gut, brutto_cent: 1000.5 }, 'brutto_cent'],
    [{ ...gut, z: 'a'.repeat(32) }, 'z'],
    [{ ...gut, art: 'bonus' }, 'art'],
    [{ ...gut, waehrung: 'eur' }, 'waehrung'],
    [{ ...gut, brutto_cent: 10 ** 12 + 1, netto_cent: 10 ** 12 - 29 }, 'brutto_cent'],
  ];
  for (const [z, feld] of faelle) {
    const p = await planBilden(eingabe([z], { summen_app: null }));
    assert.equal(p.ok, false, feld);
    assert.deepEqual([p.fehler[0].code, p.fehler[0].feld, p.fehler[0].zeile], ['FORM', feld, 0], feld);
    assert.equal(p.schreibt, false);
  }
  const viele = Array.from({ length: 2001 }, (_, i) => zeile({ ref: `txn_TEST_V${i}`, brutto: 100 + i }));
  const v = await planBilden(eingabe(viele, { summen_app: null }));
  assert.deepEqual([v.fehler[0].code, v.fehler[0].feld], ['FORM', 'zeilen']);
  const korr = Array.from({ length: 41 }, (_, i) => zeile({ ref: `txn_TEST_K${i}`, art: 'erstattung', art_roh: 'refund', brutto: -(100 + i), objekt_ref: `re_TEST_K${i}`, bezug_ref: `pi_TEST_K${i}` }));
  const k = await planBilden(eingabe(korr, { summen_app: null }));
  assert.deepEqual([k.fehler[0].code, k.fehler[0].feld], ['FORM', 'zeilen'], 'höchstens 40 Korrektur- und Rückbuchungszeilen je Aufruf');
});

test('Unteranfragen-Budget U(Z,G,K) = 8 + 2*ceil(Z/30) + ceil(G/50) + 10 + 3K, Höchstwert 400; Grenzwerte des Vertrags ergeben 312', async () => {
  assert.equal(unteranfragenBudget(2000, 2000, 40), 312);
  assert.equal(unteranfragenBudget(0, 0, 0), 18);
  assert.equal(unteranfragenBudget(1, 1, 0), 21);
  assert.equal(unteranfragenBudget(30, 0, 0), 20);
  assert.equal(unteranfragenBudget(31, 0, 0), 22);
  assert.equal(unteranfragenBudget(30, 51, 2), 8 + 2 + 2 + 10 + 6);
  const a = zeile({ ref: 'txn_TEST_U1', brutto: 1000, gebuehr: -10 });
  const e = zeile({ ref: 'txn_TEST_U2', art: 'erstattung', art_roh: 'refund', brutto: -100, objekt_ref: 're_TEST_U2', bezug_ref: 'pi_TEST_U1' });
  const p = await planBilden(eingabe([a, e], { kontext: { deckung: { [a.z]: GEDECKT(), [e.z]: GEDECKT() } } }));
  assert.deepEqual(p.budget, { u: 8 + 2 + 1 + 10 + 3, max: 400, ok: true });
  const eng = await planBilden(eingabe([a, e], { kontext: { grenzen: { unteranfragen_max: 20 } } }));
  assert.equal(eng.ok, false);
  assert.equal(eng.fehler[0].code, 'BUDGET_ERSCHOEPFT');
  assert.equal(eng.schreibt, false);
  assert.equal(eng.budget.ok, false);
});

test('Summenprobe: summen_app gegen Nachrechnung der Zeilen; Abweichung ergibt SUMME_ABWEICHUNG mit Betrag, fehlender Schlüssel ebenso', async () => {
  const a = zeile({ ref: 'txn_TEST_S1', brutto: 5950, gebuehr: -114 });
  const gut = await planBilden(eingabe([a], { kontext: { deckung: { [a.z]: GEDECKT() } } }));
  assert.deepEqual(gut.summenprobe, { ok: true, abweichung_cent: 0 });
  const falsch = await planBilden(eingabe([a], { summen_app: { 'verkauf|EUR': { n: 1, brutto_cent: 5950, gebuehr_cent: -114, netto_cent: 5800 } } }));
  assert.deepEqual([falsch.fehler[0].code, falsch.summenprobe.ok, falsch.summenprobe.abweichung_cent], ['SUMME_ABWEICHUNG', false, 36]);
  const fehlt = await planBilden(eingabe([a], { summen_app: {} }));
  assert.equal(fehlt.summenprobe.ok, false);
  const extra = await planBilden(eingabe([a], { summen_app: { 'verkauf|EUR': { n: 1, brutto_cent: 5950, gebuehr_cent: -114, netto_cent: 5836 }, 'erstattung|EUR': { n: 1, brutto_cent: -100, gebuehr_cent: 0, netto_cent: -100 } } }));
  assert.equal(extra.summenprobe.ok, false);
  assert.equal(extra.summenprobe.abweichung_cent, 100);
});

test('Datenschutz: Vorschau-Teile des Plans enthalten keine Personenangaben (artikel, rechnung_nr, zusatz), nur Pakete tragen die Zeilen', async () => {
  const a = zeile({ ref: 'txn_TEST_D1', brutto: 5950, gebuehr: -114, artikel: 'ERFUNDEN Beispiel Kurs', rechnung_nr: 'RE-TEST-0001', zusatz: { statement_descriptor: 'wert@example.com' }, auszahlung_ref: 'po_TEST_D1' });
  const p = await planBilden(eingabe([a], { kontext: { deckung: { [a.z]: NICHT_GEDECKT } }, bestaetigungen: { ...BEST_RC(114), einnahme_fehlt: true } }));
  const { pakete, ...rest } = p;
  const text = JSON.stringify(rest);
  for (const verboten of ['ERFUNDEN Beispiel Kurs', 'RE-TEST-0001', 'wert@example.com', 'statement_descriptor']) assert.equal(text.includes(verboten), false, verboten);
  assert.ok(JSON.stringify(pakete).includes('ERFUNDEN Beispiel Kurs'));
  for (const b of p.belege) assert.ok(!/@/.test(b.buchungstext) && ['Stripe', 'PayPal'].includes(b.name));
  const einn = p.belege.find((b) => b.bericht_art === 'einnahme');
  assert.match(einn.rechnungsnr, /^PB-20261014-[0-9a-f]{6}-[0-9a-f]{12}$/);
  assert.ok(einn.rechnungsnr.length <= 36);
});

test('Plan ist reine Funktion: kein Netz, kein Firestore, Eingabe bleibt unverändert', async () => {
  const a = zeile({ ref: 'txn_TEST_Z1', brutto: 5950, gebuehr: -114 });
  const e = eingabe([a], { kontext: { deckung: { [a.z]: GEDECKT() } }, bestaetigungen: BEST_RC(114) });
  const vorher = JSON.stringify(e);
  const f = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('Netzzugriff im Plan'); };
  try { await planBilden(e); } finally { globalThis.fetch = f; }
  assert.equal(JSON.stringify(e), vorher);
});

test('deckungBenoetigt (Hilfe für den Endpunkt): nennt die Zeilen, die eine Deckung brauchen, und die Stripe-Gebühren-Refs für den Altbestand; Regelzeilen zählen mit', async () => {
  const v = zeile({ ref: 'txn_TEST_DB1', brutto: 5950, gebuehr: -114 });
  const e = zeile({ ref: 'txn_TEST_DB2', art: 'erstattung', art_roh: 'refund', brutto: -100, objekt_ref: 're_TEST_DB2', bezug_ref: 'pi_TEST_DB1' });
  const g = zeile({ ref: 'txn_TEST_DB3', art: 'gebuehr', art_roh: 'stripe_fee', brutto: -50 });
  const a = zeile({ ref: 'txn_TEST_DB4', art: 'auszahlung', art_roh: 'payout', brutto: -4000 });
  const fremd = zeile({ ref: 'txn_TEST_DB5', brutto: 1000, gebuehr: -30, waehrung: 'USD' });
  const u = zeile({ ref: 'txn_TEST_DB6', art: 'sonstiges', art_roh: 'zusatz_y', brutto: 700, pruefen: 'ART_UNBEKANNT' });
  const id = regelIdOrakel({ art_roh: 'zusatz_y', netto_cent: 700 });
  const regeln = { [id]: { ziel: 'verkauf', profil_id: 'stripe_payout_itemized', profil_version: 1, art_roh: 'zusatz_y', vorzeichen: '+', angelegt_am: '2026-11-01T10:00:00Z' } };
  const r = await deckungBenoetigt(eingabe([v, e, g, a, fremd, u], { kontext: { regeln } }));
  assert.deepEqual(r.verkauf, [v.z, u.z].sort());
  assert.deepEqual(r.erstattung, [e.z]);
  assert.deepEqual(r.gebuehr_refs, ['txn_TEST_DB1', 'txn_TEST_DB3']);
  const kaputt = await deckungBenoetigt(eingabe([{ ...v, netto_cent: 1 }]));
  assert.equal(kaputt.fehler[0].code, 'FORM');
});

test('Gebührenbestätigung: Summe zählt nur Gebühren > 0 neuer, nicht gedeckter Zeilen; Zeilen mit Gebührenrückgabe stehen unter Prüfen und zählen nicht (Version 4: kein Rückgabefeld)', async () => {
  const a = zeile({ ref: 'TXN_TEST_G1', art_roh: 't0006', brutto: 5000, gebuehr: -100, bezug_ref: 'CAP_TEST_G1' }, 'paypal');
  const b = zeile({ ref: 'TXN_TEST_G2', art: 'erstattung', art_roh: 't1107', brutto: -1000, gebuehr: 30, bezug_ref: 'CAP_TEST_G1', objekt_ref: 'TXN_TEST_G2' }, 'paypal');
  const k = { deckung: { [a.z]: GEDECKT(), [b.z]: GEDECKT() } };
  const st = (extra) => ({ gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', ...extra } });
  const einst = { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' };
  const gut = await planBilden(eingabe([a, b], { plattform: 'paypal', kontext: k, einstellungen: einst, bestaetigungen: st({ gebuehr_summe_cent: 100 }) }));
  assert.equal(gut.ok, true, JSON.stringify(gut.fehler));
  assert.equal(gut.gebuehr_erwartet.summe_cent, 100, 'Vertrag 7.2: gebuehr_erwartet.summe_cent');
  assert.equal('gebuehr_rueckgabe_summe_cent' in gut.gebuehr_erwartet, false);
  assert.equal(gut.tagesbewegung.ausgaben_cent, 100, 'nur die Gebühr der Zahlung; die Rückgabe-Zeile b ist ganz unter Prüfen');
  assert.equal(gut.zeilen_plan.find((x) => x.z === b.z).pruefen, 'GEBUEHR_RUECKGABE');
  const zuviel = await planBilden(eingabe([a, b], { plattform: 'paypal', kontext: k, einstellungen: einst, bestaetigungen: st({ gebuehr_summe_cent: 70 }) }));
  assert.equal(zuviel.fehler[0].code, 'SUMME_ABWEICHUNG', 'die Rückgabe wird nicht gegengerechnet');
  const ungueltig = await planBilden(eingabe([a, b], { plattform: 'paypal', kontext: k, bestaetigungen: { gebuehr_steuerart: { wert: 'IRGENDWAS', gebuehr_summe_cent: 100 } } }));
  assert.deepEqual([ungueltig.fehler[0].code, ungueltig.fehler[0].feld], ['FORM', 'bestaetigungen.gebuehr_steuerart']);
});
