// Phase 2, Paket W5 (DATEV) mit Kern K1.1/K1.2 (Kern -30 Arbeitsstand): der Stapel folgt dem Kern.
// (a) Szenario B: Korrektur auf einen zurückgezogenen Berichtbeleg (Kern UNBEKANNT bezug_auf_zurueckgezogenen_bericht) steht nicht im Stapel, sondern in der Warnung mit Weg.
// (b) v1-Altweg: ein Berichtbeleg, den der alte App-Weg als gelöscht oder storniert markiert hat, wirkt im Kern weiter (K1.2): er bleibt im Stapel, die Warnung nennt den Weg
//     (Rückzug im Bericht-Import). Beide Lesemodi (DATEV_LESEMODUS). Setup wie integr-s3-bericht-storno-datev.test.mjs. Alles erfunden.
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


import * as Steuerkern from '../steuerkern/index.js';
import { legacyHash } from '../regel/drift.js';
// App-Korrektur mit Rückzahlung (Erstattung 11,90 am 20.10.) auf den Berichtbeleg
function korrMitRueckzahlung(fs, id) {
  const k0 = appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X9', { art: 'gutschrift_erteilt', bezug: 'korrigiert_beleg_id' });
  const st = { ...k0.steuer, rueckzahlung: { datum: '2026-10-20', betrag_cent: 0 - k0.steuer.summe.brutto_cent } };
  delete st.migration;
  const lf = Steuerkern.legacyFelder({ schema_version: 2, id: 'beleg_app_X9', steuer: st });
  const { steuer: _s, ...rest } = k0;
  const doc = { ...rest, typ: lf.typ, betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am, rechnungsnr: 'KX9' };
  return { ...doc, steuer: { ...st, migration: { flags: [], hinweise: [], legacy_hash: legacyHash(doc) } } };
}
const belegIdVon = (fs) => [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_')).split('/').pop();
const PB = '20261014';
test('W5 Rückfall: Berichtbeleg ohne Marken: im Stapel, keine Bericht-Warnung', async () => {
  const { fs } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
  const r = await export_(fs);
  assert.ok(r.zeilen.some((l) => l.includes(`PB-${PB}`)));
  assert.equal(/Bericht/.test(r.warn), false, r.warn);
});

for (const feld of [{ deleted: true }, { storniert: true }]) test(`W5 (K1.2): Berichtbeleg mit Marke des alten App-Wegs (${Object.keys(feld)[0]}) wirkt weiter wie im Kern: bleibt im Stapel, Warnung mit Weg (Rückzug im Bericht-Import)`, async () => {
  const { fs } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
  const vor = await export_(fs);
  const id = belegIdVon(fs);
  fs.setze(P.beleg(id), { ...fs.lies(P.beleg(id)), ...feld });
  const r = await export_(fs);
  assert.deepEqual(r.zeilen, vor.zeilen, 'Stapel unverändert');
  assert.match(r.warn, new RegExp(`PB-${PB}`));
  assert.match(r.warn, /Bericht-Import/);
  assert.match(r.warn, /zurück/);
});

test('W5 (K1.1, Szenario B): Korrektur mit Rückzahlung auf einen zurückgezogenen Berichtbeleg steht nicht im Stapel (Kern UNBEKANNT), die Warnung nennt sie mit Weg (unter Belege & Geld › Belege löschen)', async () => {
  const { fs, post } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
  const leer = await export_((await LAUF('DE_UST_AUSGEWIESEN', [])).fs);
  const id = belegIdVon(fs);
  assert.equal((await zieh(post, importId('2026-10-14'), '2026-10-14')).status, 200);
  fs.setze(P.beleg('beleg_app_X9'), korrMitRueckzahlung(fs, id));
  const r = await export_(fs);
  assert.deepEqual(r.zeilen, leer.zeilen);
  assert.match(r.warn, /KX9/);
  assert.match(r.warn, /zurückgezogen/);
  assert.match(r.warn, /Belege & Geld › Belege/);
  const ws = Steuerkern.alleWirkungen([...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => Steuerkern.belegFuerKern({ ...fs.lies(p), id: p.split('/').pop() }, fs.lies(P.profil)).beleg).filter(Boolean), fs.lies(P.profil), {});
  assert.ok(ws.filter((w) => w.beleg_id === 'beleg_app_X9').every((w) => w.status === 'unbekannt'), 'Kern: UNBEKANNT');
});

// CX S-1 (CU H-8 nach CS M-4): Der Kern wertet deleted/storniert auch am Gegenbeleg des Rückzugs (beleg_pbs_) nicht (drift.js ohneAltwegMarken). Setzt ein alter App-Stand eine
// dieser Marken am Gegenbeleg, bleibt das Paar auch im Stapel zurückgezogen (kein Berichtbeleg ohne Gegenbeleg im Stapel).
for (const feld of [{ deleted: true }, { storniert: true }]) test(`CX S-1: Gegenbeleg des Rückzugs (beleg_pbs_) mit Marke des alten App-Wegs (${Object.keys(feld)[0]}): Paar bleibt zurückgezogen wie im Kern`, async () => {
  const { fs, post } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
  const leer = await export_((await LAUF('DE_UST_AUSGEWIESEN', [])).fs);
  assert.equal((await zieh(post, importId('2026-10-14'), '2026-10-14')).status, 200);
  const pbs = [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pbs_')); assert.ok(pbs);
  fs.setze(pbs, { ...fs.lies(pbs), ...feld });
  const r = await export_(fs);
  assert.deepEqual(r.zeilen, leer.zeilen, 'weder Berichtbeleg noch Gegenbeleg im Stapel');
  const ws = Steuerkern.alleWirkungen([...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => Steuerkern.belegFuerKern({ ...fs.lies(p), id: p.split('/').pop() }, fs.lies(P.profil)).beleg).filter(Boolean), fs.lies(P.profil), {});
  assert.equal(ws.reduce((s, w) => s + (w.status === 'wirksam' ? (w.euer?.einnahme_cent || 0) : 0), 0) >= 0, true);
});
for (const feld of [{ deleted: true }, { storniert: true }]) test(`CX S-1: Marke am Gegenbeleg (${Object.keys(feld)[0]}) ändert Stapel und Warnung auch mit Korrektur auf den zurückgezogenen Bericht nicht (wie der Kern, der sie nicht wertet)`, async () => {
  const lauf = async (mitMarke) => {
    const { fs, post } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
    const id = belegIdVon(fs);
    assert.equal((await zieh(post, importId('2026-10-14'), '2026-10-14')).status, 200);
    fs.setze(P.beleg('beleg_app_X9'), korrMitRueckzahlung(fs, id)); // Szenario B (Korrektur nach dem Rückzug)
    const pbs = [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pbs_')); assert.ok(pbs);
    if (mitMarke) fs.setze(pbs, { ...fs.lies(pbs), ...feld });
    return export_(fs);
  };
  const ohne = await lauf(false); const mit = await lauf(true);
  assert.deepEqual(mit.zeilen, ohne.zeilen); assert.equal(mit.warn, ohne.warn);
});
test('CX S-1: istBerichtbelegKern (DATEV) erkennt Berichtbeleg UND Gegenbeleg wie drift.js ohneAltwegMarken (/^beleg_pbs?_/)', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const i = w.indexOf('const istBerichtbelegKern = (id, f) => {'); assert.ok(i > 0);
  assert.match(w.slice(i, i + 200), /if \(!\/\^beleg_pbs\?_\/\.test\(id\)/);
  assert.match(readFileSync(new URL('../steuerkern/drift.js', import.meta.url), 'utf8'), /\/\^beleg_pbs\?_\/\.test\(dok\.id\)/);
});
