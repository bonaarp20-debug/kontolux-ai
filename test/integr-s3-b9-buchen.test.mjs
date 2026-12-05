// Stufe 3, B9 (S9, S10): Endpunkt POST /plattformbericht, Aktionen vorschau und buchen (regel/plattformbericht.js). Firestore ist die Nachbildung, alles erfunden.
// Wahrheit: docs/plattformbericht-vertrag.md Version 5, Abschnitte 7.1 bis 7.3, 7.8, 8, 9, 10, 11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { paketPruefen, belegSigPruefen } from '../regel/plattformbericht-signatur.js';
import { steuerGueltig } from '../regel/drift.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import {
  zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P, CONFIG_AN, PROFIL_KU, PROFIL_REGEL, BEST_RC, FASSUNG_BERICHT, HEUTE, JETZT, sha, shaBytes, belegIdOrakel, importIdOrakel, mitKonsole, anfrageId,
} from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body, o = {}) => {
  const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {}));
  return { status: r.status, j: await r.json() };
};
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', ...extra });
// Verkauf 119,00 mit Gebühr 1,14 (deckt der Webhook-Beleg), Gebühr 114 Cent
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -114, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', land: { code: 'DE', quelle: 'karte' }, artikel: 'TEST Kurs Einsteiger', ...o });
const erstattung = (o = {}) => zeile({ ref: 'txn_TEST_0002', brutto: -2000, art: 'erstattung', art_roh: 'refund', objekt_ref: 're_TEST_0001', bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', zeit: '2026-10-14T15:40:02Z', ...o });
const mitOriginal = (fs, extra = {}) => fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG(extra));
const alleDocs = (fs, praefix) => fs.pfade(`users/${UID}/${praefix}`);
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const kontoText = (fs) => JSON.stringify(fs.pfade(`users/${UID}/`));

// ── Reihenfolge der Prüfungen, Schalter, Fail-closed ─────────────────────────────────────────────────────────────────────────────────────────

test('Schalter aus (fehlender Name, aus, kein config): 503 FEATURE_AUS für jede Aktion, es wird nichts geschrieben, höchstens eine Lesung', async () => {
  for (const config of [null, { kern_max: 'an', features: {} }, { kern_max: 'an', features: { bericht_import: 'aus' } }, { kern_max: 'aus', features: { bericht_import: 'an' } }]) {
    const fs = welt({ config });
    const vorher = abbild(fs);
    for (const b of [anfrage('vorschau', [verkauf()]), anfrage('buchen', [verkauf()]), { aktion: 'zurueckziehen', anfrage_id: anfrageId(), userId: UID, plattform: 'stripe', import_id: IMP, tag: TAG },
      { aktion: 'einstellungen', anfrage_id: anfrageId(), userId: UID, erinnerung_mail: true, erinnerung_hinweis_version: 'bericht-erinnerung-popup-v1' }]) {
      fs.log.commits = 0; fs.log.anfragen = 0;
      const r = await post(fs, b);
      assert.equal(r.status, 503, b.aktion);
      assert.deepEqual(r.j, { ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'FEATURE_AUS' }] });
      assert.equal(fs.log.commits, 0);
      assert.ok(fs.log.anfragen <= 2, `höchstens zwei Lesungen, war ${fs.log.anfragen}`);
    }
    assert.equal(abbild(fs), vorher, 'Dokumente byte-gleich');
  }
});

test('Reihenfolge: Schalter vor Steuerprofil vor AGB-Fassung vor Formprüfung; Grundprüfung zuerst', async () => {
  const kaputt = { ...anfrage('vorschau', [verkauf()]), unbekanntes_feld: 1 };
  // alles verletzt: Schalter zuerst
  let fs = welt({ config: { kern_max: 'an', features: {} }, profil: null, agb: false });
  assert.equal((await post(fs, kaputt)).j.fehler[0].code, 'VORUEBERGEHEND_ABGESCHALTET');
  fs = welt({ profil: null, agb: false });
  assert.deepEqual([(await post(fs, kaputt)).status, (await post(fs, kaputt)).j.fehler[0].code], [403, 'PROFIL_FEHLT']);
  fs = welt({ agb: false });
  assert.deepEqual([(await post(fs, kaputt)).status, (await post(fs, kaputt)).j.fehler[0].code], [403, 'AGB_FASSUNG']);
  fs = welt();
  const r = await post(fs, kaputt);
  assert.deepEqual([r.status, r.j.fehler[0].code], [400, 'SCHLUESSEL_UNBEKANNT']);
  assert.equal((await post(fs, { ...anfrage('vorschau', [verkauf()]), anfrage_id: 'kurz' })).j.fehler[0].code, 'ANFRAGE_ID_UNGUELTIG');
  assert.equal((await post(fs, { ...anfrage('vorschau', [verkauf()]), userId: undefined })).status, 401);
  assert.equal((await post(fs, { ...anfrage('vorschau', [verkauf()]), aktion: 'loeschen' })).j.fehler[0].code, 'AKTION_UNBEKANNT');
});

test('AGB-Mindestfassung ist fail-closed: ohne Konstante (null) 403 AGB_FASSUNG, auch bei vorhandener Zustimmung; zu alte Fassung ebenso', async () => {
  const fs = welt();
  const b = anfrage('vorschau', [verkauf()]);
  // Bericht-Import nur Testkonto (05.12.2026): die Konstante ist die heutige AGB-Fassung 2026-11-25-1; Zustimmung 2026-11-28-1 genügt, eine ältere nicht
  assert.equal((await post(fs, b, { deps: { agbMindestfassungBericht: undefined } })).status, 200, 'Standardkonstante 2026-11-25-1');
  const alt = welt({ agb: false }); alt.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-24-1', zeitpunkt: '2026-11-21T08:00:00.000Z' });
  assert.equal((await post(alt, anfrage('vorschau', [verkauf()]), { deps: { agbMindestfassungBericht: undefined } })).j.fehler[0].code, 'AGB_FASSUNG', 'Zustimmung vor der Standardkonstante');
  assert.equal((await post(fs, b, { deps: { agbMindestfassungBericht: null } })).status, 403);
  assert.equal((await post(fs, b, { deps: { agbMindestfassungBericht: '' } })).status, 403);
  assert.equal((await post(fs, b, { deps: { agbMindestfassungBericht: '2026-12-01-1' } })).j.fehler[0].code, 'AGB_FASSUNG', 'Zustimmung zu älterer Fassung');
  assert.equal((await post(fs, b, { deps: { agbMindestfassungBericht: 'Unsinn' } })).status, 403);
  assert.equal((await post(fs, b)).status, 200);
});

