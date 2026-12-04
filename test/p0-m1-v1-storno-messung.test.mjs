// Phase 2, P0, Messung M1: v1-Storno (Altweg der App: Storno-Beleg typ 'storno' mit storniert_rechnungsnr, Original storniert/gelöscht markiert) auf einen
// Berichtbeleg (beleg_pb_) des Plattformbericht-Imports. Gemessen: Kern (Voranmeldung Oktober, EÜR 2026) und DATEV-Stapel, Storno bezahlt und unbezahlt,
// mit und ohne Rückzug des Imports. Das ist eine Ist-Messung (Stand phase2-merge vor K1.2), keine Soll-Prüfung: die Zusicherungen halten fest, was heute
// passiert. Ergebnis und Bewertung: docs/phase2/p0-messungen.md (App-Repo). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { belegeFuerKern } from '../regel/festschreibung-kern.js';
import { zeile, anfrage, welt, deps, ENV, UID, P, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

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
let ip = 0;
async function datev(fs) {
  aktuell = fs;
  const r = await worker.fetch(new Request('https://worker.test/datev-export', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++ip % 250) + 1}` }, body: JSON.stringify({ userId: UID, jahr: 2026, token: 'tok' }) }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  return { status: r.status, zeilen: text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2).map((x) => x.split(';').slice(0, 11).join(';')), warn: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}
// Kern wie der Worker (regel/festschreibung-kern.js): alle Dokumente, v1 über normalisiereAlt; Optionen wie im Pilot (plattform_erstattung aus)
function kern(fs) {
  const zeilen = [...fs.docs.entries()].filter(([p]) => p.startsWith(`users/${UID}/dokumente/`)).map(([p]) => ({ id: p.split("/").pop(), daten: fs.lies(p) }));
  const { belege } = belegeFuerKern(zeilen, PROFIL_REGEL);
  const w = Steuerkern.alleWirkungen(belege, PROFIL_REGEL, {});
  const a = Steuerkern.auswertungFuerJahr(belege, PROFIL_REGEL, 2026, { wirkungen: w });
  const kzv = (u, k) => { const x = u.kennzahlen && u.kennzahlen[k]; return x === undefined || x === null ? null : (typeof x === 'object' ? (x.betrag_cent ?? x.cent ?? JSON.stringify(x)) : x); };
  const ustva = (a.ustva || []).filter((u) => u.periode >= '2026-10').map((u) => `${u.periode} 81=${kzv(u, 81)} 83=${u.kz83 && u.kz83.betrag_cent}`).join(' | ');
  const ausg = [...new Set([...(a.ustva || []).flatMap((u) => (u.ausgeschlossene || []).map((x) => x.beleg_id)), ...((a.euer && a.euer.ausgeschlossene) || []).map((x) => x.beleg_id)])].sort().join(',');
  return { ustva, euer_einnahmen: a.euer && a.euer.einnahmen_cent, euer_gewinn: a.euer && a.euer.gewinn_cent, ausgeschlossen: ausg };
}

const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: 'R1', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', datum: '2026-10-10' };
const T = '2026-10-14';
async function lauf(einnahme) {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' }); if (!einnahme) fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  fs.setze(P.settings, { ...fs.lies(P.settings), datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  const post = async (b) => { const r = await regelPlattformbericht(structuredClone(b), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
  const b = await post(anfrage('buchen', [zeile({ ref: 'txn_TEST_14', brutto: 11900, gebuehr: -1190, tag: T, zeit: `${T}T09:12:44Z`, ...(einnahme ? {} : { bezug_ref: 'pi_TEST_0001' }) })], { tag: T, tage_erwartet: [T], zeitraum: { von: T, bis: T }, bestaetigungen: { gebuehr_steuerart: { wert: 'DE_UST_AUSGEWIESEN', hinweis_version: '2026-11-1', gebuehr_summe_cent: 1190 }, ...(einnahme ? { einnahme_fehlt: true } : {}) }, datei_sha256: '20261014'.padEnd(64, 'a') }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  return { fs, post };
}
const zieh = (post) => post({ aktion: 'zurueckziehen', anfrage_id: anfrageId('M1'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: importIdOrakel({ datei_sha256: '20261014'.padEnd(64, 'a') }), tag: T });
// v1-Storno wie index.html stornoDurchfuehren (Altweg): eigener Beleg typ storno, bezahlt false; Original storniert (und gelöscht, wenn nicht gesperrt)
function v1Storno(fs, origId, { bezahlt, gesperrt = false }) {
  const o = fs.lies(P.beleg(origId));
  fs.setze(P.beleg(`beleg_storno_${origId}`), { name: 'Storno_RE-9.pdf', typ: 'storno', betrag: o.betrag || 0, betrag_netto: o.betrag_netto || 0, absender: o.absender || null, rechnungsnr: 'RE-9', storniert_rechnungsnr: o.rechnungsnr, storno_von_beleg_id: origId, kategorie: o.kategorie || null, mwst_satz: o.mwst_satz || null, datum: '2026-11-20', bezahlt, ...(bezahlt ? { bezahlt_am: '2026-11-20' } : {}), createdAt: '2026-11-20T10:00:00.000Z' });
  fs.setze(P.beleg(origId), { ...o, ...(gesperrt ? {} : { deleted: true }), storniert: true, storno_rechnungsnummer: 'RE-9' });
}
// Berichtbeleg: bei Einnahme im Bericht der Einnahme-Sammelbeleg (rechnung_ausgehend), sonst der Gebührenbeleg
const pbId = (fs, einnahme) => { const k = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/beleg_pb_')); const t = k.find((p) => (fs.lies(p).typ === 'rechnung_ausgehend') === !!einnahme); if (!t) throw new Error('kein beleg_pb_: ' + k.join(',')); return t.split('/').pop(); };

const ERGEBNIS = [];
for (const einnahme of [false, true]) for (const rueckzug of [false, true]) for (const bezahlt of [null, false, true]) {
  test(`M1: Einnahme im Bericht ${einnahme ? 'ja' : 'nein'}, Rückzug ${rueckzug ? 'ja' : 'nein'}, v1-Storno ${bezahlt === null ? 'keiner' : bezahlt ? 'bezahlt' : 'unbezahlt'}`, async () => {
    const { fs, post } = await lauf(einnahme);
    const id = pbId(fs, einnahme);
    const nr = fs.lies(P.beleg(id)).rechnungsnr; const typ = fs.lies(P.beleg(id)).typ;
    if (rueckzug) { const z = await zieh(post); assert.equal(z.status, 200, JSON.stringify(z.j)); }
    if (bezahlt !== null) v1Storno(fs, id, { bezahlt });
    const k = kern(fs);
    const d = await datev(fs);
    assert.ok(d.status === 200 || d.status === 404, String(d.status)); // 404: kein buchbarer Beleg im Jahr (leerer Stapel)
    if (d.status === 404) d.zeilen = [];
    const pbZeilen = d.zeilen.filter((l) => l.includes(String(nr)) || l.includes('RE-9'));
    ERGEBNIS.push({ einnahme, typ, rueckzug, storno: bezahlt === null ? '-' : bezahlt ? 'bezahlt' : 'unbezahlt', pb_nr: nr, ...k, datev_zeilen_pb_oder_storno: pbZeilen.length, datev_zeilen: d.zeilen.length, warn_storno: /Storno/.test(d.warn), datev_pb: pbZeilen.map((l) => l.split(';').filter((x, i) => [0, 1, 6, 7, 9, 10].includes(i)).join(';')) });
  });
}
// Original in einem festgeschriebenen Zeitraum: die App setzt nur storniert (kein deleted, index.html stornoOriginalMarkieren)
for (const einnahme of [false, true]) test(`M1: Einnahme im Bericht ${einnahme ? 'ja' : 'nein'}, Original gesperrt (nur storniert), v1-Storno unbezahlt, kein Rückzug`, async () => {
  const { fs } = await lauf(einnahme);
  const id = pbId(fs, einnahme);
  v1Storno(fs, id, { bezahlt: false, gesperrt: true });
  const k = kern(fs);
  ERGEBNIS.push({ einnahme, gesperrt: true, rueckzug: false, storno: 'unbezahlt', ...k });
});
test('M1: Tabelle', () => { console.log('M1-ERGEBNIS ' + JSON.stringify(ERGEBNIS)); assert.equal(ERGEBNIS.length, 14); });
