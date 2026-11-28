// Stufe 2b-II (Worker), W5: DATEV-Export mit Fremdwährung. Nach dem Kursnachtrag bucht der Export eine Einnahme in Fremdwährung wie eine Euro-Einnahme (Altfelder in Euro); die
// Kursdifferenz steht als eigene Zeile auf den Konten für Währungsumrechnung (SKR03 2150/2660, SKR04 6880/4840, nach Sekundärquelle, OFFEN O6); Erstattungen in Fremdwährung laufen über B-1 mit
// dem Ursprungsanteil, die Differenz zum Abfluss als Kursdifferenz-Zeile; vorläufige Belege bleiben draußen und stehen in der Warnung; Notaus (Schalter fremdwaehrung aus): keine Kursdifferenz-Zeilen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { KURSDIFFERENZ_KONTEN, datevKursdifferenzEinnahme, datevKursdifferenzErstattung, FREMD_NICHT_EXPORTIERBAR } from '../regel/datev-export-regeln.js';

const UID = 'nutzerFremdDatev00000001';
const REGEL = {
  version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-11-14T08:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2024-01-01', art: 'ist' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2024-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }],
};
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub, ABO_KV: kvStub, PDF_RESULTS: kvStub };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let aktuellesFs = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: UID, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuellesFs.fetchFn(input, init);
};
const worker = (await import('../worker.js')).default;

