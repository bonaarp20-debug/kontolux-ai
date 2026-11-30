// Mischsatz B: DATEV-Export eines Belegs in Variante B (Altfeld gemischt, Kern-Positionen je Satz): eine Zeile je Satz mit gleicher Belegnummer, Erlöskonten je Satz,
// keine feste Kategorie. Gegenprobe: derselbe Beleg im Stand von Variante A (gemischt ohne Aufteilung) bleibt draußen. In-Memory-Firestore, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import * as K from '../steuerkern/index.js';
import { mischsatzBEntscheiden, mischsatzBEingabe, MISCHSATZ_B_HINWEIS } from '../regel/mischsatz-b.js';
import { plattformAuswerten } from '../regel/plattform.js';
import { bestellungB } from './mischsatz-b-helfer.mjs';

const UID = 'nutzerMischsatz00000001';
const REGEL = {
  version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-11-14T08:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2024-01-01', art: 'soll' }],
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



// Beleg in Variante B, so wie ihn der Worker schreibt: Altfelder plus Steuerteil aus dem Kern (Eingabe mit Positionen je Satz)
function belegB(payload = bestellungB(), nr = '#4001') {
  const daten = plattformAuswerten('shopify', payload, { ref: 'shopify:1', waehrung: 'EUR', leistungDatum: '2026-10-26', leistungHerkunft: 'bestelldatum' }).daten;
  const e = mischsatzBEntscheiden({ payload, daten });
  assert.equal(e.b, true, JSON.stringify(e));
  const eingabe = mischsatzBEingabe({ weg: 'shopify_webhook', richtung: 'ausgang', steuerwahl: 'weiss_nicht', betrag: { cent: e.brutto_cent, art: 'brutto' }, herkunft: 'plattform', erfasst_am: '2026-10-27', zahlung: { datum: '2026-10-26', betrag_cent: e.brutto_cent } }, e);
  const r = K.normalisiereEingabe(eingabe, { profil: REGEL, stichtag: '2026-10-27' });
  assert.ok(r.beleg, JSON.stringify(r.pflichtfeld_fehler));
  const legacy = { typ: 'rechnung_ausgehend', betrag: e.brutto_cent / 100, betrag_netto: e.netto_cent / 100, mwst_satz: 'gemischt', datum: '2026-10-26', bezahlt: true, bezahlt_am: '2026-10-26' };
  const steuer = { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } };
  return { ...legacy, quelle: 'shopify_webhook', absender: 'k@example.com', rechnungsnr: nr, name: `Shopify: Bestellung ${nr}`, buchungstext: `Shopify-Bestellung ${nr} · ${MISCHSATZ_B_HINWEIS}`, schema_version: 2, steuer };
}

test('Variante B im DATEV-Export (SKR03): zwei Zeilen mit gleicher Belegnummer (DATEV bereinigt #4001 zu 4001, die Originalnummer steht in Beleginfo 1), 8400 (19 %) und 8300 (7 %), Summe = Belegbrutto, keine Warnung zu mehreren Steuersätzen', async () => {
  const x = await exportiere({ b1: belegB() });
  assert.equal(x.status, 200);
  const z = kurz(x, '4001');
  assert.equal(z.length, 2, JSON.stringify(z));
  assert.deepEqual(z.map((r) => r[3]).sort(), ['8300', '8400']);
  assert.equal(summeCent(x, '4001'), 3450);
  assert.deepEqual(z.map((r) => [cent(r[0]), r[3]]).sort(), [[1070, '8300'], [2380, '8400']]);
  assert.ok(!/mehreren Steuersätzen/.test(x.warnung), x.warnung);
  assert.ok(zeilenVon(x, '4001').every((r) => ohne(r[21]) === '#4001'), 'Originalnummer in Beleginfo');
});

test('Variante B im DATEV-Export (SKR04): Erlöskonten 4400 und 4300', async () => {
  const x = await exportiere({ b1: belegB() }, { skr: 'SKR04' });
  assert.deepEqual(kurz(x, '4001').map((r) => r[3]).sort(), ['4300', '4400']);
  assert.equal(summeCent(x, '4001'), 3450);
});

test('Gegenprobe Variante A: derselbe Beleg ohne Aufteilung (gemischt, ohne steuer) bleibt aus dem Stapel, mit Warnung', async () => {
  const b = belegB();
  const a = { ...b }; delete a.steuer; delete a.schema_version; delete a.datum;
  const normal = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-05', datum: '2026-10-05', quelle: 'shopify_webhook', absender: 'k@example.com', rechnungsnr: 'X1', name: 'Shopify X1' };
  const x = await exportiere({ a1: a, n1: normal }); // zweiter, normaler Beleg, damit der Stapel nicht leer ist
  assert.equal(x.status, 200);
  assert.equal(zeilenVon(x, 'X1').length, 1);
  assert.equal(zeilenVon(x, '4001').length, 0);
  assert.match(x.warnung, /mehreren Steuersätzen/);
});
