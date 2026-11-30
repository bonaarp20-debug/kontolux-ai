// Klärungsweg P1: DATEV-Export der Webhook-Einnahmen mit Altfeld datum und Steuerteil (Kern-Modus 'an') gegen dieselben Belege im Kern-Modus 'aus' (ohne datum, ohne Steuerteil).
// Erwartung: gleiche Buchungszeilen (Betrag, Konto, Gegenkonto, BU-Schlüssel, Belegdatum). Erst werden die Belege von den echten Handlern geschrieben (In-Memory-Firestore),
// dann liest der echte DATEV-Export dieselben Dokumente aus einem zweiten In-Memory-Firestore. Keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { aufbau, alleHandler, belege, dek, PROFIL, QUELLEN, USER, docs } from './klaerung-p1-helfer.mjs';

// 1. Belege schreiben lassen (handler-Ausgabe), je Modus
async function schreiben(kern) {
  aufbau({ kern });
  await alleHandler('19');
  const out = {};
  for (const q of QUELLEN) out[`beleg_${q}`] = dek(belege(q)[0]);
  return out;
}
const mitKern = await schreiben('an');
const ohneKern = await schreiben('aus');
const profilDoc = { ...docs.get(`users/${USER}/steuerprofil/aktuell`) };
void profilDoc;

// 2. DATEV-Export
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub, ABO_KV: kvStub, PDF_RESULTS: kvStub };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let aktuellesFs = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: USER, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuellesFs.fetchFn(input, init);
};
const { default: worker } = await import('../worker.js');
let aufrufNr = 0;
async function exportiere(belegeMap) {
  const f = fakeFirestore();
  aktuellesFs = f;
  f.setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  f.setze(`users/${USER}/profil/settings`, { datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  for (const [id, d] of Object.entries(belegeMap)) { const c = { ...d }; delete c.createdAt; f.setze(`users/${USER}/dokumente/${id}`, { ...c, createdAt: '2026-11-30T10:00:00.000Z' }); }
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: USER, jahr: 2026, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  return { status: r.status, zeilen: roh.slice(2), warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}

test('DATEV: alle sieben Webhook-Einnahmen kommen mit Kern an (datum + Steuerteil) in den Stapel, mit denselben Buchungszeilen wie ohne Kern', async () => {
  const a = await exportiere(mitKern);
  const b = await exportiere(ohneKern);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.zeilen.length, QUELLEN.length, `Zeilen: ${a.zeilen.length}\n${a.zeilen.join('\n')}\nWarnung: ${a.warnung}`);
  assert.deepEqual([...a.zeilen].sort(), [...b.zeilen].sort(), 'Buchungszeilen mit Kern an gleich denen ohne Kern');
  assert.equal(a.warnung, b.warnung);
});

test('DATEV: das Belegdatum der Zeile ist das datum (Berliner Tag) bzw. der Zahltag, auch beim Beleg um Mitternacht (01.10. Berlin)', async () => {
  const a = await exportiere({ s: mitKern.beleg_stripe_webhook });
  assert.equal(a.zeilen.length, 1);
  const felder = a.zeilen[0].split(';');
  assert.equal(felder[9], '0110', `Belegdatum (Feld 10) ${felder[9]}`);
});

test('DATEV (Befund): der Export von Einzelsatz-Einnahmen liest den Steuerteil nicht (nur Mischsatz, Kasse, Korrekturen): derselbe Stapel auch im Stand vor P1 (Kern UNBEKANNT / datum_fehlt, kein datum)', async () => {
  const vorP1 = {};
  for (const [id, d] of Object.entries(mitKern)) {
    const c = JSON.parse(JSON.stringify(d)); delete c.datum;
    c.steuer.steuerfall = 'UNBEKANNT'; c.steuer.unbekannt_grund = 'datum_fehlt'; c.steuer.unbekannt_detail = 'leistung'; c.steuer.entwurf_blocker = ['PF_LEISTUNG', 'PF_RECHNUNGSDATUM']; c.steuer.rechnungsdatum = null; delete c.steuer.leistung;
    vorP1[id] = c;
  }
  const alt = await exportiere(vorP1);
  const neu = await exportiere(mitKern);
  assert.equal(neu.zeilen.length, QUELLEN.length);
  assert.deepEqual([...alt.zeilen].sort(), [...neu.zeilen].sort());
});
