// Phase 1, Paket 5b: Datenvertrag Version 6 (fünf ungeprüfte Berichtsprofile) und Durchsetzung der Prüfstufe im Worker. Alles erfunden (TEST, example.invalid).
// Diese Tests wurden VOR dem Code geschrieben (erst rot, dann grün). Wahrheit: docs/plattformbericht-vertrag.md Version 6, Abschnitte 1, 4.9, 7.1, 8, 19.
//   - Vertragsdatei: Version 6, Prüfsumme, Datenblock 4.9 = Daten des Workers; Gleichlauf mit der App-Kopie (wenn der App-Nachbar da ist).
//   - Schalter bericht_import_ungeprueft (Standard aus): ohne ihn bleiben die fünf Plattformen bei FORM.
//   - Opt-in (einstellungen, ungeprueft_hinweis_bestaetigt): ohne gespeicherte Bestätigung 403 UNGEPRUEFT_NICHT_BESTAETIGT für JEDE Aktion außer einstellungen.
//   - Prüfstufe und Kopfherkunft: der Worker hält die Tabelle, die Anfrage muss sie wiederholen (Abweichung ist FORM).
//   - Steuerspalten (Shopify vat/gst, SumUp tip amount/vat amount): Wert ungleich 0 oder nicht lesbar = ZUSATZBETRAG unter Prüfen, nie gebucht.
//   - jede Buchung eines ungeprüften Profils ist als zu prüfen gekennzeichnet (bericht.pruefstufe, bericht.zu_pruefen, Protokoll); Stripe/PayPal bleiben unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { anfrageFormPruefen, zeilenFormPruefen, PLATTFORMEN } from '../regel/plattformbericht-form.js';
import { POSITIVLISTE } from '../regel/plattformbericht-positivliste-daten.js';
import { PROFILE_V6, UNGEPRUEFT_FASSUNGEN, PLATTFORMEN_V6, POSITIVLISTE_V6_PROFILE } from '../regel/plattformbericht-profile-v6-daten.js';
import { ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL, ANBIETER_LAND } from '../regel/plattformbericht-plan.js';
import { FEATURES_BERICHT } from '../regel/gemeinsam.js';
import { aktuelleProfilVersion, PROFIL_VERSIONEN } from '../regel/plattformbericht-aktionen.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
import { eingabe, planBilden, GEDECKT } from './integr-s3-plan-helfer.mjs';

const vertrag = readFileSync(new URL('../docs/plattformbericht-vertrag.md', import.meta.url), 'utf8');
const bloecke = [...vertrag.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return null; } }).filter(Boolean);
const clone = (x) => JSON.parse(JSON.stringify(x));
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

