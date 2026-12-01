// Klärungsweg P5a Teil 4 (Worker, Fixrunde nach der Opus-Zweitlesung): Doppelt-Prüfung nur für klärbare Quellen, eigener Hinweis für Netz-Marken, erneute Prüfung beim Klären der Marke
// „Prüfung nicht möglich“, Fremdwährung ohne Netz, Konfigurationsfehler im Log, Grenzen (EINZEL_MAX), Cache je Konto, Bestellnummer mit „#“. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as WK from '../worker.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren, KLAER_QUELLEN } from '../regel/beleg-klaeren.js';
import { berichtSammelbelegPruefen, sammelbelegDoppelt, konfigCacheLeeren, EINZEL_MAX, DOPPELT_HINWEIS, DOPPELT_NETZ_HINWEIS, DOPPELT_FEHLER_HINWEIS } from '../regel/klaerung-bericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, anfrageId } from './integr-s3-b9-helfer.mjs';
import { zuruecksetzen, api, json } from './integr-s1-helfer.mjs';
import { config, belege, S, featureSetzen, docs, USER, env, PROFIL, SS, dek, kodiereFelder as kodiere1 } from './klaerung-p1-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an' } };
const DE = { code: 'DE', quelle: 'karte' };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z' };
async function gebucht(zeilen) {
  const fs = welt({ config: CONFIG, profil: PROFIL_REGEL, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const z = zeilen ?? [zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', auszahlung_ref: 'po_TEST_0101', land: DE }), zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', auszahlung_ref: 'po_TEST_0101', zeit: '2026-10-14T10:12:44Z', land: DE })];
  const fee = z.reduce((a, x) => a + Math.abs(x.gebuehr_cent), 0);
  const r = await regelPlattformbericht(structuredClone(anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: fee }, einnahme_fehlt: true } })), ENV, {}, deps(fs));
  const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j));
  return { fs, id: j.belege.find((b) => b.bericht_art === 'einnahme').beleg_id };
}
const ANG = (extra = {}) => ({ rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], ...extra });
async function klaere(fs, id, angaben, extra = {}) { const r = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_k4'), beleg_id: id, angaben, bestaetigt: true, ...extra }, ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; }
const SID = 'beleg_pb_' + 'd4'.repeat(16);
const sammel = (x = {}) => ({ typ: 'rechnung_ausgehend', quelle: 'plattformbericht_stripe', bericht_art: 'einnahme', bezahlt_am: '2026-10-14', betrag: 119, schema_version: 2, gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht_zahlungsrefs: ['stripe:pi_p1'], bericht_zahlungsnetz: ['2026-10-14|11900'],
  steuer: { steuerfall: 'A_INLAND_19', migration: { klaerung: { art: 'klaerungsdialog', bericht_sammelbeleg: true } } }, ...x });
function aufbauWebhook({ schalter = true } = {}) {
  zuruecksetzen(); konfigCacheLeeren(); env.STEUERKERN_MODUS = 'an';
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiere1(PROFIL));
  featureSetzen(schalter ? ['klaerungsdialog'] : [], 'an', 'an');
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
}
const einnahme = (quelle, ref, x = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, absender: 'K', mwst_satz: '19', quelle, bezahlt: true, bezahlt_am: '2026-10-14', plattformRef: ref, dedupKey: `d_${quelle}`, ...x });

