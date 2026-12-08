// Saetze C (08.12.2026): restliche Satzquellen hinter dem Schalter satz_plattform. F3 Stripe (Prüfsignal aus checkout.session.completed), F4 SumUp (Einzelabruf mit
// products[].vat_rate, Abrufgrenze), F5 PayPal (0 € ist nicht "fehlt"), F7 Produktregeln (nur nach Bestätigung, änderbar, löschbar, nie über Kleinunternehmer hinweg).
// Ende-zu-Ende durch die echten Handler (In-Memory-Firestore), feste Uhr wie die Golden-Datei. Rückfall ohne Schalter: satz-einbau-golden.test.mjs (unverändert grün).
// Keine Netzzugriffe, keine echten Daten.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as WK from '../worker.js';
import * as SQ from '../regel/satzquelle.js';
import { plattformAuswerten, plattformSteuerAusEvent, produkteAusEvent, PLATTFORM_DATEN_SCHLUESSEL, PRODUKT_SCHLUESSEL } from '../regel/plattform.js';
import { regelEingabePruefen, regelGueltig, regelnFuer, regelSchluessel, REGEL_MAX } from '../regel/satzregeln.js';
import { sitzungEintrag } from '../regel/stripe-sitzung.js';
import { plattformDatenPruefen, SIG_FELD } from '../regel/plattform-signatur.js';
import {
  einrichten, aufraeumen, laufen, docs, USER, env, api, S, config, post, settings, dekodiereFelder, kodiereFelder, stripe, PP_H, SS, uhrFestsetzen,
} from './satz-einbau-helfer.mjs';
import fs from 'node:fs';
import { kvMap, worker, ctx } from './integr-s1-helfer.mjs';

after(aufraeumen);
uhrFestsetzen(mock, after);
const golden = JSON.parse(fs.readFileSync(new URL('./satz-einbau-golden.json', import.meta.url), 'utf8'));
const TAG = '2026-10-26';