const NEU = {
  shopify: ['shopify_zahlungen', 'offiziell', 'Shopify'], mollie: ['mollie_abrechnung', 'teils_offiziell', 'Mollie'], sumup: ['sumup_transaktionen', 'dritt', 'SumUp'],
  digistore24: ['digistore24_bericht', 'vermutet', 'Digistore24'], copecart: ['copecart_bericht', 'teils_offiziell', 'CopeCart'],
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
  const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {}));
  return { status: r.status, j: await r.json() };
};
const weltV6 = (p, o = {}) => welt({ config: CONFIG_V6, plattform: p, steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: BESTAETIGT, ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

// ── 1. Vertragsdatei und Daten ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('V6 Vertrag: Kopfzeile vertrag_version 6, Prüfsumme sha256_inhalt stimmt, Abschnitt 19 (Änderungen Version 5 nach 6) und Abschnitt 4.9 vorhanden', () => {
  assert.match(vertrag, /^vertrag_version: 6$/m);
  const m = /^sha256_inhalt: ([0-9a-f]{64})$/m.exec(vertrag);
  assert.ok(m, 'Prüfsumme fehlt');
  const ohne = vertrag.split('\n').filter((l) => !l.startsWith('sha256_inhalt: ')).join('\n');
  assert.equal(sha(ohne), m[1]);
  assert.match(vertrag, /^## 19\. Änderungen Version 5 → Version 6/m);
  assert.match(vertrag, /^### 4\.9 /m);
  assert.match(vertrag, /^# Datenvertrag Bericht-Import \(Stufe 3\), Version 6$/m);
});

test('V6 Vertrag: Datenblock 4.9 ist gleich den Daten des Workers (Tiefenvergleich), Positivliste 4.2 (Version 5) bleibt gleich der Standardliste', () => {
  const b = bloecke.find((x) => x.profile_v6_version !== undefined);
  assert.ok(b, 'Block 4.9 fehlt');
  assert.equal(b.profile_v6_version, 1);
  assert.deepEqual(clone(PROFILE_V6), b.profile);
  assert.deepEqual([...UNGEPRUEFT_FASSUNGEN], b.ungeprueft_hinweis_fassungen);
  assert.deepEqual(b.pruefstufen, ['ungeprueft', 'geprueft']);
  assert.deepEqual(b.kopf_quellen, ['offiziell', 'teils_offiziell', 'dritt', 'vermutet']);
  const pos = bloecke.find((x) => x.zusatz_version !== undefined && x.profile);
  assert.deepEqual(clone(POSITIVLISTE), pos, 'Block 4.2 unverändert gleich der Standardliste (nur Stripe und PayPal)');
  assert.deepEqual(Object.keys(POSITIVLISTE.profile).sort(), ['paypal_aktivitaet', 'stripe_payout_itemized']);
});

test('V6 Daten: fünf Plattformen, alle ungeprueft, Kopfherkunft je Profil laut Bericht Paket 5, Profilversion 1, Positivliste je Profil mit normierten Köpfen', () => {
  assert.deepEqual(Object.keys(PROFILE_V6).sort(), Object.keys(NEU).sort());
  for (const [p, [id, quelle, name]] of Object.entries(NEU)) {
    const d = PROFILE_V6[p];
    assert.deepEqual([d.profil_id, d.anzeige, d.profil_version, d.pruefstufe, d.kopf_quelle], [id, name, 1, 'ungeprueft', quelle], p);
    assert.equal(PLATTFORMEN_V6[p], id);
    assert.deepEqual(clone(POSITIVLISTE_V6_PROFILE[id]), clone(d.positivliste), p);
    for (const k of Object.keys(d.positivliste.spalten)) assert.equal(k, k.toLowerCase().trim(), `Kopf nicht normiert: ${k}`);
    for (const k of d.positivliste.pruefen_wenn_ungleich_null) assert.equal(d.positivliste.spalten[k], 'betrag', `${p}: ${k} muss Betragsspalte sein`);
  }
  assert.deepEqual(PROFILE_V6.shopify.positivliste.pruefen_wenn_ungleich_null, ['vat', 'gst']);
  assert.deepEqual(PROFILE_V6.sumup.positivliste.pruefen_wenn_ungleich_null, ['tip amount', 'vat amount']);
});

test('V6 Gleichlauf mit der App (wenn der App-Nachbar neben dem Worker liegt): Vertragsdatei bytegleich, Profil-Tabelle der App gleich Block 4.9', async () => {
  const app = new URL('../../Kontolux/docs/plattformbericht-vertrag.md', import.meta.url);
  if (!existsSync(app)) return; // saubere Kopie ohne App-Nachbar: der Paritätstest läuft im Arbeitsbaum
  assert.equal(readFileSync(app, 'utf8'), vertrag, 'beide Kopien des Vertrags müssen bytegleich sein');
  const { PROFILE_5 } = await import('../../Kontolux/plattformbericht-profile-5.js');
  const { POSITIVLISTE_5_PROFILE } = await import('../../Kontolux/plattformbericht-positivliste-5-daten.js');
  for (const pr of PROFILE_5) {
    const d = PROFILE_V6[pr.plattform];
    assert.deepEqual([d.profil_id, d.profil_version, d.pruefstufe, d.kopf_quelle], [pr.id, pr.version, pr.pruefstufe, pr.kopf_quelle], pr.plattform);
    assert.deepEqual(clone(POSITIVLISTE_5_PROFILE[pr.id]), clone(d.positivliste), pr.plattform);
  }
});

test('V6 Plan: Prüfspalten (ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL) sind für ALLE sieben Profile gleich den Listen pruefen_wenn_ungleich_null der Daten', () => {
  const soll = { stripe_payout_itemized: POSITIVLISTE.profile.stripe_payout_itemized.pruefen_wenn_ungleich_null, paypal_aktivitaet: POSITIVLISTE.profile.paypal_aktivitaet.pruefen_wenn_ungleich_null };
  for (const d of Object.values(PROFILE_V6)) soll[d.profil_id] = d.positivliste.pruefen_wenn_ungleich_null;
  assert.deepEqual(Object.keys(ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL).sort(), Object.keys(soll).sort());
  for (const [id, liste] of Object.entries(soll)) assert.deepEqual([...ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL[id]], [...liste], id);
});

test('V6 Schalter: bericht_import_ungeprueft steht in FEATURES_BERICHT; Anbieterland der fünf ist NICHT gesetzt (unbelegt)', () => {
  assert.ok(FEATURES_BERICHT.includes('bericht_import_ungeprueft'));
  for (const [, [id]] of Object.entries(NEU)) assert.equal(Object.hasOwn(ANBIETER_LAND, id), false, id);
});

// ── 2. Formprüfung ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('V6 Form: ohne Freigabe (Standard) bleiben alle fünf bei FORM plattform, auch mit allen v6-Feldern; mit Freigabe werden vorschau und buchen angenommen', () => {
  for (const aktion of ['vorschau', 'buchen']) for (const p of Object.keys(NEU)) {
    const b = anfrageV6(aktion, [zeileV6(p, { ref: 'TEST_v6_0001', brutto: 1000 })], p);
    const aus = anfrageFormPruefen(b);
    assert.deepEqual([aus.ok, aus.fehler.code, aus.fehler.feld], [false, 'FORM', 'plattform'], `${aktion}/${p} ohne Freigabe`);
    const an = anfrageFormPruefen(b, { ungeprueft: true });
    assert.equal(an.ok, true, `${aktion}/${p}: ${JSON.stringify(an.fehler)}`);
    assert.equal(an.anfrage.pruefstufe, 'ungeprueft');
  }
  assert.deepEqual(Object.keys(PLATTFORMEN).sort(), ['paypal', 'stripe'], 'v5-Tabelle unverändert');
});

test('V6 Form: pruefstufe und kopf_quelle sind Pflicht und müssen die Tabelle des Workers wiederholen (Mutation: jeder falsche Wert ist FORM)', () => {
  for (const p of Object.keys(NEU)) {
    const basis = anfrageV6('vorschau', [zeileV6(p, { ref: 'TEST_v6_0002', brutto: 1000 })], p);
    const ok = (extra) => anfrageFormPruefen({ ...basis, ...extra }, { ungeprueft: true });
    for (const [feld, wert] of [['pruefstufe', 'geprueft'], ['pruefstufe', 'egal'], ['pruefstufe', true], ['kopf_quelle', 'offiziell_x'], ['kopf_quelle', null]]) {
      const r = ok({ [feld]: wert });
      assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld], [false, 'FORM', feld], `${p} ${feld}=${wert}`);
    }
    for (const q of ['offiziell', 'teils_offiziell', 'dritt', 'vermutet'].filter((x) => x !== NEU[p][1])) {
      const r = ok({ kopf_quelle: q }); assert.deepEqual([r.ok, r.fehler.feld], [false, 'kopf_quelle'], `${p} ${q}`);
    }
    for (const feld of ['pruefstufe', 'kopf_quelle']) { const { [feld]: _w, ...ohne } = basis; const r = anfrageFormPruefen(ohne, { ungeprueft: true }); assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld], [false, 'FORM', feld], `${p} ohne ${feld}`); void _w; }
    const r = ok({ profil_id: 'mollie_abrechnung' === NEU[p][0] ? 'shopify_zahlungen' : 'mollie_abrechnung' }); assert.deepEqual([r.ok, r.fehler.feld], [false, 'profil_id']);
    for (const v of [2, 0, '1', null]) { const r = ok({ profil_version: v }); assert.deepEqual([r.ok, r.fehler.feld], [false, 'profil_version'], `${p} profil_version=${v}`); }
  }
});