test('PayPal: ohne bericht_import_paypal 403 PAYPAL_NUR_LESEN für vorschau und buchen (Zeilen gehen nie an die Auswertung), mit Schalter geht es', async () => {
  const pp = (aktion) => anfrage(aktion, [zeile({ ref: 'PAYPAL_TEST_0001', brutto: 1000, gebuehr: -50 }, 'paypal')], { plattform: 'paypal' });
  const config = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_import_paypal: 'aus' } };
  const fs = welt({ config, plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  for (const a of ['vorschau', 'buchen']) assert.deepEqual([(await post(fs, pp(a))).status, (await post(fs, pp(a))).j.fehler[0].code], [403, 'PAYPAL_NUR_LESEN'], a);
  assert.equal(fs.log.commits, 0);
  const fs2 = welt({ plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  assert.equal((await post(fs2, pp('vorschau'))).status, 200);
});

test('Plattform-Pause (05.12.2026): PayPal ohne Schalter integration_paypal 403 PLATTFORM_PAUSIERT für vorschau und buchen, nichts geschrieben; mit Schalter geht es', async () => {
  const pp = (aktion) => anfrage(aktion, [zeile({ ref: 'PAYPAL_TEST_0002', brutto: 1000, gebuehr: -50 }, 'paypal')], { plattform: 'paypal' });
  const features = { ...CONFIG_AN.features }; delete features.integration_paypal;
  const fs = welt({ config: { ...CONFIG_AN, features }, plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  for (const a of ['vorschau', 'buchen']) { const r = await post(fs, pp(a)); assert.deepEqual([r.status, r.j.fehler[0].code], [403, 'PLATTFORM_PAUSIERT'], a); }
  assert.equal(fs.log.commits, 0);
  const fs2 = welt({ plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  assert.equal((await post(fs2, pp('vorschau'))).status, 200);
});

test('Schlüssel fehlt: 503 SCHLUESSEL_FEHLT, nichts geschrieben; Kern aus: 503 abgeschaltet', async () => {
  const fs = welt();
  mitOriginal(fs);
  const b = anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) });
  const vorher = abbild(fs);
  const r = await post(fs, b, { env: { STEUERKERN_MODUS: 'an' } });
  assert.deepEqual([r.status, r.j.fehler[0].code], [503, 'SCHLUESSEL_FEHLT']);
  assert.equal(abbild(fs), vorher);
  const r2 = await post(fs, b, { env: { PLATTFORMBERICHT_HMAC_KEY: ENV.PLATTFORMBERICHT_HMAC_KEY, STEUERKERN_MODUS: 'aus' } });
  assert.equal(r2.status, 503);
  assert.equal(abbild(fs), vorher);
});

// ── vorschau ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('vorschau (Vertragsbeispiel): schreibt nichts, meldet Klassen, Deckung, geplante Belege, offene Gebühren, Summenprobe', async () => {
  const fs = welt();
  mitOriginal(fs);
  const z = [verkauf(), erstattung()];
  const vorher = abbild(fs);
  fs.log.commits = 0;
  const r = await post(fs, anfrage('vorschau', z));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const j = r.j;
  assert.equal(j.ok, true);
  assert.equal(j.import_id, IMP);
  assert.deepEqual([j.tag, j.teil, j.teile], [TAG, 1, 1]);
  assert.deepEqual(j.zeilen, { gesamt: 2, neu: 2, schon_gebucht: 0 });
  assert.equal(j.klassen['verkauf|EUR'].brutto_cent, 11900);
  assert.equal(j.deckung.gedeckt, 1, 'Verkauf durch den Webhook-Beleg gedeckt (plattform_ref)');
  assert.equal(j.deckung.fehlt_im_webhook, 0);
  const g = j.belege_geplant.find((x) => x.bericht_art === 'gebuehr');
  assert.deepEqual([g.beleg_id, g.buchbar, g.grund_offen, g.summe_cent], [null, false, 'GEBUEHR_STEUERART_FEHLT', 114 + 0]);
  const k = j.belege_geplant.find((x) => x.bericht_art === 'korrektur');
  assert.deepEqual([k.buchbar, k.grund_offen, k.summe_cent], [false, 'BESTAETIGUNG_FEHLT', 2000]);
  assert.equal(k.beleg_id, belegIdOrakel({ bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', zs: [z[1].z] }));
  assert.deepEqual(j.gebuehren_offen, [{ code: 'GEBUEHR_STEUERART_FEHLT', summe_cent: 114 }]);
  assert.deepEqual(j.gebuehr_erwartet, { summe_cent: 114 });
  assert.deepEqual(j.summenprobe, { ok: true, abweichung_cent: 0 });
  assert.equal(j.auszahlungen[0].auszahlung_ref, 'po_TEST_0001');
  assert.equal(j.auszahlungen[0].betrag_cent, null);
  assert.equal(j.paket_vorschau.pakete, 0, 'wartende Zeilen werden nicht gepackt');
  assert.equal(fs.log.commits, 0);
  assert.equal(abbild(fs), vorher);
  assert.ok(JSON.stringify(j).length < 100 * 1024, 'Antwort höchstens 100 KB');
});

test('vorschau: Fehler wie in 7.2 (SUMME_ABWEICHUNG 409 bei falschen summen_app, FORM mit feld und zeile, BUDGET_ERSCHOEPFT 503), nichts geschrieben', async () => {
  const fs = welt(); mitOriginal(fs);
  const vorher = abbild(fs);
  const falsch = anfrage('vorschau', [verkauf()], { summen_app: { 'verkauf|EUR': { n: 1, brutto_cent: 11900, gebuehr_cent: -114, netto_cent: 1 } } });
  assert.deepEqual([(await post(fs, falsch)).status, (await post(fs, falsch)).j.fehler[0].code], [409, 'SUMME_ABWEICHUNG']);
  const kaputt = anfrage('vorschau', [verkauf(), { ...verkauf({ ref: 'txn_TEST_0009' }), art: 'erfunden' }]);
  const r = await post(fs, kaputt);
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld, r.j.zeile], [400, 'FORM', 'art', 1]);
  const gleichungKaputt = anfrage('vorschau', [{ ...verkauf(), netto_cent: 5 }], { summen_app: {} });
  const r2 = await post(fs, gleichungKaputt);
  assert.deepEqual([r2.status, r2.j.fehler[0].code, r2.j.feld], [400, 'FORM', 'netto_cent'], 'Gleichung brutto + gebuehr = netto verletzt: immer FORM');
  const r3 = await post(fs, anfrage('vorschau', [verkauf()]), { deps: { grenzen: { unteranfragen_max: 5 } } });
  assert.deepEqual([r3.status, r3.j.fehler[0].code], [503, 'BUDGET_ERSCHOEPFT']);
  assert.equal(abbild(fs), vorher);
});

test('vorschau: ein gesendetes SUMMENPROBE_ZEILE oder ein unbekannter Code in pruefen ist FORM (feld pruefen)', async () => {
  const fs = welt();
  const r = await post(fs, anfrage('vorschau', [verkauf({ pruefen: 'SUMMENPROBE_ZEILE' })]));
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld, r.j.zeile], [400, 'FORM', 'pruefen', 0]);
});

