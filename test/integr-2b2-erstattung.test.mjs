// Stufe 2b-II (Worker), W4: Erstattungen mit Restbetragsregel (K9), Kleinunternehmer (K10), Rückbuchungs-Hinweis (K11) und in Fremdwährung (K8, Datenvertrag Y 2.3). Echter Kern (-28), In-Memory-Firestore,
// Webhook-Wege wie in integr-s2b-erstattung.test.mjs. Zahlen von Hand gerechnet (Bauplan Y G13 bis G20, Kern-Bericht E9). Plattform-Payloads für den Abfluss in Euro sind nachgebaut (O9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { steuerGueltig } from '../regel/drift.js';
import { kursNachtragLauf, kursNachtragFuerKonto } from '../regel/kurs-nachtrag.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { fremdErstattungAus, fremdFeldErstattung, buchungstextErstattungFremd } from '../regel/erstattung-korrektur.js';
import { zuruecksetzen, config, post, S, stripeSigniert, api, docs, USER, featureSetzen, kvMap, env } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const evt = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alle = (quelle = 'stripe_webhook') => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.quelle?.stringValue === quelle).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const erst = (quelle) => alle(quelle).filter((x) => x.d.typ === 'rechnung_eingehend').sort((a, b) => a.d.plattform_ref.localeCompare(b.d.plattform_ref));
const einn = (quelle) => alle(quelle).filter((x) => x.d.typ === 'rechnung_ausgehend');
const PROFIL = (status = 'regel') => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });
const TABELLE = (monate = ['2026-10']) => ({ jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'], monate: Object.fromEntries(monate.map((m) => [m, { kurse: { USD: '1.1202' }, url: 'u', version_param: '13', abruf: 'a', sha256: 's' }])) });
function bereit({ features = ['erstattung_korrektur', 'fremdwaehrung'], kern = 'an', profil = PROFIL(), tabelle = TABELLE(), setting = '19', apiKey = false } = {}) {
  zuruecksetzen();
  featureSetzen(features, 'an', kern);
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (profil) setze(`users/${USER}/steuerprofil/aktuell`, profil);
  if (tabelle) setze('config/ust_kurse_2026', tabelle);
  config('stripe', { stripe_signing_secret: S(SS), ...(apiKey ? { api_key: S('sk_live_testschluessel_1234567890') } : {}) }, setting);
}
const zahlung = (pi, cent, cur = 'eur', t = [2026, 10, 15], extra = {}) => stripe(evt('evt_' + pi, { id: pi, amount_received: cent, currency: cur, created: unix(...t), description: 'Kurs', ...extra }, 'payment_intent.succeeded'));
const erstattung = (re, pi, cent, cur = 'eur', t = [2026, 11, 12], extra = {}) => stripe(evt('evt_' + re, { id: re, object: 'refund', amount: cent, currency: cur, status: 'succeeded', payment_intent: pi, created: unix(...t), ...extra }, 'refund.created'));
const stati = () => erst().map((x) => `${x.d.plattform_ref.slice(7)}:${x.d.erstattung_status}${x.d.erstattung_grund ? '/' + x.d.erstattung_grund : ''}`);
const OPT = { regeln: { plattform_erstattung: true, fremdwaehrung: true } };
function wirk(profil = PROFIL(), opt = OPT) {
  const belegeK = [...einn(), ...erst().filter((x) => x.d.steuer)].map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, opt).beleg);
  return K.alleWirkungen(belegeK, profil, opt);
}
const summe = (ws, f) => ws.filter(f).reduce((a, w) => a + w.netto_cent, 0);
const stripeApi = (antworten) => {
  const orig = globalThis.fetch;
  const abrufe = [];
  globalThis.fetch = async (u, i) => {
    const url = String(u);
    if (url.startsWith('https://api.stripe.com/')) { abrufe.push(url); const k = Object.keys(antworten).find((x) => url.includes(x)); return k ? new Response(JSON.stringify(antworten[k]), { status: 200 }) : new Response('{}', { status: 404 }); }
    return orig(u, i);
  };
  return { abrufe, zurueck: () => { globalThis.fetch = orig; } };
};