const alle = () => [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/dokumente/`)).map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
const einnahmen = (quelle) => alle().filter((x) => x.d.quelle === quelle && x.d.typ === 'rechnung_ausgehend');
const einnahme = (quelle) => einnahmen(quelle)[0];
const sq = (x) => x.d.plattform_daten && x.d.plattform_daten.satz_quelle;
const jsonAntwort = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
async function mitFetch(abfangen, fn) {
  const alt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => { const url = typeof input === 'string' ? input : input.url; const r = await abfangen(url, init); return r || alt(input, init); };
  try { return await fn(); } finally { globalThis.fetch = alt; }
}
const signaturOk = async (x) => (await plattformDatenPruefen(env, USER, x.id, x.d.plattform_daten, x.d[SIG_FELD]))?.ok === true;

// ── SumUp ─────────────────────────────────────────────────────────────────────────────────────────────
const prod = (name, mitVat, vat, rate, menge = 1) => ({ name, price: mitVat, quantity: menge, vat_rate: rate, vat_amount: vat, total_with_vat: mitVat, total_price: mitVat });
const SUMUP_7 = { transaction_code: 'C1', amount: 10.7, currency: 'EUR', products: [prod('Croissant', 10.7, 0.7, 0.07)], vat_rates: [{ rate: 0.07, net: 10, vat: 0.7, gross: 10.7 }] };
const SUMUP_GEMISCHT = { transaction_code: 'C1', amount: 34.5, currency: 'EUR', products: [prod('Buch', 10.7, 0.7, 0.07), prod('Tasse', 23.8, 3.8, 0.19)],
  vat_rates: [{ rate: 0.19, net: 20, vat: 3.8, gross: 23.8 }, { rate: 0.07, net: 10, vat: 0.7, gross: 10.7 }] };
const SUMUP_OHNE = { transaction_code: 'C1', amount: 11.9, currency: 'EUR', products: [] };
const SUMUP_NAME_OHNE_SATZ = (name = 'Kaffee', betrag = 11.9) => ({ transaction_code: 'C1', amount: betrag, currency: 'EUR', products: [{ name, price: betrag, quantity: 1, total_price: betrag }] });

// details: transaction_code -> Antwort (Objekt = 200, Zahl = Status). Zählt Einzelabrufe.
async function sumupLauf(o = {}) {
  const { setting = '19', items, details, status = 'regel', extra = [], vorher } = o;
  const satz = Object.hasOwn(o, 'satz') ? o.satz : 'an'; // satz: undefined = Schalter fehlt
  einrichten({ satz, status, extra });
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-10-25T00:00:00.000Z') }, setting);
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  for (const it of items || [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 11.9, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }]) api.sumupTransaktionen.push(it);
  if (vorher) await vorher();
  const abrufe = [];
  await mitFetch((url) => {
    if (!url.startsWith('https://api.sumup.com/v2.1/merchants/MTEST123/transactions?')) return null;
    const q = new URL(url).searchParams;
    abrufe.push(q.toString());
    const a = details[q.get('transaction_code') || q.get('id')];
    if (a === undefined) return jsonAntwort(404, { message: 'Not Found' });
    return typeof a === 'number' ? jsonAntwort(a, { message: 'x' }) : jsonAntwort(200, a);
  }, () => worker.scheduled({ cron: '15 */3 * * *' }, env, ctx));
  return { abrufe, cursor: docs.get(`users/${USER}/webhook_secrets/sumup`)?.sync_cursor?.stringValue };
}

test('SumUp ohne Schalter: kein Einzelabruf, Dokumente wie Golden (byte-gleich)', async () => {
  for (const satz of [undefined, 'aus']) {
    const { abrufe } = await sumupLauf({ satz, details: { C1: SUMUP_7 } });
    assert.equal(abrufe.length, 0, 'kein Einzelabruf ohne Schalter');
  }
  for (const kern of ['an', 'aus']) assert.deepEqual(await laufen('sumup', { kern, satz: 'aus' }), golden[`${kern}:sumup`]);
});

test('SumUp mit Schalter: Artikel 7 % bei Einstellung 19 offen (satz_abweichend); bei "Satz von SumUp übernehmen" gebucht mit 7 %, signiert, ohne Land-Hinweis vor Ort', async () => {
  let r = await sumupLauf({ items: [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }], details: { C1: SUMUP_7 } });
  assert.deepEqual(r.abrufe, ['transaction_code=C1']);
  let e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'satz_abweichend', saetze: [700] });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.ok(e.d.buchungstext.includes('Steuersatz offen: SumUp meldet 7 %, in der Integration ist ein anderer Satz gewählt.'));
  r = await sumupLauf({ setting: 'plattform', items: [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }], details: { C1: SUMUP_7 } });
  e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [700] });
  assert.equal(e.d.mwst_satz, '7');
  assert.equal(e.d.betrag_netto, 10);
  assert.ok(e.d.buchungstext.includes('Satz laut SumUp: 7 %.'));
  assert.ok(!e.d.buchungstext.includes('Kundenland'), 'Verkauf vor Ort: kein Land-Hinweis');
  assert.equal(e.d.plattform_daten.plattform_steuer.quelle, 'sumup');
  assert.equal(await signaturOk(e), true);
  assert.ok(!JSON.stringify(e.d.plattform_daten).includes('Croissant'), 'mit Steuerangabe keine Produktkennungen gespeichert');
});

test('SumUp mit Schalter: Mischung 19 + 7 % aufgeteilt nur mit "plattform", Kern an und Profil; mit 19 offen (Variante A)', async () => {
  const items = [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 34.5, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }];
  await sumupLauf({ setting: 'plattform', items, details: { C1: SUMUP_GEMISCHT } });
  let e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'plattform', grund: 'mischsatz', saetze: [1900, 700] });
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.equal(e.d.steuer.steuerfall, 'A_INLAND_19');
  assert.deepEqual(e.d.steuer.positionen.map((p) => [p.satz_bp, p.ust_cent]).sort(), [[1900, 380], [700, 70]].sort());
  await sumupLauf({ setting: '19', items, details: { C1: SUMUP_GEMISCHT } });
  e = einnahme('sumup_webhook');
  assert.equal(sq(e).grund, 'gemischt_ohne_kern');
  assert.equal(e.d.mwst_satz, 'gemischt');
});

test('SumUp mit Schalter: Betrag ohne Artikel und ohne Satz -> Einstellung; Abruf 404 -> offen (Steuerangaben fehlen), nie die Einstellung', async () => {
  await sumupLauf({ details: { C1: SUMUP_OHNE } });
  let e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'einstellung', grund: 'plattform_ohne_angabe', saetze: [1900] });
  assert.equal(e.d.mwst_satz, '19');
  assert.equal(e.d.kategorie, 'Einnahmen 19%');
  await sumupLauf({ details: {} });
  e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'plattformdaten_fehlen' });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.ok(e.d.plattform_daten.hinweise.includes('abruf_fehlgeschlagen'));
});

test('SumUp Abrufgrenze: 429 bzw. 5xx beendet den Lauf vor der Zahlung, Cursor bleibt davor, nächster Lauf bucht; höchstens SUMUP_DETAIL_MAX Einzelabrufe je Lauf', async () => {
  const items = [
    { transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' },
    { transaction_id: 'tx-2', transaction_code: 'C2', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T11:00:00.000Z', payment_type: 'POS' },
  ];
  for (const fehler of [429, 503]) {
    const r = await sumupLauf({ setting: 'plattform', items, details: { C1: SUMUP_7, C2: fehler } });
    assert.equal(einnahmen('sumup_webhook').length, 1, `nur die erste Zahlung gebucht (${fehler})`);
    assert.equal(r.cursor, '2026-10-26T10:00:00.000Z', 'Cursor vor der zweiten Zahlung');
    assert.match(docs.get(`users/${USER}/webhook_secrets/sumup`).letzter_empfang_info.stringValue, /weitere Zahlungen folgen beim nächsten Abruf/);
    // nächster Lauf (SumUp wieder erreichbar): zweite Zahlung, die erste nicht doppelt
    const abrufe = [];
    await mitFetch((url) => {
      if (!url.startsWith('https://api.sumup.com/v2.1/merchants/MTEST123/transactions?')) return null;
      const c = new URL(url).searchParams.get('transaction_code'); abrufe.push(c);
      return jsonAntwort(200, { ...SUMUP_7, transaction_code: c });
    }, () => worker.scheduled({ cron: '15 */3 * * *' }, env, ctx));
    assert.deepEqual(abrufe, ['C2'], 'die schon gebuchte Zahlung wird nicht erneut abgerufen');
    assert.equal(einnahmen('sumup_webhook').length, 2);
  }
  assert.equal(WK.SUMUP_DETAIL_MAX, 100);
  const viele = Array.from({ length: WK.SUMUP_DETAIL_MAX + 3 }, (_, i) => ({ transaction_id: `tx-${i}`, transaction_code: `K${i}`, type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7,
    timestamp: `2026-10-26T${String(10 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`, payment_type: 'POS' }));
  const det = Object.fromEntries(viele.map((x) => [x.transaction_code, { ...SUMUP_7, transaction_code: x.transaction_code }]));
  const r = await sumupLauf({ setting: 'plattform', items: viele, details: det });
  assert.equal(r.abrufe.length, WK.SUMUP_DETAIL_MAX);
  assert.equal(einnahmen('sumup_webhook').length, WK.SUMUP_DETAIL_MAX);
  assert.equal(r.cursor, viele[WK.SUMUP_DETAIL_MAX - 1].timestamp);
});

test('SumUp Kleinunternehmer: nie ein Plattformsatz; SumUp weist Steuer aus -> ohne USt gebucht mit Hinweis "in SumUp ausschalten"', async () => {
  await sumupLauf({ setting: 'plattform', status: 'ku', items: [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }], details: { C1: SUMUP_7 } });
  const e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'kleinunternehmer', grund: 'ku_steuer_ausgewiesen' });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.equal(e.d.kategorie, 'Einnahmen steuerfrei');
  assert.ok(e.d.buchungstext.includes('SumUp hat deinem Kunden 0,70 € Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. Bitte die Steuer in SumUp ausschalten'), e.d.buchungstext);
});

// ── Produktregeln (F7) ───────────────────────────────────────────────────────────────────────────────
test('Produktregeln: speichern nur mit Schalter und ausdrücklicher Bestätigung; ändern, auflisten, löschen; keine Kundendaten im Eintrag', async () => {
  einrichten({ satz: 'aus' });
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123') }, '19');
  let r = await settings({ action: 'satzregeln' });
  assert.equal(r.status, 404); assert.equal(r.body.code, 'AUS');
  einrichten({ satz: 'an' });
  r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: 'Kaffee', satz: '7' });
  assert.equal(r.status, 400); assert.equal(r.body.code, 'BESTAETIGUNG');
  r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: 'Kaffee', satz: '7', bestaetigt: 'true' });
  assert.equal(r.body.code, 'BESTAETIGUNG', 'nur genau true');
  for (const [feld, wert, code] of [['satz', '0', 'SATZ'], ['satz', 'keine', 'SATZ'], ['regelPlattform', 'shopify', 'PLATTFORM'], ['schluessel', '   ', 'SCHLUESSEL']]) {
    r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: 'Kaffee', satz: '7', bestaetigt: true, [feld]: wert });
    assert.equal(r.body.code, code, `${feld}=${wert}`);
  }
  r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: '  Kaffee \n to go ', satz: '7', bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.regel.schluessel, 'Kaffee to go');
  const id = r.body.regel.id;
  const pfad = `users/${USER}/satz_regeln/${id}`;
  assert.deepEqual(Object.keys(dekodiereFelder(docs.get(pfad))).sort(), ['bestaetigt_am', 'geaendert_am', 'plattform', 'satz', 'schluessel', 'version']);
  r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: 'Kaffee to go', satz: '19', bestaetigt: true });
  assert.equal(r.body.regel.id, id, 'gleiche Kennung: geändert, nicht doppelt');
  assert.equal(dekodiereFelder(docs.get(pfad)).satz, '19');
  r = await settings({ action: 'satzregeln' });
  assert.deepEqual(r.body.regeln.map((x) => [x.plattform, x.schluessel, x.satz]), [['sumup', 'Kaffee to go', '19']]);
  assert.equal(r.body.max, REGEL_MAX);
  r = await settings({ action: 'satzregel_loeschen', id: 'quatsch' });
  assert.equal(r.status, 400);
  r = await settings({ action: 'satzregel_loeschen', id });
  assert.equal(r.status, 200);
  assert.equal(docs.has(pfad), false);
  assert.deepEqual((await settings({ action: 'satzregeln' })).body.regeln, []);
});

test('Produktregeln beim Buchen (SumUp ohne Satz je Artikel): Regel 7 % gilt vor der Einstellung 19; ohne Regel Einstellung; Kleinunternehmer bleibt ohne USt; Produktkennung gespeichert', async () => {
  const items = [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }];
  await sumupLauf({ items, details: { C1: SUMUP_NAME_OHNE_SATZ('Kaffee', 10.7) } });
  let e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'einstellung', grund: 'plattform_ohne_angabe', saetze: [1900] });
  assert.deepEqual(e.d.plattform_daten.produkte, [{ schluessel: 'Kaffee', brutto_cent: 1070 }]);
  assert.equal(await signaturOk(e), true);
  const regel = async () => { const r = await settings({ action: 'satzregel_speichern', regelPlattform: 'sumup', schluessel: 'Kaffee', satz: '7', bestaetigt: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
  await sumupLauf({ items, details: { C1: SUMUP_NAME_OHNE_SATZ('Kaffee', 10.7) }, vorher: regel });
  e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'einstellung', grund: 'produktregel', saetze: [700] });
  assert.equal(e.d.mwst_satz, '7');
  assert.ok(e.d.buchungstext.includes('Satz aus deiner Regel für dieses Produkt: 7 %.'));
  await sumupLauf({ status: 'ku', setting: 'keine', items, details: { C1: SUMUP_NAME_OHNE_SATZ('Kaffee', 10.7) }, vorher: regel });
  e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'kleinunternehmer', grund: 'ku' });
  assert.equal(e.d.mwst_satz, 'keine');
});

test('Produktregeln: Leseprobleme lassen offen (nie still die Einstellung)', async () => {
  const items = [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' }];
  await sumupLauf({ items, details: { C1: SUMUP_NAME_OHNE_SATZ('Kaffee', 10.7) }, vorher: async () => {
    api.fsFehler = (url, method) => (method === 'GET' && url.includes('/satz_regeln') ? jsonAntwort(503, { error: { status: 'UNAVAILABLE' } }) : null);
  } });
  api.fsFehler = null;
  const e = einnahme('sumup_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'regeln_unlesbar' });
});

// ── satzEntscheiden mit Produktregeln (rein) ─────────────────────────────────────────────────────────
const daten = (produkte) => ({ version: 1, plattform: 'sumup', fall: 'land_fehlt', waehrung: 'EUR', produkte });
const ent = (produkte, regeln, e = {}) => SQ.satzEntscheiden({ daten: daten(produkte), bruttoCent: 2000, mwstSetting: '19', kuStatus: false, tag: TAG, produktRegeln: regeln, ...e });
test('satzEntscheiden E8 mit Produktregeln: alle gedeckt, teilweise, gemischt, Summe, Plattformsatz geht vor', () => {
  const A = { schluessel: 'A', brutto_cent: 1000 }; const B = { schluessel: 'B', brutto_cent: 1000 };
  assert.equal(ent([A, B], { A: 700, B: 700 }).grund, 'produktregel');
  assert.equal(ent([A, B], { A: 700, B: 700 }).mwst_satz, '7');
  assert.equal(ent([A, B], { A: 700 }).grund, 'regel_teilweise');
  assert.equal(ent([A, B], { A: 1900 }).grund, 'plattform_ohne_angabe', 'Regel bestätigt nur die Einstellung');
  assert.equal(ent([A, B], { A: 1900 }, { mwstSetting: 'offen' }).grund, 'regel_teilweise');
  assert.equal(ent([A, B], { A: 1900, B: 700 }).grund, 'gemischt_ohne_kern');
  assert.equal(ent([A, { ...B, brutto_cent: 900 }], { A: 700, B: 700 }).grund, 'summe');
  assert.equal(ent([A, { ...B, brutto_cent: 900 }], { A: 1900, B: 1900 }).grund, 'plattform_ohne_angabe');
  assert.equal(ent([A, B], { A: 700, B: 700 }, { mwstSetting: 'plattform' }).grund, 'produktregel');
  assert.equal(ent([A, B], { A: 700, B: 700 }, { mwstSetting: 'keine' }).grund, 'produktregel', 'regelbesteuert mit "keine": Regel (nie zu wenig USt)');
  assert.equal(ent([A, B], { A: 700, B: 700 }, { kuStatus: true }).art, 'kleinunternehmer');
  assert.equal(ent([A, B], { A: 700, B: 700 }, { kuStatus: null, mwstSetting: 'keine' }).art, 'kleinunternehmer');
  assert.equal(ent([A, B], { A: 50, B: 700 }).grund, 'regel_teilweise', 'ungültiger Satz zählt nicht');
  assert.equal(ent([A, B], SQ.REGELN_UNLESBAR).grund, 'regeln_unlesbar');
  assert.equal(ent([], SQ.REGELN_UNLESBAR).grund, 'plattform_ohne_angabe');
  assert.equal(ent([A, B], null).grund, 'plattform_ohne_angabe');
  // Plattform schickt einen Satz: Regel zählt nicht
  const mitSatz = { ...daten([A, B]), plattform_steuer: { quelle: 'sumup', steuer_cent: 319, saetze: [1900], positionen: [{ satz_bp: 1900, brutto_cent: 2000, netto_cent: 1681, ust_cent: 319 }] } };
  assert.equal(SQ.satzEntscheiden({ daten: mitSatz, bruttoCent: 2000, mwstSetting: '19', kuStatus: false, tag: TAG, produktRegeln: { A: 700, B: 700 } }).grund, 'einzelsatz');
  // Texte
  assert.equal(SQ.satzQuelleText(ent([A, B], { A: 700, B: 700 }), 'sumup'), 'Satz aus deiner Regel für dieses Produkt: 7 %.');
  assert.equal(SQ.satzQuelleText(ent([A, B], { A: 700 }), 'sumup'), 'Steuersatz offen: Für einen Teil der Produkte hast du einen anderen Satz gemerkt als in der Integration gewählt. Bitte im Beleg den Satz wählen.');
  assert.ok(SQ.GRUENDE_ZU_ART.einstellung.includes('produktregel'));
  assert.ok(Object.hasOwn(SQ.GRUENDE_OFFEN, 'regel_teilweise') && Object.hasOwn(SQ.GRUENDE_OFFEN, 'regeln_unlesbar'));
});

test('satzregeln.js: Eingabe, Form, Zuordnung', () => {
  assert.equal(regelSchluessel(' a\tb  c '), 'a b c');
  assert.equal(regelSchluessel('x'.repeat(80)).length, 60);
  assert.equal(regelSchluessel(''), null);
  assert.deepEqual(regelEingabePruefen({ regelPlattform: 'paypal', schluessel: 'SKU-1', satz: '19', bestaetigt: true }), { ok: true, plattform: 'paypal', schluessel: 'SKU-1', satz: '19' });
  const gut = { version: 1, plattform: 'sumup', schluessel: 'Kaffee', satz: '7', bestaetigt_am: '2026-12-08T10:00:00.000Z', geaendert_am: '2026-12-08T10:00:00.000Z' };
  assert.equal(regelGueltig(gut), true);
  assert.equal(regelGueltig({ ...gut, email: 'x@y.de' }), false, 'fremde Felder: ungültig');
  assert.equal(regelGueltig({ ...gut, satz: '0' }), false);
  const app = { id: 'r_' + '0'.repeat(32), plattform: 'sumup', schluessel: 'Kaffee', satz: '7', bestaetigt_am: gut.bestaetigt_am, geaendert_am: gut.geaendert_am };
  assert.deepEqual({ ...regelnFuer([app, { ...app, plattform: 'paypal', schluessel: 'K2' }, { ...app, schluessel: 'X', satz: '0' }], 'sumup') }, { Kaffee: 700 });
});

// ── PayPal (F5) ──────────────────────────────────────────────────────────────────────────────────────
test('PayPal-Adapter: ohne Schalter byte-gleich (fehlt = 0); mit Schalter fehlt = keine Angabe, 0,00 = 0, teilweise = unlesbar; Produktkennung nur über sku', () => {
  const order = (units) => ({ order: { purchase_units: units } });
  const u = (tax, items) => ({ amount: { value: '23.80', breakdown: tax === undefined ? {} : { tax_total: { value: tax } } }, ...(items ? { items } : {}) });
  assert.deepEqual(plattformSteuerAusEvent('paypal', {}, order([u(undefined)])), { quelle: 'paypal', steuer_cent: 0, saetze: [] }, 'alt: fehlt = 0');
  assert.equal(plattformSteuerAusEvent('paypal', {}, order([u(undefined)]), { satzPlattform: true }), null);
  assert.deepEqual(plattformSteuerAusEvent('paypal', {}, order([u('0.00')]), { satzPlattform: true }), { quelle: 'paypal', steuer_cent: 0, saetze: [] });
  assert.deepEqual(plattformSteuerAusEvent('paypal', {}, order([u('3.80'), u(undefined)]), { satzPlattform: true }), { quelle: 'paypal', saetze: [] });
  assert.deepEqual(plattformSteuerAusEvent('paypal', {}, order([u('abc')]), { satzPlattform: true }), { quelle: 'paypal', saetze: [] });
  const items = [{ name: 'Coaching für Max Muster', sku: 'COACH-1', quantity: '2', unit_amount: { value: '10.00' } }, { name: 'Buch', sku: 'B-7', quantity: '1', unit_amount: { value: '3.80' } }];
  assert.deepEqual(produkteAusEvent('paypal', {}, order([u(undefined, items)])), [{ schluessel: 'COACH-1', brutto_cent: 2000 }, { schluessel: 'B-7', brutto_cent: 380 }]);
  assert.deepEqual(produkteAusEvent('paypal', {}, order([u(undefined, [{ name: 'Coaching für Max Muster', quantity: '1', unit_amount: { value: '23.80' } }])])), [], 'ohne sku keine Kennung (Freitext kann Kundendaten enthalten)');
  const d = plattformAuswerten('paypal', {}, { extra: order([u(undefined, items)]), satzPlattform: true, waehrung: 'EUR', leistungDatum: TAG }).daten;
  assert.ok(!JSON.stringify(d).includes('Max'), 'kein Freitextname gespeichert');
  assert.equal(plattformAuswerten('paypal', {}, { extra: order([u(undefined, items)]), waehrung: 'EUR', leistungDatum: TAG }).daten.produkte, undefined, 'ohne Schalter keine Produkte');
  assert.ok(PLATTFORM_DATEN_SCHLUESSEL.includes('produkte'));
  assert.deepEqual([...PRODUKT_SCHLUESSEL], ['schluessel', 'brutto_cent']);
});

// ── Stripe (F3) ──────────────────────────────────────────────────────────────────────────────────────
const session = (pi, tax, total = 11900, extra = {}) => ({ id: 'cs_1', object: 'checkout.session', mode: 'payment', payment_status: 'paid', currency: 'eur', payment_intent: pi, amount_total: total, total_details: { amount_tax: tax, amount_discount: 0, amount_shipping: 0 },
  customer_details: { email: 'kunde@example.com', name: 'Max Muster', address: { country: 'DE' } }, ...extra });
const evt = (id, typ, obj) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const PI = (id, betrag = 11900) => ({ id, amount_received: betrag, currency: 'eur', created: Math.floor(Date.UTC(2026, 9, 26, 11) / 1000), description: 'Kurs', shipping: { address: { country: 'DE' } } });

test('Stripe ohne Schalter: checkout.session.completed bleibt "nicht ausgewertet", nichts gemerkt', async () => {
  einrichten({ satz: 'aus' });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const r = await stripe(evt('evt_cs_0', 'checkout.session.completed', session('pi_abcdef1', 1900)));
  assert.equal(r.status, 200);
  assert.match(r.text, /"ignored":"checkout.session.completed"/);
  assert.equal([...docs.keys()].some((k) => k.includes('stripe_sitzungen')), false);
});

test('Stripe mit Schalter: Session vor PaymentIntent -> Prüfsignal (passt: bestätigt, passt nicht: offen), Eintrag ohne Kundendaten und danach gelöscht; Session danach: Einstellung', async () => {
  for (const [tax, setting, erwartet] of [[1900, '19', 'pruefsignal_bestaetigt'], [1900, '7', 'steuer_passt_nicht'], [0, '19', 'plattform_ohne_angabe'], [778, '19', 'steuer_passt_nicht']]) {
    einrichten({ satz: 'an' });
    config('stripe', { stripe_signing_secret: S(SS) }, setting);
    const r = await stripe(evt('evt_cs_1', 'checkout.session.completed', session('pi_abcdef1', tax)));
    assert.match(r.text, /"gemerkt":true/);
    const pfad = `users/${USER}/stripe_sitzungen/pi_abcdef1`;
    const ein = dekodiereFelder(docs.get(pfad));
    assert.deepEqual(Object.keys(ein).sort(), ['betrag_cent', 'erstellt_am', 'steuer_cent', 'version', 'waehrung']);
    assert.ok(!JSON.stringify(ein).includes('Muster') && !JSON.stringify(ein).includes('@'));
    await stripe(evt('evt_pi_1', 'payment_intent.succeeded', PI('pi_abcdef1')));
    const e = einnahme('stripe_webhook');
    assert.equal(sq(e).grund, erwartet, `${tax}/${setting}`);
    assert.equal(docs.has(pfad), false, 'nach dem Buchen gelöscht');
    if (erwartet === 'pruefsignal_bestaetigt') assert.ok(e.d.buchungstext.includes('Satz aus deiner Einstellung, Steuerbetrag von Stripe passt dazu.'));
  }
  // Betrag passt nicht zur Zahlung: Angabe nicht schlüssig -> offen
  einrichten({ satz: 'an' });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(evt('evt_cs_2', 'checkout.session.completed', session('pi_abcdef2', 1900, 5000)));
  await stripe(evt('evt_pi_2', 'payment_intent.succeeded', PI('pi_abcdef2')));
  assert.equal(sq(einnahme('stripe_webhook')).grund, 'angabe_unlesbar');
  // Session kommt nach dem PaymentIntent: wie bisher die Einstellung
  einrichten({ satz: 'an' });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(evt('evt_pi_3', 'payment_intent.succeeded', PI('pi_abcdef3')));
  await stripe(evt('evt_cs_3', 'checkout.session.completed', session('pi_abcdef3', 700)));
  assert.equal(sq(einnahme('stripe_webhook')).grund, 'plattform_ohne_angabe');
  assert.equal(einnahmen('stripe_webhook').length, 1, 'Session bucht nie');
});

test('stripe-sitzung.js: nur bezahlte Euro-Sessions im Modus payment mit PaymentIntent', () => {
  assert.equal(sitzungEintrag(session('pi_abcdef1', 1900)).pi, 'pi_abcdef1');
  assert.equal(sitzungEintrag(session('pi_abcdef1', 1900, 11900, { mode: 'subscription' })).grund, 'keine_zahlung');
  assert.equal(sitzungEintrag(session('pi_abcdef1', 1900, 11900, { payment_status: 'unpaid' })).grund, 'nicht_bezahlt');
  assert.equal(sitzungEintrag(session('pi_abcdef1', 1900, 11900, { currency: 'usd' })).grund, 'fremdwaehrung');
  assert.equal(sitzungEintrag(session(null, 1900)).grund, 'ohne_payment_intent');
  assert.equal(sitzungEintrag(session('pi_abcdef1', null)).grund, 'unlesbar');
});

// ── Einstellung "plattform" für SumUp ────────────────────────────────────────────────────────────────
test('Einstellung "plattform" jetzt auch für SumUp (mit Schalter); Stripe und PayPal weiter nicht', async () => {
  einrichten({ satz: 'an' });
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123') }, '19');
  let r = await settings({ action: 'get', plattform: 'sumup' });
  assert.deepEqual(r.body.satzPlattform, { an: true, wertErlaubt: true });
  r = await settings({ action: 'save', plattform: 'sumup', mwstSetting: 'plattform' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(docs.get(`users/${USER}/webhook_secrets/sumup`).mwst_setting.stringValue, 'plattform');
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  assert.deepEqual((await settings({ action: 'get', plattform: 'paypal' })).body.satzPlattform, { an: true, wertErlaubt: false });
  einrichten({ satz: 'aus' });
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123') }, '19');
  await settings({ action: 'save', plattform: 'sumup', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/sumup`).mwst_setting.stringValue, '19', 'ohne Schalter nicht angenommen');
});