test('vorschau: festgeschriebener Tag ist kein Fehler, sondern buchbar false mit FESTGESCHRIEBEN', async () => {
  const fs = welt(); mitOriginal(fs);
  fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
  const r = await post(fs, anfrage('vorschau', [verkauf()], { bestaetigungen: undefined }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.ok(r.j.belege_geplant.length >= 1 && r.j.belege_geplant.every((b) => b.buchbar === false && b.grund_offen === 'FESTGESCHRIEBEN'));
});

// ── buchen ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('buchen RC_13B_EU: ein Commit je Tag mit Paket, Index, Beleg, Tagesbewegung, Auszahlung, Protokoll, Audit und Zähler; alles signiert und prüfbar', async () => {
  const fs = welt(); mitOriginal(fs);
  const z = verkauf();
  const b = anfrage('buchen', [z], { bestaetigungen: BEST_RC(114), auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 11786, waehrung: 'EUR' }], tage_erwartet: [TAG] });
  fs.log.commits = 0;
  const r = await post(fs, b);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.log.commits, 1, 'genau ein Commit je Tag');
  const j = r.j;
  assert.equal(j.ergebnis, 'gebucht');
  const belegId = belegIdOrakel({ bericht_art: 'gebuehr', steuerschluessel: 'gebuehr/RC_13B_EU/transaktion/-', zs: [z.z] });
  const paketId = `pp_stripe_20261014_${IMP.slice(0, 12)}_1_1`;
  assert.deepEqual(j.pakete, [paketId]);
  assert.deepEqual(j.belege, [{ beleg_id: belegId, bericht_art: 'gebuehr', summe_cent: 114 }]);
  assert.deepEqual(j.zeilen, { neu: 1, schon_gebucht: 0, offen: 0, pruefen: 0 });
  assert.deepEqual(j.protokoll, { status: 'gebucht', tage_gebucht: 1, tage_erwartet: 1 });
  assert.deepEqual(j.auszahlungen, [{ auszahlung_ref: 'po_TEST_0001', status: 'differenz', differenz_cent: 0 }].map((x) => ({ ...x, status: 'bank_offen' })));

  // Paket: kanonisches JSONL, sha256, Signatur
  const paket = fs.lies(P.paket(paketId));
  assert.equal(paket.sha256, shaBytes(paket.zeilen));
  assert.equal(paket.zeilen_anzahl, 1);
  assert.equal(paket.herkunft, 'bericht');
  assert.equal(paket.import_id, IMP);
  assert.equal(paket.zusatz_version, 1);
  assert.deepEqual(paket.beleg_ids, [belegId]);
  assert.equal(paket.aufbewahrung_bis, '2036-12-31');
  assert.equal((await paketPruefen(ENV, UID, paketId, paket.sha256, paket.sig)).ok, true);
  const zeileGespeichert = JSON.parse(paket.zeilen.trim());
  assert.deepEqual([zeileGespeichert.klasse, zeileGespeichert.herkunft, zeileGespeichert.gebuehr_beleg_id, zeileGespeichert.beleg_id], ['gedeckt', 'bericht', belegId, 'beleg_webhook_TEST_0001']);

  // Beleg über den Schreibweg v2
  const beleg = fs.lies(P.beleg(belegId));
  assert.deepEqual([beleg.quelle, beleg.manuell, beleg.bezahlt, beleg.bezahlt_am, beleg.gesperrt, beleg.gesperrt_durch, beleg.schema_version], ['plattformbericht_stripe', false, true, TAG, true, ['plattformbericht'], 2]);
  assert.deepEqual([beleg.name, beleg.absender, beleg.bericht_art, beleg.gebuehr_art, beleg.gebuehr_steuerart, beleg.typ], ['Stripe', 'Stripe', 'gebuehr', 'transaktion', 'RC_13B_EU', 'rechnung_eingehend']);
  assert.equal(beleg.rechnungsnr, `PB-20261014-${IMP.slice(0, 6)}-${belegId.slice(9, 21)}`);
  assert.equal(beleg.buchungstext, 'Stripe Gebühren 14.10.2026, 1 Zahlungen');
  assert.equal(beleg.aufbewahrung_bis, '2036-12-31');
  assert.equal(beleg.steuer.steuerfall, 'E_13B_EU_DL');
  assert.equal(beleg.steuer.summe.netto_cent, 114);
  assert.equal(beleg.steuer.gegenpartei.land, 'IE', 'Sitzland des Anbieters aus dem Plattformprofil (AU B-1)');
  assert.equal(beleg.steuer.herkunft.weg, 'plattformbericht');
  assert.deepEqual(beleg.bericht, { import_id: IMP, paket_ids: [paketId], zeilen_anzahl: 1, sha256: shaBytes(z.z) });
  assert.equal(await belegSigPruefen(ENV, UID, { id: belegId, daten: beleg }), true);
  const gueltig = steuerGueltig({ ...beleg, steuer: beleg.steuer }, belegId, PROFIL_REGEL, kernOptionenFuer(CONFIG_AN));
  assert.equal(gueltig.quelle, 'v2', 'der Drift-Wächter des Kerns bestätigt den Steuerteil zu den Altfeldern');

  // Tagesbewegung: Ausgabe, ein Dokument je Beleg mit fester ID
  const tb = fs.lies(P.tb(belegId));
  assert.deepEqual([tb.richtung, tb.betrag, tb.datum], ['ausgabe', 1.14, TAG]);
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], 1.14);

  // Index
  const idx = fs.lies(P.index('stripe'));
  assert.deepEqual(idx.pakete, [{ id: paketId, herkunft: 'bericht', quelle_ref: IMP }]);
  assert.deepEqual(idx.zeilen, { [z.z.slice(0, 16)]: '0:g' });
  // Protokoll
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual([p.plattform, p.konto_ref, p.profil_id, p.profil_version, p.vertrag_version, p.datei_sha256, p.status, p.zusatz_version, p.werte_nachgefiltert], ['stripe', 'standard', 'stripe_payout_itemized', 1, 5, DATEI, 'gebucht', 1, 0]);
  assert.deepEqual([p.tage_erwartet, p.tage_gebucht, p.paket_ids, p.beleg_ids], [[TAG], [TAG], [paketId], [belegId]]);
  assert.deepEqual([p.original_archiv, p.archiv_sha256 === DATEI, p.spalten.gesamt, p.spalten.kopf_sha256.length], ['kontolux', true, 10, 64]);
  assert.deepEqual(p.zeitraum, { von: TAG, bis: TAG });
  assert.equal(p.bestaetigungen.gebuehr_steuerart.wert, 'RC_13B_EU');
  // Auszahlung
  const a = fs.lies(P.auszahlung('stripe', 'po_TEST_0001'));
  assert.deepEqual([a.ref, a.betrag_cent, a.summe_netto_bericht_cent, a.differenz_cent, a.status, a.import_ids], ['po_TEST_0001', 11786, 11786, 0, 'bank_offen', [IMP]]);
  // Kein Belegzähler (Entscheidung Jona 02.12.2026: kein Belegzähler, nur Nachrichten- und Upload-Limits; der Mess-Zähler hatte keinen Leser in der App)
  assert.equal(fs.lies(P.zaehler('2026-11')) ?? null, null);
  // Audit
  const audit = fs.lies(P.audit);
  assert.equal(audit.seq, 1);
  const e1 = fs.lies(`users/${UID}/audit_v2/e0000000001`);
  assert.equal(e1.aktion, 'bericht_import');
  assert.equal(JSON.stringify(e1).includes('11900'), false, 'keine Beträge im Audit');
});

test('Zweiter Import derselben Datei bucht nichts: nichts_zu_buchen mit IMPORT_SCHON_GEBUCHT, kein Commit, nichts doppelt', async () => {
  const fs = welt(); mitOriginal(fs);
  const b = () => anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) });
  assert.equal((await post(fs, b())).j.ergebnis, 'gebucht');
  const vorher = abbild(fs);
  fs.log.commits = 0;
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(0) })); // die Vorschau meldet gebuehr_erwartet 0: nur NEUE Zeilen zählen (Vertrag 7.3)
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ergebnis, r.j.grund], ['nichts_zu_buchen', 'IMPORT_SCHON_GEBUCHT']);
  assert.equal(fs.log.commits, 0);
  assert.equal(abbild(fs), vorher);
});

test('Wiederholung eines Commits erhöht tagesdaten und profil/settings nicht doppelt (Anlage nur mit exists=false)', async () => {
  const fs = welt(); mitOriginal(fs);
  let writes = null;
  fs.haken.vorCommit = async (w) => { writes ??= structuredClone(w); };
  const erst = await post(fs, anfrage('buchen', [verkauf(), zeile({ ref: 'txn_TEST_0003', brutto: 500, art: 'verkauf' })], { bestaetigungen: { ...BEST_RC(114), einnahme_fehlt: true } }));
  assert.equal(erst.status, 200, JSON.stringify(erst.j));
  assert.equal(erst.j.ergebnis, 'gebucht');
  const settings = fs.lies(P.settings);
  const td = fs.lies(P.tagesdaten());
  assert.ok(writes && writes.length > 5);
  fs.haken.vorCommit = null;
  const res = await fs.fetchFn('https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents:commit', { method: 'POST', body: JSON.stringify({ writes }) });
  assert.notEqual(res.status, 200, 'die Wiederholung desselben Commits scheitert an den Vorbedingungen');
  assert.deepEqual(fs.lies(P.settings), settings);
  assert.deepEqual(fs.lies(P.tagesdaten()), td);
});

test('Einnahme-Sammelbeleg (fehlt im Webhook): nur mit einnahme_fehlt, Steuerfall UNBEKANNT, Tagesbewegung Einnahme; die Gebühr der Zeile bleibt eigener Beleg', async () => {
  const fs = welt();
  const z = verkauf();
  const ohne = await post(fs, anfrage('buchen', [z], { bestaetigungen: BEST_RC(114) }));
  assert.equal(ohne.status, 200);
  assert.equal(ohne.j.ergebnis, 'nichts_zu_buchen', 'ohne Bestätigung wartet die ganze Zeile');
  assert.equal(ohne.j.zeilen.offen, 1);
  assert.equal(alleDocs(fs, 'dokumente').filter((p) => p.includes('beleg_pb_')).length, 0);
  const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: { ...BEST_RC(114), einnahme_fehlt: true } }));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  const einn = r.j.belege.find((x) => x.bericht_art === 'einnahme');
  assert.equal(einn.summe_cent, 11900, 'brutto, nie netto');
  const d = fs.lies(P.beleg(einn.beleg_id));
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.typ, 'rechnung_ausgehend');
  assert.equal(d.ust_unklar, true);
  assert.equal(d.buchungstext, 'Stripe Einnahmen laut Bericht 14.10.2026, 1 Zahlungen');
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 119);
  assert.equal(fs.lies(P.tb(einn.beleg_id)).richtung, 'einnahme');
  assert.equal(r.j.hinweise.some((h) => h.code === 'EINNAHME_STEUERFALL_UNBEKANNT'), true, 'hinweise[] unverändert durchgereicht');
});

