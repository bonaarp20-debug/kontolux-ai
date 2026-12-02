// Klärungsweg P6 (Gegenlesung BT, M2): DATEV-Export umgerechneter Fremdwährungsbelege mit dem echten Export, in beiden Lesemodi (package.json: zusätzlich mit DATEV_LESEMODUS=zeitraum).
// Mischsatz (19/7) braucht wie der Einzelsatz die Kursdifferenz-Zeile, sonst weicht DATEV von der EÜR (Kz 183) ab. Klärung gegen einen In-Memory-Firestore, Export gegen einen zweiten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { regelBelegFremdKlaeren, regelBelegFremdKlaerungZuruecknehmen } from '../regel/fremd-klaeren.js';

const USER = 'nutzerFremdDatev000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const TABELLE = { jahr: 2026, ausgesetzt: ['RUB'], monate: { '2026-10': { kurse: { USD: '1.1202' }, gz: 'g', datum_schreiben: '2026-11-02', url: 'u', version_param: '13', abruf: 'a', sha256: 'cd'.repeat(32) } } };
const FEATURES = { kern_max: 'an', features: { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' } };
const BELEG = { typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook', rechnungsnr: 'R-1', absender: 'Kunde',
  buchungstext: 'tr_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', createdAt: '2026-10-15T09:00:00.000Z',
  fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'mischsatz', plattform: { euro_brutto_cent: 5100, quelle_feld: 'settlementAmount' } } };
const deps = (fs) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' });
function basis(profil) {
  const fs = fakeFirestore();
  fs.setze('config/features', FEATURES); fs.setze(`users/${USER}/steuerprofil/aktuell`, profil); fs.setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' }); fs.setze('config/ust_kurse_2026', TABELLE);
  fs.setze(`users/${USER}/dokumente/b1`, BELEG);
  return fs;
}
async function klaeren(profil, positionen) {
  const fs = basis(profil);
  const r = await regelBelegFremdKlaeren({ userId: USER, aktion: 'beleg_fremd_klaeren', anfrage_id: 'dv-p6-000001', beleg_id: 'b1', angaben: { rechnungsdatum: '2026-10-15', ...(positionen ? { positionen } : {}) }, bestaetigt: true, kurs_bestaetigt: true, ku_warnung_bestaetigt: true }, {}, {}, deps(fs));
  assert.equal(r.status, 200, JSON.stringify(await r.json()));
  return fs;
}
const misch = await klaeren(PROFIL, [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }]);
const einzel = await klaeren(PROFIL, [{ satz_bp: 1900, betrag_cent: 5950 }]);
const ku = await klaeren(KU, null);
const zurueck = await klaeren(PROFIL, [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }]);
{ const r = await regelBelegFremdKlaerungZuruecknehmen({ userId: USER, aktion: 'beleg_fremd_klaerung_zuruecknehmen', anfrage_id: 'dv-p6-z00001', beleg_id: 'b1', bestaetigt: true }, {}, {}, deps(zurueck)); assert.equal(r.status, 200); }

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kv = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kv };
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
async function exportiere(quelle, profil) {
  const f = fakeFirestore();
  aktuell = f;
  f.setze('config/features', FEATURES); f.setze(`users/${USER}/steuerprofil/aktuell`, profil); f.setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  f.setze(`users/${USER}/profil/settings`, { datev_skr: 'SKR03', datev_bankkonto: '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: profil === KU ? 'Ja' : 'Nein' });
  f.setze(`users/${USER}/dokumente/b1`, quelle.lies(`users/${USER}/dokumente/b1`));
  const r = await worker.fetch(new Request('https://worker.test/datev-export', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++nr % 250) + 1}` },
    body: JSON.stringify({ userId: USER, jahr: 2026, token: 'tok' }) }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const zeilen = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean).slice(2).map((z) => z.split(';')) : [];
  return { status: r.status, zeilen: zeilen.map((x) => [x[0], x[1], x[6], x[7]].map((y) => String(y).replace(/"/g, '')).join(' ')), warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || '') };
}

test('M2: umgerechneter Mischsatz-Beleg: je Satz eine Zeile (31,87 auf 8400, 21,25 auf 8300) UND die Kursdifferenz 2,12 auf 2150 wie in der EÜR (Kz 183)', async () => {
  const a = await exportiere(misch, PROFIL);
  assert.equal(a.status, 200);
  assert.deepEqual(a.zeilen.sort(), ['2,12 H 1200 2150', '21,25 S 1200 8300', '31,87 S 1200 8400'].sort(), a.zeilen.join('\n') + a.warnung);
  assert.match(a.warnung, /Kursdifferenz/);
});
test('Einzelsatz und Kleinunternehmer: Erlös plus Kursdifferenz (unverändert)', async () => {
  const e = await exportiere(einzel, PROFIL);
  assert.ok(e.zeilen.includes('53,12 S 1200 8400'), e.zeilen.join('\n'));
  assert.ok(e.zeilen.includes('2,12 H 1200 2150'), e.zeilen.join('\n'));
  const k = await exportiere(ku, KU);
  assert.ok(k.zeilen.includes('2,12 H 1200 2150'), k.zeilen.join('\n'));
  assert.equal(k.zeilen.length, 2);
});
test('Nach der Rücknahme: Beleg wieder in Fremdwährung, nicht im Stapel, in der Warnung genannt', async () => {
  const z = await exportiere(zurueck, PROFIL);
  assert.equal(z.zeilen.length, 0, z.zeilen.join('\n'));
  assert.ok(z.status !== 200 || /USD/.test(z.warnung), z.status + ' ' + z.warnung);
});