// ── K11 Rückbuchung ────────────────────────────────────────────────────────────────────────────────────
test('K11 Mollie-Rückbuchung: Korrekturbeleg mit Kennzeichen rueckbuchung, der Kern hängt W_RUECKBUCHUNG an, keine Zeile 51/50', async () => {
  bereit({ tabelle: null });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_m1', { id: 'tr_m1', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  api.mollie.set('tr_m1', { ...api.mollie.get('tr_m1'), amountChargedBack: { value: '119.00', currency: 'EUR' }, _links: {} });
  api.mollieEmbedded.set('tr_m1', { chargebacks: [{ id: 'chb_1', amount: { value: '119.00', currency: 'EUR' }, createdAt: '2026-04-12T10:00:00+02:00', reason: { description: 'x' } }] });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  const r = erst('mollie_webhook')[0];
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.deepEqual(r.d.steuer.kennzeichen, ['rueckbuchung']);
  const profil = PROFIL();
  const ws = K.alleWirkungen([einn('mollie_webhook')[0], r].map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, OPT).beleg), profil, OPT);
  const m = ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung');
  assert.equal(m.length, 1);
  assert.ok(m[0].hinweise.includes('W_RUECKBUCHUNG'));
  assert.ok(!ws.some((w) => w.welt === 'ust' && [50, 37].includes(w.kz)));
});

// ── K10 Kleinunternehmer ───────────────────────────────────────────────────────────────────────────────
test('K10 (G19) Kleinunternehmer: Verkauf März 119,00, Erstattung Mai 59,50 im selben Jahr: Korrekturbeleg A_KU, Kz 111 119,00, Kz 183 59,50, Gesamtumsatz mindert sich (Vermerk), keine USt', async () => {
  bereit({ setting: 'keine', profil: PROFIL('ku'), tabelle: null });
  await zahlung('pi_1', 11900, 'eur', [2026, 3, 10]);
  await erstattung('re_1', 'pi_1', 5950, 'eur', [2026, 5, 12]);
  assert.deepEqual(stati(), ['re_1:zugeordnet']);
  const r = erst()[0];
  assert.equal(r.d.steuer.steuerfall, 'A_KU');
  assert.equal(steuerGueltig(r.d, r.id, PROFIL('ku'), OPT).gueltig, true);
  const ws = wirk(PROFIL('ku'));
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 111 && w.status === 'berechnet'), 11900);
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 183 && w.status === 'berechnet'), 5950);
  assert.ok(ws.some((w) => w.rolle === 'ku_umsatz_minderung' && w.netto_cent === -5950));
});

test('K10 (G20) Kleinunternehmer, Verkauf des Vorjahres: Erstattung Februar mindert den Gesamtumsatz des Folgejahres nicht (ku_umsatz_ueberhang, HN_KU_ERSTATTUNG_VORJAHR), Kz 183 im Jahr der Rückzahlung', async () => {
  bereit({ setting: 'keine', profil: PROFIL('ku'), tabelle: null });
  await zahlung('pi_1', 50000, 'eur', [2025, 12, 20]);
  await erstattung('re_1', 'pi_1', 50000, 'eur', [2026, 2, 10]);
  assert.deepEqual(stati(), ['re_1:zugeordnet']);
  const ws = wirk(PROFIL('ku'));
  assert.ok(ws.some((w) => w.rolle === 'ku_umsatz_ueberhang'));
  assert.ok(ws.some((w) => w.hinweise && w.hinweise.includes('HN_KU_ERSTATTUNG_VORJAHR')));
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 183 && w.status === 'berechnet'), 50000);
  assert.ok(!ws.some((w) => w.rolle === 'ku_umsatz_minderung'));
});