// ── Gegenlesung 08.12.2026 (Muss-Funde) ───────────────────────────────────────────────────────────────
import { REGEL_SAMMLUNGEN } from '../regel/archiv.js';
test('Gegenlesung M1: satz_regeln und stripe_sitzungen stehen in Archiv-, Lösch- und Exportlisten und gehen sofort mit der Kontolöschung', () => {
  const quelle = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const sofort = /const ARCHIV_LOESCHEN_COLLECTIONS = \[([^\]]*)\]/.exec(quelle)[1];
  for (const n of ['satz_regeln', 'stripe_sitzungen']) {
    assert.ok(REGEL_SAMMLUNGEN.includes(n), `${n} in REGEL_SAMMLUNGEN (Archiv, Löschlauf, Export)`);
    assert.ok(sofort.includes(`'${n}'`), `${n} in ARCHIV_LOESCHEN_COLLECTIONS (Kontolöschung)`);
  }
});

test('Gegenlesung M2: Checkout Session nach dem schon gebuchten PaymentIntent wird nicht gemerkt (kein liegen gebliebener Eintrag)', async () => {
  einrichten({ satz: 'an' });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(evt('evt_pi_9', 'payment_intent.succeeded', PI('pi_abcdef9')));
  const r = await stripe(evt('evt_cs_9', 'checkout.session.completed', session('pi_abcdef9', 1900)));
  assert.equal(r.status, 200);
  assert.match(r.text, /"ignored":"zahlung_schon_gebucht"/);
  assert.equal(docs.has(`users/${USER}/stripe_sitzungen/pi_abcdef9`), false);
});