test('V6 Form: Stripe und PayPal bleiben byte-gleich v5: ohne pruefstufe angenommen, mit pruefstufe geprueft angenommen, ungeprueft und kopf_quelle sind FORM', () => {
  for (const p of ['stripe', 'paypal']) {
    const basis = anfrage('vorschau', [zeile({ ref: 'txn_TEST_v6', brutto: 1000 }, p)], { plattform: p });
    for (const opt of [undefined, { ungeprueft: true }]) {
      assert.equal(anfrageFormPruefen(basis, opt).ok, true, `${p} ohne Felder`);
      assert.equal(anfrageFormPruefen({ ...basis, pruefstufe: 'geprueft' }, opt).ok, true, `${p} geprueft`);
      for (const extra of [{ pruefstufe: 'ungeprueft' }, { kopf_quelle: 'offiziell' }, { pruefstufe: 'geprueft', kopf_quelle: 'offiziell' }]) {
        const r = anfrageFormPruefen({ ...basis, ...extra }, opt);
        assert.equal(r.ok, false, `${p} ${JSON.stringify(extra)}`); assert.equal(r.fehler.code, 'FORM');
      }
    }
    // die v5-Tabelle der Form wird nicht still erweitert
    assert.deepEqual(anfrageFormPruefen(basis).anfrage, anfrageFormPruefen(basis, { ungeprueft: true }).anfrage);
  }
});

