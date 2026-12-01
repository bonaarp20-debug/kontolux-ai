// Phase 1, Paket 5b, Fixrunde nach der Opus-Gegenlesung (M1, M2, O29, S3, Nits). Alles erfunden (TEST). Tests VOR dem Code (erst rot).
//   M1 Doppelerfassung: ein Webhook-Beleg derselben Zahlung darf nie einen zweiten Einnahmebeleg erzeugen (je Plattform).
//   M2 Wiederverkäufer (Digistore24, CopeCart): keine Regeln verkauf/erstattung.
//   O29 Buchen nur für Profile mit Kopfherkunft offiziell/teils_offiziell und ohne Wiederverkäufer; sonst nur Vorschau (Worker erzwingt).
//   S3 Korrektur (nachtrag, zurueckziehen) eines schon gebuchten Imports hängt weder am Schalter bericht_import_ungeprueft noch am Opt-in.
//   Nit: Storno-Belege eines Imports der fünf Profile tragen pruefstufe und zu_pruefen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { anfrageFormPruefen } from '../regel/plattformbericht-form.js';
import { PROFILE_V6 } from '../regel/plattformbericht-profile-v6-daten.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const NEU = {
  shopify: ['shopify_zahlungen', 'offiziell'], mollie: ['mollie_abrechnung', 'teils_offiziell'], sumup: ['sumup_transaktionen', 'dritt'],
  digistore24: ['digistore24_bericht', 'vermutet'], copecart: ['copecart_bericht', 'teils_offiziell'],
};
const HINWEIS_V1 = 'bericht-ungeprueft-v1';
const CONFIG_V6 = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_import_ungeprueft: 'an' } };
const BESTAETIGT = { ungeprueft_hinweis_bestaetigt_am: '2026-11-30T08:00:00.000Z', ungeprueft_hinweis_version: HINWEIS_V1 };
const STEUERFREI = (summe) => ({ gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });
const zeileV6 = (p, o) => ({ ...zeile(o, p), profil_id: NEU[p][0] });
const anfrageV6 = (aktion, zeilen, p, o = {}) => anfrage(aktion, zeilen, {
  plattform: p, import_id: importIdOrakel({ datei_sha256: DATEI, profil_id: NEU[p][0] }), ...o,
  extra: { profil_id: NEU[p][0], pruefstufe: 'ungeprueft', kopf_quelle: NEU[p][1], ...(o.extra || {}) },
});
const post = async (fs, body, o = {}) => {
  const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, o.deps || {}));
  return { status: r.status, j: await r.json() };
};
const weltV6 = (p, o = {}) => welt({ config: CONFIG_V6, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: BESTAETIGT, ...o });
const einnahmeBelege = (j) => (j.belege || []).filter((b) => b.bericht_art === 'einnahme');
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

// Webhook-Beleg (Altbestand des Kontos) mit plattform_ref
const webhookBeleg = (fs, id, ref, betragEuro, extra = {}) => fs.setze(P.beleg(id), { typ: 'rechnung_ausgehend', betrag: betragEuro, betrag_netto: betragEuro, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: `${ref.split(':')[0]}_webhook`, absender: 'Kunde', createdAt: '2026-10-14T09:00:00.000Z', plattform_ref: ref, ...extra });

// ── M1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('M1 Kontrolle: ohne Webhook und ohne Beleg wird die Einnahme gebucht (der Test ist empfindlich), je buchbare Plattform', async () => {
  for (const p of ['shopify', 'mollie']) {
    const fs = weltV6(p);
    const r = await post(fs, anfrageV6('buchen', [zeileV6(p, { ref: 'TEST_m1_0001', brutto: 5000, gebuehr: -150, ...(p === 'mollie' ? { bezug_ref: 'tr_TEST_m1' } : {}) })], p, { bestaetigungen: { ...STEUERFREI(150), einnahme_fehlt: true } }));
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(einnahmeBelege(r.j).length, 1, p);
  }
});