test('Tagesbewegung: eine vorhandene Tagesbeschreibung bleibt, sonst setzt der Import eine neutrale ohne Kundendaten', async () => {
  const fs = welt();
  fs.setze(P.tagesdaten(), { datum: TAG, beschreibung: 'Manuell eingetragen', einnahmen: 10 });
  await post(fs, anfrage('buchen', [verkauf({ artikel: 'ERFUNDEN_Kundenname' })], { bestaetigungen: { ...BEST_RC(114), einnahme_fehlt: true } }));
  assert.equal(fs.lies(P.tagesdaten()).beschreibung, 'Manuell eingetragen');
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 129);
  const fs2 = welt();
  await post(fs2, anfrage('buchen', [verkauf({ artikel: 'ERFUNDEN_Kundenname' })], { bestaetigungen: { ...BEST_RC(114), einnahme_fehlt: true } }));
  const t = fs2.lies(P.tagesdaten());
  assert.equal(t.beschreibung.includes('ERFUNDEN'), false);
  assert.match(t.beschreibung, /^Stripe/);
  assert.equal(JSON.stringify(fs2.lies(P.settings)).includes('ERFUNDEN'), false);
});

test('Wettlauf am Index: nach drei Wiederholungen 409 KONFLIKT, nichts geschrieben; ein einmaliger Konflikt wird wiederholt', async () => {
  const fs = welt(); mitOriginal(fs);
  const b = anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) });
  let n = 0;
  fs.haken.vorCommit = async (w, api) => { n++; api.setze(P.index('stripe'), { plattform: 'stripe', konto_ref: 'standard', tag: TAG, pakete: [], zeilen: {} }); };
  const r = await post(fs, b);
  assert.deepEqual([r.status, r.j.fehler[0].code], [409, 'KONFLIKT']);
  assert.equal(n, 4, 'ein Versuch und drei Wiederholungen');
  assert.equal(alleDocs(fs, 'plattformpakete').length + alleDocs(fs, 'plattformimporte').length, 0, 'nichts geschrieben: kein Paket, kein Protokoll');
  assert.equal(alleDocs(fs, 'dokumente').some((p) => p.includes('beleg_pb_')), false);
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], undefined);
  assert.equal(fs.lies(P.audit), null, 'kein Audit-Eintrag');
  fs.haken.vorCommit = null;
  // nur einmal gestört: zweiter Versuch gelingt
  const fs2 = welt(); mitOriginal(fs2);
  let k = 0;
  fs2.haken.vorCommit = async (w, api) => { if (k++ === 0) api.setze(P.index('stripe'), { plattform: 'stripe', konto_ref: 'standard', tag: TAG, pakete: [], zeilen: {} }); };
  const r2 = await post(fs2, b);
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.equal(r2.j.ergebnis, 'gebucht');
});

test('Festgeschriebener Zeitraum: 409 FESTGESCHRIEBEN nur für diesen Tag, mit Weg und Wegen; ein Tag im offenen Zeitraum wird gebucht', async () => {
  const fs = welt(); mitOriginal(fs, { bezahlt_am: '2026-09-10', createdAt: '2026-09-10T09:00:00.000Z' });
  fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
  const vorher = abbild(fs);
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }));
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.weg, r.j.wege], [409, 'FESTGESCHRIEBEN', 'entsperren', ['entsperren', 'ausnehmen']]);
  assert.equal(r.j.zeitraum, 'ust-2026-Q4');
  assert.equal(abbild(fs), vorher);
  // anderer Tag (Q3): gebucht
  const tag3 = '2026-09-14';
  const z3 = zeile({ ref: 'txn_TEST_0101', brutto: 11900, gebuehr: -114, tag: tag3, zeit: '2026-09-14T09:12:44Z', bezug_ref: 'pi_TEST_0001' });
  const r3 = await post(fs, anfrage('buchen', [z3], { tag: tag3, bestaetigungen: BEST_RC(114) }));
  assert.equal(r3.status, 200, JSON.stringify(r3.j));
  assert.equal(r3.j.ergebnis, 'gebucht');
  // Weg b: ausnehmen
  const ra = await post(fs, anfrage('buchen', [verkauf()], { tage_ausnehmen: [TAG], bestaetigungen: BEST_RC(114) }));
  assert.equal(ra.status, 200, JSON.stringify(ra.j));
  assert.equal(ra.j.ausgenommen, true);
  assert.deepEqual(fs.lies(P.protokoll(IMP)).tage_ausgenommen, [TAG]);
  assert.equal(fs.lies(P.protokoll(IMP)).status, 'gebucht', 'ausgenommene Tage zählen für den Status');
  assert.equal(alleDocs(fs, 'plattformpakete').filter((p) => p.includes('20261014')).length, 0, 'am festgeschriebenen Tag wird nichts geschrieben');
  // tage_ausnehmen für einen offenen Tag ist FORM
  const rf = await post(fs, anfrage('buchen', [z3], { tag: tag3, tage_ausnehmen: [tag3], bestaetigungen: BEST_RC(114) }));
  assert.deepEqual([rf.status, rf.j.fehler[0].code, rf.j.feld], [400, 'FORM', 'tage_ausnehmen']);
});

test('Kleinunternehmer: RC_13B_EU wartet ohne Banner-Bestätigung (KU_13B_HINWEIS_FEHLT), ohne bestätigten Voranmeldungszeitraum (KU_13B_GOLDENTEST_OFFEN, zeitraum_offen); mit beidem wird gebucht', async () => {
  const ohneHinweis = welt({ profil: PROFIL_KU, einstellungen: { ku_13b_hinweis_bestaetigt_am: null } });
  mitOriginal(ohneHinweis);
  const b = anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) });
  const r1 = await post(ohneHinweis, b);
  assert.deepEqual(r1.j.gebuehren_offen, [{ code: 'KU_13B_HINWEIS_FEHLT', summe_cent: 114 }]);
  assert.equal(r1.j.ergebnis, 'nichts_zu_buchen');
  assert.equal(alleDocs(ohneHinweis, 'dokumente').some((p) => p.includes('beleg_pb_')), false);
  const { voranmeldung_verlauf, ...profilOhneZeitraum } = PROFIL_KU;
  void voranmeldung_verlauf;
  const ohneZeitraum = welt({ profil: profilOhneZeitraum });
  mitOriginal(ohneZeitraum);
  const r2 = await post(ohneZeitraum, b);
  assert.deepEqual(r2.j.gebuehren_offen, [{ code: 'KU_13B_GOLDENTEST_OFFEN', summe_cent: 114, grund: 'zeitraum_offen' }]);
  const ok = welt({ profil: PROFIL_KU });
  mitOriginal(ok);
  const r3 = await post(ok, b);
  assert.equal(r3.j.ergebnis, 'gebucht', JSON.stringify(r3.j));
  const regel = welt(); mitOriginal(regel);
  assert.equal((await post(regel, b)).j.ergebnis, 'gebucht', 'Regelbesteuerte brauchen weder Banner noch Zeitraum');
  // STEUERFREI_LAUT_ANBIETER bleibt für Kleinunternehmer frei
  const frei = welt({ profil: PROFIL_KU, steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: { ku_13b_hinweis_bestaetigt_am: null } });
  mitOriginal(frei);
  const r4 = await post(frei, anfrage('buchen', [verkauf()], { bestaetigungen: { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 114 } } }));
  assert.equal(r4.j.ergebnis, 'gebucht', JSON.stringify(r4.j));
});