test('V6 Form: Zusatzspalten der fünf Profile nur mit Freigabe und nur aus der eigenen Liste; fremde Liste, extra und Typverletzung bleiben abgelehnt', () => {
  const z = (p, zusatz) => ({ ...zeileV6(p, { ref: 'TEST_v6_0003', brutto: 1000 }), zusatz });
  const id = (p) => NEU[p][0];
  // ohne Freigabe (ctx ohne ungeprueft): unbekannt
  assert.equal(zeilenFormPruefen([z('shopify', { vat: '0.00' })], { profil_id: id('shopify'), zusatz_version: 1 }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
  const ctx = (p) => ({ profil_id: id(p), zusatz_version: 1, ungeprueft: true });
  assert.equal(zeilenFormPruefen([z('shopify', { vat: '1.90', gst: '0.00', 'card brand': 'visa', 'payout date': '2026-10-15', checkout: 'chk_TEST_1' })], ctx('shopify')).ok, true);
  assert.equal(zeilenFormPruefen([z('sumup', { 'tip amount': '2.00', 'vat amount': '1.20', 'entry mode': 'chip', 'payment type': 'card' })], ctx('sumup')).ok, true);
  assert.equal(zeilenFormPruefen([z('mollie', { 'payment method': 'ideal' })], ctx('mollie')).ok, true);
  assert.equal(zeilenFormPruefen([z('copecart', { 'order count': '2' })], ctx('copecart')).ok, true);
  assert.equal(zeilenFormPruefen([z('digistore24', {})], ctx('digistore24')).ok, true);
  for (const [p, zus] of [['shopify', { tip: '1.00' }], ['shopify', { 'tip amount': '1.00' }], ['mollie', { vat: '1.00' }], ['digistore24', { 'payment method': 'x' }], ['copecart', { extra: 'x' }], ['sumup', { 'card last 4 digits': '1234' }]]) {
    const r = zeilenFormPruefen([z(p, zus)], ctx(p)); assert.equal(r.ok, false, `${p} ${JSON.stringify(zus)}`); assert.equal(r.fehler.code, 'SCHLUESSEL_UNBEKANNT');
  }
  // Typverletzung: Buchstaben im Betrag, E-Mail im Wert
  assert.equal(zeilenFormPruefen([z('shopify', { vat: 'abc' })], ctx('shopify')).fehler.code, 'FORM');
  assert.equal(zeilenFormPruefen([z('sumup', { 'tip amount': '1,50' })], ctx('sumup')).fehler.code, 'FORM');
  assert.equal(zeilenFormPruefen([z('shopify', { 'card brand': 'erika@example.com' })], ctx('shopify')).fehler.code, 'FORM');
  // Stripe-Liste gilt nicht für ein neues Profil und umgekehrt
  assert.equal(zeilenFormPruefen([z('shopify', { available_on: '2026-10-15' })], ctx('shopify')).ok, false);
  assert.equal(zeilenFormPruefen([{ ...zeile({ ref: 'txn_TEST_v6', brutto: 100 }), zusatz: { vat: '1.00' } }], { profil_id: 'stripe_payout_itemized', zusatz_version: 1, ungeprueft: true }).fehler.code, 'SCHLUESSEL_UNBEKANNT');
});

test('V6 Form einstellungen: ungeprueft_hinweis_bestaetigt nur true, nur mit Fassung aus der festen Liste, nur mit Freigabe und nur für die fünf; Version ohne Bestätigung ist FORM', () => {
  const e = (extra) => ({ aktion: 'einstellungen', anfrage_id: anfrageId('TEST_v6e'), userId: UID, token: 'TESTTOKEN', plattform: 'shopify', ...extra });
  const gut = e({ ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: HINWEIS_V1 });
  assert.equal(anfrageFormPruefen(gut, { ungeprueft: true }).ok, true);
  assert.deepEqual([anfrageFormPruefen(gut).ok, anfrageFormPruefen(gut).fehler.feld], [false, 'plattform'], 'ohne Freigabe: Plattform unbekannt');
  for (const extra of [
    { ungeprueft_hinweis_bestaetigt: false, ungeprueft_hinweis_version: HINWEIS_V1 }, { ungeprueft_hinweis_bestaetigt: 'ja', ungeprueft_hinweis_version: HINWEIS_V1 },
    { ungeprueft_hinweis_bestaetigt: true }, { ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: 'bericht-ungeprueft-v0' }, { ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: 5 },
    { ungeprueft_hinweis_version: HINWEIS_V1 },
  ]) { const r = anfrageFormPruefen(e(extra), { ungeprueft: true }); assert.equal(r.ok, false, JSON.stringify(extra)); assert.equal(r.fehler.code, 'FORM'); }
  for (const p of ['stripe', 'paypal']) {
    const r = anfrageFormPruefen(e({ plattform: p, ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: HINWEIS_V1 }), { ungeprueft: true });
    assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld], [false, 'FORM', 'ungeprueft_hinweis_bestaetigt'], `${p}: kein Sinn für geprüfte Profile`);
  }
  // Regeln für ein neues Profil: profil_id muss zur Plattform passen
  const regel = { regel_id: 'a'.repeat(24), ziel: 'gebuehr', art_roh: 'x', vorzeichen: '-', profil_id: 'shopify_zahlungen', profil_version: 1 };
  assert.equal(anfrageFormPruefen(e({ regeln_setzen: [regel] }), { ungeprueft: true }).ok, true);
  assert.equal(anfrageFormPruefen(e({ regeln_setzen: [{ ...regel, profil_id: 'stripe_payout_itemized' }] }), { ungeprueft: true }).ok, false);
});