test('Gegenlesung M3: SumUp-Einzelabruf dauerhaft 5xx: nach SUMUP_VERTAGT_MAX Läufen offen gebucht (Steuerangaben fehlen), der Abruf steht nicht für immer', async () => {
  const items = [{ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T10:00:00.000Z', payment_type: 'POS' },
    { transaction_id: 'tx-2', transaction_code: 'C2', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10.7, timestamp: '2026-10-26T11:00:00.000Z', payment_type: 'POS' }];
  await sumupLauf({ setting: '19', items, details: { C1: 503, C2: SUMUP_7 } });
  assert.equal(einnahmen('sumup_webhook').length, 0);
  const lauf = () => mitFetch((url) => {
    if (!url.startsWith('https://api.sumup.com/v2.1/merchants/MTEST123/transactions?')) return null;
    const c = new URL(url).searchParams.get('transaction_code');
    return c === 'C1' ? jsonAntwort(503, { message: 'x' }) : jsonAntwort(200, { ...SUMUP_7, transaction_code: c });
  }, () => worker.scheduled({ cron: '15 */3 * * *' }, env, ctx));
  for (let i = 1; i < WK.SUMUP_VERTAGT_MAX - 1; i++) await lauf(); // zusammen mit dem ersten Lauf: SUMUP_VERTAGT_MAX - 1 Fehlversuche
  assert.equal(einnahmen('sumup_webhook').length, 0, 'bis zur Grenze vertagt');
  await lauf();
  const e = einnahmen('sumup_webhook');
  assert.equal(e.length, 2, 'danach gebucht, die folgende Zahlung auch');
  const c1 = e.find((x) => x.d.rechnungsnr === 'C1');
  assert.equal(sq(c1).art, 'offen');
  assert.equal(sq(c1).grund, 'plattformdaten_fehlen');
  assert.equal(docs.get(`users/${USER}/webhook_secrets/sumup`).sync_satz_vertagt?.stringValue || '', '', 'Zähler nach dem Buchen zurückgesetzt');
});