// ── MUSS-A: nur klärbare Quellen ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('Doppelt-Prüfung nur für klärbare Quellen (shopify, mollie, stripe, paypal): Digistore24, CopeCart, Ablefy, SumUp werden weder markiert noch bei Abfragefehler offen gelassen', async () => {
  assert.deepEqual([...KLAER_QUELLEN].sort(), ['mollie_webhook', 'paypal_webhook', 'shopify_webhook', 'stripe_webhook']);
  for (const [quelle, ref] of [['digistore24_webhook', 'digistore24:o1'], ['copecart_webhook', 'copecart:o1'], ['ablefy_webhook', 'ablefy:o1'], ['sumup_webhook', 'sumup:t1']]) {
    aufbauWebhook();
    await WK.writeBelegAsAdmin(USER, einnahme(quelle, ref), env, 'tok'); // Netz-Treffer (gleicher Tag und Betrag)
    let d = dek(belege(quelle)[0]);
    assert.equal(d.moeglicherweise_doppelt, undefined, quelle); assert.notEqual(d.ust_unklar, true, quelle);
    aufbauWebhook();
    const alt = api.fsFehler; api.fsFehler = (url) => (url.endsWith(':runQuery') ? json(500, { error: 'x' }) : null);
    await WK.writeBelegAsAdmin(USER, einnahme(quelle, ref), env, 'tok');
    api.fsFehler = alt;
    d = dek(belege(quelle)[0]);
    assert.equal(d.pruefung_doppelt_unmoeglich, undefined, quelle + ' bei Abfragefehler'); assert.notEqual(d.ust_unklar, true, quelle);
  }
  for (const [quelle, ref] of [['shopify_webhook', 'shopify:77'], ['mollie_webhook', 'mollie:tr_77'], ['stripe_webhook', 'stripe:pi_77'], ['paypal_webhook', 'paypal:cap77']]) {
    aufbauWebhook();
    await WK.writeBelegAsAdmin(USER, einnahme(quelle, ref), env, 'tok');
    const d = dek(belege(quelle)[0]);
    assert.equal(d.moeglicherweise_doppelt.art, 'netz', quelle); assert.equal(d.ust_unklar, true, quelle);
  }
});

// ── SOLL-A: eigener Hinweis für Netz-Marken ─────────────────────────────────────────────────────────────────────────────────────────

test('Netz-Marke trägt einen eigenen Hinweis (nur Tag und Betrag gleich), Marke über die Kennung den Text „dieselbe Zahlung“; beide nennen die Umsatzsteuer-Voranmeldung', async () => {
  assert.match(DOPPELT_NETZ_HINWEIS, /^Möglicherweise doppelt: Eine Zahlung mit gleichem Betrag am selben Tag steht schon in einem/);
  for (const t of [DOPPELT_HINWEIS, DOPPELT_NETZ_HINWEIS, DOPPELT_FEHLER_HINWEIS]) assert.match(t, /Umsatzsteuer-Voranmeldung/);
  aufbauWebhook();
  await WK.writeBelegAsAdmin(USER, einnahme('stripe_webhook', 'stripe:pi_zz'), env, 'tok');
  assert.ok(dek(belege('stripe_webhook')[0]).buchungstext.includes(DOPPELT_NETZ_HINWEIS));
  aufbauWebhook();
  await WK.writeBelegAsAdmin(USER, einnahme('stripe_webhook', 'stripe:pi_p1'), env, 'tok');
  const d = dek(belege('stripe_webhook')[0]);
  assert.equal(d.moeglicherweise_doppelt.art, 'ref'); assert.ok(d.buchungstext.includes(DOPPELT_HINWEIS) && !d.buchungstext.includes(DOPPELT_NETZ_HINWEIS));
});

// ── NITS Schreibweg ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Fremdwährung: keine Netz-Prüfung beim Webhook (nur EUR), die Kennungs-Prüfung gilt weiter', async () => {
  aufbauWebhook();
  await WK.writeBelegAsAdmin(USER, einnahme('stripe_webhook', 'stripe:pi_fx', { fremdInfo: { waehrung: 'USD', betrag: 119 }, buchungstext: 'Zahlung' }), env, 'tok').catch(() => {});
  aufbauWebhook();
  await WK.writeBelegAsAdmin(USER, einnahme('stripe_webhook', 'stripe:pi_fx2', { buchungstext: 'Fremdwährung: 119,00 USD, nicht in Euro umgerechnet, bitte prüfen.' }), env, 'tok').catch(() => {});
  const d = belege('stripe_webhook').map(dek).find((x) => x.moeglicherweise_doppelt);
  assert.equal(d, undefined, 'Fremdwährungsbeleg wird nicht über Tag und Betrag markiert');
});