test('RC_13B_EU bei ausgeschalteter Kern-Option rc_eingang: nicht gebucht (RC_EINGANG_AUS), auch für Regelbesteuerte; abweichende Steuerart geht vor', async () => {
  const config = { ...CONFIG_AN, features: { ...CONFIG_AN.features, ausland: 'aus' } };
  const fs = welt({ config }); mitOriginal(fs);
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(r.j.gebuehren_offen, [{ code: 'RC_EINGANG_AUS', summe_cent: 114 }]);
  assert.equal(alleDocs(fs, 'dokumente').some((p) => p.includes('beleg_pb_')), false);
  const fs2 = welt({ steuerart: 'UNKLAR' }); mitOriginal(fs2);
  const r2 = await post(fs2, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }));
  assert.equal(r2.j.gebuehren_offen[0].code, 'GEBUEHR_STEUERART_ABWEICHT');
});

test('Steuerarten: DE_UST_AUSGEWIESEN brutto (11,90 gibt 10,00 netto und 1,90 Vorsteuer), STEUERFREI und UNKLAR als Brutto; alle bis zur Kern-Ausgabe', async () => {
  for (const [wert, fall, netto, ust] of [['DE_UST_AUSGEWIESEN', 'E_INLAND_VORSTEUER', 1000, 190], ['STEUERFREI_LAUT_ANBIETER', 'E_INLAND_OHNE_VORSTEUER', 1190, 0], ['UNKLAR', 'UNBEKANNT', 1190, 0]]) {
    const fs = welt({ steuerart: wert }); mitOriginal(fs);
    const z = verkauf({ gebuehr: -1190 });
    const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: { gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: 1190 } } }));
    assert.equal(r.j.ergebnis, 'gebucht', `${wert} ${JSON.stringify(r.j)}`);
    const d = fs.lies(P.beleg(r.j.belege[0].beleg_id));
    assert.deepEqual([d.steuer.steuerfall, d.steuer.summe.netto_cent, d.steuer.summe.ust_cent, d.steuer.summe.brutto_cent], [fall, netto, ust, 1190], wert);
    assert.equal(d.gebuehr_steuerart, wert);
  }
});

test('Gebühr: summe_cent der Bestätigung und summen_app werden nachgerechnet (409 SUMME_ABWEICHUNG, nichts geschrieben); Altbestand stripe_fee_<ref> deckt die Gebühr', async () => {
  const fs = welt(); mitOriginal(fs);
  const vorher = abbild(fs);
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(115) }));
  assert.deepEqual([r.status, r.j.fehler[0].code], [409, 'SUMME_ABWEICHUNG']);
  assert.equal(abbild(fs), vorher);
  fs.setze(P.beleg('stripe_fee_txn_TEST_0001'), { typ: 'rechnung_eingehend', quelle: 'stripe_gebuehr', betrag: 1.14 });
  const r2 = await post(fs, anfrage('vorschau', [verkauf()]));
  assert.equal(r2.j.belege_geplant.length, 0, 'Gebühr durch den Altbestand gedeckt');
  assert.equal(r2.j.gebuehr_erwartet.summe_cent, 0);
});

test('Archivwahl: kontolux braucht archiv_sha256 und archiv_pfad (ARCHIV_FEHLT), modus muss gleich der Einstellung sein, die ZIP wird mit einem Metadaten-GET auf Größe geprüft; selbst schreibt den Bestätigungszeitpunkt', async () => {
  const b = (o = {}) => anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114), ...o });
  const code = async (fs, body, o) => { const r = await post(fs, body, o); return [r.status, r.j.fehler?.[0]?.code, r.j.grund]; };
  const fs = welt(); mitOriginal(fs);
  const ohnePfad = b({ original: { modus: 'kontolux', original_sha256: DATEI } });
  assert.deepEqual(await code(fs, ohnePfad), [409, 'ARCHIV_FEHLT', undefined]);
  assert.deepEqual(await code(fs, b({ original: { modus: 'selbst', original_sha256: DATEI } })), [409, 'ARCHIV_FEHLT', 'modus_abweichend']);
  assert.deepEqual(await code(fs, b(), { deps: { storageMeta: async () => null } }), [409, 'ARCHIV_FEHLT', 'nicht_gefunden']);
  assert.deepEqual(await code(fs, b(), { deps: { archivGroesse: 5, storageMeta: async () => ({ groesse: 5 }) } }), [409, 'ARCHIV_FEHLT', 'groesse_abweichend']);
  const fremd = b({ original: { modus: 'kontolux', original_sha256: DATEI, archiv_sha256: DATEI, archiv_pfad: `users/FREMD0000001/plattformberichte/${IMP}.zip`, archiv_groesse: 9120 } });
  assert.equal((await code(fs, fremd))[1], 'ARCHIV_FEHLT', 'fremde UID im Pfad');
  const falscheId = b({ original: { modus: 'kontolux', original_sha256: DATEI, archiv_sha256: DATEI, archiv_pfad: `users/${UID}/plattformberichte/${'a'.repeat(32)}.zip`, archiv_groesse: 9120 } });
  assert.equal((await code(fs, falscheId))[1], 'ARCHIV_FEHLT', 'import_id im Pfad');
  assert.equal(fs.log.commits, 0);
  // keine Wahl gespeichert
  const fs2 = welt({ archiv: null }); mitOriginal(fs2);
  assert.deepEqual(await code(fs2, b()), [409, 'ARCHIV_FEHLT', 'keine_wahl']);
  // selbst
  const fs3 = welt({ archiv: 'selbst' }); mitOriginal(fs3);
  const r = await post(fs3, b({ original: { modus: 'selbst', original_sha256: DATEI } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const p = fs3.lies(P.protokoll(IMP));
  assert.deepEqual([p.original_archiv, p.original_archiv_bestaetigt_am], ['selbst', JETZT]);
  assert.equal(p.archiv_pfad, undefined);
});

test('Auszahlung: der erste gespeicherte betrag_cent gilt, eine Abweichung in einem späteren Aufruf ist SUMME_ABWEICHUNG (feld auszahlungen); differenz_cent = betrag - Summe', async () => {
  const fs = welt(); mitOriginal(fs);
  fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ betrag: 5, betrag_netto: 5, plattform_ref: 'stripe:pi_TEST_0002', bezahlt_am: '2026-10-15' }));
  const a1 = [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 12000, waehrung: 'EUR' }];
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114), auszahlungen: a1 }));
  assert.deepEqual(r.j.auszahlungen, [{ auszahlung_ref: 'po_TEST_0001', status: 'differenz', differenz_cent: 214 }]);
  const z2 = zeile({ ref: 'txn_TEST_0201', brutto: 500, gebuehr: -20, auszahlung_ref: 'po_TEST_0001', tag: '2026-10-15', zeit: '2026-10-15T09:00:00Z', bezug_ref: 'pi_TEST_0002' });
  const r2 = await post(fs, anfrage('buchen', [z2], { tag: '2026-10-15', tage_erwartet: [TAG, '2026-10-15'], bestaetigungen: BEST_RC(20), auszahlungen: [{ ...a1[0], betrag_cent: 12001 }] }));
  assert.deepEqual([r2.status, r2.j.fehler[0].code, r2.j.feld], [409, 'SUMME_ABWEICHUNG', 'auszahlungen']);
  const r3 = await post(fs, anfrage('buchen', [z2], { tag: '2026-10-15', tage_erwartet: [TAG, '2026-10-15'], bestaetigungen: BEST_RC(20), auszahlungen: a1 }));
  assert.equal(r3.status, 200, JSON.stringify(r3.j));
  assert.equal(fs.lies(P.auszahlung('stripe', 'po_TEST_0001')).summe_netto_bericht_cent, 11786 + 480);
});

