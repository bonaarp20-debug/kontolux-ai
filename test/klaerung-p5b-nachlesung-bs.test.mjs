// Klärungsweg P5b, Fixrunde nach der Nachlesung BS (docs/integrationen-analyse/BS-nachlesung-bq-fixes.md, 02.12.2026). Aus den Gegenbeispielen BS-3, BS-4, BS-9 und BS-10 übernommen;
// jeder Test prüft das richtige Verhalten. Muss A (mehrdeutige Zeile mit „schon gebucht“: nur die gewählte Variante zählt, Gebühr und Betrag), Muss B (Shopify: plattform_ref_alt des
// Webhook-Belegs), Soll D (Zeile ohne Erstattungskennung: Webhook-Korrekturbeleg zum Original der Zeile), Soll E (zweite echte Teil-Erstattung: Grund und Ausweg deckung_bestaetigt),
// Hinweise 1 bis 4 und die Zahl nicht gelesener Zeilen im Protokoll. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { OBJEKT_REF_FORM } from '../regel/plattformbericht-zeilen.js';
import { einstufungDuplikat, duplikatEntscheid, GRUND_MOEGLICHES_DUPLIKAT } from '../regel/erstattung-korrektur.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };
const IMP = importIdOrakel({});
const BEST = (summe, wert, extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', ...extra });
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_bs'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, ...o });
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const code = (r) => r.j.fehler && r.j.fehler[0] && r.j.fehler[0].code;
const HAND = (betrag, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag, betrag_netto: betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'K', createdAt: '2026-10-14T09:00:00.000Z', ...extra });
const ERST = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, datum: TAG, quelle: 'stripe_webhook', erstattung: true, ursprung_id: 'beleg_webhook_TEST_0001', plattform_ref: 'stripe:re_TEST_ECHT', absender: 'Kunde', createdAt: '2026-10-13T09:00:00.000Z', ...extra });

