// Phase 2, Paket W9 (K7 Worker), Teil DATEV und Chat. DATEV: Konten für Kz 41/43 nicht geraten (CK L2 4.4: Kontenrahmen nicht abgeglichen): Zeile auf dem Erlöskonto ohne Umsatzsteuer
// mit Marke, USt-IdNr. des Kunden in „EU-Land u. UStID“ (ig. Lieferung), Warnung mit Weg (in DATEV umbuchen), keine Fundstelle. Chat (Schalter ausland_ware, Prompt-Feature): Warenrechnung ins
// Ausland statt Abbruch, nur Regelbesteuerte, der Nutzer wählt selbst (Nachweis-Frage); ohne Schalter Systemtext byte-gleich; Tokenbudget eingehalten. Echter Kern -30. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { KI_FEATURES_AN, KI_FEATURES_AUS, kiFeatureStand } from '../regel/prompts.js';
import { ZUSAMMENSTELLUNGEN, BUDGET_FAKTOR, tokenSchaetzung, messen } from './prompt-messung.mjs';
import { readFileSync } from 'node:fs';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub, ABO_KV: kvStub, PDF_RESULTS: kvStub };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const UID = 'nutzerAuslandWareDatev01';
let aktuellesFs = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: UID, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuellesFs.fetchFn(input, init);
};
const wmod = await import(process.env.DATEV_WORKER || '../worker.js');
const worker = wmod.default;
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
let aufrufNr = 0;
async function exportiere(belege, skr = 'SKR03') {
  const f = fakeFirestore();
  aktuellesFs = f;
  f.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  f.setze(`users/${UID}/profil/settings`, { datev_skr: skr, datev_bankkonto: skr === 'SKR04' ? '1800' : '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${UID}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: UID, jahr: 2026, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  return { status: r.status, zeilen: roh.slice(2).map((x) => x.split(';')), warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}
const ohne = (s) => String(s).replace(/"/g, '');
function BELEG(wahl, nr, gp, dokExtra) {
  const r = K.normalisiereEingabe({ weg: 'rechnung_v2', richtung: 'ausgang', beleg_art: 'rechnung', betrag: { cent: 10000, art: 'brutto' }, steuerwahl: wahl, rechnungsdatum: '2026-03-10', leistung: { von: '2026-03-10', bis: '2026-03-10' },
    gegenpartei: gp, zahlungen: [{ datum: '2026-03-10', betrag_cent: 10000, art: 'zahlung', kanal: 'bank' }] }, { profil: PROFIL, stichtag: '2026-11-15' });
  assert.ok(r.beleg, JSON.stringify(r.fehler));
  const alt = K.kassenbelegAltfelder(r.beleg.steuer);
  const legacy = { typ: 'rechnung_ausgehend', betrag: 100, betrag_netto: alt.betrag_netto, mwst_satz: alt.mwst_satz, bezahlt: true, bezahlt_am: '2026-03-10', datum: '2026-03-10', quelle: 'shopify_webhook', rechnungsnr: nr, absender: 'Firma', createdAt: '2026-03-10T09:00:00.000Z', ...dokExtra };
  return { ...legacy, schema_version: 2, steuer: { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } };
}
const IG = () => BELEG('ig_lieferung', 'R-IG', { land: 'FR', ust_id: 'FR12345678901' }, { eigene_ust_id: 'DE123456789', bestaetigung: { gelangensnachweis: true, datum: '2026-03-10' } });
const AUS = () => BELEG('ausfuhr', 'R-AUS', { land: 'CH' }, { bestaetigung: { ausfuhrnachweis: true, datum: '2026-03-10' } });

test('W9 DATEV: ig. Lieferung und Ausfuhr auf dem Erlöskonto ohne USt mit Marke [Kz 41/43 Konto prüfen], USt-IdNr. bei ig. Lieferung, Warnung mit Weg; ohne solche Belege keine Warnung', async () => {
  for (const skr of ['SKR03', 'SKR04']) {
    const r = await exportiere({ a: IG(), b: AUS() }, skr);
    assert.equal(r.status, 200);
    const ig = r.zeilen.find((x) => ohne(x[10]) === 'R-IG');
    const aus = r.zeilen.find((x) => ohne(x[10]) === 'R-AUS');
    assert.ok(ig && aus, JSON.stringify(r.zeilen));
    assert.match(ohne(ig[13]), /\[Kz 41 Konto prüfen\]/);
    assert.match(ohne(aus[13]), /\[Kz 43 Konto prüfen\]/);
    assert.equal(ohne(ig[8]), '', 'kein BU-Schlüssel');
    assert.ok(ig.map(ohne).includes('FR12345678901'), 'USt-IdNr. in EU-Land u. UStID');
    assert.ok(!aus.map(ohne).some((x) => /^CH/.test(x)), 'keine USt-IdNr. bei Ausfuhr');
    assert.match(r.warnung, /2 Rechnung\(en\) über steuerfreie Warenlieferungen/);
    assert.match(r.warnung, /in DATEV auf das Erlöskonto für steuerfreie innergemeinschaftliche Lieferungen \(Kz 41\) bzw\. Ausfuhrlieferungen \(Kz 43\) um/);
    assert.doesNotMatch(r.warnung, /8125|8120|4125|4120/, 'keine geratene Kontonummer');
  }
  const leer = await exportiere({});
  assert.doesNotMatch(leer.warnung, /Warenlieferungen/);
});

const T = wmod.kiPromptTeile();
const MODS = ['steuer', 'euer', 'rechnungen', 'integrationen', 'tools'];
test('W9 Chat: ohne Schalter byte-gleich (Abbruch wie bisher); mit ausland_ware Warenrechnung mit Nachweis-Frage, art=ware_eu/ware_ausfuhr, nur Regelbesteuerte', () => {
  assert.equal(KI_FEATURES_AUS.ausland_ware, false);
  const alt = T.bauen(MODS, KI_FEATURES_AUS);
  assert.match(alt, /Rechnungen über Waren an Firmen im Ausland erstellt Kontolux im Chat noch nicht/);
  const neu = T.bauen(MODS, { ...KI_FEATURES_AUS, ausland_ware: true });
  assert.doesNotMatch(neu, /Rechnungen über Waren an Firmen im Ausland erstellt Kontolux im Chat noch nicht/);
  assert.match(neu, /art=ware_eu/);
  assert.match(neu, /art=ware_ausfuhr/);
  assert.match(neu, /Gelangensbestätigung oder zwei Versandbelege/);
  assert.match(neu, /Ausgangsvermerk/);
  assert.match(neu, /Zusammenfassende Meldung/);
  assert.match(neu, /EU-Privatkunde \(ohne USt-IdNr\.\)/); // CU H-6: Zweig für EU-Privatkunden
  assert.match(neu, /10\.000 €/);
  const rc = neu.slice(neu.indexOf('WAREN INS AUSLAND (nur Nicht-Kleinunternehmer)'));
  assert.ok(rc.length > 0 && rc.indexOf('art=ware_eu') > 0, 'Warenweg steht im Abschnitt nur für Nicht-Kleinunternehmer');
  assert.equal(neu.split('Was stellst du deinem Kunden im Ausland in Rechnung? 1) Dienstleistung 2) Ware (Lieferung von Gegenständen) 3) beides').length, 2, 'feste Auswahl bleibt');
  assert.equal(alt.length, T.bauen(MODS).length);
});

test('W9 Chat: Schalter-Stand aus config/features (kern_max an, fehlt = aus); Tokenbudget mit Warenweg eingehalten', () => {
  assert.equal(kiFeatureStand({ kern_max: 'an', features: { ausland_ware: 'an' } }).ausland_ware, true);
  assert.equal(kiFeatureStand({ kern_max: 'an', features: {} }).ausland_ware, false);
  assert.equal(KI_FEATURES_AN.ausland_ware, true);
  const basis = JSON.parse(readFileSync(new URL('./prompt-baseline.json', import.meta.url), 'utf8'));
  const jetzt = messen();
  for (const [name, z] of Object.entries(jetzt.zusammenstellungen)) {
    const grenze = Math.floor(basis.zusammenstellungen[name].token_gesamt * BUDGET_FAKTOR);
    const mitWare = tokenSchaetzung(name === 'bild_dokument' ? T.bildDokumentFuer(KI_FEATURES_AN) : T.bauen(ZUSAMMENSTELLUNGEN[name], KI_FEATURES_AN)) + z.token_wissensbasis;
    assert.ok(mitWare <= grenze, `${name}: ${mitWare} > ${grenze}`);
  }
});

// PHASE2-L2 K2.4: steuerfreie Umsätze § 4 Nr. 8 bis 29 (Kz 48) wie die Warenlieferungen: Erlöskonto ohne USt, Marke, Warnung mit Weg, keine geratene Kontonummer
test('L2 K2.4 DATEV: steuerfreier Umsatz § 4 Nr. 8 bis 29 mit Marke [Kz 48 Konto prüfen] und Warnung', async () => {
  const sf = BELEG('steuerfrei_4_8_29', 'R-SF', { name: 'Kundin' }, { steuerfrei_nummer: '14a', bestaetigung: { steuerfrei_4_8_29: true, datum: '2026-03-10' } });
  const r = await exportiere({ s: sf });
  assert.equal(r.status, 200);
  const z = r.zeilen.find((x) => ohne(x[10]) === 'R-SF');
  assert.ok(z, JSON.stringify(r.zeilen));
  assert.match(ohne(z[13]), /\[Kz 48 Konto prüfen\]/);
  assert.equal(ohne(z[8]), '', 'kein BU-Schlüssel');
  assert.match(r.warnung, /1 Rechnung\(en\) über steuerfreie Umsätze nach § 4 Nr\. 8 bis 29 UStG/);
});
