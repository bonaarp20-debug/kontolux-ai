// Mischsatz A (Fixrunde S2): DATEV-Export, Erstattung einer Quelle mit 'gemischt'-Einnahmen bekommt keinen geratenen Satz. In-Memory-Firestore, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fakeFirestore } from './regel-fake-firestore.mjs';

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


const einnahme = (satz, nr, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: satz, bezahlt: true, bezahlt_am: '2026-10-05', datum: '2026-10-05', quelle: 'shopify_webhook', absender: 'k@example.com', rechnungsnr: nr, name: 'Shopify ' + nr, ...(satz === '19' ? { kategorie: 'Einnahmen 19%' } : {}), ...extra });
const erstattung = { typ: 'rechnung_eingehend', betrag: 11.9, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-10-10', datum: '2026-10-10', quelle: 'shopify_webhook', absender: 'Shopify-Kunde', rechnungsnr: 'R1', name: 'Shopify-Erstattung' };
const zeileR = (x) => x.zeilen.filter((z) => ohne(z[10]) === 'R1').map((z) => [z[0], z[1], z[6], z[7], z[8], z[13] || '']);

test('S2: Erstattung neben einer gemischten Einnahme derselben Quelle: kein geratener Satz (Erlöskonto und Steuerschlüssel unterscheiden sich von der Erstattung ohne gemischte Einnahme), Warnung', async () => {
  const mit = await exportiere({ e1: einnahme('19', '#1'), e2: einnahme('gemischt', '#2'), r1: erstattung });
  const vorher = await exportiere({ e1: einnahme('19', '#1'), r1: erstattung });
  assert.equal(mit.status, 200); assert.equal(vorher.status, 200);
  assert.equal(zeileR(vorher).length, 1, 'Gegenprobe: ohne gemischte Einnahme wird die Erstattung mit dem Satz der Quelle gebucht');
  assert.equal(zeileR(mit).length, 1);
  assert.notDeepEqual(zeileR(mit), zeileR(vorher), JSON.stringify([zeileR(mit), zeileR(vorher)]));
  assert.ok(/Steuersatz prüfen|ohne Satz|Satz/.test(mit.warnung + JSON.stringify(zeileR(mit))), mit.warnung);
  assert.match(mit.warnung, /mehreren Steuersätzen/, 'die gemischte Einnahme selbst steht nicht im Stapel, mit Warnung');
});
