// Klärungsweg P5b: DATEV-Export von Belegen, die durch eine Entscheidung je Zeile entstanden sind (Gebühr mit deutscher Umsatzsteuer, Einnahme-Sammelbeleg) und nach dem Rückzug des Tages.
// Beide Lesemodi (voll und zeitraum, DATEV_LESEMODUS). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
const IMP = importIdOrakel({});
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let aktuell = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: UID, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuell.fetchFn(input, init);
};
const worker = (await import('../worker.js')).default;
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), KV: { get: async () => null, put: async () => {}, delete: async () => {} }, AUTH_SALT: 'x' };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: 'R1', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', datum: '2026-10-10' };
let ipZaehler = 0;
async function export_(fs) {
  aktuell = fs;
  const r = await worker.fetch(new Request('https://worker.test/datev-export', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++ipZaehler % 250) + 1}` }, body: JSON.stringify({ userId: UID, jahr: 2026, token: 'tok' }) }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  return { status: r.status, zeilen: text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2).map((x) => x.split(';').slice(0, 11).join(';')), warn: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };
const DE = { code: 'DE', quelle: 'karte' };
const einrichten = (fs) => { fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG); fs.setze(P.settings, { ...fs.lies(P.settings), datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' }); return fs; };
const post = (fs) => async (b) => { const r = await regelPlattformbericht(structuredClone(b), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };

const zeileU = zeile({ ref: 'txn_TEST_0201', brutto: -1190, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT' });
async function mitEntscheidung() {
  const fs = einrichten(welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' }));
  const b = await post(fs)(anfrage('buchen', [zeileU], { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG } }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  return fs;
}
const entscheide = (fs) => post(fs)({ aktion: 'zeile_entscheiden', anfrage_id: anfrageId('DE'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, z: zeileU.z,
  entscheidung: { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, bestaetigungen: { gebuehr_steuerart: { wert: 'DE_UST_AUSGEWIESEN', hinweis_version: '2026-11-1', gebuehr_summe_cent: 1190 } } });

test('DATEV: die Gebühr aus einer Entscheidung je Zeile (11,90 € brutto, deutsche Umsatzsteuer) steht im Stapel; vorher nicht; nach dem Rückzug des Tages wieder nicht, ohne Warnung zu PBS oder Storno', async () => {
  const ohne = await export_(einrichten(welt({ config: CONFIG, steuerart: 'DE_UST_AUSGEWIESEN' })));
  const fs = await mitEntscheidung();
  const vor = await export_(fs);
  assert.deepEqual(vor.zeilen, ohne.zeilen, 'vor der Entscheidung ändert der Import nichts');
  const r = await entscheide(fs);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  const neu = nach.zeilen.filter((l) => !vor.zeilen.includes(l));
  assert.deepEqual(neu.map((l) => l.split(';')[0]), ['11,90'], nach.zeilen.join('\n') + nach.warn);
  const z = await post(fs)({ aktion: 'zurueckziehen', anfrage_id: anfrageId('DZ'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG });
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const ende = await export_(fs);
  assert.deepEqual(ende.zeilen, ohne.zeilen);
  assert.equal(ende.warn.includes('PBS-'), false, ende.warn);
  assert.equal(ende.warn.includes('Storno'), false, ende.warn);
});

test('DATEV: Einnahme-Sammelbeleg aus einer Entscheidung (Steuerfall unbekannt) erscheint wie jeder Bericht-Einnahmebeleg als eine Zeile mit der Belegnummer PB-…, ohne Warnung zu mehreren Steuersätzen', async () => {
  const fs = einrichten(welt({ config: CONFIG, steuerart: 'UNKLAR' }));
  const e = zeile({ ref: 'txn_TEST_0202', brutto: 2000, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT' });
  assert.equal((await post(fs)(anfrage('buchen', [e], { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG } }))).status, 200);
  const vor = await export_(fs);
  const r = await post(fs)({ aktion: 'zeile_entscheiden', anfrage_id: anfrageId('DF'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, z: e.z, entscheidung: { art: 'buchen_als', ziel: 'verkauf', bestaetigt: true }, bestaetigungen: { einnahme_fehlt: true } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  const neu = nach.zeilen.filter((l) => !vor.zeilen.includes(l));
  assert.equal(neu.length, 1, neu.join('\n') + nach.warn);
  assert.ok(neu[0].startsWith('20,00;') && neu[0].includes('"PB-'), neu[0]);
  assert.ok(!/mehrere Steuers|nicht im Stapel/.test(nach.warn), nach.warn);
});