test('Konfigurationsfehler beim Lesen des Schalters wird geloggt (und bleibt in der tragbaren Richtung: normal gezählt)', async () => {
  konfigCacheLeeren();
  const zeilen = []; const alt = console.warn; console.warn = (...a) => zeilen.push(a.join(' '));
  try { const r = await sammelbelegDoppelt({ token: 't', fetchFn: async () => { throw new Error('netz'); }, uid: 'logtest1', plattformRef: 'stripe:pi_1', bezahltAm: TAG, betragCent: 100 }); assert.equal(r, null); } finally { console.warn = alt; }
  assert.ok(zeilen.some((z) => z.includes('klaerungsdialog_konfig_fehler')), zeilen.join('|'));
  assert.ok(!zeilen.join('|').includes('logtest1'), 'keine UID im Log');
});

// ── SOLL-B: Marke „Prüfung nicht möglich“ wird beim Klären erneut geprüft ───────────────────────────────────────────────────────────────

test('Beleg mit Marke pruefung_doppelt_unmoeglich: beim Klären erneute Prüfung; Kennung im geklärten Sammelbeleg = einzelbeleg_doppelt, nur Tag und Betrag = Bestätigung nötig, Abfragefehler = klare Ablehnung, kein Treffer = klärbar', async () => {
  const { fs, id } = await gebucht();
  assert.equal((await klaere(fs, id, ANG(), { einzelbelege_ok: true })).status, 200);
  const basis = { typ: 'rechnung_ausgehend', betrag_netto: 119, mwst_satz: '19', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', ust_unklar: true, pruefung_doppelt_unmoeglich: true, createdAt: '2026-10-14T10:00:00.000Z', datum: TAG };
  const rohA = { positionen: [{ satz_bp: 1900, brutto_cent: 2380 }] };
  fs.setze(P.beleg('p_ref'), { ...basis, betrag: 23.8, plattform_ref: 'stripe:pi_TEST_0101' });
  fs.setze(P.beleg('p_netz'), { ...basis, betrag: 23.8, plattform_ref: 'stripe:pi_zz' });
  fs.setze(P.beleg('p_frei'), { ...basis, betrag: 50, plattform_ref: 'stripe:pi_frei', buchungstext: `Stripe · ${DOPPELT_FEHLER_HINWEIS}` });
  const a = await klaere(fs, 'p_ref', { rechnungsdatum: TAG, ...rohA });
  assert.equal(a.status, 409, JSON.stringify(a.j)); assert.equal(a.j.grund, 'einzelbeleg_doppelt');
  const b = await klaere(fs, 'p_netz', { rechnungsdatum: TAG, ...rohA });
  assert.equal(b.status, 409); assert.equal(b.j.grund, 'doppelt_bestaetigung_fehlt');
  const b2 = await klaere(fs, 'p_netz', { rechnungsdatum: TAG, ...rohA }, { doppelt_anderer_verkauf_bestaetigt: true });
  assert.equal(b2.status, 200, JSON.stringify(b2.j));
  const c = await klaere(fs, 'p_frei', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 5000 }] });
  assert.equal(c.status, 200, JSON.stringify(c.j));
  assert.ok(!fs.lies(P.beleg('p_frei')).buchungstext.includes('Prüfung auf Doppelzählung nicht möglich'), 'der Offen-Hinweis verschwindet mit der Klärung');
  fs.setze(P.beleg('p_fehler'), { ...basis, betrag: 23.8, plattform_ref: 'stripe:pi_fehler' });
  fs.haken.fehler = (url) => (url.includes(':runQuery') ? new Response(JSON.stringify({ error: { code: 500 } }), { status: 500 }) : null);
  const d = await klaere(fs, 'p_fehler', { rechnungsdatum: TAG, ...rohA });
  fs.haken.fehler = null;
  assert.equal(d.status, 409, JSON.stringify(d.j)); assert.equal(d.j.grund, 'doppelt_pruefung_nicht_moeglich');
});

