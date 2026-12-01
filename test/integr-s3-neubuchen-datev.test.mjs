// B15 Rest: Zurückziehen und neu buchen (Generation des Tages) im DATEV-Export (beide Lesemodi) und im Zusammenspiel mit der Klärung P5a (Klärung, Rückzug, Neu-Buchen, erneute Klärung). Alles erfunden.
// Vorher geschrieben: Klärungsweg P5a, DATEV-Export eines geklärten Bericht-Sammelbelegs.
// Beide Lesemodi (voll und zeitraum, DATEV_LESEMODUS). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren } from '../regel/beleg-klaeren.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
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
const CONFIG_AN_P = CONFIG;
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

const OPT = kernOptionenFuer(CONFIG);
const ohneNummer = (zeilen) => zeilen.map((l) => l.split(';').map((f, i) => (i === 10 ? 'NR' : f)).join(';')).sort();
const zieh = (fs) => post(fs)({ aktion: 'zurueckziehen', anfrage_id: anfrageId('NZ'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, grund: 'Falsche Datei gewählt' });
const buchenNeu = async (fs) => {
  const z = [zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', land: DE }), zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', zeit: '2026-10-14T10:12:44Z', land: DE })];
  return post(fs)(anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 50 }, einnahme_fehlt: true } }));
};
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
function auswertung(fs) {
  const bs = K.belegeFuerKern(belegDocs(fs), PROFIL_REGEL, OPT); assert.equal(bs.ungueltig, 0);
  const a = K.auswertungFuerJahr(bs.belege, PROFIL_REGEL, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen }).replace(/beleg_pbs?_[0-9a-f]{32}/g, 'beleg_pb_ID');
}

test('DATEV (beide Lesemodi): zurückziehen und neu buchen: Stapel vorher = nachher (bis auf die Belegnummer), dazwischen wie ohne Import; Storno-Paar bleibt aus dem Stapel; Klärung des neuen Sammelbelegs erscheint wieder mit 23,80 und 10,70', async () => {
  const ohne = await export_(einrichten(welt({ config: CONFIG, steuerart: 'UNKLAR' })));
  const { fs, id } = await mitBericht();
  const s1 = await export_(fs); assert.equal(s1.status, 200);
  assert.equal((await zieh(fs)).status, 200);
  const s2 = await export_(fs); assert.deepEqual(s2.zeilen, ohne.zeilen, 'nach dem Rückzug wie ohne Import');
  const n = await buchenNeu(fs); assert.equal(n.status, 200, JSON.stringify(n.j)); assert.equal(n.j.ergebnis, 'gebucht', JSON.stringify(n.j));
  const s3 = await export_(fs); assert.equal(s3.status, 200);
  assert.deepEqual(ohneNummer(s3.zeilen), ohneNummer(s1.zeilen), 'nach dem Neu-Buchen derselbe Stapel wie nach der ersten Buchung (Belegnummern unterscheiden sich je Generation)');
  assert.equal(s3.warn.includes('PBS-'), false, s3.warn); assert.equal(s3.warn.includes('Storno'), false, s3.warn);
  const neuId = n.j.belege.find((x) => x.bericht_art === 'einnahme').beleg_id; assert.notEqual(neuId, id);
  assert.equal((await klaere(fs, neuId, ANG)).status, 200);
  const s4 = await export_(fs); assert.deepEqual(betraege(s4.zeilen.filter((l) => !s3.zeilen.includes(l))), ['10,70', '23,80']);
  assert.equal((await zieh(fs)).status, 200);
  const s5 = await export_(fs); assert.deepEqual(s5.zeilen, ohne.zeilen, 'zweiter Rückzug: wieder wie ohne Import');
});

test('P5a-Quertest: Klärung eines Bericht-Sammelbelegs zählt beim Zurückziehen NICHT als korrektur_vorhanden; danach Neu-Buchen und erneute Klärung gehen; Kennzahlen (Kz 81/86, EÜR) gleich einem einmal gebuchten und geklärten Konto', async () => {
  const frisch = await mitBericht(); assert.equal((await klaere(frisch.fs, frisch.id, ANG)).status, 200); const soll = auswertung(frisch.fs);
  const { fs, id } = await mitBericht(); const k = await klaere(fs, id, ANG); assert.equal(k.status, 200, JSON.stringify(k.j));
  const z = await zieh(fs); assert.equal(z.status, 200, JSON.stringify(z.j)); assert.notEqual(z.j.grund, 'korrektur_vorhanden');
  const n = await buchenNeu(fs); assert.equal(n.j.ergebnis, 'gebucht', JSON.stringify(n.j));
  const neuId = n.j.belege.find((x) => x.bericht_art === 'einnahme').beleg_id;
  const k2 = await klaere(fs, neuId, ANG); assert.equal(k2.status, 200, JSON.stringify(k2.j));
  assert.equal(auswertung(fs), soll, 'wie ein Konto, das einmal gebucht und geklärt hat');
});

test('Reste M-A: Klärung eines Bericht-Belegs, dessen Tag erst zur Hälfte gebucht ist (Teil 1 von 2), und eines Belegs der Generation 1 nach Rückzug und Neu-Buchen', async () => {
  const fs = einrichten(welt({ config: CONFIG, steuerart: 'UNKLAR' }));
  const z = [zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', land: DE }), zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', zeit: '2026-10-14T10:12:44Z', land: DE })];
  const teil1 = () => post(fs)(anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, extra: { teil: 1, teile: 2 }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 50 }, einnahme_fehlt: true } }));
  const b = await teil1(); assert.equal(b.status, 200, JSON.stringify(b.j)); const id = b.j.belege.find((x) => x.bericht_art === 'einnahme').beleg_id;
  const k = await klaere(fs, id, ANG); assert.equal(k.status, 200, JSON.stringify(k.j));
  assert.equal((await zieh(fs)).j.ergebnis, 'zurueckgezogen', 'Rückzug trotz Klärung und halb gebuchtem Tag');
  const b2 = await teil1(); assert.equal(b2.status, 200, JSON.stringify(b2.j)); const id2 = b2.j.belege.find((x) => x.bericht_art === 'einnahme').beleg_id; assert.notEqual(id2, id, 'Generation 1');
  const k2 = await klaere(fs, id2, ANG); assert.equal(k2.status, 200, JSON.stringify(k2.j));
});