test('K10 Statuswechsel zwischen Verkauf und Rückzahlung (regel zu ku, ku zu regel): Markierung status_nicht_regel; beim Regelbesteuerten unverändert', async () => {
  bereit({ profil: { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }, { gueltig_ab: '2026-04-01', status: 'ku' }], bestaetigt_am: '2026-01-01' }, tabelle: null });
  await zahlung('pi_1', 11900, 'eur', [2026, 3, 10]); await erstattung('re_1', 'pi_1', 5950, 'eur', [2026, 5, 12]);
  assert.deepEqual(stati(), ['re_1:ohne_bezug/status_nicht_regel']);
  bereit({ setting: 'keine', profil: { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'ku' }, { gueltig_ab: '2026-04-01', status: 'regel' }], bestaetigt_am: '2026-01-01' }, tabelle: null });
  await zahlung('pi_2', 11900, 'eur', [2026, 3, 10]); await erstattung('re_2', 'pi_2', 5950, 'eur', [2026, 5, 12]);
  assert.deepEqual(stati(), ['re_2:ohne_bezug/status_nicht_regel']);
});

// ── K8 Erstattung in Fremdwährung ──────────────────────────────────────────────────────────────────────
test('K8 (G17) Teilerstattung 29,75 USD zum Verkauf 59,50 USD (Okt, 1,1202): Minderung 26,56 brutto (Kz 81 -22,32 / -4,24 im Monat der Rückzahlung), Kz 183 = Abfluss 26,00; Altfeld betrag = Abfluss', async () => {
  bereit({ apiKey: true });
  await zahlung('pi_u1', 5950, 'usd');
  const api1 = stripeApi({ 'balance_transactions/txn_r1': { id: 'txn_r1', currency: 'eur', amount: -2600, fee: 0 } });
  try { await erstattung('re_u1', 'pi_u1', 2975, 'usd', [2026, 11, 12], { balance_transaction: 'txn_r1' }); } finally { api1.zurueck(); }
  assert.equal(api1.abrufe.length, 1);
  assert.match(api1.abrufe[0], /\/v1\/balance_transactions\/txn_r1$/);
  assert.deepEqual(stati(), ['re_u1:zugeordnet']);
  const r = erst()[0].d;
  assert.deepEqual(r.steuer.rueckzahlung, { datum: '2026-11-12', betrag_cent: 2656, abfluss_cent: 2600 });
  assert.equal(r.betrag, 26, 'Altfeld = Abfluss in Euro');
  assert.equal(r.betrag_netto, 26);
  assert.equal(r.ust_unklar, undefined);
  assert.ok(!/nicht in Euro umgerechnet/.test(r.buchungstext) && !/Fremdwährung:/.test(r.buchungstext));
  assert.match(r.buchungstext, /Erstattung 29,75 USD zum Kurs des Verkaufs \(2026-10\): Minderung 26,56 EUR, abgeflossen 26,00 EUR$/);
  assert.equal(r.fremd.waehrung, 'USD');
  assert.equal(r.fremd.betrag_cent, 2975);
  assert.equal(r.fremd.kurs_regel, 'ursprungskurs');
  assert.equal(r.fremd.plattform.euro_brutto_cent, 2600);
  const ws = wirk();
  const m = ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung');
  assert.deepEqual(m.map((w) => [w.kz, w.periode, w.netto_cent, w.ust_cent]), [[81, '2026-Q4', -2232, -424]]);
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 183 && w.status === 'berechnet' && w.rolle !== 'kursdifferenz'), 2600, 'EÜR mit dem tatsächlichen Abfluss');
  assert.ok(!ws.some((w) => (w.hinweise || []).includes('HN_KORREKTUR_TEILRUECKZAHLUNG')));
  assert.ok(ws.every((w) => !w.status || w.status === 'berechnet' || w.status === 'information'));
  // Tagesbuchung bucht den Abfluss, nicht den Dollarbetrag
  const tag = [...docs.entries()].find(([p]) => p === `users/${USER}/profil/settings`);
  assert.ok(tag, 'Ausgabe über profil/settings gebucht');
  assert.equal(dekodiereFelder(tag[1])['ausgabe_2026-11-12'], 26);
});