// ── Muss A ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function mehrdeutig(g2) {
  const v1 = zeile({ ref: 'txn_TEST_0700', brutto: 1000, gebuehr: -30, art_roh: 'charge' });
  const v2 = { ...v1, art_roh: 'charge_b', gebuehr_cent: g2, netto_cent: 1000 + g2 };
  const fs = welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' });
  const b = await post(fs, anfrage('buchen', [v1, v2], { bestaetigungen: BEST(0, 'DE_UST_AUSGEWIESEN') })); assert.equal(b.status, 200, JSON.stringify(b.j));
  fs.setze(P.beleg('beleg_m_10'), HAND(10));
  const vs = await post(fs, basis('zeile_vorschau', { z: v1.z }));
  assert.equal(vs.j.pruefen_code, 'ZEILE_MEHRDEUTIG');
  const sha = (gebuehr) => vs.j.varianten.find((x) => x.gebuehr_cent === gebuehr).variante_sha;
  return { fs, v1, sha };
}
for (const [name, g2] of [['beide Varianten mit Gebühr 0,30 €', -30], ['Varianten mit 0,30 € und 0,50 €', -50]]) {
  test(`Muss A (BS-9, ${name}): „schon gebucht“ auf eine mehrdeutige Zeile verlangt die gewählte Variante; ohne sie 409, nichts geschrieben`, async () => {
    const { fs, v1 } = await mehrdeutig(g2);
    const vorher = JSON.stringify([...fs.docs.entries()].sort());
    const e = { art: 'schon_erfasst', beleg_ids: ['beleg_m_10'], bestaetigt: true };
    for (const s of [30, 60, 80]) {
      const r = await post(fs, basis('zeile_entscheiden', { z: v1.z, entscheidung: e, bestaetigungen: BEST(s, 'DE_UST_AUSGEWIESEN') }));
      assert.deepEqual([r.status, code(r), r.j.grund], [409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', 'variante_fehlt'], JSON.stringify(r.j));
    }
    assert.equal(JSON.stringify([...fs.docs.entries()].sort()), vorher);
  });
  test(`Muss A (BS-9, ${name}): mit gewählter Variante bucht „schon gebucht“ höchstens die Gebühr dieser Variante; der Betrag wird nur gegen sie geprüft; die anderen sind verworfen`, async () => {
    const { fs, v1, sha } = await mehrdeutig(g2);
    const gewaehlt = sha(g2);
    const e = { art: 'schon_erfasst', beleg_ids: ['beleg_m_10'], variante_sha: gewaehlt, bestaetigt: true };
    const vs = await post(fs, basis('zeile_vorschau', { z: v1.z, entscheidung: e }));
    assert.equal(vs.status, 200, JSON.stringify(vs.j));
    assert.deepEqual(vs.j.wirkung.belege_geplant.filter((b) => b.bericht_art === 'gebuehr').map((b) => b.summe_cent), [-g2], 'nur die Gebühr der gewählten Variante');
    const r = await post(fs, basis('zeile_entscheiden', { z: v1.z, entscheidung: e, bestaetigungen: BEST(-g2, 'DE_UST_AUSGEWIESEN') }));
    assert.equal(r.status, 200, JSON.stringify(r.j)); // Beleg 10,00 € gegen eine Zahlung von 10,00 € (nicht gegen 20,00 € aller Varianten)
    const geb = belegDocs(fs).filter((b) => b.bericht_art === 'gebuehr');
    assert.equal(geb.reduce((s, b) => s + Math.round(b.betrag * 100), 0), -g2);
    const ent = Object.values(fs.lies(P.protokoll(IMP)).entscheidungen)[0];
    assert.equal(ent.variante_sha, gewaehlt); assert.equal(ent.verworfen.length, 1); assert.ok(!ent.verworfen.includes(gewaehlt));
  });
}
test('Muss A: eine unbekannte Variante bei „schon gebucht“ wird abgelehnt (variante_unbekannt)', async () => {
  const { fs, v1 } = await mehrdeutig(-50);
  const r = await post(fs, basis('zeile_entscheiden', { z: v1.z, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_m_10'], variante_sha: 'f'.repeat(32), bestaetigt: true } }));
  assert.deepEqual([r.status, code(r), r.j.grund], [409, 'ENTSCHEIDUNG_NICHT_ERLAUBT', 'variante_unbekannt'], JSON.stringify(r.j));
});

// ── Muss B ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function shopify(alt) {
  const PID = 'shopify_zahlungen';
  const C6 = { ...CONFIG, features: { ...CONFIG.features, bericht_import_ungeprueft: 'an' } };
  const fs = welt({ config: C6, plattform: 'shopify', steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: { ungeprueft_hinweis_bestaetigt_am: '2026-11-30T08:00:00.000Z', ungeprueft_hinweis_version: 'bericht-ungeprueft-v1' } });
  fs.setze(P.beleg('beleg_webhook_shop_01'), ORIG({ quelle: 'shopify_webhook', plattform_ref: 'shopify:5550001112223', plattform_ref_alt: alt }));
  const z = { ...zeile({ ref: 'TEST_v6_9001', brutto: 11900, gebuehr: 0, bezug_ref: '1001' }, 'shopify'), profil_id: PID };
  const IMPV = importIdOrakel({ datei_sha256: DATEI, profil_id: PID });
  const b = await post(fs, anfrage('buchen', [z], { plattform: 'shopify', import_id: IMPV, extra: { profil_id: PID, pruefstufe: 'ungeprueft', kopf_quelle: 'offiziell' } }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const r = await post(fs, basis('zeile_entscheiden', { plattform: 'shopify', import_id: IMPV, z: z.z, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_shop_01'], bestaetigt: true } }));
  return r;
}
test('Muss B (BS-4 Shopify): „schon gebucht“ mit dem Webhook-Beleg der Bestellung (plattform_ref_alt = Bestellnummer der Zeile) gelingt', async () => {
  const r = await shopify('shopify:1001');
  assert.equal(r.status, 200, JSON.stringify(r.j));
});
test('Muss B: Webhook-Beleg einer anderen Bestellung (plattform_ref_alt fremd) bleibt gesperrt (BELEG_SCHON_ZUGEORDNET, grund plattform_ref)', async () => {
  const r = await shopify('shopify:1002');
  assert.deepEqual([r.status, code(r), r.j.grund], [409, 'BELEG_SCHON_ZUGEORDNET', 'plattform_ref'], JSON.stringify(r.j));
});

// ── Soll D ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const [name, tagErst] of [['gleicher Tag', TAG], ['Vortag', '2026-10-13']]) {
  test(`Soll D (BS-10, ${name}): Zeile ohne Erstattungskennung, Erstattung per Webhook gebucht: „schon gebucht“ mit dem Webhook-Korrekturbeleg zum Original der Zeile gelingt`, async () => {
    const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
    fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
    fs.setze(P.beleg('beleg_webhook_erst_0001'), ERST({ bezahlt_am: tagErst, datum: tagErst }));
    const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
    assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
    const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_erst_0001'], bestaetigt: true } }));
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.belege, [], 'keine zweite Minderung');
  });
}
test('Soll D: ein Webhook-Korrekturbeleg zu einem ANDEREN Original bleibt gesperrt (plattform_ref)', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
  fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ bezahlt_am: '2026-10-10', plattform_ref: 'stripe:pi_TEST_0002' }));
  fs.setze(P.beleg('beleg_webhook_erst_0002'), ERST({ ursprung_id: 'beleg_webhook_TEST_0002', plattform_ref: 'stripe:re_TEST_FREMD' }));
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_erst_0002'], bestaetigt: true } }));
  assert.deepEqual([r.status, code(r), r.j.grund], [409, 'BELEG_SCHON_ZUGEORDNET', 'plattform_ref'], JSON.stringify(r.j));
});

// ── Soll E ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function zweiteErstattung() {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
  fs.setze(P.beleg('beleg_webhook_erst_0001'), ERST({ betrag: 20, betrag_netto: 20, bezahlt_am: '2026-10-12', datum: '2026-10-12', plattform_ref: 'stripe:re_TEST_ERSTE' }));
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -3000, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  return { fs, z };
}
test('Soll E (BS-3): zweite echte Teil-Erstattung mit eigener Kennung: die Antwort nennt den Grund (erstattung_vorhanden) und die gefundene Erstattung (Tag, Betrag)', async () => {
  const { fs, z } = zweiteErstattung();
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_ZWEITE', bestaetigt: true }, bestaetigungen: { erstattung_tag: true } }));
  assert.deepEqual([r.status, code(r), r.j.pruefen_code, r.j.grund], [409, 'ZEILE_BLEIBT_OFFEN', 'MOEGLICHERWEISE_GEDECKT', 'erstattung_vorhanden'], JSON.stringify(r.j));
  assert.deepEqual(r.j.vorhanden, [{ tag: '2026-10-12', betrag_cent: 2000 }]);
});
test('Soll E: mit deckung_bestaetigt („eine weitere Erstattung, nicht die gefundene“) wird die zweite Teil-Erstattung gebucht (Korrekturbeleg 30,00 €)', async () => {
  const { fs, z } = zweiteErstattung();
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const e = { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_ZWEITE', deckung_bestaetigt: true, bestaetigt: true };
  const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: e, bestaetigungen: { erstattung_tag: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((b) => [b.bericht_art, b.summe_cent]), [['korrektur', 3000]]);
});
test('Soll E: deckung_bestaetigt hebt keine Deckung über die Kennung selbst auf (G8: falsche Kennung zu einer gebuchten Erstattung gleicher Höhe bleibt offen, wenn der Webhook-Beleg diese Kennung trägt)', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
  fs.setze(P.beleg('beleg_webhook_erst_0001'), ERST({ plattform_ref: 'stripe:re_TEST_ECHT' }));
  fs.setze(P.beleg('beleg_webhook_erst_0002'), ERST({ plattform_ref: 'stripe:re_TEST_ECHT', createdAt: '2026-10-13T10:00:00.000Z' }));
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_ECHT', deckung_bestaetigt: true, bestaetigt: true }, bestaetigungen: { erstattung_tag: true } }));
  assert.ok(!(r.status === 200 && (r.j.belege || []).some((b) => b.bericht_art === 'korrektur')), JSON.stringify(r.j));
});

// ── Hinweise ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Hinweis 2: Form der Kennung für Mollie (Erstattung re_…, Rückbuchung chb_…)', () => {
  assert.ok(OBJEKT_REF_FORM.mollie, 'Mollie hat eine Form');
  assert.equal(OBJEKT_REF_FORM.mollie.erstattung.test('re_TEST4711'), true);
  assert.equal(OBJEKT_REF_FORM.mollie.erstattung.test('tr_TEST4711'), false);
  assert.equal(OBJEKT_REF_FORM.mollie.rueckbuchung.test('chb_TEST4711'), true);
  assert.equal(OBJEKT_REF_FORM.mollie.rueckbuchung.test('re_TEST4711'), false);
});
test('Hinweis 3: eine Kennung vom Nutzer, deren Erstattung zu einem anderen Verkauf gehört, deckt die Zeile nicht (Grund kennung_andere_zahlung, nichts gebucht)', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
  fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ bezahlt_am: '2026-10-10', plattform_ref: 'stripe:pi_TEST_0002' }));
  fs.setze(P.beleg('beleg_webhook_erst_0002'), ERST({ ursprung_id: 'beleg_webhook_TEST_0002', plattform_ref: 'stripe:re_TEST_FREMD' }));
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', pruefen: 'OBJEKT_REF_FEHLT' });
  assert.equal((await post(fs, anfrage('buchen', [z]))).status, 200);
  const r = await post(fs, basis('zeile_entscheiden', { z: z.z, entscheidung: { art: 'objekt_ref_angeben', objekt_ref: 're_TEST_FREMD', bestaetigt: true }, bestaetigungen: { erstattung_tag: true } }));
  assert.deepEqual([r.status, code(r), r.j.grund], [409, 'ZEILE_BLEIBT_OFFEN', 'kennung_andere_zahlung'], JSON.stringify(r.j));
});
test('Hinweis 3 Rückfall: ohne Entscheidung (Kennung aus dem Bericht) bleibt die Deckung über die Kennung wie bisher (gedeckt)', async () => {
  const fs = welt({ config: CONFIG_AN, steuerart: 'UNKLAR' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ bezahlt_am: '2026-10-10' }));
  fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ bezahlt_am: '2026-10-10', plattform_ref: 'stripe:pi_TEST_0002' }));
  fs.setze(P.beleg('beleg_webhook_erst_0002'), ERST({ ursprung_id: 'beleg_webhook_TEST_0002', plattform_ref: 'stripe:re_TEST_FREMD' }));
  const z = zeile({ ref: 'txn_TEST_0004', brutto: -5950, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: 'pi_TEST_0001', objekt_ref: 're_TEST_FREMD' });
  const r = await post(fs, anfrage('vorschau', [z]));
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.deckung.gedeckt, 1);
});
test('Hinweis 4: BELEG_SCHON_ZUGEORDNET nennt Tag und Anbieter der Zeile, die den Beleg hält', async () => {
  const T2 = '2026-10-15';
  const a = zeile({ ref: 'txn_TEST_0601', brutto: 11900, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  const b = zeile({ ref: 'txn_TEST_0602', brutto: 11900, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT', tag: T2, zeit: '2026-10-15T09:00:00Z' });
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const D2 = 'e'.repeat(64); const IMP2 = importIdOrakel({ datei_sha256: D2 });
  assert.equal((await post(fs, anfrage('buchen', [a]))).status, 200);
  assert.equal((await post(fs, anfrage('buchen', [b], { tag: T2, datei_sha256: D2 }))).status, 200);
  fs.setze(P.beleg('beleg_manuell_0119'), HAND(119));
  const e = { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0119'], bestaetigt: true };
  assert.equal((await post(fs, basis('zeile_entscheiden', { z: a.z, entscheidung: e }))).status, 200);
  const y = await post(fs, basis('zeile_entscheiden', { import_id: IMP2, tag: T2, z: b.z, entscheidung: e }));
  assert.deepEqual([y.status, code(y), y.j.halter_tag, y.j.halter_plattform], [409, 'BELEG_SCHON_ZUGEORDNET', TAG, 'stripe'], JSON.stringify(y.j));
});
test('Hinweis 1: ein später eintreffender Webhook zur selben Zahlung neben einer Bericht-Korrektur mit anderer Kennung und gleichem Betrag ist ein mögliches Duplikat (Rückfrage), keine zweite Minderung', () => {
  const bericht = { korrektur_art: 'erstattung', plattform_ref: 'stripe:re_TEST_FALSCH', quelle: 'plattformbericht_stripe', betrag: 30, bezahlt_am: TAG };
  const ein = einstufungDuplikat('stripe:re_TEST_ECHT', 'stripe_webhook', [bericht], { art: 'erstattung', betragCent: 3000, tag: '2026-10-20', mitOhneRef: true });
  assert.equal(duplikatEntscheid(ein, 'hart'), GRUND_MOEGLICHES_DUPLIKAT);
  assert.equal(duplikatEntscheid(ein, 'bestaetigt'), null, 'mit Bestätigung des Nutzers buchbar');
  // anderer Betrag oder ein zweiter Berichtsbeleg (zwei echte Teil-Erstattungen im Bericht): kein Verdacht wie bisher
  assert.equal(einstufungDuplikat('stripe:re_TEST_ECHT', 'stripe_webhook', [bericht], { art: 'erstattung', betragCent: 2000, tag: '2026-10-20', mitOhneRef: true }), null);
  assert.equal(einstufungDuplikat('stripe:re_TEST_ECHT', 'plattformbericht_stripe', [bericht], { art: 'erstattung', betragCent: 3000, tag: '2026-10-20', mitOhneRef: true }), null);
  assert.equal(einstufungDuplikat('stripe:re_TEST_ECHT', 'stripe_webhook', [{ ...bericht, quelle: 'stripe_webhook' }], { art: 'erstattung', betragCent: 3000, tag: '2026-10-20', mitOhneRef: true }), null);
});

// ── Zahl nicht gelesener Zeilen (Rückzug-Gründe und LOKAL_TEXT, Auftrag 3) ───────────────────────────────────────────────────────────────
const LOKAL = { anzahl: 3, zeilen: [{ zeile_nr: 7, code: 'BETRAG_UNLESBAR' }, { zeile_nr: 9, code: 'DATUM_UNLESBAR' }, { zeile_nr: 12, code: 'BETRAG_UNLESBAR' }] };
test('Nicht gelesene Zeilen: buchen mit lokal_nicht_gelesen (Schalter bericht_zeilen_entscheiden an) legt Zahl und Zeilennummern mit Code im Protokoll ab; ein späterer Tag ändert sie nicht', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  const T2 = '2026-10-15'; const tage = { tage_erwartet: [TAG, T2], zeitraum: { von: TAG, bis: T2 } };
  const r = await post(fs, anfrage('buchen', [zeile({ ref: 'txn_TEST_0801', brutto: 1000, gebuehr: 0 })], { ...tage, bestaetigungen: { einnahme_fehlt: true }, extra: { lokal_nicht_gelesen: LOKAL } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(fs.lies(P.protokoll(IMP)).zeilen_nicht_gelesen, LOKAL);
  const r2 = await post(fs, anfrage('buchen', [zeile({ ref: 'txn_TEST_0802', brutto: 1000, gebuehr: 0, tag: T2, zeit: '2026-10-15T09:00:00Z' })], { ...tage, tag: T2, bestaetigungen: { einnahme_fehlt: true }, extra: { lokal_nicht_gelesen: { anzahl: 1, zeilen: [{ zeile_nr: 1, code: 'SPALTENZAHL' }] } } }));
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.deepEqual(fs.lies(P.protokoll(IMP)).zeilen_nicht_gelesen, LOKAL, 'gilt für die Datei, der erste Wert bleibt');
});
test('Nicht gelesene Zeilen Rückfall: ohne Schalter kennt buchen das Feld nicht (400 SCHLUESSEL_UNBEKANNT, nichts geschrieben); ohne Feld bleibt das Protokoll wie bisher', async () => {
  const fs = welt({ config: CONFIG_AN, steuerart: 'UNKLAR' });
  const vorher = JSON.stringify([...fs.docs.entries()].sort());
  const r = await post(fs, anfrage('buchen', [zeile({ ref: 'txn_TEST_0801', brutto: 1000, gebuehr: 0 })], { bestaetigungen: { einnahme_fehlt: true }, extra: { lokal_nicht_gelesen: LOKAL } }));
  assert.deepEqual([r.status, code(r)], [400, 'SCHLUESSEL_UNBEKANNT'], JSON.stringify(r.j));
  assert.equal(JSON.stringify([...fs.docs.entries()].sort()), vorher);
  const ok = await post(fs, anfrage('buchen', [zeile({ ref: 'txn_TEST_0801', brutto: 1000, gebuehr: 0 })], { bestaetigungen: { einnahme_fehlt: true } }));
  assert.equal(ok.status, 200); assert.equal(Object.hasOwn(fs.lies(P.protokoll(IMP)), 'zeilen_nicht_gelesen'), false);
});
test('Nicht gelesene Zeilen: Form (anzahl ganzzahlig, höchstens 400 Einträge, Codes aus der Liste)', async () => {
  const fs = welt({ config: CONFIG, steuerart: 'UNKLAR' });
  for (const falsch of [{ anzahl: -1, zeilen: [] }, { anzahl: 1, zeilen: [{ zeile_nr: 1, code: 'XYZ' }] }, { anzahl: 1, zeilen: [{ zeile_nr: 0, code: 'SPALTENZAHL' }] }, { anzahl: 1 }, { anzahl: 401, zeilen: Array.from({ length: 401 }, (_, i) => ({ zeile_nr: i + 1, code: 'SPALTENZAHL' })) }, { anzahl: 0, zeilen: [{ zeile_nr: 1, code: 'SPALTENZAHL' }] }]) {
    const r = await post(fs, anfrage('buchen', [zeile({ ref: 'txn_TEST_0801', brutto: 1000, gebuehr: 0 })], { bestaetigungen: { einnahme_fehlt: true }, extra: { lokal_nicht_gelesen: falsch } }));
    assert.equal(r.status, 400, JSON.stringify(falsch));
  }
});