test('Protokoll: status teilweise, solange tage_erwartet nicht abgedeckt ist; gebucht, wenn alle Tage gebucht oder ausgenommen sind', async () => {
  const fs = welt(); mitOriginal(fs);
  fs.setze(P.beleg('beleg_webhook_TEST_0002'), ORIG({ betrag: 5, betrag_netto: 5, plattform_ref: 'stripe:pi_TEST_0002', bezahlt_am: '2026-10-15' }));
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114), tage_erwartet: [TAG, '2026-10-15'] }));
  assert.deepEqual(r.j.protokoll, { status: 'teilweise', tage_gebucht: 1, tage_erwartet: 2 });
  const z2 = zeile({ ref: 'txn_TEST_0301', brutto: 500, gebuehr: -20, tag: '2026-10-15', zeit: '2026-10-15T09:00:00Z', bezug_ref: 'pi_TEST_0002' });
  const r2 = await post(fs, anfrage('buchen', [z2], { tag: '2026-10-15', tage_erwartet: [TAG, '2026-10-15'], bestaetigungen: BEST_RC(20) }));
  assert.deepEqual(r2.j.protokoll, { status: 'gebucht', tage_gebucht: 2, tage_erwartet: 2 });
});

test('Erstattung: Original über originalFinden (Quelle des Webhooks) und korrekturBauen, Korrekturbeleg mit Bezug; ohne Original zweiter Planlauf: KORREKTUR_NICHT_GEFUNDEN, kein Beleg', async () => {
  const z = [verkauf(), erstattung()];
  const best = { ...BEST_RC(114), erstattung_tag: true };
  const fs = welt(); mitOriginal(fs);
  const r = await post(fs, anfrage('buchen', z, { bestaetigungen: best }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const k = r.j.belege.find((x) => x.bericht_art === 'korrektur');
  assert.equal(k.summe_cent, 2000);
  const d = fs.lies(P.beleg(k.beleg_id));
  assert.deepEqual([d.typ, d.erstattung, d.korrektur_art, d.ursprung_id, d.plattform_ref, d.erstattung_status, d.quelle, d.schema_version, d.datum], ['rechnung_eingehend', true, 'erstattung', 'beleg_webhook_TEST_0001', 'stripe:re_TEST_0001', 'zugeordnet', 'plattformbericht_stripe', 2, TAG]);
  assert.equal(d.steuer.beleg_art, 'gutschrift_erteilt');
  assert.equal(d.steuer.rueckzahlung.betrag_cent, 2000);
  assert.equal(d.steuer.rueckzahlung.datum, TAG);
  assert.equal(d.bericht.z, z[1].z);
  assert.deepEqual([d.gesperrt, d.gesperrt_durch], [true, ['plattformbericht']]);
  assert.equal(await belegSigPruefen(ENV, UID, { id: k.beleg_id, daten: d }), true);
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], 20 + 1.14, 'Erstattung 20,00 und Gebühr 1,14 als Ausgaben');
  // Original fehlt: der Plan allein würde den Korrekturbeleg buchen, der zweite Planlauf nicht
  const fs2 = welt();
  fs2.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ plattform_ref: 'stripe:pi_ANDERS' })); // deckt den Verkauf nicht, ist auch kein Original
  const r2 = await post(fs2, anfrage('buchen', [erstattung()], { bestaetigungen: { erstattung_tag: true } }));
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.equal(r2.j.belege.length, 0, 'kein Korrekturbeleg ohne Original');
  assert.equal(r2.j.zeilen.pruefen, 1);
  const idx = fs2.lies(P.index('stripe'));
  assert.equal(Object.values(idx.zeilen)[0], '0:p');
  const paketZeile = JSON.parse(fs2.lies(alleDocs(fs2, 'plattformpakete')[0]).zeilen.trim());
  assert.equal(paketZeile.pruefen, 'KORREKTUR_NICHT_GEFUNDEN');
  assert.equal(alleDocs(fs2, 'dokumente').some((p) => p.includes('beleg_pb_')), false);
});

test('Erstattung: originalFinden bekommt die Webhook-Quelle (stripe_webhook), ein Bericht-Beleg derselben Plattform gilt nicht als Original (Q2, istOriginalKandidat)', async () => {
  const fs = welt();
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG({ quelle: 'plattformbericht_stripe' }));
  const r = await post(fs, anfrage('buchen', [erstattung()], { bestaetigungen: { erstattung_tag: true } }));
  assert.equal(r.j.belege.length, 0);
  assert.equal(JSON.parse(fs.lies(alleDocs(fs, 'plattformpakete')[0]).zeilen.trim()).pruefen, 'KORREKTUR_NICHT_GEFUNDEN');
});

test('Rückbuchung ohne Antwort bleibt offen (Index o), der Gebührenteil wird gebucht, der Beleg fehlt; offene_rueckbuchungen in der Antwort, Protokoll teilweise', async () => {
  const fs = welt(); mitOriginal(fs);
  const rb = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z' });
  const r = await post(fs, anfrage('buchen', [rb], { bestaetigungen: BEST_RC(1500) }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.offene_rueckbuchungen, [rb.z]);
  assert.equal(r.j.protokoll.status, 'teilweise');
  assert.equal(Object.values(fs.lies(P.index('stripe')).zeilen)[0], '0:o');
  assert.equal(r.j.belege.filter((x) => x.bericht_art === 'korrektur').length, 0);
  assert.equal(r.j.belege.filter((x) => x.bericht_art === 'gebuehr')[0].summe_cent, 1500);
});

test('Gebühr bei Zeilen unter Prüfen: Hinweis GEBUEHR_BEI_PRUEFEN in der Antwort, keine Teilbuchung; JPY wird WAEHRUNG_STELLEN (setzt der Endpunkt vor dem Plan)', async () => {
  const fs = welt(); mitOriginal(fs);
  const jpy = verkauf({ ref: 'txn_TEST_0005', waehrung: 'JPY', brutto: 5000, gebuehr: -150 });
  const r = await post(fs, anfrage('vorschau', [jpy]));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pruefen.map((p) => p.code), ['WAEHRUNG_STELLEN']);
  assert.equal(r.j.belege_geplant.length, 0);
  const ver = verkauf({ ref: 'txn_TEST_0006', bezug_ref: 'pi_TEST_9999' });
  const fs2 = welt(); fs2.setze(P.beleg('x1'), ORIG({ plattform_ref: 'stripe:pi_TEST_9999', betrag: 99 })); // gleicher Verkauf mit anderem Betrag: BETRAG_WEICHT_AB
  const r2 = await post(fs2, anfrage('vorschau', [ver]));
  assert.equal(r2.j.deckung.betrag_weicht_ab, 1);
  assert.deepEqual(r2.j.hinweise.find((h) => h.code === 'GEBUEHR_BEI_PRUEFEN'), { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: 'BETRAG_WEICHT_AB', waehrung: 'EUR', anzahl: 1, summe_cent: 114 });
});

test('Teilaufrufe: paket_id mit teil und fortlaufender Nummer; erneute Planung derselben import_id setzt die Nummer fort (kein Doppelschlüssel)', async () => {
  const fs = welt(); mitOriginal(fs);
  const a = verkauf(); const c = verkauf({ ref: 'txn_TEST_0007' });
  const r1 = await post(fs, anfrage('buchen', [a], { extra: { teil: 1, teile: 2 }, bestaetigungen: BEST_RC(114) }));
  const r2 = await post(fs, anfrage('buchen', [c], { extra: { teil: 2, teile: 2 }, bestaetigungen: BEST_RC(114) }));
  assert.equal(r1.status, 200, JSON.stringify(r1.j));
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.deepEqual([r1.j.pakete[0].endsWith('_1_1'), r2.j.pakete[0].endsWith('_2_2')], [true, true]);
  assert.deepEqual(fs.lies(P.index('stripe')).pakete.map((p) => p.id), [r1.j.pakete[0], r2.j.pakete[0]]);
  assert.deepEqual(Object.values(fs.lies(P.index('stripe')).zeilen).sort(), ['0:g', '1:g']);
});

