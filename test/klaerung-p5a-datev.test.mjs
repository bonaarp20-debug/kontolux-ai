// Klärungsweg P5a: DATEV-Export eines geklärten Bericht-Sammelbelegs (zwei Zeilen je Satz mit gleicher Belegnummer, keine Warnung zu Steuersätzen) und nach dem Rückzug des Tages (Paar fällt aus dem Stapel).
// Beide Lesemodi (voll und zeitraum, DATEV_LESEMODUS). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren } from '../regel/beleg-klaeren.js';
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

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an' } };
const DE = { code: 'DE', quelle: 'karte' };
const einrichten = (fs) => { fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG); fs.setze(P.settings, { ...fs.lies(P.settings), datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' }); return fs; };
const post = (fs) => async (b) => { const r = await regelPlattformbericht(structuredClone(b), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
async function mitBericht() {
  const fs = einrichten(welt({ config: CONFIG, steuerart: 'UNKLAR' }));
  const z = [zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', land: DE }), zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', zeit: '2026-10-14T10:12:44Z', land: DE })];
  const b = await post(fs)(anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 50 }, einnahme_fehlt: true } }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  return { fs, id: b.j.belege.find((x) => x.bericht_art === 'einnahme').beleg_id };
}
const klaere = async (fs, id, angaben) => { const r = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('DK'), beleg_id: id, angaben, bestaetigt: true }, ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; };
const ANG = { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] };
const betraege = (z) => z.map((x) => x.split(';')[0]).sort();

test('DATEV: geklärter Bericht-Sammelbeleg 19 %/7 % = zwei Zeilen mit gleicher Belegnummer (je Satz), Summe 34,50; vorher steht er nicht im Stapel; keine Warnung zu Steuersätzen', async () => {
  const { fs, id } = await mitBericht();
  const vor = await export_(fs);
  assert.equal(vor.status, 200);
  assert.ok(!vor.zeilen.some((l) => l.startsWith('23,80;') || l.startsWith('10,70;')), 'vorher keine Zeilen des Sammelbelegs: ' + vor.zeilen.join('\n'));
  const k = await klaere(fs, id, ANG);
  assert.equal(k.status, 200, JSON.stringify(k.j));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  const neu = nach.zeilen.filter((l) => !vor.zeilen.includes(l));
  assert.deepEqual(betraege(neu), ['10,70', '23,80'], nach.zeilen.join('\n') + nach.warn);
  assert.equal(new Set(neu.map((z) => z.split(';')[10])).size, 1, 'gleiche Belegnummer (Feld 11)');
  assert.ok(!/mehrere Steuers|nicht im Stapel/.test(nach.warn), nach.warn);
});

test('DATEV: geklärter Sammelbeleg, danach Rückzug des Tages: der Stapel gleicht dem ohne Import (kein Rest, keine Warnung zu PBS oder Storno)', async () => {
  const ohne = await export_(einrichten(welt({ config: CONFIG, steuerart: 'UNKLAR' })));
  const { fs, id } = await mitBericht();
  assert.equal((await klaere(fs, id, ANG)).status, 200);
  const z = await post(fs)({ aktion: 'zurueckziehen', anfrage_id: anfrageId('DX'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG });
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  assert.deepEqual(nach.zeilen, ohne.zeilen);
  assert.equal(nach.warn.includes('PBS-'), false, nach.warn);
  assert.equal(nach.warn.includes('Storno'), false, nach.warn);
});

test('DATEV: geklärter Gebührenbeleg (Steuerart deutsche Umsatzsteuer) erscheint mit 0,50 im Stapel, nach dem Rückzug wieder nicht (Teil 2)', async () => {
  const { fs, id } = await mitBericht();
  const gebId = [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_') && fs.lies(p).bericht_art === 'gebuehr').split('/').pop();
  const vor = await export_(fs);
  const k = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('DG'), beleg_id: gebId, angaben: { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, anbieter_ausland_bestaetigt: true, bestaetigt: true }, ENV, {}, deps(fs));
  assert.equal(k.status, 200, JSON.stringify(await k.json()));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  assert.ok(nach.zeilen.some((l) => l.startsWith('0,50;')), nach.zeilen.join('\n') + nach.warn);
  assert.ok(vor.zeilen.some((l) => l.startsWith('0,50;')), 'vorher steht die Gebühr schon (ohne Vorsteuer-Schlüssel)');
  assert.notDeepEqual(nach.zeilen.filter((l) => l.startsWith('0,50;')), vor.zeilen.filter((l) => l.startsWith('0,50;')), 'die Buchungszeile ändert sich mit der Steuerart (Vorsteuer)');
  assert.equal((await klaere(fs, id, ANG)).status, 200);
  const z = await post(fs)({ aktion: 'zurueckziehen', anfrage_id: anfrageId('DY'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG });
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const ende = await export_(fs);
  assert.ok(!ende.zeilen.some((l) => l.startsWith('0,50;') || l.startsWith('23,80;')), ende.zeilen.join('\n'));
});
