// Integrationen Stufe 1, Fehler 1: Plattform-Einnahme mit Satz 'keine' ohne Kategorie ("Keine Angabe") gilt im DATEV-Export als "Satz fehlt".
// In-Memory-Firestore wie in datev-automatik-ohne-steuer.test.mjs; kein Netz, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const USER = 'satzoffen_user';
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
const { SATZ_OFFEN_HINWEIS } = await import('../worker.js');

async function exportiere(ku, belege) {
  docs.clear();
  docs.set(`users/${USER}/profil/settings`, { datev_skr: S('SKR03'), datev_bankkonto: S('1200'), datev_berater_nr: S('1001'), datev_mandanten_nr: S('1'), kleinunternehmer: S(ku ? 'Ja' : 'Nein') });
  // Kontrollbeleg, damit der Export auch dann Daten hat, wenn alle Prüfbelege ausgelassen werden
  docs.set(`users/${USER}/dokumente/ctl`, { rechnungsnr: S('R-ctl'), absender: S('Test'), typ: S('rechnung_ausgehend'), betrag: N(119), bezahlt: B(true), bezahlt_am: S('2026-05-10'), datum: S('2026-05-10'), mwst_satz: S(ku ? 'keine' : '19'), kategorie: S(ku ? 'Einnahmen steuerfrei' : 'Einnahmen 19%') });
  for (const [id, f] of Object.entries(belege)) docs.set(`users/${USER}/dokumente/${id}`, { rechnungsnr: S(`R-${id}`), absender: S('Test'), ...f });
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok' },
    body: JSON.stringify({ userId: USER, jahr: 2026, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const zeilen = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2).map((x) => x.split(';')) : [];
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), text };
}
const zeile = (z, nr) => z.zeilen.find((x) => String(x[10]).replace(/"/g, '') === nr);
const plattformBeleg = (extra = {}) => ({ typ: S('rechnung_ausgehend'), betrag: N(119), bezahlt: B(true), bezahlt_am: S('2026-05-10'), datum: S('2026-05-10'), mwst_satz: S('keine'), quelle: S('stripe_webhook'), buchungstext: S(SATZ_OFFEN_HINWEIS), ...extra });

test('Regelbesteuerter: Plattform-Einnahme mit "Keine Angabe" (Satz keine, ohne Kategorie) wird nicht auf 8200 gebucht, sondern wie "Satz fehlt" ausgelassen und gewarnt', async () => {
  const z = await exportiere(false, { a: plattformBeleg() });
  assert.equal(z.status, 200);
  assert.equal(zeile(z, 'R-a'), undefined, 'nicht exportiert');
  assert.match(z.warnung, /1 Einnahme\(n\) ohne Steuersatz wurden NICHT exportiert/);
});

test('Kleinunternehmer (bewusst keine) bleibt unverändert: Buchung auf dem KU-Konto, keine Warnung zum Satz', async () => {
  const z = await exportiere(true, { a: plattformBeleg({ kategorie: S('Einnahmen steuerfrei') }), b: plattformBeleg({ buchungstext: S('') }) });
  assert.ok(zeile(z, 'R-a'));
  assert.ok(zeile(z, 'R-b'), 'auch ohne Kategorie gebucht');
  assert.doesNotMatch(z.warnung, /ohne Steuersatz/);
});

test('Plattform-Einnahme mit bewusst gewählter Kategorie "Einnahmen steuerfrei" und manuell erfasster Beleg mit Satz keine bleiben unverändert', async () => {
  const z = await exportiere(false, { a: plattformBeleg({ kategorie: S('Einnahmen steuerfrei'), buchungstext: S('') }), m: { typ: S('rechnung_ausgehend'), betrag: N(50), bezahlt: B(true), bezahlt_am: S('2026-05-10'), datum: S('2026-05-10'), mwst_satz: S('keine') } });
  assert.ok(zeile(z, 'R-a'));
  assert.ok(zeile(z, 'R-m'));
  assert.doesNotMatch(z.warnung, /ohne Steuersatz/);
});

test('Plattformbeleg mit bestimmtem Steuerfall (plattform_daten) und Satz keine ohne Hinweis bleibt unverändert, mit Satz-offen-Hinweis wird er ausgelassen', async () => {
  const pd = { plattform_daten: { mapValue: { fields: {} } } };
  const z = await exportiere(false, { a: plattformBeleg({ ...pd, buchungstext: S('') }), b: plattformBeleg({ ...pd }) });
  assert.ok(zeile(z, 'R-a'));
  assert.equal(zeile(z, 'R-b'), undefined);
  assert.match(z.warnung, /1 Einnahme\(n\) ohne Steuersatz/);
});

test('Plattform-Einnahme mit Fremdwährungs-Hinweis (Satz offen) wird bei Regelbesteuerten ausgelassen', async () => {
  const z = await exportiere(false, { a: plattformBeleg({ buchungstext: S('Fremdwährung: 50,00 USD, nicht in Euro umgerechnet, bitte prüfen. · Steuersatz offen: Betrag in Fremdwährung, bitte Satz und Betrag im Beleg ergänzen.') }) });
  assert.equal(zeile(z, 'R-a'), undefined);
  assert.match(z.warnung, /ohne Steuersatz/);
});