test('K8 (G18) volle Erstattung 59,50 USD mit Abfluss 52,00: Minderung genau das Original (-44,64 / -8,48), Kz 183 52,00; ohne Abfluss-Angabe: Abfluss = Ursprungsanteil mit Hinweis im Buchungstext', async () => {
  bereit({ apiKey: true });
  await zahlung('pi_u1', 5950, 'usd');
  const api1 = stripeApi({ 'balance_transactions/txn_r1': { id: 'txn_r1', currency: 'eur', amount: -5200, fee: 0 } });
  try { await erstattung('re_u1', 'pi_u1', 5950, 'usd', [2026, 11, 12], { balance_transaction: 'txn_r1' }); } finally { api1.zurueck(); }
  assert.deepEqual(stati(), ['re_u1:zugeordnet']);
  const ws = wirk();
  const m = ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung');
  assert.deepEqual(m.map((w) => [w.netto_cent, w.ust_cent]), [[-4464, -848]]);
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 183 && w.rolle !== 'kursdifferenz' && w.status === 'berechnet'), 5200);
  // ohne API-Schlüssel: keine Euro-Angabe
  bereit();
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_u1', 'pi_u1', 5950, 'usd');
  const r = erst()[0].d;
  assert.deepEqual(r.steuer.rueckzahlung, { datum: '2026-11-12', betrag_cent: 5312, abfluss_cent: 5312 });
  assert.equal(r.betrag, 53.12);
  assert.match(r.buchungstext, /Abfluss in Euro nicht gemeldet/);
});

test('K8/K9 (E9) drei Teile 19,83 + 19,83 + 19,84 USD: 17,70 + 17,70 + 17,72 (letzter mit Rest), Summe der Minderungen = Original (-44,64 / -8,48), Kz 183 = Summe der Teile, nichts ausgeschlossen', async () => {
  bereit();
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_1', 'pi_u1', 1983, 'usd', [2026, 11, 12]); await erstattung('re_2', 'pi_u1', 1983, 'usd', [2026, 11, 13]); await erstattung('re_3', 'pi_u1', 1984, 'usd', [2026, 11, 14]);
  assert.deepEqual(stati(), ['re_1:zugeordnet', 're_2:zugeordnet', 're_3:zugeordnet']);
  assert.deepEqual(erst().map((x) => x.d.steuer.rueckzahlung.betrag_cent), [1770, 1770, 1772]);
  const ws = wirk();
  const m = ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung');
  assert.equal(m.reduce((a, w) => a + w.netto_cent, 0), -4464);
  assert.equal(m.reduce((a, w) => a + w.ust_cent, 0), -848);
  assert.equal(summe(ws, (w) => w.welt === 'euer' && w.kz === 183 && w.rolle !== 'kursdifferenz' && w.status === 'berechnet'), 5312);
  assert.equal(ws.filter((w) => w.status && !['berechnet', 'information'].includes(w.status)).length, 0);
});

test('K8 über dem Ursprungsentgelt in der Währung: 40,00 + 30,00 USD auf 59,50 USD: der zweite Teil bleibt ohne Bezug (ueber_ursprungsentgelt)', async () => {
  bereit();
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_1', 'pi_u1', 4000, 'usd', [2026, 11, 12]); await erstattung('re_2', 'pi_u1', 3000, 'usd', [2026, 11, 13]);
  assert.deepEqual(stati(), ['re_1:zugeordnet', 're_2:ohne_bezug/ueber_ursprungsentgelt']);
  assert.equal(erst()[1].d.betrag, 30, 'Altfeld wie bisher');
});

