// Eingabemaske Wertabgabe, Gegenlesung 08.12.: Der DATEV-Export bucht nur bezahlte Belege. Eine unentgeltliche Wertabgabe (Steuerfall A_WERTABGABE) hat nie eine Zahlung;
// sie darf nicht still fehlen und nicht als „unbezahlter Beleg“ zählen, sondern steht mit Nummer und Weg in der Warnung. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const USER = 'wertabgabe_datev_user';
const docs = new Map();
const FS = 'https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents';
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const S = (v) => ({ stringValue: v }), N = (v) => ({ doubleValue: v }), B = (v) => ({ booleanValue: v });
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || 'GET').toUpperCase();
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: USER, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  if (url.startsWith(FS + '/') && method === 'GET') {
    const pfad = decodeURIComponent(url.slice(FS.length + 1).split('?')[0]);
    if (pfad.split('/').length % 2 === 1) {
      const kinder = [...docs.keys()].filter((k) => k.startsWith(pfad + '/') && k.split('/').length === pfad.split('/').length + 1);
      return json(200, { documents: kinder.map((k) => ({ name: `projects/kontolux-ai/databases/(default)/documents/${k}`, fields: docs.get(k) })) });
    }
    return docs.has(pfad) ? json(200, { name: pfad, fields: docs.get(pfad) }) : json(404, {});
  }
  return json(200, {});
};
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub, ABO_KV: kvStub, PDF_RESULTS: kvStub };
const worker = (await import('../worker.js')).default;

async function exportiere(skr, belege) {
  docs.clear();
  docs.set(`users/${USER}/profil/settings`, { datev_skr: S(skr), datev_bankkonto: S(skr === 'SKR04' ? '1800' : '1200'), datev_berater_nr: S('1001'), datev_mandanten_nr: S('1'), kleinunternehmer: S('Nein') });
  for (const [id, f] of Object.entries(belege)) docs.set(`users/${USER}/dokumente/${id}`, { rechnungsnr: S(`R-${id}`), absender: S('Test'), ...f });
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok' },
    body: JSON.stringify({ userId: USER, jahr: 2026, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const zeilen = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2).map((x) => x.split(';').map((f, i) => (i === 1 ? f.replace(/^"|"$/g, '') : f))) : [];
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), text, uebersprungen: r.headers.get('X-Datev-Skipped-Unpaid-Count') };
}
import * as K from '../steuerkern/index.js';
import { kodiereWert as kodiereFirestoreWert } from '../regel/firestore.js';
const PROFIL = { status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'ist' }] };
const waSteuer = K.normalisiereEingabe({ weg: 'manuell', richtung: 'ausgang', beleg_art: 'rechnung', herkunft: 'nutzer', erfasst_am: '2026-11-14', rechnungsdatum: '2026-10-20', leistungsdatum: '2026-10-20', steuerwahl: 'wertabgabe',
  gegenpartei: { name: 'Kaffeemaschine aus dem Lager', land: 'DE' }, positionen: [{ bez: 'Kaffeemaschine aus dem Lager', netto_cent: 10000, satz_bp: 1900 }] }, { profil: PROFIL, stichtag: '2026-11-14' }).beleg.steuer;
const bezahlt = { typ: S('rechnung_ausgehend'), betrag: N(119), bezahlt: B(true), bezahlt_am: S('2026-05-10'), datum: S('2026-05-10'), mwst_satz: S('19'), kategorie: S('Einnahmen 19%') };
const wa = { typ: S('rechnung_ausgehend'), betrag: N(119), betrag_netto: N(119), bezahlt: B(false), datum: S('2026-10-20'), mwst_satz: S('keine'), absender: S('Kaffeemaschine aus dem Lager'), rechnungsnr: S(''),
  schema_version: { integerValue: '2' }, steuer: kodiereFirestoreWert(waSteuer), wertabgabe: kodiereFirestoreWert({ art: 'sache', vorsteuerabzug: true, euer_wert_cent: 9000 }) };

test('DATEV: Wertabgabe nicht im Stapel, nicht als unbezahlt gezählt, mit Weg in der Warnung; ohne Wertabgabe keine solche Warnung', async () => {
  assert.equal(waSteuer.steuerfall, 'A_WERTABGABE');
  const z = await exportiere('SKR03', { a: bezahlt, w: wa });
  assert.equal(z.status, 200, z.text.slice(0, 300));
  assert.equal(z.zeilen.length, 1);
  assert.equal(z.uebersprungen, '0');
  assert.match(z.warnung, /unentgeltliche Wertabgabe/);
  assert.match(z.warnung, /Kz 81/);
  const o = await exportiere('SKR03', { a: bezahlt });
  assert.doesNotMatch(o.warnung, /Wertabgabe/);
  // gelöscht: weder Zeile noch Warnung
  const g = await exportiere('SKR03', { a: bezahlt, w: { ...wa, deleted: B(true) } });
  assert.doesNotMatch(g.warnung, /Wertabgabe/);
});