test('Tagesindex über Fortsetzungsdokumente: eine Zeile im Dokument _2 gilt als gebucht, neue Einträge kommen ins letzte Dokument mit Platz, ab 8.000 Einträgen entsteht _2', async () => {
  const fs = welt(); mitOriginal(fs);
  const a = verkauf(); const neu = verkauf({ ref: 'txn_TEST_0008' });
  const viele = {}; for (let i = 0; i < 8000; i++) viele[i.toString(16).padStart(16, '0')] = '0:g';
  fs.setze(P.index('stripe'), { plattform: 'stripe', konto_ref: 'standard', tag: TAG, pakete: [{ id: 'pp_alt', herkunft: 'bericht', quelle_ref: 'x' }], zeilen: viele });
  fs.setze(P.index('stripe', TAG, 2), { plattform: 'stripe', konto_ref: 'standard', tag: TAG, zeilen: { [a.z.slice(0, 16)]: '0:g' } });
  const r = await post(fs, anfrage('buchen', [a, neu], { bestaetigungen: BEST_RC(114) }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.zeilen.schon_gebucht, 1, 'a steht im Fortsetzungsdokument');
  assert.equal(r.j.zeilen.neu, 1);
  assert.equal(Object.keys(fs.lies(P.index('stripe')).zeilen).length, 8000, 'das volle erste Dokument bleibt unverändert');
  assert.equal(fs.lies(P.index('stripe', TAG, 2)).zeilen[neu.z.slice(0, 16)], '1:g', 'p setzt die Paketzahl fort');
  assert.equal(fs.lies(P.index('stripe')).pakete.length, 2);
});

test('Zähler und Abstand: der Zähler ist nur Messung; mindestens 1 Sekunde Abstand zu einem Commit auf profil/settings (deps.warte)', async () => {
  const fs = welt(); mitOriginal(fs);
  const ut = fs.docs.get(P.settings).updateTime;
  const gewartet = [];
  const jetzt = () => new Date(Date.parse(ut) + 300).toISOString();
  await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }), { deps: { jetzt, warte: async (ms) => { gewartet.push(ms); } } });
  assert.equal(gewartet.length, 1);
  assert.ok(gewartet[0] >= 650 && gewartet[0] <= 750, `Wartezeit ${gewartet[0]}`);
  const g2 = [];
  const fs2 = welt(); mitOriginal(fs2);
  await post(fs2, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }), { deps: { warte: async (ms) => { g2.push(ms); } } });
  assert.deepEqual(g2, [], 'lange her: kein Warten');
});

test('Logs und Audit ohne Beträge und Kundendaten (Konsole, Audit-Eintrag, Fehlerfall)', async () => {
  const fs = welt(); mitOriginal(fs);
  const z = verkauf({ brutto: 7777700 / 100, gebuehr: -1234 , artikel: 'ERFUNDEN_Kundenname Maria', zusatz: { statement_descriptor: 'ERFUNDEN_Beschreibung' } });
  const { zeilen } = await mitKonsole(async () => {
    await post(fs, anfrage('vorschau', [z]));
    await post(fs, anfrage('buchen', [z], { bestaetigungen: BEST_RC(1234) }));
    await post(fs, { ...anfrage('buchen', [z], { bestaetigungen: BEST_RC(1235) }) }); // SUMME_ABWEICHUNG
  });
  const text = zeilen.join('\n');
  for (const s of ['7777700', '77777', '1234', 'ERFUNDEN', 'Maria', 'TESTTOKEN']) assert.equal(text.includes(s), false, `Konsole enthält ${s}`);
  const audit = JSON.stringify(alleDocs(fs, 'audit_v2').map((p) => fs.lies(p)));
  for (const s of ['7777700', '77777', '1234', 'ERFUNDEN', 'Maria']) assert.equal(audit.includes(s), false, `Audit enthält ${s}`);
});

test('Größe der Anfrage: über 1.500.000 Zeichen ist BODY_ZU_GROSS (400), vor jeder Lesung', async () => {
  const fs = welt();
  const b = { ...anfrage('vorschau', [verkauf()]), token: 'x'.repeat(1_600_000) };
  fs.log.anfragen = 0;
  const r = await post(fs, b);
  assert.deepEqual([r.status, r.j.fehler[0].code], [400, 'BODY_ZU_GROSS']);
  assert.equal(fs.log.anfragen, 0);
});

test('Router: /plattformbericht ist geschützt, hat ein Ratenlimit, verlangt außer für einstellungen eine bestätigte E-Mail; Quelltext von worker.js', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /protectedPaths\.push\(PLATTFORMBERICHT_PFAD\)/);
  assert.match(w, /\[PLATTFORMBERICHT_PFAD\]:\s*\{ limit: \d+, windowMs: 10 \* 60 \* 1000 \}/);
  assert.match(w, /if \(url\.pathname === PLATTFORMBERICHT_PFAD\) return regelPlattformbericht\(/);
  assert.match(w, /emailBestaetigt: verifiedEmailVerified/);
  assert.match(w, /storageMeta:/);
  assert.match(w, /url\.pathname === PLATTFORMBERICHT_PFAD && body\.aktion === 'einstellungen'/, 'einstellungen (Widerruf) braucht keine bestätigte E-Mail im Router; die Einwilligung prüft der Endpunkt');
});

