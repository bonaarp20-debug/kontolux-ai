// Phase-1-Merge, Zusammenspiel: Kern -29 (Bericht-Storno), Mischsatz B und DATEV im selben Konto. Der Rückzug eines Berichtsimports nimmt NUR das Paar (Berichtbeleg und Storno) aus dem Stapel;
// ein Mischsatz-B-Beleg (zwei Zeilen, 8400 und 8300) bleibt unverändert, und seine Voranmeldungswerte (Kz 81 und Kz 86) bleiben getrennt. Beide Lesemodi (DATEV_LESEMODUS). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { appKorrektur } from './integr-s3-bericht-storno-helfer.mjs';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, PROFIL_KU, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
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

const LAUF = async (art, tage, { skr = 'SKR03', profil } = {}) => {
  const fs = welt({ steuerart: art, ...(profil ? { profil } : {}) }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  fs.setze(P.settings, { ...fs.lies(P.settings), datev_skr: skr, datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  const post = async (b) => { const r = await regelPlattformbericht(structuredClone(b), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
  const unklar = art === 'UNKLAR';
  for (const t of tage) {
    const b = await post(anfrage('buchen', [zeile({ ref: `txn_TEST_${t}`, brutto: 11900, gebuehr: unklar ? -114 : -1190, tag: t, zeit: `${t}T09:12:44Z`, bezug_ref: 'pi_TEST_0001' })], { tag: t, tage_erwartet: [t], zeitraum: { von: t, bis: t }, bestaetigungen: { gebuehr_steuerart: { wert: art, hinweis_version: '2026-11-1', gebuehr_summe_cent: unklar ? 114 : 1190 }, ...(unklar ? { einnahme_fehlt: true } : {}) }, datei_sha256: `${t.replace(/-/g, '')}`.padEnd(64, 'a') }));
    assert.equal(b.status, 200, JSON.stringify(b.j));
  }
  return { fs, post };
};
const zieh = (post, imp, tag) => post({ aktion: 'zurueckziehen', anfrage_id: anfrageId('DX'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: imp, tag });
const importId = (t) => importIdOrakel({ datei_sha256: `${t.replace(/-/g, '')}`.padEnd(64, 'a') });
import * as K from '../steuerkern/index.js';
import { mischsatzBEntscheiden, mischsatzBEingabe, MISCHSATZ_B_HINWEIS } from '../regel/mischsatz-b.js';
import { plattformAuswerten } from '../regel/plattform.js';
import { bestellungB } from './mischsatz-b-helfer.mjs';
import { KERN_VERSION } from '../steuerkern/VERSION.js';
import { PROFIL_REGEL } from './integr-s3-b9-helfer.mjs';

function belegB(payload = bestellungB(), nr = '#4001') {
  const daten = plattformAuswerten('shopify', payload, { ref: 'shopify:1', waehrung: 'EUR', leistungDatum: '2026-10-26', leistungHerkunft: 'bestelldatum' }).daten;
  const e = mischsatzBEntscheiden({ payload, daten });
  assert.equal(e.b, true, JSON.stringify(e));
  const eingabe = mischsatzBEingabe({ weg: 'shopify_webhook', richtung: 'ausgang', steuerwahl: 'weiss_nicht', betrag: { cent: e.brutto_cent, art: 'brutto' }, herkunft: 'plattform', erfasst_am: '2026-10-27', zahlung: { datum: '2026-10-26', betrag_cent: e.brutto_cent } }, e);
  const r = K.normalisiereEingabe(eingabe, { profil: PROFIL_REGEL, stichtag: '2026-10-27' });
  assert.ok(r.beleg, JSON.stringify(r.pflichtfeld_fehler));
  const legacy = { typ: 'rechnung_ausgehend', betrag: e.brutto_cent / 100, betrag_netto: e.netto_cent / 100, mwst_satz: 'gemischt', datum: '2026-10-26', bezahlt: true, bezahlt_am: '2026-10-26' };
  const steuer = { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } };
  return { ...legacy, quelle: 'shopify_webhook', absender: 'k@example.com', rechnungsnr: nr, name: `Shopify: Bestellung ${nr}`, buchungstext: `Shopify-Bestellung ${nr} · ${MISCHSATZ_B_HINWEIS}`, schema_version: 2, steuer };
}
const wirkung = (steuer, kz) => K.belegWirkungen({ schema_version: 2, steuer }, PROFIL_REGEL).filter((w) => w.welt === 'ust' && w.kz === kz && w.status === 'berechnet');

test('Kern-Version -29, Mischsatz-B-Beleg: Kz 81 und Kz 86 getrennt (Netto/Steuer)', async () => {
  assert.equal(KERN_VERSION, '2026.12.11-37'); // Freeze -30 (K1.6), KERN-B -31, KERN-F2 -32, UST-JAHR -33, EUER-AV -34, GEWST -35, JAHRESWECHSEL -36, GESAMTCHECK -37
  const b = belegB();
  const [k81] = wirkung(b.steuer, 81); const [k86] = wirkung(b.steuer, 86);
  assert.deepEqual([k81.netto_cent, k81.ust_cent, k86.netto_cent, k86.ust_cent], [2000, 380, 1000, 70]);
});

for (const art of ['DE_UST_AUSGEWIESEN', 'STEUERFREI_LAUT_ANBIETER']) test(`DATEV (${art}): Mischsatz-B-Beleg und Berichtsimport im selben Konto; nach dem Rückzug fehlt nur das Berichtspaar, die zwei Zeilen des B-Belegs bleiben gleich, keine Warnung zu PBS oder Storno`, async () => {
  const ohne = await LAUF(art, []); ohne.fs.setze(P.beleg('beleg_b1'), belegB());
  const leer = await export_(ohne.fs);
  assert.equal(leer.status, 200);
  const bZeilen = leer.zeilen.filter((l) => l.includes('4001'));
  assert.equal(bZeilen.length, 2, leer.zeilen.join('\n'));
  const { fs, post } = await LAUF(art, ['2026-10-14', '2026-10-15']); fs.setze(P.beleg('beleg_b1'), belegB());
  const vor = await export_(fs);
  assert.equal(vor.status, 200);
  assert.ok(vor.zeilen.length > leer.zeilen.length, 'Probe: der Import steht im Stapel');
  assert.deepEqual(vor.zeilen.filter((l) => l.includes('4001')), bZeilen);
  for (const t of ['2026-10-14', '2026-10-15']) assert.equal((await zieh(post, importId(t), t)).status, 200);
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  assert.deepEqual(nach.zeilen, leer.zeilen);
  assert.equal(nach.warn, leer.warn);
  assert.equal(nach.warn.includes('PBS-') || nach.warn.includes('Storno'), false, nach.warn);
});
