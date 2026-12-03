// Schlussfixrunde Phase 1, CD-1 (Muss, docs/integrationen-analyse/CD-gegenlesung-fixrunde-bvbw.md im App-Repo): die Ausnahme B′ („genau ein Beleg ohne zweite Kennung gilt als
// Beleg der Zeile“) gilt nur für Shopify-Webhook-Belege. Bei Mollie gehört ein Webhook-Beleg über seine Kennung (tr_…) zu genau einer Zahlung: ein Beleg, der schon eine
// andere Zeile deckt, darf nicht zusätzlich eine offene Zeile decken (sonst fehlt deren Einnahme in Voranmeldung und EÜR). Korrekturbelege (erstattung) gehen weiter über
// den Abgleich mit dem Original (Soll D), nie über B′. Alle Werte erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P as PB, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const CONFIG6 = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an', bericht_import_ungeprueft: 'an' } };
const BEST = (summe, wert) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const code = (r) => r.j.fehler && r.j.fehler[0] && r.j.fehler[0].code;
const EINST = { ungeprueft_hinweis_bestaetigt_am: '2026-11-30T08:00:00.000Z', ungeprueft_hinweis_version: 'bericht-ungeprueft-v1' };

test('CD-1 Mollie: Zeile A offen, Beleg X gehört per Kennung zu Zeile X (automatisch gedeckt): „schon gebucht“ für A mit X ist 409 plattform_ref', async () => {
  const plattform = 'mollie'; const PID = 'mollie_abrechnung';
  const fs = welt({ config: CONFIG6, plattform, steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: EINST });
  fs.setze(PB.beleg('beleg_webhook_x'), { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, datum: TAG, quelle: 'mollie_webhook', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'mollie:tr_TESTX01' });
  fs.setze(`users/${UID}/webhook_secrets/${plattform}`, { enabled: true });
  const zx = { ...zeile({ ref: 'tr_TESTX01', brutto: 11900, gebuehr: 0, bezug_ref: 'tr_TESTX01' }, plattform), profil_id: PID };
  const za = { ...zeile({ ref: 'tr_TESTA01', brutto: 11900, gebuehr: 0, bezug_ref: 'tr_TESTA01', zeit: '2026-10-14T10:12:44Z' }, plattform), profil_id: PID };
  const IMPV = importIdOrakel({ datei_sha256: DATEI, profil_id: PID });
  const b = await post(fs, anfrage('buchen', [zx, za], { plattform, import_id: IMPV, extra: { profil_id: PID, pruefstufe: 'ungeprueft', kopf_quelle: 'teils_offiziell' }, bestaetigungen: BEST(0, 'STEUERFREI_LAUT_ANBIETER') }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const basis = { aktion: 'zeile_entscheiden', anfrage_id: anfrageId('TEST_cd1'), userId: UID, token: 'TESTTOKEN', plattform, konto_ref: 'standard', import_id: IMPV, tag: TAG, z: za.z };
  const r = await post(fs, { ...basis, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_x'], bestaetigt: true }, bestaetigungen: BEST(0, 'STEUERFREI_LAUT_ANBIETER') });
  assert.deepEqual([r.status, code(r), r.j.grund], [409, 'BELEG_SCHON_ZUGEORDNET', 'plattform_ref'], JSON.stringify(r.j));
});

// Shopify: wie BV-1 (phase1-fixrunde-bv-bw.test.mjs), aber mit Abweichungen, die B′ nicht tragen darf
const PID_S = 'shopify_zahlungen';
async function shopify(beleg, zeileParam) {
  const fs = welt({ config: CONFIG6, plattform: 'shopify', steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: EINST });
  for (const [id, d] of Object.entries(beleg)) fs.setze(PB.beleg(id), d);
  fs.setze(`users/${UID}/webhook_secrets/shopify`, { enabled: true });
  const z = { ...zeile(zeileParam, 'shopify'), profil_id: PID_S };
  const IMPV = importIdOrakel({ datei_sha256: DATEI, profil_id: PID_S });
  const b = await post(fs, anfrage('buchen', [z], { plattform: 'shopify', import_id: IMPV, extra: { profil_id: PID_S, pruefstufe: 'ungeprueft', kopf_quelle: 'offiziell' }, bestaetigungen: BEST(0, 'STEUERFREI_LAUT_ANBIETER') }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const basis = { aktion: 'zeile_entscheiden', anfrage_id: anfrageId('TEST_cd1s'), userId: UID, token: 'TESTTOKEN', plattform: 'shopify', konto_ref: 'standard', import_id: IMPV, tag: TAG, z: z.z };
  return (ids) => post(fs, { ...basis, entscheidung: { art: 'schon_erfasst', beleg_ids: ids, bestaetigt: true }, bestaetigungen: BEST(Math.abs(zeileParam.gebuehr || 0), 'STEUERFREI_LAUT_ANBIETER') });
}
const VERKAUF = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, quelle: 'shopify_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'shopify:5550001112223', ...extra });

test('CD-1 Shopify: B′ nur für Shopify-Webhook-Belege; ein Beleg mit shopify:-Kennung aus anderer Quelle bleibt 409', async () => {
  const entscheide = await shopify({ beleg_webhook_shop_01: VERKAUF({ quelle: 'manuell' }) }, { ref: 'TEST_v6_9001', brutto: 11900, gebuehr: -200, bezug_ref: '1001' });
  const r = await entscheide(['beleg_webhook_shop_01']);
  assert.deepEqual([r.status, r.j.grund], [409, 'plattform_ref'], JSON.stringify(r.j));
});

test('CD-1 Shopify-Gegenprobe: Shopify-Webhook-Beleg ohne zweite Kennung bleibt 200 (BV-1)', async () => {
  const entscheide = await shopify({ beleg_webhook_shop_01: VERKAUF() }, { ref: 'TEST_v6_9001', brutto: 11900, gebuehr: -200, bezug_ref: '1001' });
  const r = await entscheide(['beleg_webhook_shop_01']);
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test('CD-1 Nebenwirkung: Shopify-Erstattungszeile mit Korrekturbeleg eines ANDEREN Verkaufs gleicher Höhe: 409 (Abgleich mit dem Original, nicht B′)', async () => {
  const belege = {
    beleg_webhook_v1: VERKAUF({ plattform_ref: 'shopify:5550001112223', plattform_ref_alt: 'shopify:#1001' }),
    beleg_webhook_v2: VERKAUF({ plattform_ref: 'shopify:5550001119999', plattform_ref_alt: 'shopify:#1002' }),
    beleg_webhook_e2: { typ: 'rechnung_eingehend', betrag: 119, betrag_netto: 119, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, datum: TAG, quelle: 'shopify_webhook', erstattung: true, ursprung_id: 'beleg_webhook_v2', plattform_ref: 'shopify:refund_TEST_77', absender: 'Kunde', createdAt: '2026-10-13T09:00:00.000Z' },
  };
  const entscheide = await shopify(belege, { ref: 'TEST_v6_9002', brutto: -11900, gebuehr: 0, art: 'erstattung', art_roh: 'refund', bezug_ref: '1001' });
  const r = await entscheide(['beleg_webhook_e2']);
  assert.deepEqual([r.status, r.j.grund], [409, 'plattform_ref'], JSON.stringify(r.j));
});

test('CD-1: Korrekturbeleg nie über B′, auch ohne Bezug der Zeile (Erstattungszeile ohne bezug_ref): 409', async () => {
  const belege = { beleg_webhook_e3: { typ: 'rechnung_eingehend', betrag: 119, betrag_netto: 119, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, datum: TAG, quelle: 'shopify_webhook', erstattung: true, ursprung_id: 'beleg_webhook_v9', plattform_ref: 'shopify:refund_TEST_78', absender: 'Kunde', createdAt: '2026-10-13T09:00:00.000Z' } };
  const entscheide = await shopify(belege, { ref: 'TEST_v6_9003', brutto: -11900, gebuehr: 0, art: 'erstattung', art_roh: 'refund' });
  const r = await entscheide(['beleg_webhook_e3']);
  assert.deepEqual([r.status, r.j.grund], [409, 'plattform_ref'], JSON.stringify(r.j));
});
