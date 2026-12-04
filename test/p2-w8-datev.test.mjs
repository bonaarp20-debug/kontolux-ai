// Phase 2, Paket W8 (P4 Worker): DATEV je Satz. Eine Erstattung zu einer Bestellung mit 19 und 7 %, je Satz gebucht (Schalter erstattung_anteilig), ergibt je Satz eine Zeile
// mit dem Brutto des Satzes (Konto/BU nach Satz); Summe = Rückzahlung. Zwei Teile (50,00 bestätigt, Rest 122,50) ergeben zusammen das Original je Satz. Beide Lesemodi (npm test).
// Echter Kern, In-Memory-Firestore, Belege über erstattung_zuordnen gebaut. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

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
const worker = (await import(process.env.DATEV_WORKER || '../worker.js')).default;

let aufrufNr = 0;
async function exportiere(belege, { skr = 'SKR03', ku = false, profil = REGEL, jahr = 2026 } = {}) {
  const f = fakeFirestore();
  aktuellesFs = f;
  if (profil) f.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  f.setze(`users/${UID}/profil/settings`, { datev_skr: skr, datev_bankkonto: skr === 'SKR04' ? '1800' : '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: ku ? 'Ja' : 'Nein' });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${UID}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: UID, jahr, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  const zeilen = roh.slice(2).map((x) => x.split(';').map((f, i) => (i === 1 ? f.replace(/^"|"$/g, '') : f)));
  const ohneZeit = roh.length ? [roh[0].split(';').map((x, i) => (i === 5 ? '' : x)).join(';'), ...roh.slice(1)].join('\r\n') : text;
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), ohneZeit };
}
const ohne = (s) => String(s).replace(/"/g, '');
const zeilenVon = (z, nr) => z.zeilen.filter((x) => ohne(x[10]) === nr);
// [Betrag, S/H, Konto, Gegenkonto, BU] je Zeile
const kurz = (z, nr) => zeilenVon(z, nr).map((x) => [x[0], x[1], x[6], x[7], x[8]]);
const cent = (s) => Math.round(parseFloat(String(s).replace(',', '.')) * 100);
const summeCent = (z, nr) => zeilenVon(z, nr).reduce((a, x) => a + cent(x[0]), 0);

//HELPERS
const UID = 'nutzerAnteilig0000000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % 119,00 und 7 % 53,50 = 172,50 (nach Klärung: steuer mit Positionen je Satz, Altfeld mwst_satz 'gemischt')
function ORIG(extra = {}) {
  const r = K.normalisiereEingabe({ weg: 'rechnung_v2', richtung: 'ausgang', beleg_art: 'rechnung', positionen: [{ bez: 'Ware 19', netto_cent: 10000, satz_bp: 1900 }, { bez: 'Ware 7', netto_cent: 5000, satz_bp: 700 }],
    steuerwahl: 'inland_19', rechnungsdatum: '2026-03-10', leistung: { von: '2026-03-10', bis: '2026-03-10' }, gegenpartei: { name: 'Kunde' }, zahlungen: [{ datum: '2026-03-10', betrag_cent: 17250, art: 'zahlung', kanal: 'bank' }] }, { profil: PROFIL, stichtag: '2026-11-15' });
  assert.ok(r.beleg, JSON.stringify(r.fehler));
  const legacy = { typ: 'rechnung_ausgehend', betrag: 172.5, betrag_netto: 150, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-03-10', datum: '2026-03-10', quelle: 'shopify_webhook', rechnungsnr: '#1001', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'shopify:1001', ...extra };
  return { ...legacy, schema_version: 2, steuer: { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } };
}
const ERST = (betrag, nr = 1, extra = {}) => ({ typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'shopify_webhook', absender: 'Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: `shopify:refund_${nr}`, erstattung_status: 'ohne_bezug', erstattung_grund: 'original_satz_unklar', buchungstext: `Shopify-Erstattung ${nr}`, ...extra });
let n = 0;
function umgebung(belege, { anteilig = true } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an', ...(anteilig ? { erstattung_anteilig: 'an' } : {}) } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `w8-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const pos = (st) => st.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]);
const kernAlle = (fs, ids) => K.alleWirkungen(ids.map((id) => K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL, { regeln: { plattform_erstattung: true } }).beleg), PROFIL, { regeln: { plattform_erstattung: true } });
const minderung = (ws, satz) => ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung' && w.status === 'berechnet' && w.satz_bp === satz).reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);

const REGEL = PROFIL;
const docsVon = (fs, ids) => Object.fromEntries(ids.map((id) => [id, fs.lies(P(id))]));

test('W8 DATEV je Satz: Erstattung 50,00 (Bruttoanteil) und Rest 122,50: je Teil eine Zeile je Satz mit dem Brutto des Satzes, Konto nach Satz, Summe = Rückzahlung; beide Teile zusammen = Original je Satz', async () => {
  const { rufe, fs } = umgebung({ o1: ORIG(), e1: ERST(50, 1, { rechnungsnr: 'ER1' }), e2: ERST(122.5, 2, { rechnungsnr: 'ER2', bezahlt_am: '2026-05-20', datum: '2026-05-20' }) });
  assert.equal((await rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  assert.equal((await rufe('e2', 'o1')).status, 200);
  const r = await exportiere(docsVon(fs, ['o1', 'e1', 'e2']));
  assert.equal(r.status, 200);
  const v = K.korrekturVorschlag(ORIG().steuer, 5000, { verteilung: 'brutto_anteil' });
  assert.deepEqual(zeilenVon(r, 'ER1').map((x) => [cent(x[0]), x[1], x[7]]), v.teile.map((t) => [t.brutto_cent, 'H', t.satz_bp === 1900 ? '8400' : '8300']));
  assert.equal(summeCent(r, 'ER1'), 5000);
  assert.equal(summeCent(r, 'ER2'), 12250);
  const jeKonto = (k) => ['ER1', 'ER2'].flatMap((nr) => zeilenVon(r, nr)).filter((x) => x[7] === k).reduce((a, x) => a + cent(x[0]), 0);
  assert.deepEqual([jeKonto('8400'), jeKonto('8300')], [11900, 5350], 'beide Teile zusammen = Original je Satz');
  assert.deepEqual(kurz(r, '1001').map((x) => [x[0], x[1], x[3]]), [['119,00', 'S', '8400'], ['53,50', 'S', '8300']], 'Original unverändert');
});