// ── Testlücken ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('EINZEL_MAX: lesen die Tagesabfragen die Obergrenze voll, ist die Prüfung nicht möglich (bericht_zu_viele_belege), nicht „keine Treffer“', async () => {
  const k = await gebucht();
  const fsx = { get: async (pf) => ({ daten: k.fs.lies(pf), updateTime: 'x' }), batchGet: async (pfade) => new Map(pfade.map((pf) => [pf, k.fs.docs.has(pf) ? { daten: k.fs.lies(pf), updateTime: 'x' } : undefined]).filter(([, v]) => v)),
    runQuery: async (_p, q) => (q.where && q.where.fieldFilter && q.where.fieldFilter.field.fieldPath === 'bezahlt_am' ? Array.from({ length: EINZEL_MAX }, (_, i) => ({ pfad: `users/${UID}/dokumente/x${i}`, daten: { typ: 'rechnung_eingehend' } })) : []) };
  const r = await berichtSammelbelegPruefen({ fs: fsx, env: ENV, uid: UID, id: k.id, daten: k.fs.lies(P.beleg(k.id)), einzelbelege: true });
  assert.equal(r.ok, false); assert.equal(r.grund, 'bericht_zu_viele_belege');
  const fsy = { ...fsx, runQuery: async (_p, q) => (q.where.fieldFilter.field.fieldPath === 'bezahlt_am' ? Array.from({ length: EINZEL_MAX - 1 }, (_, i) => ({ pfad: `users/${UID}/dokumente/x${i}`, daten: { typ: 'rechnung_eingehend' } })) : []) };
  assert.equal((await berichtSammelbelegPruefen({ fs: fsy, env: ENV, uid: UID, id: k.id, daten: k.fs.lies(P.beleg(k.id)), einzelbelege: true })).ok, true);
});

test('Konfigurations-Cache je Konto: zwei Konten lesen je einmal, nicht eines für beide', async () => {
  konfigCacheLeeren();
  let n = 0;
  const fetchFn = async (u) => { if (String(u).includes('/config/features')) n += 1; return json(200, { name: 'x', fields: { features: { mapValue: { fields: {} } } } }); };
  for (const uid of ['kontoA', 'kontoB', 'kontoA', 'kontoB']) await sammelbelegDoppelt({ token: 't', fetchFn, uid, plattformRef: 'stripe:pi_c', bezahltAm: TAG, betragCent: 100 });
  assert.equal(n, 2);
});

test('Bestellnummer: Berichtszeilen mit „#“ lehnt schon der Import ab (FORM); eine Nummer ohne „#“ trifft einen Einzelbeleg mit der zweiten Referenz (plattform_ref_alt, wie der Shopify-Webhook sie ohne „#“ speichert)', async () => {
  const fs0 = welt({ config: CONFIG, profil: PROFIL_REGEL, steuerart: 'UNKLAR' });
  const r0 = await regelPlattformbericht(structuredClone(anfrage('buchen', [zeile({ ref: '#1001', brutto: 2380, gebuehr: -30, land: DE })], { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 30 }, einnahme_fehlt: true } })), ENV, {}, deps(fs0));
  assert.equal(r0.status, 400);
  const { fs, id } = await gebucht([zeile({ ref: '1001', brutto: 2380, gebuehr: -30, auszahlung_ref: 'po_H', land: DE })]);
  fs.setze(P.beleg('b_hash'), { ...ORIG, betrag: 5, bezahlt_am: TAG, plattform_ref: 'stripe:99', plattform_ref_alt: 'stripe:1001' });
  const r = await klaere(fs, id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }] });
  assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.grund, 'bericht_einzelbelege_vorhanden');
});