test('PayPal buchen: Gebühr STEUERFREI_LAUT_ANBIETER, Beleg mit Namen PayPal und Quelle plattformbericht_paypal, Deckung über paypal:<Capture>, Anbieterland LU nur bei RC_13B_EU', async () => {
  const fs = welt({ plattform: 'paypal', steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  fs.setze(P.beleg('beleg_webhook_PP_0001'), { typ: 'rechnung_ausgehend', betrag: 50, betrag_netto: 50, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'paypal_webhook', absender: 'Kunde', createdAt: '2026-10-14T09:00:00.000Z', plattform_ref: 'paypal:CAP_TEST_0001' });
  const z = zeile({ ref: 'PAYPAL_TEST_0001', brutto: 5000, gebuehr: -150, bezug_ref: 'CAP_TEST_0001', saldo_wirkung: 'credit', art_roh: 't0006' }, 'paypal');
  const best = { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 150 } };
  const r = await post(fs, anfrage('buchen', [z], { plattform: 'paypal', bestaetigungen: best }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht');
  const d = fs.lies(P.beleg(r.j.belege[0].beleg_id));
  assert.deepEqual([d.quelle, d.name, d.absender, d.gebuehr_steuerart, d.steuer.steuerfall, d.steuer.gegenpartei, d.steuer.summe.brutto_cent, d.buchungstext], ['plattformbericht_paypal', 'PayPal', 'PayPal', 'STEUERFREI_LAUT_ANBIETER', 'E_INLAND_OHNE_VORSTEUER', null, 150, 'PayPal Gebühren 14.10.2026, 1 Zahlungen']);
  assert.equal(r.j.pakete[0].startsWith('pp_paypal_20261014_'), true);
  assert.equal(fs.lies(P.index('paypal')).pakete.length, 1);
  // RC_13B_EU bei PayPal: Anbieterland LU
  const fs2 = welt({ plattform: 'paypal', steuerart: 'RC_13B_EU' });
  fs2.setze(P.beleg('beleg_webhook_PP_0001'), fs.lies(P.beleg('beleg_webhook_PP_0001')));
  const r2 = await post(fs2, anfrage('buchen', [z], { plattform: 'paypal', bestaetigungen: { gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: '2026-11-1', gebuehr_summe_cent: 150 } } }));
  assert.equal(fs2.lies(P.beleg(r2.j.belege[0].beleg_id)).steuer.gegenpartei.land, 'LU');
});

test('Unteranfragen (Budget U, Vertrag 11): die tatsächlichen Anfragen eines Aufrufs bleiben unter der Formel U(Z, G, K) und weit unter 400, auch mit vielen Zeilen', async () => {
  const fs = welt();
  const zeilenListe = [];
  for (let i = 0; i < 300; i++) zeilenListe.push(zeile({ ref: `txn_TEST_B${String(i).padStart(4, '0')}`, brutto: 1000 + i, gebuehr: -30, bezug_ref: `pi_TEST_B${i}` }));
  fs.log.anfragen = 0;
  const v = await post(fs, anfrage('vorschau', zeilenListe));
  assert.equal(v.status, 200, JSON.stringify(v.j).slice(0, 300));
  const Z = 300; const G = 300; const K = 0;
  const u = 8 + 2 * Math.ceil(Z / 30) + Math.ceil(G / 50) + 10 + 3 * K;
  assert.ok(fs.log.anfragen <= u, `Anfragen ${fs.log.anfragen} gegen U ${u}`);
  assert.ok(fs.log.anfragen < 400);
  assert.ok(JSON.stringify(v.j).length < 100 * 1024, 'Antwort höchstens 100 KB, beispiele höchstens 20 je Code');
});

test('Deckung Weg 3 (Altbestand ohne plattform_ref): gleicher Betrag am selben Tag oder pi_ im Buchungstext ist nur "möglicherweise gedeckt" (Prüfen, nie gebucht); eigene Bericht-Belege und gelöschte zählen nicht', async () => {
  const z = verkauf({ gebuehr: -114 });
  for (const alt of [{ typ: 'rechnung_ausgehend', betrag: 119, bezahlt_am: TAG, quelle: 'manuell' }, { typ: 'rechnung_ausgehend', betrag: 7, bezahlt_am: TAG, buchungstext: 'Zahlung pi_TEST_0001 Kurs' }]) {
    const fs = welt(); fs.setze(P.beleg('altbeleg1'), alt);
    const r = await post(fs, anfrage('vorschau', [z]));
    assert.equal(r.j.deckung.moeglicherweise_gedeckt, 1, JSON.stringify(alt));
    assert.equal(r.j.deckung.fehlt_im_webhook, 0);
    assert.deepEqual(r.j.pruefen.map((p) => p.code), ['MOEGLICHERWEISE_GEDECKT']);
  }
  for (const alt of [{ typ: 'rechnung_ausgehend', betrag: 119, bezahlt_am: TAG, quelle: 'plattformbericht_stripe' }, { typ: 'rechnung_ausgehend', betrag: 119, bezahlt_am: TAG, deleted: true }, { typ: 'rechnung_ausgehend', betrag: 12, bezahlt_am: '2026-10-15' }]) {
    const fs = welt(); fs.setze(P.beleg('altbeleg2'), alt);
    const r = await post(fs, anfrage('vorschau', [z]));
    assert.equal(r.j.deckung.fehlt_im_webhook, 1, JSON.stringify(alt));
  }
});

test('Deckung Weg 2: ein Eintrag im Tagesindex, dessen Paket herkunft webhook trägt, deckt die Zeile (gedeckt); der Index wird dabei nicht verändert, nur ergänzt', async () => {
  const fs = welt();
  const z = verkauf({ gebuehr: -114 });
  fs.setze(P.index('stripe'), { plattform: 'stripe', konto_ref: 'standard', tag: TAG, pakete: [{ id: 'pp_stripe_20261014_w_1_1', herkunft: 'webhook', quelle_ref: 'lauf1' }], zeilen: { [z.z.slice(0, 16)]: '0:p' } });
  const r = await post(fs, anfrage('vorschau', [z]));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.deckung.gedeckt, 1);
  assert.equal(r.j.deckung.fehlt_im_webhook, 0);
});

test('Commit-Vorbedingungen: Pakete, Belege und Tagesbuchungen werden nur mit exists=false angelegt, Index, Protokoll und Auszahlung mit updateTime oder exists=false; Zähler und Inkremente ohne Vorbedingung', async () => {
  const fs = welt(); mitOriginal(fs);
  let writes = null;
  fs.haken.vorCommit = async (w) => { writes ??= structuredClone(w); };
  const r = await post(fs, anfrage('buchen', [verkauf({ gebuehr: -114 })], { bestaetigungen: BEST_RC(114), auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 11786, waehrung: 'EUR' }] }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const pfad = (w) => String((w.update && w.update.name) || w.delete).split('/documents/')[1];
  const von = (teil) => writes.filter((w) => pfad(w).includes(`/${teil}/`));
  for (const teil of ['plattformpakete', 'dokumente', 'tagesbuchungen']) { assert.ok(von(teil).length >= 1, teil); for (const w of von(teil)) assert.deepEqual(w.currentDocument, { exists: false }, teil); }
  for (const teil of ['plattformtage', 'plattformimporte', 'plattformauszahlungen']) { assert.ok(von(teil).length >= 1, teil); for (const w of von(teil)) assert.ok(w.currentDocument && (w.currentDocument.exists === false || typeof w.currentDocument.updateTime === 'string'), teil); }
  const kopf = writes.find((w) => pfad(w).endsWith('audit_v2/_kopf')); assert.ok(kopf.currentDocument, 'Audit-Kopf mit Vorbedingung (serialisiert gleichzeitige Commits)');
  assert.ok(writes.length <= 100 && writes.length <= 60, `Schreibvorgänge geplant höchstens 60, war ${writes.length}`);
});

test('Wartende Zeilen: ein Tag mit einer gebuchten und einer wartenden Zeile ist teilweise, der Tag zählt noch nicht als gebucht, das Protokoll bleibt teilweise', async () => {
  const fs = welt(); mitOriginal(fs);
  const wartet = zeile({ ref: 'txn_TEST_0900', brutto: 700, gebuehr: 0, bezug_ref: 'pi_TEST_0900' }); // nicht gedeckt, ohne einnahme_fehlt
  const r = await post(fs, anfrage('buchen', [verkauf({ gebuehr: -114 }), wartet], { bestaetigungen: BEST_RC(114) }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ergebnis, r.j.zeilen.neu, r.j.zeilen.offen, r.j.protokoll.status, r.j.protokoll.tage_gebucht], ['teilweise', 1, 1, 'teilweise', 0]);
  assert.equal(Object.keys(fs.lies(P.index('stripe')).zeilen).length, 1, 'die wartende Zeile steht nicht im Index');
  // mit der Bestätigung später: der Tag wird fertig
  const r2 = await post(fs, anfrage('buchen', [verkauf({ gebuehr: -114 }), wartet], { bestaetigungen: { ...BEST_RC(0), einnahme_fehlt: true } }));
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.deepEqual([r2.j.ergebnis, r2.j.protokoll.status, r2.j.protokoll.tage_gebucht], ['gebucht', 'gebucht', 1]);
});

test('spalten: ein späterer Aufruf desselben import_id mit abweichender Zählung ist FORM (feld spalten), gleiche Werte in anderer Schlüsselreihenfolge sind gleich', async () => {
  const fs = welt(); mitOriginal(fs);
  const b1 = anfrage('buchen', [verkauf({ gebuehr: -114 })], { bestaetigungen: BEST_RC(114), tage_erwartet: [TAG, '2026-10-15'] });
  assert.equal((await post(fs, b1)).status, 200);
  const z2 = zeile({ ref: 'txn_TEST_0950', brutto: 11900, gebuehr: -114, tag: '2026-10-15', zeit: '2026-10-15T09:00:00Z', bezug_ref: 'pi_TEST_0001' });
  const sp = b1.spalten; const umgestellt = { kopf_sha256: sp.kopf_sha256, zusatz_verworfen: sp.zusatz_verworfen, ignoriert: sp.ignoriert, zusatz: sp.zusatz, rollen: sp.rollen, gesamt: sp.gesamt };
  const ok = await post(fs, { ...anfrage('buchen', [z2], { tag: '2026-10-15', bestaetigungen: BEST_RC(114), tage_erwartet: [TAG, '2026-10-15'] }), spalten: umgestellt });
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  const z3 = zeile({ ref: 'txn_TEST_0951', brutto: 11900, gebuehr: -114, tag: '2026-10-15', zeit: '2026-10-15T10:00:00Z', bezug_ref: 'pi_TEST_0001' });
  const abw = await post(fs, { ...anfrage('buchen', [z3], { tag: '2026-10-15', bestaetigungen: BEST_RC(114), tage_erwartet: [TAG, '2026-10-15'] }), spalten: { ...sp, ignoriert: sp.ignoriert + 1, gesamt: sp.gesamt + 1 } });
  assert.deepEqual([abw.status, abw.j.fehler[0].code, abw.j.feld], [400, 'FORM', 'spalten']);
});
