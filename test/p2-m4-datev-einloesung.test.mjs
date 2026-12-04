// Gegenlesung CU M-4: DATEV kennt W6/W7. (a) Einlösung eines schon gebuchten Gutscheins (kanal gutschein_einloesung): nur der Rest steht gegen die Bank, der Gutschein-Teil als
// Umbuchung vom Mehrzweck-Konto (8200/4200) auf das Erlöskonto des Satzes, wie im Kassenzweig (Erlös nicht doppelt, Umsatzsteuer auf die ganze Bestellung), Warnung mit Weg.
// (b) Geschwister <id>_n0: Mehrzweck-Gutschein auf 8200/4200, 0 % (§ 12 Abs. 3) auf 8290/4290, je mit Marke und Warnung (Kontowahl prüfen). Beide Lesemodi. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { regelBelegKlaeren, BELEG_KLAEREN_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerDatevEinloes0000001';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const kvStub = { get: async () => null, put: async () => {}, delete: async () => {} };
const env = { ...(process.env.DATEV_LESEMODUS ? { DATEV_LESEMODUS: process.env.DATEV_LESEMODUS } : {}), FIREBASE_ADMIN_CLIENT_EMAIL: 'x@example.iam.gserviceaccount.com', FIREBASE_ADMIN_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }), PROFIL_KV: kvStub, ABO_KV: kvStub, PDF_RESULTS: kvStub };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
let aktuellesFs = null;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return json(200, { users: [{ localId: UID, email: 't@example.com', emailVerified: true }] });
  if (url.startsWith('https://oauth2.googleapis.com/token')) return json(200, { access_token: 'test-token', expires_in: 3600 });
  return aktuellesFs.fetchFn(input, init);
};
const worker = (await import(process.env.DATEV_WORKER || '../worker.js')).default;

let aufrufNr = 0;
async function exportiere(belege, { skr = 'SKR03', ku = false, profil = PROFIL, jahr = 2026 } = {}) {
  const f = fakeFirestore();
  aktuellesFs = f;
  if (profil) f.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  f.setze(`users/${UID}/profil/settings`, { datev_skr: skr, datev_bankkonto: skr === 'SKR04' ? '1800' : '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: ku ? 'Ja' : 'Nein' });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${UID}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: UID, jahr, token: 'tok' }),
  }), env, { waitUntil() {} });
  const text = new TextDecoder('utf-8').decode(new Uint8Array(await r.arrayBuffer()));
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  const zeilen = roh.slice(2).map((x) => x.split(';').map((f, i) => (i === 1 ? f.replace(/^"|"$/g, '') : f)));
  const ohneZeit = roh.length ? [roh[0].split(';').map((x, i) => (i === 5 ? '' : x)).join(';'), ...roh.slice(1)].join('\r\n') : text;
  return { status: r.status, zeilen, warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), ohneZeit };
}
const ohne = (s) => String(s).replace(/"/g, '');
const zeilenVon = (z, nr) => z.zeilen.filter((x) => ohne(x[10]) === nr);
// [Betrag, S/H, Konto, Gegenkonto, BU] je Zeile
const kurz = (z, nr) => zeilenVon(z, nr).map((x) => [x[0], x[1], x[6], x[7], x[8]]);
const cent = (s) => Math.round(parseFloat(String(s).replace(',', '.')) * 100);
const summeCent = (z, nr) => zeilenVon(z, nr).reduce((a, x) => a + cent(x[0]), 0);
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const BELEG = () => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99003',
  rechnungsnr: '#4003', absender: 'Kunde', buchungstext: 'Shopify-Bestellung #4003 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z' });
async function geklaert(angaben, extra = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features: { klaerungsdialog: 'an', k3_null_teil: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(`users/${UID}/dokumente/b1`, BELEG());
  const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: 'm4-000001', beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' });
  assert.equal(r.status, 200, await r.clone().text());
  const out = {};
  for (const id of ['b1', 'b1_n0']) { const d = fs.lies(`users/${UID}/dokumente/${id}`); if (d) out[id] = d; }
  return out;
}

test('CU M-4 (a): Einlösung 50,00 von 73,80: 23,80 gegen die Bank, 50,00 als Umbuchung von 8200 auf 8400 (SKR03) bzw. 4200 auf 4400 (SKR04); Warnung mit Weg', async () => {
  const docs = await geklaert({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 7380 }], einloesung_cent: 5000 }, { einloesung_ueber_verkauf_bestaetigt: true }); // Integration CS S-7: ohne gebuchten Verkauf in dieser Welt
  for (const [skr, bank, mz, erl] of [['SKR03', '1200', '8200', '8400'], ['SKR04', '1800', '4200', '4400']]) {
    const z = await exportiere(docs, { skr });
    assert.equal(z.status, 200);
    const r = kurz(z, '4003').map((x) => [cent(x[0]), x[2], x[3]]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(r, [[2380, bank, erl], [5000, mz, erl]], skr);
    assert.match(z.warnung, /Einlösung/);
    assert.match(z.warnung, /4003/);
  }
});

test('CU M-4 (b): Geschwister Mehrzweck-Gutschein auf 8200 mit Marke, § 12 Abs. 3 auf 8290 mit Marke; Warnung nennt die Nummer und den Weg', async () => {
  let docs = await geklaert({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_teil: { art: 'gutschein_mehrzweck', brutto_cent: 5000 } }, { mehrzweck_bestaetigt: true });
  let z = await exportiere(docs);
  let g = z.zeilen.filter((x) => cent(x[0]) === 5000);
  assert.equal(g.length, 1, z.warnung + JSON.stringify(docs.b1_n0));
  assert.deepEqual([g[0][6], g[0][7]], ['1200', '8200']);
  assert.match(g[0][13], /Mehrzweck/);
  assert.match(z.warnung, /Mehrzweck-Gutschein/);
  docs = await geklaert({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_teil: { art: 'paragraf_12_3', brutto_cent: 5000 } }, { paragraf_12_3_bestaetigt: true });
  z = await exportiere(docs);
  g = z.zeilen.filter((x) => cent(x[0]) === 5000);
  assert.deepEqual([g.length, g[0][7]], [1, '8290']);
  assert.match(g[0][13], /0 % Konto prüfen/);
  assert.match(z.warnung, /§ 12 Abs\. 3/);
});
