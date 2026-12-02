// Klärungsweg P5b, Fixrunde nach der Gegenlesung BQ (docs/integrationen-analyse/BQ-gegenlesung-p5b-b15.md, 02.12.2026). Aus den Gegenbeispielen der Gegenlesung übernommen; jeder Test prüft das
// richtige Verhalten. Muss 1 (schon_erfasst bucht die Gebühr der Zeile), Muss 2 (objekt_ref_angeben: jede Erstattung zum selben Original gilt als möglicherweise gedeckt, Form der Kennung je
// Profil), Muss 3 (ein Beleg deckt höchstens eine Zeile, über Importe und Tage, Merker plattformbericht_status/zuordnung_<beleg_id>; Rückzug gibt ihn frei), Soll 1 (Entscheidung zählt keinen
// Teil), Hinweis 3 (nicht_buchen auf Index f ohne Gebühren-Haken), Hinweis 4 (PayPal-Notaus auch für zeilen_ausnehmen). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };
const OPT = kernOptionenFuer(CONFIG);
const IMP = importIdOrakel({});
const BEST = (summe, wert = 'UNKLAR', extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', ...extra });
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_bq'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, ...o });
const entscheide = (fs, z, entscheidung, o = {}) => post(fs, basis('zeile_entscheiden', { z, entscheidung, ...(o.bestaetigungen ? { bestaetigungen: o.bestaetigungen } : {}), ...(o.extra || {}) }));
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const kz = (fs, nr) => K.alleWirkungen(K.belegeFuerKern(belegDocs(fs), PROFIL_REGEL, OPT).belege, PROFIL_REGEL, OPT).filter((w) => w.welt === 'ust' && w.kz === nr && w.status === 'berechnet').reduce((s, w) => s + (w.cent ?? w.betrag_cent ?? 0), 0);
const unbekannt = (o = {}) => zeile({ ref: 'txn_TEST_0201', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT', ...o });
const merker = (id) => `users/${UID}/plattformbericht_status/zuordnung_${id}`;

// ── Muss 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const st of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU']) {
  test(`Muss 1 (${st}): schon_erfasst auf einen Verkauf mit Gebühr bucht den Gebührenbeleg wie die automatische Deckung (gleiche Vorsteuer/§ 13b-Werte)`, async () => {
    const v = zeile({ ref: 'txn_TEST_0301', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001' });
    const fsA = welt({ config: CONFIG, steuerart: st }); fsA.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG());
    const ra = await post(fsA, anfrage('buchen', [v], { bestaetigungen: BEST(1190, st) })); assert.equal(ra.status, 200, JSON.stringify(ra.j));
    const fs = welt({ config: CONFIG, steuerart: st });
    fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG()); fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ betrag: 50, betrag_netto: 42.02 }));
    const r0 = await post(fs, anfrage('buchen', [v], { bestaetigungen: BEST(0, st) })); assert.equal(r0.status, 200, JSON.stringify(r0.j));
    const r = await entscheide(fs, v.z, { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_TEST_0001'], bestaetigt: true }, { bestaetigungen: BEST(1190, st) });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.belege.map((b) => [b.bericht_art, b.summe_cent]), [['gebuehr', 1190]]);
    for (const n of [66, 46, 47, 67]) assert.equal(kz(fs, n), kz(fsA, n), `Kz ${n} gleich der automatischen Deckung`);
  });
}
test('Muss 1: ohne bestätigte Steuerart der Gebühr wartet die Entscheidung (BESTAETIGUNG_FEHLT), nichts geschrieben; bei Index f (Gebühr schon gebucht) kein zweiter Gebührenbeleg', async () => {
  const v = zeile({ ref: 'txn_TEST_0301', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001' });
  const fs = welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG()); fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ betrag: 50, betrag_netto: 42.02 }));
  assert.equal((await post(fs, anfrage('buchen', [v], { bestaetigungen: BEST(0, 'DE_UST_AUSGEWIESEN') }))).status, 200);
  const r = await entscheide(fs, v.z, { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_TEST_0001'], bestaetigt: true });
  assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.fehler[0].code, 'BESTAETIGUNG_FEHLT');
  // f: Fremdwährungsteil unter Prüfen, Gebühr schon gebucht
  const f = zeile({ ref: 'txn_TEST_0401', brutto: 5000, gebuehr: -150, bezug_ref: 'pi_TEST_0401', fremd: { waehrung: 'USD', betrag_cent: 5500 } });
  const fs2 = welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' });
  const b = await post(fs2, anfrage('buchen', [f], { bestaetigungen: BEST(150, 'DE_UST_AUSGEWIESEN') })); assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.match(fs2.lies(P.index()).zeilen[f.z.slice(0, 16)] || '', /:f$/, 'Ausgangslage Index f'); {
    fs2.setze(P.beleg('beleg_manuell_usd'), { typ: 'rechnung_ausgehend', betrag: 50, betrag_netto: 50, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'K', createdAt: '2026-10-14T09:00:00.000Z' });
    const e = await entscheide(fs2, f.z, { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_usd'], bestaetigt: true }, { bestaetigungen: BEST(0, 'DE_UST_AUSGEWIESEN') });
    assert.equal(e.status, 200, JSON.stringify(e.j)); assert.deepEqual(e.j.belege, [], 'Gebühr war schon gebucht');
  }
});

// ── Muss 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const [name, tagErst] of [['gleicher Tag', TAG], ['Vortag', '2026-10-13']]) {
  test(`Muss 2 (${name}): falsche Kennung bei schon gebuchter Teil-Erstattung zum selben Original: kein zweiter Korrekturbeleg, die Zeile bleibt offen`, async () => {
    const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
    fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
    fs.setze(P.beleg('beleg_webhook_erst_0001'), { typ: 'rechnung_eingehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: tagErst, datum: tagErst, quelle: 'stripe_webhook', erstattung: true, ursprung_id: 'beleg_webhook_TEST_0001', plattform_ref: 'stripe:re_TEST_ECHT', absender: 'Kunde', createdAt: '2026-10-13T09:00:00.000Z' });
    const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
    assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
    const r = await entscheide(fs, z.z, { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_FALSCH', bestaetigt: true }, { bestaetigungen: { erstattung_tag: true } });
    assert.ok(!(r.status === 200 && (r.j.belege || []).some((b) => b.bericht_art === 'korrektur')), 'zweite USt-Minderung: ' + JSON.stringify(r.j));
    assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.fehler[0].code, 'ZEILE_BLEIBT_OFFEN'); assert.equal(r.j.pruefen_code, 'MOEGLICHERWEISE_GEDECKT');
  });
}
test('Muss 2: Form der Kennung je Profil (Stripe: re_/pyr_ bei Erstattung, dp_/du_ bei Rückbuchung); eine Zahlungs-ID wird abgelehnt (ENTSCHEIDUNG_NICHT_ERLAUBT, grund kennung_form), nichts geschrieben', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const vorher = JSON.stringify([...fs.docs.entries()].sort());
  for (const falsch of ['pi_TEST_0001', 'ch_TEST_1', 'dp_TEST_1']) {
    const r = await entscheide(fs, z.z, { art: 'objekt_ref_angeben', objekt_ref: falsch, bestaetigt: true }, { bestaetigungen: { erstattung_tag: true } });
    assert.deepEqual([r.status, r.j.fehler && r.j.fehler[0].code, r.j.grund], [409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', 'kennung_form'], falsch);
  }
  assert.equal(JSON.stringify([...fs.docs.entries()].sort()), vorher);
  const ok = await post(fs, basis('zeile_vorschau', { z: z.z, entscheidung: { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_9' } }));
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
});

// ── Muss 3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Muss 3 (G7): derselbe Beleg deckt per schon_erfasst nicht zwei Zeilen aus zwei Importen (BELEG_SCHON_ZUGEORDNET); Merker angelegt', async () => {
  const T2 = '2026-10-15';
  const a = zeile({ ref: 'txn_TEST_0601', brutto: 11900, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const b = zeile({ ref: 'txn_TEST_0602', brutto: 11900, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT', tag: T2, zeit: '2026-10-15T09:00:00Z' });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const D2 = 'e'.repeat(64); const IMP2 = importIdOrakel({ datei_sha256: D2 });
  assert.equal((await post(fs, anfrage('buchen', [a]))).status, 200);
  assert.equal((await post(fs, anfrage('buchen', [b], { tag: T2, datei_sha256: D2 }))).status, 200);
  fs.setze(P.beleg('beleg_manuell_0119'), { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'K', createdAt: '2026-10-14T09:00:00.000Z' });
  const e = { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0119'], bestaetigt: true };
  assert.equal((await entscheide(fs, a.z, e)).status, 200);
  const m = fs.lies(merker('beleg_manuell_0119')); assert.ok(m, 'Merker'); assert.deepEqual([m.import_id, m.tag, m.z16], [IMP, TAG, a.z.slice(0, 16)]);
  const y = await post(fs, basis('zeile_entscheiden', { import_id: IMP2, tag: T2, z: b.z, entscheidung: e }));
  assert.deepEqual([y.status, y.j.fehler && y.j.fehler[0].code], [409, 'BELEG_SCHON_ZUGEORDNET'], JSON.stringify(y.j));
});
test('Muss 3 (G7b): ein Beleg, der über plattform_ref zu einer anderen Zahlung gehört (Webhook-Beleg), lässt sich einer fremden Zeile nicht zuordnen', async () => {
  const a = zeile({ ref: 'txn_TEST_0301', brutto: 11900, gebuehr: 0, bezug_ref: 'pi_TEST_0001' });
  const b = zeile({ ref: 'txn_TEST_0302', brutto: 11900, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG());
  assert.equal((await post(fs, anfrage('buchen', [a, b]))).status, 200);
  const r = await entscheide(fs, b.z, { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_TEST_0001'], bestaetigt: true });
  assert.deepEqual([r.status, r.j.fehler && r.j.fehler[0].code], [409, 'BELEG_SCHON_ZUGEORDNET'], JSON.stringify(r.j));
});
test('Muss 3 / Hinweis 1 (G3): Rückzug des Tages löscht den Merker; danach ist der Beleg für eine Zeile eines anderen Tages frei', async () => {
  const T2 = '2026-10-15';
  const z1 = zeile({ ref: 'txn_TEST_0202', brutto: 2000, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const z2 = zeile({ ref: 'txn_TEST_0203', brutto: 2000, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in2', pruefen: 'ART_UNBEKANNT', tag: T2, zeit: '2026-10-15T09:00:00Z' });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const tage = { tage_erwartet: [TAG, T2], zeitraum: { von: TAG, bis: T2 } };
  assert.equal((await post(fs, anfrage('buchen', [z1], { ...tage }))).status, 200);
  assert.equal((await post(fs, anfrage('buchen', [z2], { ...tage, tag: T2 }))).status, 200);
  fs.setze(P.beleg('beleg_manuell_0001'), { typ: 'rechnung_ausgehend', betrag: 20, betrag_netto: 20, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'K', createdAt: '2026-10-14T09:00:00.000Z' });
  const ok = { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0001'], bestaetigt: true };
  assert.equal((await entscheide(fs, z1.z, ok)).status, 200);
  const gesperrt = await post(fs, basis('zeile_entscheiden', { tag: T2, z: z2.z, entscheidung: ok }));
  assert.equal(gesperrt.status, 409, 'vor dem Rückzug gesperrt');
  const zz = await post(fs, basis('zurueckziehen', { grund: 'Falsche Datei gewählt' })); assert.equal(zz.status, 200, JSON.stringify(zz.j));
  assert.ok(!fs.lies(merker('beleg_manuell_0001')), 'Merker gelöscht');
  const r = await post(fs, basis('zeile_entscheiden', { tag: T2, z: z2.z, entscheidung: ok }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

// ── Soll 1, Hinweise 3 und 4 ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Soll 1 (G1): eine Entscheidung auf Teil 1 von 2 vermerkt den Tag nicht als gebucht', async () => {
  const z = unbekannt();
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  assert.equal((await post(fs, anfrage('buchen', [z], { extra: { teil: 1, teile: 2 } }))).status, 200);
  assert.deepEqual(fs.lies(P.protokoll(IMP)).tage_gebucht, []);
  const r = await entscheide(fs, z.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual(p.tage_gebucht, []); assert.notEqual(p.status, 'gebucht'); assert.deepEqual(p.teile_gebucht, fs.lies(P.protokoll(IMP)).teile_gebucht);
});
test('Hinweis 3: nicht_buchen auf eine Zeile mit Index f (Gebühr schon gebucht) verlangt den Gebühren-Haken nicht', async () => {
  const f = zeile({ ref: 'txn_TEST_0401', brutto: -5000, gebuehr: -150, art: 'erstattung', art_roh: 'refund', objekt_ref: 're_TEST_0401', bezug_ref: 'pi_TEST_9999' });
  const fs = welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' });
  const b = await post(fs, anfrage('buchen', [f], { bestaetigungen: BEST(150, 'DE_UST_AUSGEWIESEN', { erstattung_tag: true }) }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.match(fs.lies(P.index()).zeilen[f.z.slice(0, 16)], /:f$/, 'Ausgangslage: Korrektur ohne Original, Gebühr gebucht (Index f)');
  const r = await entscheide(fs, f.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
});
test('Hinweis 4: PayPal-Notaus (bericht_import_paypal aus) gilt auch für zeilen_ausnehmen', async () => {
  const fs = welt({ config: { ...CONFIG, features: { ...CONFIG.features, bericht_import_paypal: 'aus' } }, plattform: 'paypal' });
  const r = await post(fs, basis('zeilen_ausnehmen', { plattform: 'paypal', zeilen: [{ zeile_nr: 3, code: 'BETRAG_UNLESBAR', grund: 'datei_fehlerhaft', bestaetigt: true }] }));
  assert.deepEqual([r.status, r.j.fehler && r.j.fehler[0].code], [403, 'PAYPAL_NUR_LESEN'], JSON.stringify(r.j));
});
