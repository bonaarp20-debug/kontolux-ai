// Stufe 3, Paket 3 (Bericht-Storno): Der DATEV-Export nimmt ein zurückgezogenes Paar (Berichtbeleg und Storno-Gegenbeleg) aus dem Stapel, ohne Warnung "Storno ohne Rückzahlung" (vorher blieb die
// Gebühr im Stapel). Beide Lesemodi (voll und zeitraum, DATEV_LESEMODUS). Alles erfunden.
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

for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) test(`DATEV nach Rückzug (${art}): der Stapel gleicht dem ohne Import, ein anderer Tag bleibt im Stapel, keine Warnung zu PBS`, async () => {
  const ohne = await LAUF(art, []);
  const leer = await export_(ohne.fs);
  const { fs, post } = await LAUF(art, ['2026-10-14', '2026-10-15']);
  const vor = await export_(fs);
  assert.equal(vor.status, 200);
  assert.ok(vor.zeilen.length > leer.zeilen.length, 'Probe: der Import steht im Stapel');
  const z = await zieh(post, importId('2026-10-14'), '2026-10-14');
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const nach = await export_(fs);
  assert.equal(nach.status, 200);
  assert.equal(nach.warn.includes('PBS-'), false, nach.warn);
  assert.equal(nach.warn.includes('Storno'), false, nach.warn);
  // genau der Tag 14.10. ist weg, der 15.10. steht noch (gleiche Zeilen wie vor dem Rückzug, abzüglich der Zeilen des 14.)
  const z15 = nach.zeilen.filter((l) => !leer.zeilen.includes(l));
  assert.ok(z15.length >= 1 || art === 'UNKLAR', 'der 15.10. bleibt im Stapel');
  const ids = nach.zeilen.join('|');
  assert.equal(ids.includes('20261014'), false, 'keine Zeile des zurückgezogenen Tages');
  assert.equal(ids.includes('20261015') || art === 'UNKLAR', true, 'Zeile des anderen Tages');
  // auch der zweite Rückzug: dann ist der Stapel gleich dem ohne Import
  assert.equal((await zieh(post, importId('2026-10-15'), '2026-10-15')).status, 200);
  const alle = await export_(fs);
  assert.deepEqual(alle.zeilen, leer.zeilen);
  assert.equal(alle.warn, leer.warn);
});

// M1 (c): Die Paarbildung des Stapels sieht alle Korrekturbelege (wie der Kern): eine lebende Korrektur auf Original oder Storno lässt das Paar stehen, eine gelöschte oder stornierte zählt nicht.
const belegIdVon = (fs) => [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_')).split('/').pop();
// KERN-30 (K1.1): der Kern lässt das Paar auch mit einer lebenden Korrektur neutral (die Korrektur ist UNBEKANNT); der Stapel folgt über berichtStornoPaarIds. Die Zeile der Korrektur selbst ist Sache von W5.
test('DATEV, Szenario B: Rückzug, danach eine lebende App-Korrektur auf das Original: das Paar bleibt aus dem Stapel (wie im Kern -30); gelöscht oder storniert: ebenso', async () => {
  const leer = await export_((await LAUF('DE_UST_AUSGEWIESEN', [])).fs);
  const { fs, post } = await LAUF('DE_UST_AUSGEWIESEN', ['2026-10-14']);
  assert.equal((await zieh(post, importId('2026-10-14'), '2026-10-14')).status, 200);
  assert.deepEqual((await export_(fs)).zeilen, leer.zeilen, 'Paar weg');
  const id = belegIdVon(fs);
  fs.setze(P.beleg('beleg_app_X9'), appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X9'));
  const mit = await export_(fs);
  assert.equal(mit.zeilen.some((l) => l.includes('PB-20261014')), false, 'lebende Korrektur: das Paar bleibt aus dem Stapel (Kern -30)');
  for (const feld of [{ deleted: true }, { storniert: true }]) {
    fs.setze(P.beleg('beleg_app_X9'), { ...appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X9'), ...feld });
    const weg = await export_(fs);
    assert.equal(weg.zeilen.some((l) => l.includes('PB-20261014')), false, JSON.stringify(feld));
  }
});

// S4: SKR04 und Kleinunternehmer (nur Fälle, die der Worker für Kleinunternehmer bucht), zwei Importe im Stapel, ein weiterer Beleg mit anderem Steuersatz im Konto
for (const [name, opt, art] of [['SKR04, Regelbesteuerung', { skr: 'SKR04' }, 'DE_UST_AUSGEWIESEN'], ['SKR04, Regelbesteuerung, steuerfrei', { skr: 'SKR04' }, 'STEUERFREI_LAUT_ANBIETER'], ['Kleinunternehmer, steuerfrei', { profil: PROFIL_KU }, 'STEUERFREI_LAUT_ANBIETER'], ['Kleinunternehmer, UNKLAR', { profil: PROFIL_KU, skr: 'SKR04' }, 'UNKLAR']]) {
  test(`DATEV nach Rückzug (${name}): Stapel gleicht dem ohne Import, auch mit einem Beleg mit anderem Satz im Konto`, async () => {
    const mitSieben = (fs) => fs.setze(P.beleg('beleg_webhook_TEST_0002'), { ...ORIG, betrag: 107, betrag_netto: 100, mwst_satz: '7', kategorie: 'Einnahmen 7%', bezahlt_am: '2026-10-11', rechnungsnr: 'R7', plattform_ref: 'stripe:pi_TEST_0002' });
    const ohne = await LAUF(art, [], opt); mitSieben(ohne.fs);
    const leer = await export_(ohne.fs);
    const { fs, post } = await LAUF(art, ['2026-10-14', '2026-10-15'], opt); mitSieben(fs);
    const vor = await export_(fs);
    if (vor.status !== 200) return assert.fail('Export vor Rückzug: ' + vor.status);
    assert.ok(vor.zeilen.length > leer.zeilen.length || art === 'UNKLAR', 'Probe: der Import steht im Stapel');
    for (const t of ['2026-10-14', '2026-10-15']) assert.equal((await zieh(post, importId(t), t)).status, 200);
    const nach = await export_(fs);
    assert.equal(nach.status, 200);
    assert.deepEqual(nach.zeilen, leer.zeilen);
    assert.equal(nach.warn, leer.warn);
  });
}
