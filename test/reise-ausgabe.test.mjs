// Paket R (Phase 2, 04.12.2026): weiterberechnete Reisekosten. Prompt REISEKOSTEN, DATEV-Export der Teilbelege, Schalter reise_nachbuchen.
// Kein Netz, keine echten Daten (In-Memory-Firestore wie datev-gesamtcheck-fixes.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { configBereinigen, featureAktiv, configFuerKonto, FEATURES_KONTEN_NAMEN, FEATURES_KASSE } from '../regel/gemeinsam.js';

const UID = 'nutzerReisekosten000001';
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
const W = await import('../worker.js');
const worker = W.default;

let aufrufNr = 0;
async function exportiere(belege, { skr = 'SKR03', ku = false, jahr = 2026, profil = {} } = {}) {
  const f = fakeFirestore();
  aktuellesFs = f;
  f.setze(`users/${UID}/profil/settings`, { datev_skr: skr, datev_bankkonto: skr === 'SKR04' ? '1800' : '1200', datev_berater_nr: '1001', datev_mandanten_nr: '1', kleinunternehmer: ku ? 'Ja' : 'Nein', ...profil });
  for (const [id, d] of Object.entries(belege)) f.setze(`users/${UID}/dokumente/${id}`, d);
  const r = await worker.fetch(new Request('https://worker.test/datev-export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de', Authorization: 'Bearer tok', 'CF-Connecting-IP': `198.51.100.${(++aufrufNr % 250) + 1}` },
    body: JSON.stringify({ userId: UID, jahr, token: 'tok' }),
  }), env, { waitUntil() {} });
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder('utf-8').decode(bytes);
  const roh = r.status === 200 ? text.replace(/^﻿/, '').split('\r\n').filter(Boolean) : [];
  const felder = (z) => { const out = []; let cur = '', q = false; for (let i = 0; i < z.length; i++) { const c = z[i]; if (q) { if (c === '"' && z[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ';') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
  return { status: r.status, roh, kopf: roh[0] ? felder(roh[0]) : [], spalten: roh[1] ? felder(roh[1]) : [], zeilen: roh.slice(2).map(felder), warnung: decodeURIComponent(r.headers.get('X-Datev-Warning') || ''), text };
}
const beleg = (nr, typ, betrag, satz, kat, extra = {}) => ({ typ, betrag, ...(satz === undefined ? {} : { mwst_satz: satz }), ...(kat ? { kategorie: kat } : {}), datum: '2026-05-10', bezahlt: true, bezahlt_am: '2026-05-10', ...(nr ? { rechnungsnr: nr } : {}), absender: 'Anbieter', createdAt: '2026-05-10T09:00:00.000Z', ...extra });
const zeileVon = (z, nr) => z.zeilen.filter((x) => x[10] === nr);
// [Konto, Gegenkonto, BU, S/H, Betrag]
const kurz = (z, nr) => zeileVon(z, nr).map((x) => [x[6], x[7], x[8], x[1], x[0]]);


const T = W.kiPromptTeile();
const REISE = T.module.tools.slice(T.module.tools.indexOf('## REISEKOSTEN'));

test('RK1 Prompt: Übernachtung nur nach Rückfrage „Hotelrechnung schon hochgeladen?“, Parameter hotel_schon_hochgeladen direkt nach zweck', () => {
  assert.match(REISE, /Hotelrechnung schon (als Beleg )?hochgeladen\?/);
  assert.match(REISE, /REISE_ERFASSEN:datum=\[YYYY-MM-DD\],von=\[Ort\],nach=\[Ort\],zweck=\[Text\],hotel_schon_hochgeladen=\[[^\]]*ja\/nein[^\]]*\],kunde=/);
  const frage = REISE.match(/"[^"\n]*Hotelrechnung schon[^"\n]*"/);
  assert.ok(frage && !/\(j\/n\)/.test(frage[0]), 'kein (j/n): ein „j“ darf keinen Befehl freigeben');
});

test('RK2 Prompt: beide Wege buchen die Ausgabe; Weiterberechnen ist zusätzlich, kein Entweder-oder', () => {
  assert.doesNotMatch(REISE, /als Betriebsausgabe buchen oder an \[Kunde\] weiterberechnen/);
  assert.match(REISE, /zusätzlich an \[Kunde\] weiterberechnen/);
  assert.match(REISE, /Ausgabe bucht Kontolux (in beiden Fällen|immer)/);
});

const teil = (art, betrag, kategorie) => ({ typ: 'reisekosten', name: `Reisekosten Projekttermin (${art})`, reise_teil: art, betrag, betrag_netto: betrag, mwst_satz: 'keine', kategorie, datum: '2026-07-12', bezahlt: true, bezahlt_am: '2026-07-12', rechnungsnr: 'R' + art, createdAt: '2026-07-12T10:00:00.000Z' });

test('RK3 DATEV: Pauschal-Teilbelege gegen Privateinlage, Übernachtung als Reisekosten; Summe 225 wie Kern und Altpfad', async () => {
  for (const [skr, konten] of [['SKR03', ['4673', '4674', '4676', '1890']], ['SKR04', ['6673', '6674', '6680', '2180']]]) {
    const z = await exportiere({ beleg_reise_B_km: teil('km', 90, 'Fahrtkosten (Kilometerpauschale)'), beleg_reise_B_verpflegung: teil('verpflegung', 28, 'Verpflegungsmehraufwand'), beleg_reise_B_uebernachtung: teil('uebernachtung', 107, 'Reisekosten') }, { skr });
    assert.equal(z.status, 200);
    assert.equal(z.zeilen.length, 3);
    assert.deepEqual(kurz(z, 'Rkm').map((x) => [x[0], x[1], x[3], x[4]]), [[konten[3], konten[0], 'H', '90,00']]);
    assert.deepEqual(kurz(z, 'Rverpflegung').map((x) => [x[0], x[1], x[3], x[4]]), [[konten[3], konten[1], 'H', '28,00']]);
    const h = zeileVon(z, 'Ruebernachtung')[0];
    assert.ok([h[6], h[7]].includes(konten[2]), skr + ' Übernachtungskonto');
    assert.equal(h[0], '107,00');
    assert.equal(z.zeilen.reduce((s, x) => s + Number(x[0].replace(',', '.')), 0), 225);
    assert.match(z.warnung, /2 Pauschale\(n\)/);
  }
});

test('RK4 Schalter reise_nachbuchen: fehlt = aus; Kontenliste begrenzt ihn; Kassen-Namen unverändert', () => {
  assert.ok(FEATURES_KONTEN_NAMEN.includes('reise_nachbuchen'));
  assert.deepEqual(FEATURES_KASSE.filter((n) => n === 'reise_nachbuchen'), []);
  assert.equal(featureAktiv(configBereinigen({ kern_max: 'an', features: {} }), 'reise_nachbuchen'), false);
  const c = configBereinigen({ kern_max: 'an', features: { reise_nachbuchen: 'an' }, features_konten: { reise_nachbuchen: [UID] } });
  assert.equal(featureAktiv(configFuerKonto(c, UID), 'reise_nachbuchen'), true);
  assert.equal(featureAktiv(configFuerKonto(c, 'andererNutzer000000001'), 'reise_nachbuchen'), false);
});

test('RK5 (H5) Prompt: Übernachtung ohne Beleg nachfragen oder weglassen, nie schätzen', () => {
  const zeile = REISE.split('\n').find((z) => z.startsWith('- Übernachtung:'));
  assert.ok(zeile, 'Zeile Übernachtung');
  assert.match(zeile, /ohne Beleg nachfragen oder weglassen/); assert.match(zeile, /nie schätzen/);
});

test('RK6 Funktionsliste außerhalb REISEKOSTEN: kein Entweder-oder mehr, die Ausgabe wird immer gebucht', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('als Betriebsausgabe buchen oder an Kunden weiterberechnen'), 'alter Satz');
  assert.match(src, /- Reisekosten: [^\n]*als Betriebsausgabe buchen, auf Wunsch zusätzlich an Kunden weiterberechnen/);
});