// ── 3. Endpunkt: Schalter, Opt-in, Kennzeichnung ──────────────────────────────────────────────────────────────────────────────────────────────

test('V6 Endpunkt: ohne bericht_import_ungeprueft (fehlt oder aus) lehnt der Worker die fünf mit 400 FORM plattform ab, nichts geschrieben, auch mit gespeicherter Bestätigung', async () => {
  for (const features of [CONFIG_AN.features, { ...CONFIG_AN.features, bericht_import_ungeprueft: 'aus' }]) for (const p of Object.keys(NEU)) {
    const fs = weltV6(p, { config: { ...CONFIG_AN, features } });
    const vorher = abbild(fs); fs.log.commits = 0;
    for (const aktion of ['vorschau', 'buchen']) {
      const r = await post(fs, anfrageV6(aktion, [zeileV6(p, { ref: 'TEST_v6_0004', brutto: 1000 })], p));
      assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld], [400, 'FORM', 'plattform'], `${p} ${aktion}`);
    }
    assert.equal(fs.log.commits, 0); assert.equal(abbild(fs), vorher);
  }
});

test('V6 Endpunkt: Schalter an, aber keine gespeicherte Bestätigung: 403 UNGEPRUEFT_NICHT_BESTAETIGT mit deutscher Meldung für vorschau, buchen, nachtrag, auszahlung_bank, monat_vollstaendig, zurueckziehen; nichts geschrieben', async () => {
  for (const p of Object.keys(NEU)) {
    const fs = weltV6(p, { einstellungen: {} });
    const vorher = abbild(fs); fs.log.commits = 0;
    const z = [zeileV6(p, { ref: 'TEST_v6_0005', brutto: 1000 })];
    const hex = 'ab'.repeat(16);
    const bodies = [anfrageV6('vorschau', z, p), anfrageV6('buchen', z, p, { bestaetigungen: { einnahme_fehlt: true } }),
      { aktion: 'nachtrag', anfrage_id: anfrageId('TEST_v6n'), userId: UID, plattform: p, import_id: hex, tag: TAG, z: hex, bestritten: false },
      { aktion: 'auszahlung_bank', anfrage_id: anfrageId('TEST_v6a'), userId: UID, plattform: p, auszahlung_ref: 'po_TEST_1', bank: { datum: TAG, betrag_cent: 100, fingerabdruck: 'abc123' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true },
      { aktion: 'monat_vollstaendig', anfrage_id: anfrageId('TEST_v6m'), userId: UID, plattform: p, monat: '2026-10', vollstaendig: true, import_ids: [hex] },
      { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_v6z'), userId: UID, plattform: p, import_id: hex, tag: TAG }];
    for (const b of bodies) {
      const r = await post(fs, b);
      assert.equal(r.status, 403, `${p} ${b.aktion}: ${JSON.stringify(r.j)}`);
      assert.equal(r.j.fehler[0].code, 'UNGEPRUEFT_NICHT_BESTAETIGT', `${p} ${b.aktion}`);
      assert.match(r.j.meldung, /ungeprüft/);
      assert.match(r.j.meldung, /bestätig/i);
      assert.equal(r.j.plattform, p);
    }
    assert.equal(fs.log.commits, 0); assert.equal(abbild(fs), vorher);
  }
});

test('V6 Endpunkt: die Bestätigung gilt nur mit bekannter Fassung und Zeitpunkt, nur für die eigene Plattform; Stripe-Bestätigung hilft Shopify nicht', async () => {
  const z = [zeileV6('shopify', { ref: 'TEST_v6_0006', brutto: 1000 })];
  for (const einst of [{ ungeprueft_hinweis_bestaetigt_am: '2026-11-30T08:00:00.000Z' }, { ungeprueft_hinweis_version: HINWEIS_V1 }, { ...BESTAETIGT, ungeprueft_hinweis_version: 'bericht-ungeprueft-v0' },
    { ...BESTAETIGT, ungeprueft_hinweis_version: 7 }, { ungeprueft_hinweis_bestaetigt_am: null, ungeprueft_hinweis_version: HINWEIS_V1 }]) {
    const r = await post(weltV6('shopify', { einstellungen: einst }), anfrageV6('vorschau', z, 'shopify'));
    assert.deepEqual([r.status, r.j.fehler[0].code], [403, 'UNGEPRUEFT_NICHT_BESTAETIGT'], JSON.stringify(einst));
  }
  const fs = weltV6('shopify', { einstellungen: {} });
  fs.setze(P.status('stripe'), { ...BESTAETIGT, konto_ref_liste: ['standard'] });
  assert.equal((await post(fs, anfrageV6('vorschau', z, 'shopify'))).j.fehler[0].code, 'UNGEPRUEFT_NICHT_BESTAETIGT');
});

test('V6 Endpunkt einstellungen: die Bestätigung wird mit Server-Zeit und Fassung gespeichert, Audit nennt nur Plattform und Feldname; danach geht die Vorschau', async () => {
  const fs = weltV6('shopify', { einstellungen: {} });
  const z = [zeileV6('shopify', { ref: 'TEST_v6_0007', brutto: 1000 })];
  assert.equal((await post(fs, anfrageV6('vorschau', z, 'shopify'))).status, 403);
  const e = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_v6s'), userId: UID, plattform: 'shopify', ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: HINWEIS_V1 });
  assert.equal(e.status, 200, JSON.stringify(e.j));
  const st = fs.lies(P.status('shopify'));
  assert.equal(st.ungeprueft_hinweis_version, HINWEIS_V1);
  assert.ok(st.ungeprueft_hinweis_bestaetigt_am, 'Zeitpunkt');
  assert.match(JSON.stringify([...fs.docs.entries()].filter(([k]) => k.includes('/audit_v2/'))), /ungeprueft_hinweis_bestaetigt/);
  const v = await post(fs, anfrageV6('vorschau', z, 'shopify'));
  assert.equal(v.status, 200, JSON.stringify(v.j));
});

test('V6 Endpunkt vorschau: Antwort trägt pruefstufe, kopf_quelle, ungeprueft_hinweis und den Hinweis PROFIL_UNGEPRUEFT; Stripe-Vorschau trägt nichts davon', async () => {
  for (const p of Object.keys(NEU)) {
    const r = await post(weltV6(p), anfrageV6('vorschau', [zeileV6(p, { ref: 'TEST_v6_0008', brutto: 1000 })], p));
    assert.equal(r.status, 200, `${p} ${JSON.stringify(r.j)}`);
    assert.deepEqual([r.j.pruefstufe, r.j.kopf_quelle], ['ungeprueft', NEU[p][1]], p);
    assert.match(r.j.ungeprueft_hinweis, /ungeprüft/);
    assert.ok(r.j.hinweise.some((h) => h.code === 'PROFIL_UNGEPRUEFT'), p);
  }
  const s = await post(welt(), anfrage('vorschau', [zeile({ ref: 'txn_TEST_0001', brutto: 1000 })]));
  assert.equal(s.status, 200);
  for (const k of ['pruefstufe', 'kopf_quelle', 'ungeprueft_hinweis']) assert.equal(Object.hasOwn(s.j, k), false, k);
  assert.equal(s.j.hinweise.some((h) => h.code === 'PROFIL_UNGEPRUEFT'), false);
});

test('V6 Endpunkt buchen: jeder Beleg trägt bericht.pruefstufe ungeprueft und zu_pruefen true (in der Signatur), Protokoll trägt pruefstufe, kopf_quelle, Fassung und vertrag_version 6; Stripe-Beleg und -Protokoll bleiben wie v5', async () => {
  const p = 'shopify';
  const z = zeileV6(p, { ref: 'TEST_v6_0009', brutto: 5000, gebuehr: -150 });
  const fs = weltV6(p);
  const r = await post(fs, anfrageV6('buchen', [z], p, { bestaetigungen: { ...STEUERFREI(150), einnahme_fehlt: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.ok(r.j.belege.length >= 1);
  assert.deepEqual([r.j.pruefstufe, r.j.kopf_quelle], ['ungeprueft', 'offiziell']);
  for (const b of r.j.belege) {
    const d = fs.lies(P.beleg(b.beleg_id));
    assert.deepEqual([d.bericht.pruefstufe, d.bericht.zu_pruefen, d.quelle, d.name], ['ungeprueft', true, 'plattformbericht_shopify', 'Shopify'], b.bericht_art);
    assert.ok(d.bericht_sig);
  }
  const prot = fs.lies(P.protokoll(importIdOrakel({ datei_sha256: DATEI, profil_id: NEU[p][0] })));
  assert.deepEqual([prot.pruefstufe, prot.kopf_quelle, prot.ungeprueft_hinweis_version, prot.vertrag_version], ['ungeprueft', 'offiziell', HINWEIS_V1, 6]);
  // Stripe: kein neues Feld
  const fs2 = welt({ steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  const sz = zeile({ ref: 'txn_TEST_0001', brutto: 5000, gebuehr: -150 });
  const r2 = await post(fs2, anfrage('buchen', [sz], { bestaetigungen: { ...STEUERFREI(150), einnahme_fehlt: true } }));
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  for (const b of r2.j.belege) { const d = fs2.lies(P.beleg(b.beleg_id)); assert.deepEqual(Object.keys(d.bericht).sort(), ['import_id', 'paket_ids', 'sha256', 'zeilen_anzahl']); }
  const prot2 = fs2.lies(P.protokoll(importIdOrakel({})));
  assert.equal(prot2.vertrag_version, 5);
  for (const k of ['pruefstufe', 'kopf_quelle', 'ungeprueft_hinweis_version']) assert.equal(Object.hasOwn(prot2, k), false, k);
  assert.equal(Object.hasOwn(r2.j, 'pruefstufe'), false);
});

test('V6 Endpunkt buchen: RC_13B_EU ist für die buchbaren Profile (Shopify, Mollie) nicht buchbar (Anbieterland unbelegt): gebuehren_offen ANBIETER_LAND_FEHLT, kein Gebührenbeleg', async () => {
  for (const p of ['shopify', 'mollie']) {
    const fs = weltV6(p, { steuerart: 'RC_13B_EU' });
    const z = zeileV6(p, { ref: 'TEST_v6_0010', brutto: 5000, gebuehr: -150 });
    const r = await post(fs, anfrageV6('buchen', [z], p, { bestaetigungen: { gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: '2026-11-1', gebuehr_summe_cent: 150 }, einnahme_fehlt: true } }));
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.ok(r.j.gebuehren_offen.some((g) => g.code === 'ANBIETER_LAND_FEHLT'), `${p}: ${JSON.stringify(r.j.gebuehren_offen)}`);
    assert.equal(r.j.belege.filter((b) => b.bericht_art === 'gebuehr').length, 0, p);
  }
});

// ── 4. Steuerspalten: nie unbemerkt gebucht ───────────────────────────────────────────────────────────────────────────────────────────────────

const planV6 = (p, zeilen, o = {}) => planBilden({ ...eingabe(zeilen, { plattform: p, kontext: { deckung: Object.fromEntries(zeilen.map((z) => [z.z, GEDECKT()])), ...(o.kontext || {}) }, einstellungen: { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' }, bestaetigungen: o.best ?? STEUERFREI(o.summe ?? 150) }), profil_id: NEU[p][0] });

test('V6 Plan: Shopify vat und gst, SumUp tip amount und vat amount ungleich 0 (auch negativ, winzig, unlesbar) stellen die ganze Zeile unter Prüfen (ZUSATZBETRAG), kein Beleg', async () => {
  const faelle = [['shopify', 'vat'], ['shopify', 'gst'], ['sumup', 'tip amount'], ['sumup', 'vat amount']];
  for (const [p, sp] of faelle) for (const wert of ['1.90', '-1.90', '0.000001', 'abc', '', '0,50', 0.5, null]) {
    const z = zeileV6(p, { ref: 'TEST_v6_0011', brutto: 5000, gebuehr: -150, zusatz: { [sp]: wert } });
    const pl = await planV6(p, [z]);
    assert.deepEqual([pl.zeilen_plan[0].pruefen, pl.zeilen_plan[0].s, pl.zeilen_plan[0].klasse, pl.belege.length, pl.zeilen_plan[0].beleg_id], ['ZUSATZBETRAG', 'p', 'pruefen', 0, null], `${p} ${sp} ${JSON.stringify(wert)}`);
  }
  // Wert 0 in jeder Schreibweise und andere Zusatzspalten lösen nichts aus
  for (const [p, sp] of faelle) for (const wert of ['0', '0.00', '-0.00', '00']) {
    const pl = await planV6(p, [zeileV6(p, { ref: 'TEST_v6_0012', brutto: 5000, gebuehr: -150, zusatz: { [sp]: wert } })]);
    assert.equal(pl.zeilen_plan[0].pruefen, null, `${p} ${sp} ${wert}`);
  }
  const andere = await planV6('shopify', [zeileV6('shopify', { ref: 'TEST_v6_0013', brutto: 5000, gebuehr: -150, zusatz: { 'effective fee': '2.9', 'card brand': 'visa', checkout: 'chk_1' } })]);
  assert.equal(andere.zeilen_plan[0].pruefen, null, 'effective fee ist keine Steuer');
});

test('V6 Endpunkt buchen: eine Shopify-Zeile mit vat 1.90 bleibt unter Prüfen (kein Beleg, nicht im Paketindex als gebucht), die Zeile ohne Steuer wird gebucht', async () => {
  const fs = weltV6('shopify');
  const mit = zeileV6('shopify', { ref: 'TEST_v6_0014', brutto: 5000, gebuehr: -150, zusatz: { vat: '1.90' } });
  const ohne = zeileV6('shopify', { ref: 'TEST_v6_0015', brutto: 3000, gebuehr: -90, zusatz: { vat: '0.00' } });
  const r = await post(fs, anfrageV6('buchen', [mit, ohne], 'shopify', { bestaetigungen: { ...STEUERFREI(90), einnahme_fehlt: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.zeilen.pruefen, 1);
  const summe = r.j.belege.reduce((s, b) => s + b.summe_cent, 0);
  assert.equal(summe, 3000 + 90, 'nur die Zeile ohne Steuer: Einnahme 3000 plus Gebühr 90; die Steuerzeile zählt nicht');
});

// ── 5. Regeln und Profilversion der neuen Plattformen ─────────────────────────────────────────────────────────────────────────────────────────

test('V6 Endpunkt einstellungen: Regeln für ein neues Profil werden mit der Profilversion des Profils (nicht der von Stripe) angenommen; falsche profil_id ist FORM', async () => {
  const { createHash: h } = await import('node:crypto');
  const fs = weltV6('mollie');
  const art_roh = 'tr_'; const vorz = '+';
  const regelId = h('sha256').update(['mollie', 'mollie_abrechnung', 1, art_roh, vorz].join('|')).digest('hex').slice(0, 24);
  const regel = { regel_id: regelId, ziel: 'verkauf', art_roh, vorzeichen: vorz, profil_id: 'mollie_abrechnung', profil_version: 1 };
  const r = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_v6r'), userId: UID, plattform: 'mollie', regeln_setzen: [regel] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.ok(fs.lies(P.status('mollie')).regeln[regelId]);
  const r2 = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_v6r'), userId: UID, plattform: 'mollie', regeln_setzen: [{ ...regel, profil_version: 2 }] });
  assert.equal(r2.status, 400);
});

test('V6 aktuelleProfilVersion: Stripe und PayPal wie PROFIL_VERSIONEN (Version 5), die fünf aus den Daten, unbekannte Plattform undefined (auch Prototyp-Namen)', () => {
  assert.equal(aktuelleProfilVersion('stripe'), PROFIL_VERSIONEN.stripe_payout_itemized);
  assert.equal(aktuelleProfilVersion('paypal'), PROFIL_VERSIONEN.paypal_aktivitaet);
  for (const [p, d] of Object.entries(PROFILE_V6)) assert.equal(aktuelleProfilVersion(p), d.profil_version, p);
  for (const p of ['etsy', 'constructor', '__proto__', 'toString', '', undefined, 5]) assert.equal(aktuelleProfilVersion(p), undefined, String(p));
});