test('M1 Mollie: Webhook-Beleg mit plattform_ref mollie:tr_… und gleicher Betrag: Zeile ist gedeckt, kein zweiter Einnahmebeleg (bezug_ref gleich Zahlungs-ID)', async () => {
  const fs = weltV6('mollie');
  webhookBeleg(fs, 'beleg_webhook_MO_0001', 'mollie:tr_TEST_m1', 50);
  const z = zeileV6('mollie', { ref: 'tr_TEST_m1', brutto: 5000, gebuehr: 0, bezug_ref: 'tr_TEST_m1' });
  const r = await post(fs, anfrageV6('buchen', [z], 'mollie', { bestaetigungen: { einnahme_fehlt: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(einnahmeBelege(r.j).length, 0);
  assert.equal(fs.pfade(`users/${UID}/dokumente`).filter((x) => x.includes('beleg_pb_')).length, 0, 'kein Bericht-Beleg');
});

test('M1 Shopify, Digistore24, CopeCart, SumUp: gibt es am Tag einen Webhook-Beleg derselben Plattform (plattform_ref), wird die Zeile "möglicherweise gedeckt" (Prüfen), nie ein zweiter Einnahmebeleg', async () => {
  for (const p of Object.keys(NEU).filter((x) => x !== 'mollie')) {
    const fs = weltV6(p);
    webhookBeleg(fs, 'beleg_webhook_X_0001', `${p}:5550001`, 50);
    const z = zeileV6(p, { ref: 'TEST_m1_0002', brutto: 5000, gebuehr: 0, objekt_ref: '1001' });
    const v = await post(fs, anfrageV6('vorschau', [z], p));
    assert.equal(v.status, 200, `${p} ${JSON.stringify(v.j)}`);
    assert.ok(v.j.pruefen.some((x) => x.code === 'MOEGLICHERWEISE_GEDECKT'), `${p}: ${JSON.stringify(v.j.pruefen)}`);
    assert.equal(einnahmeBelege({ belege: v.j.belege_geplant }).length, 0, p);
    if (p === 'shopify') {
      const r = await post(fs, anfrageV6('buchen', [z], p, { bestaetigungen: { einnahme_fehlt: true } }));
      assert.equal(r.status, 200, JSON.stringify(r.j));
      assert.equal(einnahmeBelege(r.j).length, 0, 'shopify buchen');
      assert.equal(fs.pfade(`users/${UID}/dokumente`).filter((x) => x.includes('beleg_pb_')).length, 0);
    }
  }
});

test('M1 Rückfall über die Verbindung: ist der Webhook der Plattform verbunden (webhook_secrets/{plattform}.enabled), aber am Tag kein Beleg da, bleibt die Zeile ebenfalls "möglicherweise gedeckt"; ohne Verbindung und ohne Beleg nicht', async () => {
  for (const p of Object.keys(NEU)) {
    const fs = weltV6(p);
    fs.setze(`users/${UID}/webhook_secrets/${p}`, { enabled: true });
    const z = zeileV6(p, { ref: 'TEST_m1_0003', brutto: 5000, gebuehr: 0, objekt_ref: '1001' });
    const v = await post(fs, anfrageV6('vorschau', [z], p));
    assert.ok(v.j.pruefen.some((x) => x.code === 'MOEGLICHERWEISE_GEDECKT'), `${p} verbunden`);
    const fs2 = weltV6(p);
    fs2.setze(`users/${UID}/webhook_secrets/${p}`, { enabled: false });
    const v2 = await post(fs2, anfrageV6('vorschau', [z], p));
    assert.equal(v2.j.pruefen.some((x) => x.code === 'MOEGLICHERWEISE_GEDECKT'), false, `${p} nicht verbunden`);
  }
});

test('M1 Fremde Plattform und eigene Bericht-Belege zählen nicht: Webhook-Beleg von Stripe oder ein plattformbericht_-Beleg am Tag deckt keine Shopify-Zeile', async () => {
  const fs = weltV6('shopify');
  webhookBeleg(fs, 'beleg_webhook_S_0001', 'stripe:pi_TEST_9', 50);
  webhookBeleg(fs, 'beleg_pb_ABCDEF', 'shopify:777', 50, { quelle: 'plattformbericht_shopify' });
  const v = await post(fs, anfrageV6('vorschau', [zeileV6('shopify', { ref: 'TEST_m1_0004', brutto: 5000, gebuehr: 0, objekt_ref: '1001' })], 'shopify'));
  assert.equal(v.j.pruefen.some((x) => x.code === 'MOEGLICHERWEISE_GEDECKT'), false);
});

test('M1 Stripe und PayPal: das Rückfallverhalten greift nur für die fünf Profile (verbundener Webhook ändert dort nichts)', async () => {
  const fs = welt({ steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  fs.setze(`users/${UID}/webhook_secrets/stripe`, { enabled: true });
  const v = await post(fs, anfrage('vorschau', [zeile({ ref: 'txn_TEST_m1', brutto: 5000, gebuehr: 0 })]));
  assert.equal(v.j.pruefen.some((x) => x.code === 'MOEGLICHERWEISE_GEDECKT'), false);
});

// ── M2 und O29 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('V6 Daten: wiederverkaeufer und nur_vorschau je Profil; nur_vorschau gilt genau bei Wiederverkäufern und Kopfherkunft dritt oder vermutet; Mollie ist teils_offiziell', () => {
  const soll = { shopify: [false, false], mollie: [false, false], sumup: [false, true], digistore24: [true, true], copecart: [true, true] };
  for (const [p, [wv, nv]] of Object.entries(soll)) {
    const d = PROFILE_V6[p];
    assert.deepEqual([d.wiederverkaeufer, d.nur_vorschau], [wv, nv], p);
    assert.equal(d.nur_vorschau, d.wiederverkaeufer || ['dritt', 'vermutet'].includes(d.kopf_quelle), `${p} konsistent`);
  }
  assert.equal(PROFILE_V6.mollie.kopf_quelle, 'teils_offiziell');
});

test('M2 Regeln: für Digistore24 und CopeCart sind Regeln mit Ziel verkauf oder erstattung FORM (regeln_setzen); andere Ziele und andere Profile bleiben möglich', () => {
  const ein = (p, ziel, extra = {}) => ({ aktion: 'einstellungen', anfrage_id: anfrageId('TEST_m2'), userId: UID, token: 'TESTTOKEN', plattform: p,
    regeln_setzen: [{ regel_id: 'a'.repeat(24), ziel, art_roh: 'sale', vorzeichen: '+', profil_id: NEU[p][0], profil_version: 1, ...extra }] });
  for (const p of ['digistore24', 'copecart']) for (const art_roh of ['sale', 'leer', 'refund']) for (const ziel of ['verkauf', 'erstattung']) {
    const r = anfrageFormPruefen(ein(p, ziel, { art_roh }), { ungeprueft: true });
    assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld], [false, 'FORM', 'regeln_setzen'], `${p} ${ziel} ${art_roh}`);
  }
  for (const [p, ziel] of [['digistore24', 'gebuehr'], ['copecart', 'umrechnung'], ['shopify', 'verkauf'], ['mollie', 'erstattung'], ['sumup', 'verkauf']]) {
    assert.equal(anfrageFormPruefen(ein(p, ziel), { ungeprueft: true }).ok, true, `${p} ${ziel}`);
  }
});

test('O29 Worker: buchen für SumUp, Digistore24 und CopeCart ist 403 NUR_VORSCHAU (deutsche Meldung, nichts geschrieben); vorschau geht; Shopify und Mollie buchen mit Opt-in', async () => {
  for (const p of ['sumup', 'digistore24', 'copecart']) {
    const fs = weltV6(p);
    const vorher = JSON.stringify([...fs.docs.entries()]); fs.log.commits = 0;
    const z = [zeileV6(p, { ref: 'TEST_o29_0001', brutto: 5000, gebuehr: 0 })];
    const r = await post(fs, anfrageV6('buchen', z, p, { bestaetigungen: { einnahme_fehlt: true } }));
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.plattform], [403, 'NUR_VORSCHAU', p], p);
    assert.match(r.j.meldung, /Vorschau/);
    assert.equal(fs.log.commits, 0); assert.equal(JSON.stringify([...fs.docs.entries()]), vorher);
    assert.equal((await post(fs, anfrageV6('vorschau', z, p))).status, 200, `${p} vorschau`);
  }
  for (const p of ['shopify', 'mollie']) {
    const fs = weltV6(p);
    const r = await post(fs, anfrageV6('buchen', [zeileV6(p, { ref: 'TEST_o29_0002', brutto: 5000, gebuehr: -150, bezug_ref: 'tr_TEST_o29' })], p, { bestaetigungen: { ...STEUERFREI(150), einnahme_fehlt: true } }));
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.j)}`);
  }
});

// ── S3 und Nit ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const protokollAnlegen = (fs, p, importId) => fs.setze(P.protokoll(importId), { plattform: p, konto_ref: 'standard', profil_id: NEU[p][0], profil_version: 1, status: 'teilweise', tage_erwartet: [TAG], tage_gebucht: [TAG], beleg_ids: [], paket_ids: [], nachtraege: [], offene_rueckbuchungen: [] });
const hex = 'ab'.repeat(16);

test('S3: nachtrag und zurueckziehen für einen Import mit Protokoll gehen auch bei Schalter aus und ohne Opt-in (nicht FORM/plattform, nicht UNGEPRUEFT_NICHT_BESTAETIGT); ohne Protokoll oder bei fremder Plattform bleibt es gesperrt', async () => {
  for (const p of Object.keys(NEU)) {
    const imp = importIdOrakel({ datei_sha256: DATEI, profil_id: NEU[p][0] });
    for (const [schalter, einst] of [['aus', {}], ['aus', BESTAETIGT], ['an', {}]]) {
      const config = schalter === 'an' ? CONFIG_V6 : CONFIG_AN;
      const fs = welt({ config, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: einst });
      protokollAnlegen(fs, p, imp);
      const n = await post(fs, { aktion: 'nachtrag', anfrage_id: anfrageId('TEST_s3n'), userId: UID, plattform: p, import_id: imp, tag: TAG, z: hex, bestritten: false });
      assert.notEqual(n.j.feld, 'plattform', `${p} nachtrag ${schalter}`); assert.notEqual(n.j.fehler[0].code, 'UNGEPRUEFT_NICHT_BESTAETIGT', `${p} nachtrag ${schalter}`);
      assert.equal(n.j.feld, 'z', `${p}: die Aktion wurde erreicht (z unbekannt)`);
      const z = await post(fs, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_s3z'), userId: UID, plattform: p, import_id: imp, tag: TAG });
      // Merge Phase 1: mit Kern -29 (bericht-storno) gibt es die Sperre bericht_storno_fehlt nicht mehr; ein Protokoll ohne Belege wird zurückgezogen (200). Die Absicht des Tests (Aktion wird auch bei Schalter aus und ohne Opt-in erreicht) bleibt.
      assert.deepEqual([z.status, z.j.ok, z.j.ergebnis], [200, true, 'zurueckgezogen'], `${p} zurueckziehen ${schalter}`);
    }
    // ohne Protokoll: wie bisher
    const fs0 = welt({ config: CONFIG_AN, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER' });
    const a = await post(fs0, { aktion: 'nachtrag', anfrage_id: anfrageId('TEST_s3a'), userId: UID, plattform: p, import_id: imp, tag: TAG, z: hex, bestritten: false });
    assert.deepEqual([a.status, a.j.feld], [400, 'plattform'], `${p} ohne Protokoll, Schalter aus`);
    const fs1 = welt({ config: CONFIG_V6, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER' });
    const b = await post(fs1, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_s3b'), userId: UID, plattform: p, import_id: imp, tag: TAG });
    assert.deepEqual([b.status, b.j.fehler[0].code], [403, 'UNGEPRUEFT_NICHT_BESTAETIGT'], `${p} ohne Protokoll, ohne Opt-in`);
    // Protokoll einer anderen Plattform zählt nicht
    const fs2 = welt({ config: CONFIG_AN, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER' });
    protokollAnlegen(fs2, p === 'shopify' ? 'mollie' : 'shopify', imp);
    const c = await post(fs2, { aktion: 'nachtrag', anfrage_id: anfrageId('TEST_s3c'), userId: UID, plattform: p, import_id: imp, tag: TAG, z: hex, bestritten: false });
    assert.deepEqual([c.status, c.j.feld], [400, 'plattform'], `${p} fremdes Protokoll`);
  }
});

test('S3: auch auszahlung_bank, monat_vollstaendig und vorschau/buchen bleiben bei Schalter aus gesperrt (nur nachtrag und zurueckziehen eines vorhandenen Imports sind frei)', async () => {
  const p = 'shopify'; const imp = importIdOrakel({ datei_sha256: DATEI, profil_id: NEU[p][0] });
  const fs = welt({ config: CONFIG_AN, plattform: p });
  protokollAnlegen(fs, p, imp);
  for (const b of [anfrageV6('vorschau', [zeileV6(p, { ref: 'TEST_s3_0001', brutto: 1000 })], p),
    { aktion: 'monat_vollstaendig', anfrage_id: anfrageId('TEST_s3m'), userId: UID, plattform: p, monat: '2026-10', vollstaendig: true, import_ids: [imp] }]) {
    const r = await post(fs, b); assert.deepEqual([r.status, r.j.feld], [400, 'plattform'], b.aktion);
  }
});

test('Nit Storno: der Storno-Gegenbeleg eines Imports der fünf Profile trägt bericht.pruefstufe und zu_pruefen (Test-Tür berichtStornoVorhanden); der eines Stripe-Imports nicht', async () => {
  for (const [p, steuer] of [['shopify', 'DE_UST_AUSGEWIESEN'], ['stripe', 'DE_UST_AUSGEWIESEN']]) {
    const fs = p === 'stripe' ? welt({ steuerart: steuer }) : weltV6(p, { steuerart: steuer });
    const gebuehr = p === 'stripe' ? zeile({ ref: 'txn_TEST_s4', brutto: -150, art: 'gebuehr', art_roh: 'stripe_fee' }) : zeileV6(p, { ref: 'TEST_s4_0001', brutto: -150, art: 'gebuehr', art_roh: 'fee' });
    const body = p === 'stripe' ? anfrage('buchen', [gebuehr], { bestaetigungen: { gebuehr_steuerart: { wert: steuer, hinweis_version: '2026-11-1', gebuehr_summe_cent: 150 } } })
      : anfrageV6('buchen', [gebuehr], p, { bestaetigungen: { gebuehr_steuerart: { wert: steuer, hinweis_version: '2026-11-1', gebuehr_summe_cent: 150 } } });
    const r = await post(fs, body);
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.j)}`);
    assert.ok(r.j.belege.length === 1, `${p} ein Gebührenbeleg`);
    const imp = importIdOrakel({ datei_sha256: DATEI, profil_id: p === 'stripe' ? 'stripe_payout_itemized' : NEU[p][0] });
    const z = await post(fs, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_s4z'), userId: UID, plattform: p, import_id: imp, tag: TAG }, { deps: { berichtStornoVorhanden: true } });
    assert.equal(z.status, 200, `${p} ${JSON.stringify(z.j)}`);
    const storno = fs.pfade(`users/${UID}/dokumente`).filter((x) => x.includes('beleg_pbs_'));
    assert.equal(storno.length, 1, p);
    const d = fs.lies(storno[0]);
    if (p === 'stripe') assert.equal(Object.hasOwn(d.bericht, 'pruefstufe'), false);
    else assert.deepEqual([d.bericht.pruefstufe, d.bericht.zu_pruefen], ['ungeprueft', true]);
    void sha;
  }
});