let aufrufNr = 0;
async function exportiere(belege, { skr = 'SKR03', features = ['erstattung_korrektur', 'fremdwaehrung'], agb = true, profil = REGEL } = {}) {
  const f = fakeFirestore();
  aktuellesFs = f;
  f.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  f.setze(`users/${UID}/profil/settings`, { datev_skr: skr, datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  if (features.length) f.setze('config/features', { kern_max: 'an', features: Object.fromEntries(features.map((n) => [n, 'an'])), version: 1, schema: 1 });
  if (features.length && agb) f.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${UID}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: UID, jahr: 2026, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  const zeilen = roh.slice(2).map((x) => x.split(';').map((v, i) => (i === 1 ? v.replace(/^"|"$/g, '') : v)));
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}
const ohne = (s) => String(s).replace(/"/g, '');
const kurz = (z, nr) => z.zeilen.filter((x) => ohne(x[10]) === nr).map((x) => [x[0], x[1], x[6], x[7], x[8]]); // Betrag, S/H, Konto, Gegenkonto, BU

const FREMD = (extra = {}) => ({ version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: '1.1202', kurs_quelle: 'bmf_monat', kurs_monat: '2026-10', kurs_bezug: 'leistung', status: 'endgueltig', euro_cent: 5312, plattform: { euro_brutto_cent: 5120 }, ...extra });
const einnahmeEuro = (nr, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 53.12, betrag_netto: 44.64, mwst_satz: '19', kategorie: 'Einnahmen 19%', datum: '2026-10-15', bezahlt: true, bezahlt_am: '2026-10-15', rechnungsnr: nr, absender: 'Kunde', quelle: 'stripe_webhook', createdAt: '2026-10-15T09:00:00.000Z', ...extra });
const einnahmeUsd = (nr, fremd = {}, extra = {}) => einnahmeEuro(nr, { buchungstext: 'pi_1 · Umgerechnet aus 59,50 USD zum Monatskurs des Bundesfinanzministeriums für Oktober 2026 (1 EUR = 1,1202 USD)', fremd: FREMD(fremd), ...extra });

test('Einheiten: Kursdifferenz einer Einnahme (negativ = Aufwand, positiv = Ertrag, Brutto oder Netto plus Gebühr, ohne Gutschrift offen), Konten je Kontenrahmen', () => {
  assert.deepEqual(KURSDIFFERENZ_KONTEN.SKR03, { aufwand: '2150', ertrag: '2660' });
  assert.deepEqual(KURSDIFFERENZ_KONTEN.SKR04, { aufwand: '6880', ertrag: '4840' });
  assert.deepEqual(datevKursdifferenzEinnahme(FREMD(), 5312), { cent: 192, art: 'aufwand' });
  assert.deepEqual(datevKursdifferenzEinnahme(FREMD({ plattform: { euro_brutto_cent: 5350 } }), 5312), { cent: 38, art: 'ertrag' });
  assert.deepEqual(datevKursdifferenzEinnahme(FREMD({ plattform: { euro_netto_cent: 5000, gebuehr_euro_cent: 120 } }), 5312), { cent: 192, art: 'aufwand' }, 'Netto plus Gebühr = 51,20; die Gebühr steht nicht in der Differenz');
  assert.equal(datevKursdifferenzEinnahme(FREMD({ plattform: { euro_brutto_cent: 5312 } }), 5312), null, 'keine Differenz');
  assert.deepEqual(datevKursdifferenzEinnahme(FREMD({ plattform: undefined }), 5312), { offen: true });
  assert.deepEqual(datevKursdifferenzEinnahme(FREMD({ plattform: { euro_netto_cent: 5000 } }), 5312), { offen: true }, 'Netto ohne Gebührenangabe: keine Differenz (die Gebühr wäre sonst Kursdifferenz)');
  assert.equal(datevKursdifferenzEinnahme(FREMD({ status: 'vorlaeufig_kurs_fehlt' }), 5312), null);
  assert.equal(datevKursdifferenzEinnahme(FREMD(), 9999), null, 'Altfeld passt nicht zum Euro-Betrag: nichts buchen');
  assert.deepEqual(datevKursdifferenzErstattung({ rueckzahlung: { betrag_cent: 2656, abfluss_cent: 2600 } }), { cent: 56, art: 'ertrag' });
  assert.deepEqual(datevKursdifferenzErstattung({ rueckzahlung: { betrag_cent: 2656, abfluss_cent: 2700 } }), { cent: 44, art: 'aufwand' });
  assert.equal(datevKursdifferenzErstattung({ rueckzahlung: { betrag_cent: 2656 } }), null);
  assert.equal(datevKursdifferenzErstattung({ rueckzahlung: { betrag_cent: 2656, abfluss_cent: 2656 } }), null);
  assert.ok(FREMD_NICHT_EXPORTIERBAR.includes('vorlaeufig_kurs_fehlt') && !FREMD_NICHT_EXPORTIERBAR.includes('endgueltig'));
});

test('Einnahme in USD nach dem Nachtrag: wie eine Euro-Einnahme gebucht (Euro-Betrag zum BMF-Kurs), dazu eine Kursdifferenz-Zeile Aufwand auf 2150 (Gutschrift 51,20 gegen 53,12); Warnung nennt die Konten', async () => {
  const r = await exportiere({ a: einnahmeUsd('U1'), b: einnahmeEuro('E1') });
  assert.equal(r.status, 200);
  const euro = kurz(r, 'E1');
  const usd = kurz(r, 'U1');
  assert.equal(euro.length, 1);
  assert.deepEqual(usd[0], euro[0], 'gleiche Zeile wie die Euro-Einnahme');
  assert.deepEqual(usd[1], ['1,92', 'H', '1200', '2150', '']);
  assert.equal(usd.length, 2);
  assert.match(r.warnung, /1 Kursdifferenz\(en\) aus der Umrechnung von Fremdwährung stehen auf den Konten 2150 \(Aufwand\) und 2660 \(Ertrag\)/);
});

test('Kursgewinn: Ertrag auf 2660 (Soll Bank); SKR04: 6880 und 4840', async () => {
  const r = await exportiere({ a: einnahmeUsd('U2', { plattform: { euro_brutto_cent: 5350 } }) });
  assert.deepEqual(kurz(r, 'U2')[1], ['0,38', 'S', '1200', '2660', '']);
  const r4 = await exportiere({ a: einnahmeUsd('U3'), b: einnahmeUsd('U4', { plattform: { euro_brutto_cent: 5350 } }) }, { skr: 'SKR04' });
  assert.equal(kurz(r4, 'U3')[1][3], '6880');
  assert.equal(kurz(r4, 'U4')[1][3], '4840');
});

test('Notaus: Schalter fremdwaehrung aus (oder ohne Zustimmung): keine Kursdifferenz-Zeile, die Einnahme steht weiter in Euro im Stapel', async () => {
  for (const o of [{ features: ['erstattung_korrektur'] }, { agb: false }]) {
    const r = await exportiere({ a: einnahmeUsd('U1') }, o);
    assert.equal(kurz(r, 'U1').length, 1, JSON.stringify(o));
    assert.doesNotMatch(r.warnung, /Kursdifferenz/);
  }
});

test('Ohne Euro-Gutschrift der Plattform: keine Kursdifferenz, Warnung mit Beleg (Differenz fehlt im Stapel)', async () => {
  const r = await exportiere({ a: einnahmeUsd('U5', { plattform: undefined }) });
  assert.equal(kurz(r, 'U5').length, 1);
  assert.match(r.warnung, /1 Beleg\(e\) in Fremdwährung ohne Euro-Betrag der Plattform: keine Kursdifferenz im Stapel \(U5\)/);
});

test('Vorläufige Belege (fremd.status vorlaeufig_kurs_fehlt) bleiben draußen und stehen in der Warnung, auch ohne den Hinweistext im Buchungstext; Mischsatz und Managed Markets ebenso', async () => {
  const r = await exportiere({ a: einnahmeUsd('V1', { status: 'vorlaeufig_kurs_fehlt', kurs: null }), b: einnahmeUsd('V2', { status: 'mischsatz' }), c: einnahmeUsd('V3', { status: 'klaerung_managed_markets' }), d: einnahmeEuro('E1') });
  assert.equal(kurz(r, 'V1').length + kurz(r, 'V2').length + kurz(r, 'V3').length, 0);
  assert.equal(kurz(r, 'E1').length, 1);
  assert.match(r.warnung, /3 Plattformbeleg\(e\) in Fremdwährung ohne endgültigen Kurs stehen NICHT im Stapel/);
});

test('Ohne Feld fremd bleibt alles wie vor 2b-II: Beleg mit Fremdwährungs-Hinweistext ausgelassen (Text der Stufe 1), Euro-Belege unverändert', async () => {
  const hinweis = 'Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.';
  const r = await exportiere({ a: einnahmeEuro('H1', { buchungstext: hinweis, betrag: 59.5, mwst_satz: 'keine', kategorie: undefined }), b: einnahmeEuro('E1') });
  assert.equal(kurz(r, 'H1').length, 0);
  assert.match(r.warnung, /1 Plattformbeleg\(e\) in Fremdwährung wurden NICHT exportiert/);
  assert.doesNotMatch(r.warnung, /ohne endgültigen Kurs/);
});

// Erstattung in Fremdwährung als Korrekturbeleg (wie sie der Worker schreibt)
const erstLegacy = (nr, betrag, extra = {}) => ({ typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', datum: '2026-11-12', bezahlt: true, bezahlt_am: '2026-11-12', rechnungsnr: nr, absender: 'Stripe-Kunde', quelle: 'stripe_webhook', createdAt: '2026-11-12T09:00:00.000Z', ...extra });
function korrektur(nr, origId, orig, ursprungsanteilCent, abflussCent, extra = {}) {
  const planDoc = erstLegacy(nr, ursprungsanteilCent / 100, { erstattung: true, ursprung_id: origId });
  const p = K.migrationsPlan([{ ...planDoc, id: 'erst_' + nr }, { ...orig, id: origId }], REGEL, { kern_version: K.KERN_VERSION });
  const steuer = p.plan.eintraege[0].schreibe.steuer;
  assert.equal(steuer.beleg_art, 'gutschrift_erteilt');
  const leg = erstLegacy(nr, (abflussCent ?? ursprungsanteilCent) / 100, { erstattung: true, ursprung_id: origId, ...extra });
  if (abflussCent !== undefined) steuer.rueckzahlung = { ...steuer.rueckzahlung, abfluss_cent: abflussCent };
  steuer.migration = { ...steuer.migration, legacy_hash: K.legacyHash(leg) };
  return { ...leg, schema_version: 2, steuer };
}

test('Erstattung in USD (G17): B-1 mit dem Ursprungsanteil 26,56, dazu Kursdifferenz-Zeile Ertrag 0,56 (Abfluss 26,00 kleiner); Warnung nennt die Konten', async () => {
  const orig = einnahmeUsd('U1');
  const r = await exportiere({ o1: orig, e1: korrektur('RE1', 'o1', orig, 2656, 2600) });
  assert.equal(r.status, 200, r.warnung);
  const z = kurz(r, 'RE1');
  assert.equal(z.length, 2);
  assert.equal(z[0][0], '26,56');
  assert.equal(z[0][1], 'H');
  assert.deepEqual(z[1], ['0,56', 'S', '1200', '2660', '']);
  assert.match(r.warnung, /Kursdifferenz/);
  // Abfluss größer als der Ursprungsanteil: Aufwand
  const r2 = await exportiere({ o1: orig, e1: korrektur('RE2', 'o1', orig, 2656, 2700) });
  assert.deepEqual(kurz(r2, 'RE2')[1], ['0,44', 'H', '1200', '2150', '']);
  // ohne Abfluss: keine Zeile
  const r3 = await exportiere({ o1: orig, e1: korrektur('RE3', 'o1', orig, 2656) });
  assert.equal(kurz(r3, 'RE3').length, 1);
  // Notaus: keine Kursdifferenz-Zeile, B-1 unverändert
  const r4 = await exportiere({ o1: orig, e1: korrektur('RE4', 'o1', orig, 2656, 2600) }, { features: ['erstattung_korrektur'] });
  assert.equal(kurz(r4, 'RE4').length, 1);
});

test('Restbetragsregel (G13): 50 + 50 auf 100 gebucht: Warnung zur 1-Cent-Abweichung zwischen DATEV (USt je Zeile) und Kontolux (genau das Original), keine Zusatzbuchung', async () => {
  const orig = einnahmeEuro('R1', { betrag: 100, betrag_netto: 84.03 });
  const r = await exportiere({ o1: orig, e1: korrektur('RA', 'o1', orig, 5000), e2: korrektur('RB', 'o1', orig, 5000, undefined, { datum: '2026-11-13', bezahlt_am: '2026-11-13' }) });
  assert.equal(r.status, 200);
  assert.equal(kurz(r, 'RA').length + kurz(r, 'RB').length, 2, 'je eine Zeile, keine Zusatzbuchung');
  assert.match(r.warnung, /Zu 1 Verkauf\/Verkäufen wurde die Erstattung in mehreren Teilen bis zum vollen Betrag zurückgezahlt/);
  // glatte Einzelerstattung: keine Warnung
  const r2 = await exportiere({ o1: einnahmeEuro('R2', { betrag: 119, betrag_netto: 100 }), e1: korrektur('RC', 'o1', einnahmeEuro('R2', { betrag: 119, betrag_netto: 100 }), 5950) });
  assert.doesNotMatch(r2.warnung, /mehreren Teilen/);
});