test('W4 a) Original noch ohne Kurs: Erstattung in Fremdwährung wird ohne_bezug / kurs_offen (mit fremd und Bezug am Beleg); nach dem Kurs im Tageslauf werden Original UND Erstattung gebaut', async () => {
  bereit({ tabelle: TABELLE(['2026-09']), apiKey: false });
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_u1', 'pi_u1', 2975, 'usd', [2026, 11, 12]);
  assert.deepEqual(stati(), ['re_u1:ohne_bezug/kurs_offen']);
  const e0 = erst()[0].d;
  assert.equal(e0.steuer, undefined);
  assert.equal(e0.fremd.betrag_cent, 2975);
  assert.deepEqual(e0.erstattung_bezug.ref, 'stripe:pi_u1');
  assert.ok(kvMap.has(`kursoffen:v1:${USER}`), 'Konto ist vorgemerkt');
  assert.equal(e0.ust_unklar, undefined, 'ohne fremdwaehrung_sperre kein ust_unklar an der Erstattung');
  setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
  const d = { token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-20', jetzt: '2026-11-20T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: () => '8400' };
  const lauf = await kursNachtragLauf(d);
  assert.equal(lauf.geschrieben, 1);
  assert.equal(einn()[0].d.fremd.status, 'endgueltig');
  assert.deepEqual(stati(), ['re_u1:zugeordnet']);
  const r = erst()[0].d;
  assert.deepEqual(r.steuer.rueckzahlung, { datum: '2026-11-12', betrag_cent: 2656, abfluss_cent: 2656 });
  assert.equal(r.erstattung_grund, undefined);
  assert.equal(r.betrag, 26.56);
  assert.equal(steuerGueltig(r, erst()[0].id, PROFIL(), OPT).gueltig, true);
  const ws = wirk();
  assert.deepEqual(ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung').map((w) => [w.netto_cent, w.ust_cent]), [[-2232, -424]]);
  assert.ok(!kvMap.has(`kursoffen:v1:${USER}`), 'alles gebaut: Merker entfernt');
});

test('W4 Erstattung in Euro zu einem Verkauf in Fremdwährung und umgekehrt: Markierung fremdwaehrung; mit fremdwaehrung aus bleibt es beim Grund fremdwaehrung wie in 2b-I', async () => {
  bereit();
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_1', 'pi_u1', 1000, 'eur');
  assert.deepEqual(stati(), ['re_1:ohne_bezug/fremdwaehrung']);
  bereit();
  await zahlung('pi_e1', 11900, 'eur');
  await erstattung('re_2', 'pi_e1', 1000, 'usd');
  assert.deepEqual(stati(), ['re_2:ohne_bezug/fremdwaehrung']);
  bereit({ features: ['erstattung_korrektur'] });
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_3', 'pi_u1', 1000, 'usd');
  assert.deepEqual(stati(), ['re_3:ohne_bezug/fremdwaehrung']);
  assert.equal(erst()[0].d.fremd, undefined);
});

test('W4 mit fremdwaehrung_sperre: die zugeordnete Erstattung in Fremdwährung verliert ust_unklar (Altfelder in Euro), eine nicht zugeordnete behält es', async () => {
  bereit({ features: ['erstattung_korrektur', 'fremdwaehrung', 'fremdwaehrung_sperre'] });
  await zahlung('pi_u1', 5950, 'usd');
  await erstattung('re_1', 'pi_u1', 2975, 'usd', [2026, 11, 12]);
  await erstattung('re_2', 'pi_unbekannt', 1000, 'usd', [2026, 11, 13]);
  const l = Object.fromEntries(erst().map((x) => [x.d.plattform_ref, x.d]));
  assert.equal(l['stripe:re_1'].erstattung_status, 'zugeordnet');
  assert.equal(l['stripe:re_1'].ust_unklar, undefined);
  assert.equal(l['stripe:re_2'].erstattung_status, 'ohne_bezug');
  assert.equal(l['stripe:re_2'].ust_unklar, true);
});

// ── erstattung_zuordnen (Nutzeraktion) ───────────────────────────────────────────────────────────────────
test('W4 d) erstattung_zuordnen mit Fremdwährung und Kleinunternehmer: dieselben Regeln wie beim Webhook', async () => {
  bereit({ tabelle: TABELLE(), features: ['erstattung_korrektur', 'fremdwaehrung'] });
  await zahlung('pi_u1', 5950, 'usd');
  const oid = einn()[0].id;
  // Erstattung ohne Bezug (kein Verweis auf die Zahlung): kein_bezug, fremd am Beleg
  await erstattung('re_x', null, 2975, 'usd', [2026, 11, 12]);
  const x = erst()[0];
  assert.equal(x.d.erstattung_grund, 'kein_bezug');
  assert.equal(x.d.fremd.betrag_cent, 2975);
  const rufe = async (erstattung_id, ursprung_id) => {
    const r = await regelErstattungZuordnen({ userId: USER, aktion: 'erstattung_zuordnen', anfrage_id: 'zu-' + Math.random().toString(36).slice(2, 12), erstattung_id, ursprung_id }, {}, {}, { fetchFn: (...a) => globalThis.fetch(...a), adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' });
    return { status: r.status, json: await r.json() };
  };
  const r = await rufe(x.id, oid);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const e = dekodiereFelder(docs.get(x.pfad));
  assert.deepEqual(e.steuer.rueckzahlung, { datum: '2026-11-12', betrag_cent: 2656, abfluss_cent: 2656 });
  assert.equal(e.betrag, 26.56);
  assert.equal(e.erstattung_grund, undefined);
  assert.equal(steuerGueltig(e, x.id, PROFIL(), OPT).gueltig, true);
  // Kleinunternehmer
  bereit({ setting: 'keine', profil: PROFIL('ku'), tabelle: null });
  await zahlung('pi_k1', 11900, 'eur', [2026, 3, 10]);
  await erstattung('re_k', null, 5950, 'eur', [2026, 5, 12]);
  const k = erst()[0];
  const rk = await rufe(k.id, einn()[0].id);
  assert.equal(rk.status, 200, JSON.stringify(rk.json));
  assert.equal(dekodiereFelder(docs.get(k.pfad)).steuer.steuerfall, 'A_KU');
  // Original noch ohne Kurs: kurs_offen
  bereit({ tabelle: null });
  await zahlung('pi_u2', 5950, 'usd');
  await erstattung('re_y', null, 2975, 'usd', [2026, 11, 12]);
  const y = erst()[0];
  const ry = await rufe(y.id, einn()[0].id);
  assert.equal(ry.status, 409);
  assert.equal(ry.json.grund, 'kurs_offen');
});

// ── Einheiten ──────────────────────────────────────────────────────────────────────────────────────────
test('W4 Hilfen: fremdErstattungAus, fremdFeldErstattung, Buchungstext ohne Fremdwährungs-Hinweise', () => {
  assert.deepEqual(fremdErstattungAus({ waehrung: 'USD', betrag_cent: 2975, abfluss_euro_cent: 2600 }), { waehrung: 'USD', betrag_cent: 2975, abfluss_cent: 2600 });
  assert.deepEqual(fremdErstattungAus({ waehrung: 'USD', betrag_cent: 2975, plattform: { euro_brutto_cent: 2500 } }), { waehrung: 'USD', betrag_cent: 2975, abfluss_cent: 2500 });
  assert.equal(fremdErstattungAus({ waehrung: 'USD', betrag_cent: 0 }), null);
  assert.equal(fremdErstattungAus({ waehrung: 'EUR', betrag_cent: 10 }), null);
  assert.equal(fremdErstattungAus(null), null);
  const f = fremdFeldErstattung({ waehrung: 'USD', betrag_cent: 2975, abfluss_cent: 2600 }, { fremd: { kurs: '1.1202', kurs_monat: '2026-10' } }, { betrag_cent: 2656 });
  assert.deepEqual(f, { version: 1, waehrung: 'USD', betrag_cent: 2975, art: 'brutto', kurs: '1.1202', kurs_regel: 'ursprungskurs', kurs_monat: '2026-10', euro_cent: 2656, plattform: { euro_brutto_cent: 2600 } });
  assert.equal(K.fremdGueltig(f), true);
  const t = buchungstextErstattungFremd('re_1 · Fremdwährung: 29,75 USD, nicht in Euro umgerechnet, bitte prüfen. · Erstattung in USD: nicht in Euro umgerechnet. Sie zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.', { waehrung: 'USD', betrag_cent: 2975 }, { fremd: { kurs_monat: '2026-10' } }, 2656, 2600, true);
  assert.equal(t, 're_1 · Erstattung 29,75 USD zum Kurs des Verkaufs (2026-10): Minderung 26,56 EUR, abgeflossen 26,00 EUR');
});
