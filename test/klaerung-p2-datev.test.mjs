// Klärungsweg P2: DATEV-Export von Belegen, die der Klärungsdialog geschrieben hat (Einzelsatz 19 % und 7 %, Mischung 19/7), mit dem echten Export. Der Klärungsweg läuft gegen
// einen In-Memory-Firestore, danach liest der echte Export dieselben Dokumente aus einem zweiten. Keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { regelBelegKlaeren } from '../regel/beleg-klaeren.js';

const USER = 'nutzerKlaerenDatev0000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const beleg = (betrag, extra = {}) => ({ typ: 'rechnung_ausgehend', betrag, betrag_netto: betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: `shopify:${betrag}`, buchungstext: `Shopify ${betrag}`, createdAt: '2026-10-26T09:00:00.000Z', ...extra });

async function klaeren(id, d, angaben) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an' } });
  fs.setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  fs.setze(`users/${USER}/dokumente/${id}`, d);
  const r = await regelBelegKlaeren({ userId: USER, aktion: 'beleg_klaeren', anfrage_id: `dv-${id}-000001`, beleg_id: id, angaben, bestaetigt: true }, {}, {}, { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' });
  assert.equal(r.status, 200, JSON.stringify(await r.json()));
  return fs.lies(`users/${USER}/dokumente/${id}`);
}
const e19 = await klaeren('e19', beleg(23.8), { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380 }] });
const e7 = await klaeren('e7', beleg(10.7), { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 700, brutto_cent: 1070 }] });
const mix = await klaeren('mix', beleg(34.5, { mwst_satz: 'gemischt' }), { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] });

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let aktuell = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: USER, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuell.fetchFn(input, init);
};
const { default: worker } = await import('../worker.js');
let nr = 0;
async function exportiere(belege) {
  const f = fakeFirestore();
  aktuell = f;
  f.setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  f.setze(`users/${USER}/profil/settings`, { datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: 'Nein' });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${USER}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++nr % 250) + 1}` },
    body: JSON.stringify({ userId: USER, jahr: 2026, token: 'tok' }) }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const zeilen = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2) : [];
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}
const betraege = (z) => z.map((x) => x.split(';')[0]).sort();

test('DATEV: geklärter Einzelsatz 19 % und 7 % kommen mit je einer Zeile und dem Bruttobetrag in den Stapel (kein Warnhinweis zu Steuersätzen)', async () => {
  const a = await exportiere({ e19 });
  assert.equal(a.status, 200);
  assert.equal(a.zeilen.length, 1, a.zeilen.join('\n') + a.warnung);
  assert.equal(betraege(a.zeilen)[0], '23,80');
  const b = await exportiere({ e7 });
  assert.equal(b.zeilen.length, 1);
  assert.equal(betraege(b.zeilen)[0], '10,70');
  assert.ok(!/Steuersätze|nicht im Stapel/.test(a.warnung + b.warnung), a.warnung + b.warnung);
});

test('DATEV: geklärte Mischbestellung = zwei Zeilen mit gleicher Belegnummer (je Satz), Summe 34,50, Beleg nicht mehr in der Warnliste', async () => {
  const a = await exportiere({ mix });
  assert.equal(a.status, 200);
  assert.equal(a.zeilen.length, 2, a.zeilen.join('\n') + a.warnung);
  assert.deepEqual(betraege(a.zeilen), ['10,70', '23,80']);
  assert.equal(new Set(a.zeilen.map((z) => z.split(';')[10])).size, 1, 'gleiche Belegnummer (Feld 11)');
  assert.ok(!/mehrere Steuers/.test(a.warnung), a.warnung);
});

test('P3 Kategorie: mit Kategorie Einnahmen 19 % / 7 % geklärte Belege ergeben im DATEV-Export dieselben Buchungszeilen wie ohne Kategorie (Einzelsatz und Mischbeleg)', async () => {
  const ang = (positionen, kategorie) => ({ rechnungsdatum: '2026-10-26', positionen, ...(kategorie ? { kategorie } : {}) });
  const P19 = [{ satz_bp: 1900, brutto_cent: 2380 }]; const P7 = [{ satz_bp: 700, brutto_cent: 1070 }]; const PM = [...P19, ...P7];
  for (const [betrag, pos, kat, extra] of [[23.8, P19, 'Einnahmen 19%', {}], [10.7, P7, 'Einnahmen 7%', {}], [34.5, PM, 'Einnahmen 19%', { mwst_satz: 'gemischt' }], [34.5, PM, 'Einnahmen 7%', { mwst_satz: 'gemischt' }]]) {
    const ohne = await exportiere({ x: await klaeren('x', beleg(betrag, extra), ang(pos)) });
    const mit = await exportiere({ x: await klaeren('x', beleg(betrag, extra), ang(pos, kat)) });
    assert.equal(mit.status, 200);
    assert.ok(mit.zeilen.length >= 1);
    assert.deepEqual(mit.zeilen, ohne.zeilen, `${kat} ${betrag}`);
  }
});
