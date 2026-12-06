// Integrationen Stufe 2b-I, S4: DATEV-Export der Plattform-Erstattungen. Mit Schalter erstattung_korrektur: Korrekturbeleg über den Korrekturweg B-1 mit dem Satz aus dem
// Beleg, kein geratener Satz der letzten Einnahme mehr, Erstattungen ohne Bezug mit Marke und Warnung. Ohne Schalter: unverändert. In-Memory-Firestore, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerErstattung0000001';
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
async function exportiere(belege, { ku = false, schalter = false, agb = true, kern = 'an' } = {}) {
  const f = fakeFirestore();
  aktuellesFs = f;
  f.setze(`users/${UID}/steuerprofil/aktuell`, ku ? { ...REGEL, status_verlauf: REGEL.status_verlauf.map((e) => ({ ...e, status: 'ku' })) } : REGEL); // A2: Profil passt zum Profilfeld (Status je Beleg aus dem Profil)
  f.setze(`users/${UID}/profil/settings`, { datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: ku ? 'Ja' : 'Nein' });
  if (schalter) f.setze('config/features', { kern_max: kern, features: { erstattung_korrektur: 'an' }, version: 1, schema: 1 });
  if (schalter && agb) f.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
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
const zeilenVon = (z, nr) => z.zeilen.filter((x) => ohne(x[10]) === nr);
const kurz = (z, nr) => zeilenVon(z, nr).map((x) => [x[0], x[1], x[6], x[7], x[8]]); // Betrag, S/H, Konto, Gegenkonto, BU

const einnahme = (nr, satz, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: satz === '7' ? 107 : 119, mwst_satz: satz, kategorie: satz === '7' ? 'Einnahmen 7%' : 'Einnahmen 19%', datum: '2026-03-10', bezahlt: true, bezahlt_am: '2026-03-10', rechnungsnr: nr, absender: 'Kunde', quelle: 'stripe_webhook', createdAt: '2026-03-10T09:00:00.000Z', ...extra });
const erstLegacy = (nr, betrag, extra = {}) => ({ typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', datum: '2026-06-20', bezahlt: true, bezahlt_am: '2026-06-20', rechnungsnr: nr, absender: 'Stripe-Kunde', quelle: 'stripe_webhook', createdAt: '2026-06-20T09:00:00.000Z', ...extra });
// Erstattung als Korrekturbeleg, wie Worker-Webhook (regel/erstattung-korrektur.js) und Umstellung ihn schreiben: Altfelder plus steuer aus dem Kern
function erstattungKorrektur(nr, origId, orig, betrag, extra = {}) {
  const leg = erstLegacy(nr, betrag, { erstattung: true, ursprung_id: origId, ...extra });
  const p = K.migrationsPlan([{ ...leg, id: 'erst_' + nr }, { ...orig, id: origId }], REGEL, { kern_version: K.KERN_VERSION });
  const steuer = p.plan.eintraege[0].schreibe.steuer;
  assert.equal(steuer.beleg_art, 'gutschrift_erteilt');
  steuer.migration = { ...steuer.migration, legacy_hash: K.legacyHash(leg) };
  return { ...leg, schema_version: 2, steuer };
}

test('Schalter aus: Erstattung ohne Steuerteil wird wie heute als Erlösschmälerung mit dem Satz der letzten Einnahme der Quelle gebucht (8400, geraten)', async () => {
  const r = await exportiere({ o1: einnahme('R1', '19'), e1: erstLegacy('RE1', 59.5) });
  assert.equal(r.status, 200);
  assert.deepEqual(kurz(r, 'RE1').map((x) => x[3]), ['8400']);
  assert.doesNotMatch(r.warnung, /Erstattung/);
});

test('Schalter aus: auch ein Korrekturbeleg mit Altfeld bezahlt:true bleibt im Ratepfad (Verhalten unverändert, Fund F6)', async () => {
  const orig = einnahme('R2', '7');
  const r = await exportiere({ o1: orig, o0: einnahme('R0', '19', { datum: '2026-04-01', bezahlt_am: '2026-04-01' }), e1: erstattungKorrektur('RE2', 'o1', orig, 53.5) });
  assert.deepEqual(kurz(r, 'RE2').map((x) => x[3]), ['8400'], 'heute: der Satz der letzten Einnahme (19 %) statt 7 %');
});

test('Schalter an: Korrekturbeleg läuft über B-1 mit dem Satz aus dem Beleg (7 %), nicht mit dem Satz der letzten Einnahme (19 %); Datum und Betrag der Rückzahlung', async () => {
  const orig = einnahme('R2', '7');
  const r = await exportiere({ o1: orig, o0: einnahme('R0', '19', { datum: '2026-04-01', bezahlt_am: '2026-04-01' }), e1: erstattungKorrektur('RE2', 'o1', orig, 53.5) }, { schalter: true });
  assert.equal(r.status, 200);
  assert.deepEqual(kurz(r, 'RE2'), [['53,50', 'H', '1200', '8300', '']]);
  assert.equal(ohne(zeilenVon(r, 'RE2')[0][9]), '2006', 'Belegdatum = Tag der Rückzahlung');
  assert.match(ohne(zeilenVon(r, 'RE2')[0][13]), /\[Storno\]$/);
  assert.match(r.warnung, /Kz 183/);
  assert.match(r.warnung, /Der Gewinn ist gleich/);
});

test('Schalter an: Teilerstattung 59,50 zu 119 (19 %) bucht 59,50 auf 8400, Original bleibt im Stapel', async () => {
  const orig = einnahme('R3', '19');
  const r = await exportiere({ o1: orig, e1: erstattungKorrektur('RE3', 'o1', orig, 59.5) }, { schalter: true });
  assert.deepEqual(kurz(r, 'R3'), [['119,00', 'S', '1200', '8400', '']]);
  assert.deepEqual(kurz(r, 'RE3'), [['59,50', 'H', '1200', '8400', '']]);
  assert.match(ohne(zeilenVon(r, 'RE3')[0][13]), /\[Storno\]$/, 'B-1 (Gegenbuchung), nicht der Ratepfad (Erlösschmälerung ohne Marke)');
  assert.match(r.warnung, /Kz 183/);
});

test('Schalter an: Erstattung ohne Steuerteil (Altfall, kein Bezug) wird nie mehr mit geratenem Satz gebucht: Ausgabe ohne Schlüssel, Marke [Erstattung ohne Bezug], Warnung mit Belegnummer', async () => {
  const r = await exportiere({ o1: einnahme('R1', '19'), e1: erstLegacy('RE1', 59.5) }, { schalter: true });
  assert.equal(r.status, 200);
  const z = zeilenVon(r, 'RE1');
  assert.equal(z.length, 1);
  assert.notEqual(z[0][7], '8400', 'kein geratener Erlöskonto-Satz');
  assert.equal(z[0][8], '', 'kein Steuerschlüssel');
  assert.match(ohne(z[0][13]), /\[Erstattung ohne Bezug\]$/);
  assert.match(r.warnung, /1 Erstattung\(en\) ohne Bezug/);
  assert.match(r.warnung, /RE1/);
});

test('Schalter an, Korrekturbeleg, aber das Original ist gelöscht (nicht im Stapel): Ausgabe mit Marke [Erstattung ohne Bezug], nicht geraten', async () => {
  const orig = einnahme('R4', '19');
  const r = await exportiere({ o1: { ...orig, deleted: true }, e1: erstattungKorrektur('RE4', 'o1', orig, 59.5) }, { schalter: true });
  const z = zeilenVon(r, 'RE4');
  assert.equal(z.length, 1);
  assert.match(ohne(z[0][13]), /\[Erstattung ohne Bezug\]$/);
  assert.match(r.warnung, /RE4/);
});

test('Schalter an, Kleinunternehmer: Erstattung bleibt wie bisher auf dem KU-Erlöskonto ohne Schlüssel (gewinngleich, ohne Steuer)', async () => {
  const ko = einnahme('K1', 'keine', { betrag: 100, kategorie: 'Einnahmen steuerfrei' });
  const mit = await exportiere({ o1: ko, e1: erstLegacy('KE1', 30) }, { ku: true, schalter: true });
  const aus = await exportiere({ o1: ko, e1: erstLegacy('KE1', 30) }, { ku: true });
  assert.deepEqual(kurz(mit, 'KE1'), kurz(aus, 'KE1'));
  assert.equal(kurz(mit, 'KE1').length, 1);
  assert.equal(kurz(mit, 'KE1')[0][4], '');
});

test('Schalter an, aber ohne Zustimmung zur AGB-Fassung oder bei kern_max aus: wie aus (Ratepfad)', async () => {
  const orig = einnahme('R2', '7');
  const belege = { o1: orig, o0: einnahme('R0', '19', { datum: '2026-04-01', bezahlt_am: '2026-04-01' }), e1: erstattungKorrektur('RE2', 'o1', orig, 53.5) };
  const ohneAgb = await exportiere(belege, { schalter: true, agb: false });
  assert.deepEqual(kurz(ohneAgb, 'RE2').map((x) => x[3]), ['8400']);
  const ohneKern = await exportiere(belege, { schalter: true, kern: 'aus' });
  assert.deepEqual(kurz(ohneKern, 'RE2').map((x) => x[3]), ['8400']);
});

test('Schalter an: Belege ohne Plattform-Erstattung bleiben byte-gleich zu ausgeschaltet; mit Kleinunternehmer-Erstattung im Stapel (Schalter wird gelesen) ebenso', async () => {
  const belege = { o1: einnahme('R1', '19'), o2: einnahme('R7', '7'), a1: { typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: '19', kategorie: 'Bürobedarf', datum: '2026-05-10', bezahlt: true, bezahlt_am: '2026-05-10', rechnungsnr: 'E1', absender: 'X' } };
  const mit = await exportiere(belege, { schalter: true });
  const aus = await exportiere(belege);
  assert.deepEqual(mit.zeilen, aus.zeilen);
  assert.equal(mit.warnung, aus.warnung);
  const mitE = { ...belege, e1: erstLegacy('KE1', 30) };
  const m2 = await exportiere(mitE, { schalter: true, ku: true });
  const a2 = await exportiere(mitE, { ku: true });
  assert.ok(m2.zeilen.length > 0);
  assert.deepEqual(m2.zeilen, a2.zeilen);
  assert.equal(m2.warnung, a2.warnung);
});

// Notaus (Korrekturrunde N3): vom Webhook-Weg geschriebene Korrekturbelege (herkunft.weg = Quelle) bucht der Export auch bei ausgeschaltetem Schalter über B-1
function webhookKorrektur(nr, origId, orig, betrag) {
  const b = erstattungKorrektur(nr, origId, orig, betrag);
  b.steuer.herkunft = { ...b.steuer.herkunft, weg: 'stripe_webhook' };
  return b;
}
test('N3 Notaus: Schalter wieder aus, schon geschriebener Korrekturbeleg des Webhook-Wegs wird weiter über B-1 mit dem Satz aus dem Beleg gebucht (7 %), kein geratener Satz', async () => {
  const orig = einnahme('R2', '7');
  const r = await exportiere({ o1: orig, o0: einnahme('R0', '19', { datum: '2026-04-01', bezahlt_am: '2026-04-01' }), e1: webhookKorrektur('RE2', 'o1', orig, 53.5) });
  assert.deepEqual(kurz(r, 'RE2'), [['53,50', 'H', '1200', '8300', '']]);
  assert.match(ohne(zeilenVon(r, 'RE2')[0][13]), /\[Storno\]$/);
});
test('N5: umgestellte Erstattung (weg migration, im Archiv auf offen) löst ohne Schalter die neue Kz-183-Warnung nicht aus', async () => {
  const orig = einnahme('R2', '19');
  const e = erstattungKorrektur('RE2', 'o1', orig, 59.5);
  const r = await exportiere({ o1: orig, e1: { ...e, bezahlt: false } });
  assert.deepEqual(kurz(r, 'RE2'), [['59,50', 'H', '1200', '8400', '']]);
  assert.doesNotMatch(r.warnung, /Kz 183/);
});
