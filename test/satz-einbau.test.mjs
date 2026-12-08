// Schritt 2 „Steuersatz je Buchung“ (06.12.2026): Einbau von regel/satzquelle.js in worker.js hinter dem Schalter satz_plattform.
// Ende-zu-Ende durch die echten Webhook-Handler (In-Memory-Firestore, signierte plattform_daten, Kern an/aus). Rückfall ohne Schalter: satz-einbau-golden.test.mjs.
// Schnittstelle zur App: docs/roadmap-endspurt/10-schnittstelle-satz-einbau.md (App-Repo).
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as WK from '../worker.js';
import { satzQuelleGueltig, SATZQUELLE_VERSION } from '../regel/satzquelle.js';
import { plattformDatenPruefen, SIG_FELD } from '../regel/plattform-signatur.js';
import { originalZurErstattung } from '../regel/plattform.js';
import { datevMischsatzGruppen } from '../regel/datev-mischsatz.js';
import { MISCHSATZ_B_HINWEIS } from '../regel/mischsatz-b.js';
import {
  einrichten, aufraeumen, laufen, SZENARIEN, docs, USER, env, api, S, config, post, settings, dekodiereFelder, kodiereFelder,
  shopify, shopifyBestellung, shopifyBuch, shopifyGemischt, shopifyErstattung, mollie, mollieZahlung, mollieMitErstattung, MOLLIE_19, MOLLIE_7, MOLLIE_GEMISCHT,
  stripe, PP_H, digistore, SS, SH, PASS, FREIGABE_VERSION, uhrFestsetzen,
} from './satz-einbau-helfer.mjs';
import fs from 'node:fs';

after(aufraeumen);
uhrFestsetzen(mock, after); // feste Uhr 06.12.2026 wie die Golden-Datei (erfasst_am)
const golden = JSON.parse(fs.readFileSync(new URL('./satz-einbau-golden.json', import.meta.url), 'utf8'));

const alle = () => [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/dokumente/`)).map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
const einnahme = (quelle) => alle().find((x) => x.d.quelle === quelle && x.d.typ === 'rechnung_ausgehend');
const erstattung = (quelle) => alle().find((x) => x.d.quelle === quelle && x.d.typ === 'rechnung_eingehend');
const sq = (x) => x.d.plattform_daten && x.d.plattform_daten.satz_quelle;
async function signaturOk(x) {
  const r = await plattformDatenPruefen(env, USER, x.id, x.d.plattform_daten, x.d[SIG_FELD]);
  return r && r.ok === true;
}
// Dokumente ohne satz_quelle und ohne Signatur (zum Vergleich mit dem Golden-Stand ohne Schalter)
function ohneSatzQuelle(snap) {
  const out = {};
  for (const [p, f] of Object.entries(snap)) {
    const g = JSON.parse(JSON.stringify(f));
    delete g[SIG_FELD];
    const pd = g.plattform_daten && g.plattform_daten.mapValue && g.plattform_daten.mapValue.fields;
    if (pd) delete pd.satz_quelle;
    out[p] = g;
  }
  return out;
}
// fetch-Hülle für einzelne Adressen (PayPal-Order, Fehler im Kern-Lesen)
async function mitFetch(abfangen, fn) {
  const alt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => { const url = typeof input === 'string' ? input : input.url; const r = await abfangen(url, init); return r || alt(input, init); };
  try { return await fn(); } finally { globalThis.fetch = alt; }
}
const jsonAntwort = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function featureEntfernen(...namen) {
  const cf = docs.get('config/features');
  for (const n of namen) delete cf.features.mapValue.fields[n];
}

// ── Shopify ─────────────────────────────────────────────────────────────────────────────────────────
test('Shopify Einzelsatz 19 % bei Einstellung 19: Satz laut Shopify, Netto von Shopify, satz_quelle signiert und gültig, Kern A_INLAND_19', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.shopify_19();
  const e = einnahme('shopify_webhook');
  assert.deepEqual(sq(e), { version: SATZQUELLE_VERSION, art: 'plattform', grund: 'einzelsatz', saetze: [1900] });
  assert.equal(satzQuelleGueltig(sq(e)), true);
  assert.equal(await signaturOk(e), true, 'HMAC deckt satz_quelle mit ab');
  assert.equal(e.d.mwst_satz, '19');
  assert.equal(e.d.kategorie, 'Einnahmen 19%');
  assert.equal(e.d.betrag_netto, 20);
  assert.match(e.d.buchungstext, /Satz laut Shopify: 19 %\./);
  assert.equal(e.d.steuer.steuerfall, 'A_INLAND_19');
});

test('Shopify 7-%-Bestellung bei Einstellung 19: bleibt OFFEN (satz_abweichend), auch ohne Schalter mischsatz; Kern UNBEKANNT', async () => {
  for (const ohneMischsatz of [false, true]) {
    einrichten({ satz: 'an' });
    if (ohneMischsatz) featureEntfernen('mischsatz', 'mischsatz_b');
    await SZENARIEN.shopify_7_bei_19();
    const e = einnahme('shopify_webhook');
    assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'satz_abweichend', saetze: [700] });
    assert.equal(e.d.mwst_satz, 'keine');
    assert.equal(e.d.kategorie, undefined);
    assert.ok(e.d.buchungstext.includes(`${WK.SATZ_OFFEN_PRAEFIX} Shopify meldet 7 %`), e.d.buchungstext);
    assert.equal(e.d.steuer.steuerfall, 'UNBEKANNT');
  }
});

test('Shopify 7-%-Bestellung mit Einstellung "plattform": 7 % gebucht (Kz 86, A_INLAND_7); ohne Schalter wirkt "plattform" wie "Keine Angabe"', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.shopify_7_bei_19('plattform');
  const e = einnahme('shopify_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [700] });
  assert.equal(e.d.mwst_satz, '7');
  assert.equal(e.d.kategorie, 'Einnahmen 7%');
  assert.equal(e.d.steuer.steuerfall, 'A_INLAND_7');
  assert.equal(e.d.steuer.netto_cent ?? e.d.steuer.positionen?.[0]?.netto_cent, 1000);
  // Schalter aus, gespeichertes 'plattform': kein Satz, Text wie "Keine Angabe" (R2)
  einrichten({ satz: 'aus' });
  await SZENARIEN.shopify_7_bei_19('plattform');
  const o = einnahme('shopify_webhook');
  assert.equal(sq(o), undefined);
  assert.equal(o.d.mwst_satz, 'keine');
  assert.ok(o.d.buchungstext.includes(WK.SATZ_OFFEN_HINWEIS));
});

test('Shopify gemischt (19 + 7): Variante B unverändert (Golden ohne Schalter), nur satz_quelle plattform mischsatz kommt dazu; Erstattung mit eigenen Positionen', async () => {
  const snap = await laufen('shopify_gemischt', { kern: 'an', satz: 'an' });
  assert.deepEqual(ohneSatzQuelle(snap), ohneSatzQuelle(golden['an:shopify_gemischt']));
  const e = einnahme('shopify_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'plattform', grund: 'mischsatz', saetze: [1900, 700] });
  assert.ok(e.d.buchungstext.includes(MISCHSATZ_B_HINWEIS));
  assert.equal(await signaturOk(e), true);
  const r = erstattung('shopify_webhook');
  assert.deepEqual(sq(r), { version: 1, art: 'plattform', grund: 'erstattung_positionen', saetze: [1900, 700] });
});

test('Shopify gemischt ohne Freigabe von Variante B: Variante A (offen, gemischt), satz_quelle offen gemischt_ohne_kern; Kern aus genauso', async () => {
  for (const kern of ['an', 'aus']) {
    einrichten({ kern, satz: 'an' });
    config('shopify', { webhook_secret: S(SH) }, '19');
    await shopify('orders/paid', shopifyGemischt());
    const e = einnahme('shopify_webhook');
    assert.equal(e.d.mwst_satz, 'gemischt');
    assert.ok(e.d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
    assert.ok(!e.d.buchungstext.includes(WK.SATZ_OFFEN_PRAEFIX), 'Variante A trägt bewusst nicht den Präfix "Satz offen"');
    assert.equal(sq(e).art, 'offen');
    assert.equal(sq(e).grund, 'gemischt_ohne_kern');
  }
});

test('Shopify gemischt, Kauf auf Rechnung (Zahlart nach Lieferung): offen sperre_zahlart, Variante A', async () => {
  einrichten({ satz: 'an' });
  config('shopify', { webhook_secret: S(SH), mischsatz_b_bestaetigt_am: S('2026-11-30T10:00:00.000Z'), mischsatz_b_hinweis_version: S(FREIGABE_VERSION) }, '19');
  await shopify('orders/paid', shopifyGemischt({ payment_gateway_names: ['manual'] }));
  const e = einnahme('shopify_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'sperre_zahlart', saetze: [1900, 700] });
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.equal(e.d.steuer.steuerfall, 'UNBEKANNT');
});

test('Shopify Kunde im Ausland: offen auslandskunde mit dem heutigen Text (Klärung), kein Satz', async () => {
  einrichten({ satz: 'an' });
  config('shopify', { webhook_secret: S(SH) }, '19');
  await shopify('orders/paid', shopifyBestellung({ shipping_address: { country_code: 'AT' }, billing_address: { country_code: 'AT' } }));
  const e = einnahme('shopify_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'auslandskunde' });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.ok(e.d.buchungstext.includes('Kunde im Ausland (AT)'));
});

test('Shopify Kleinunternehmer: nie ein Plattformsatz (auch bei Einstellung "plattform" und 7 %), Hinweis Steuer ausschalten; Einstellung 19 dazu: Hinweis Status', async () => {
  einrichten({ satz: 'an', status: 'ku' });
  await SZENARIEN.shopify_ku();
  let e = einnahme('shopify_webhook');
  assert.equal(sq(e).art, 'kleinunternehmer');
  assert.equal(sq(e).grund, 'ku_steuer_ausgewiesen');
  assert.equal(e.d.mwst_satz, 'keine');
  assert.equal(e.d.kategorie, 'Einnahmen steuerfrei');
  assert.match(e.d.buchungstext, /3,80 € Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist/);
  for (const setting of ['plattform', '19']) {
    einrichten({ satz: 'an', status: 'ku' });
    config('shopify', { webhook_secret: S(SH) }, setting);
    await shopify('orders/paid', shopifyBuch());
    e = einnahme('shopify_webhook');
    assert.equal(sq(e).art, 'kleinunternehmer', setting);
    assert.equal(e.d.mwst_satz, 'keine', setting);
    assert.equal(e.d.buchungstext.includes(WK.HINWEIS_KU_SATZ_FALSCH), setting === '19', setting);
  }
});

// ── Mollie ──────────────────────────────────────────────────────────────────────────────────────────
test('Mollie lines 19 + 7, Kreditkarte, Kern an, Einstellung "plattform": aufgeteilt gebucht (Kern-Positionen, Kz 81 und 86), DATEV zwei Zeilen, Hinweis "Sätze laut Mollie"', async () => {
  einrichten({ satz: 'an' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
  api.mollie.set('tr_g', mollieZahlung('tr_g', { lines: MOLLIE_GEMISCHT, betrag: '34.50' }));
  await mollie('tr_g');
  const e = einnahme('mollie_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'plattform', grund: 'mischsatz', saetze: [1900, 700] });
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.equal(e.d.betrag_netto, 30);
  assert.equal(e.d.steuer.steuerfall, 'A_INLAND_19');
  assert.deepEqual(e.d.steuer.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]).sort((a, b) => b[0] - a[0]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.match(e.d.buchungstext, /Sätze laut Mollie: 19 % und 7 %/);
  assert.ok(!e.d.buchungstext.includes(MISCHSATZ_B_HINWEIS), 'kein Shopify-Text bei Mollie');
  const dv = datevMischsatzGruppen(e.d.steuer, 3450);
  assert.deepEqual(dv.gruppen.map((g) => [g.satz, g.brutto_cent]), [['19', 2380], ['7', 1070]]);
  assert.equal(await signaturOk(e), true);
});

test('Mollie gemischt: Klarna (Zahlung nach Lieferung) offen sperre_zahlart; Kern aus offen gemischt_ohne_kern; Einstellung 19 statt "plattform" offen; alles Variante A', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.mollie_gemischt('19');
  const e19 = einnahme('mollie_webhook');
  assert.equal(sq(e19).grund, 'gemischt_ohne_kern');
  assert.equal(e19.d.mwst_satz, 'gemischt');
  assert.equal(e19.d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(sq(erstattung('mollie_webhook')).grund, 'original_ohne_satz');
  einrichten({ satz: 'an' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
  api.mollie.set('tr_k', mollieZahlung('tr_k', { lines: MOLLIE_GEMISCHT, betrag: '34.50', method: 'klarnapaylater' }));
  await mollie('tr_k');
  let e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'sperre_zahlart');
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.ok(e.d.buchungstext.includes(WK.MISCHSATZ_HINWEIS));
  einrichten({ kern: 'aus', satz: 'an' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
  api.mollie.set('tr_g', mollieZahlung('tr_g', { lines: MOLLIE_GEMISCHT, betrag: '34.50' }));
  await mollie('tr_g');
  e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'gemischt_ohne_kern');
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.equal(e.d.steuer, undefined);
});

test('Mollie gemischt, Kern schreibt den Steuerteil nicht (Lesefehler): Rückfall auf Variante A, satz_quelle offen gemischt_ohne_kern, Signatur gültig', async () => {
  einrichten({ satz: 'an' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
  api.mollie.set('tr_r', mollieZahlung('tr_r', { lines: MOLLIE_GEMISCHT, betrag: '34.50' }));
  await mitFetch((url) => (url.endsWith(':batchGet') ? jsonAntwort(500, {}) : null), () => mollie('tr_r'));
  const e = einnahme('mollie_webhook');
  assert.equal(e.d.steuer, undefined);
  assert.equal(e.d.mwst_satz, 'gemischt');
  assert.ok(e.d.buchungstext.includes(WK.MISCHSATZ_HINWEIS), e.d.buchungstext);
  assert.ok(!/Sätze laut Mollie/.test(e.d.buchungstext));
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'gemischt_ohne_kern', saetze: [1900, 700] });
  assert.equal(await signaturOk(e), true);
});

test('Mollie Einzelsatz: 19 % bei Einstellung 19 übernommen; 7 % bei Einstellung 19 offen; ohne lines Einstellung wie heute', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.mollie_19();
  assert.deepEqual(sq(einnahme('mollie_webhook')), { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [1900] });
  einrichten({ satz: 'an' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_7', mollieZahlung('tr_7', { lines: MOLLIE_7, betrag: '10.70' }));
  await mollie('tr_7');
  const e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'satz_abweichend');
  assert.equal(e.d.mwst_satz, 'keine');
  einrichten({ satz: 'an' });
  await SZENARIEN.mollie_ohne_lines();
  const o = einnahme('mollie_webhook');
  assert.deepEqual(sq(o), { version: 1, art: 'einstellung', grund: 'plattform_ohne_angabe', saetze: [1900] });
  assert.equal(o.d.buchungstext, 'Mollie: Bestellung', 'kein zusätzlicher Text');
});

test('Mollie Kleinunternehmer, lines mit 19 %: Privatkunde Hinweis; Firmenkunde unklar und Schalter ku_firmenkunde aus: offen (ust_unklar); mit Schalter: § 14c-Warnung und ausgewiesene_steuer_cent', async () => {
  const firma = (id) => ({ ...mollieZahlung(id, { lines: MOLLIE_19, betrag: '119.00' }), billingAddress: { country: 'DE', organizationName: 'Muster GmbH' } });
  einrichten({ satz: 'an', status: 'ku' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'keine');
  api.mollie.set('tr_p', mollieZahlung('tr_p', { lines: MOLLIE_19, betrag: '119.00' }));
  await mollie('tr_p');
  let e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'ku_steuer_ausgewiesen');
  assert.equal(e.d.kategorie, 'Einnahmen steuerfrei');
  assert.match(e.d.buchungstext, /Bitte die Steuer in deinem Shop ausschalten, der die Zahlungen an Mollie schickt/);
  einrichten({ satz: 'an', status: 'ku' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'keine');
  api.mollie.set('tr_ku', firma('tr_ku'));
  await mollie('tr_ku');
  e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'ku_firmenkunde');
  assert.equal(e.d.ust_unklar, true);
  assert.equal(e.d.kategorie, undefined);
  einrichten({ satz: 'an', status: 'ku', extra: ['ku_firmenkunde'] });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'keine');
  api.mollie.set('tr_ku', firma('tr_ku'));
  await mollie('tr_ku');
  e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'ku_firma_14c');
  assert.equal(e.d.ausgewiesene_steuer_cent, 1900);
  assert.equal(e.d.kategorie, 'Einnahmen steuerfrei');
  assert.match(e.d.buchungstext, /Achtung, Steuer geschuldet: Mollie hat einem Unternehmen 19,00 € Umsatzsteuer berechnet/);
});

// ── Stripe, PayPal (nur Prüfsignal) ──────────────────────────────────────────────────────────────────
test('Stripe PaymentIntent (keine Steuerangabe): Einstellung wie heute; Einstellung "plattform": offen plattform_ohne_satz; Fremdwährung: heutiger Weg', async () => {
  const snap = await laufen('stripe', { kern: 'an', satz: 'an' });
  assert.deepEqual(ohneSatzQuelle(snap), ohneSatzQuelle(golden['an:stripe']), 'Buchung wie ohne Schalter');
  assert.deepEqual(sq(einnahme('stripe_webhook')), { version: 1, art: 'einstellung', grund: 'plattform_ohne_angabe', saetze: [1900] });
  assert.deepEqual(sq(erstattung('stripe_webhook')), { version: 1, art: 'original', grund: 'anteilig_einzelsatz', saetze: [1900] });
  await laufen('stripe', { kern: 'an', satz: 'an', setting: 'plattform' });
  const e = einnahme('stripe_webhook');
  assert.equal(sq(e).grund, 'plattform_ohne_satz');
  assert.ok(e.d.buchungstext.includes(`${WK.SATZ_OFFEN_PRAEFIX} Stripe hat keinen Satz mitgeschickt`));
  einrichten({ satz: 'an' });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(JSON.stringify({ id: 'evt_usd', type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_usd', amount_received: 5000, currency: 'usd', created: 1793000000, shipping: { address: { country: 'DE' } } } } }));
  const u = einnahme('stripe_webhook');
  assert.equal(sq(u).grund, 'fremdwaehrung');
  assert.match(u.d.buchungstext, /Fremdwährung: 50,00 USD/);
  assert.equal(u.d.mwst_satz, 'keine');
});

test('Stripe Kleinunternehmer mit Einstellung 19: ohne USt gebucht, Hinweis "Einstellung passt nicht"', async () => {
  einrichten({ satz: 'an', status: 'ku' });
  await SZENARIEN.stripe();
  const e = einnahme('stripe_webhook');
  assert.deepEqual(sq(e), { version: 1, art: 'kleinunternehmer', grund: 'ku' });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.equal(e.d.kategorie, 'Einnahmen steuerfrei');
  assert.ok(e.d.buchungstext.includes(WK.HINWEIS_KU_SATZ_FALSCH));
});

async function paypalMitOrder(setting, taxTotal) {
  einrichten({ satz: 'an' });
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, setting);
  const order = { id: 'ORD1', purchase_units: [{ amount: { currency_code: 'EUR', value: '119.00', breakdown: taxTotal === null ? { item_total: { currency_code: 'EUR', value: '119.00' } } : { tax_total: { currency_code: 'EUR', value: taxTotal } } }, shipping: { address: { country_code: 'DE' } } }] };
  await mitFetch((url) => (url.startsWith('https://api-m.paypal.com/v2/checkout/orders/') ? jsonAntwort(200, order) : null), () =>
    post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-10-26T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' }, supplementary_data: { related_ids: { order_id: 'ORD1' } } } }), PP_H()));
  return einnahme('paypal_webhook');
}
test('PayPal tax_total als Prüfsignal: passt zu 19 % bestätigt; passt nicht zu 7 % offen; ausdrücklich 0,00 offen; ohne tax_total = keine Angabe (Einstellung)', async () => {
  let e = await paypalMitOrder('19', '19.00');
  assert.deepEqual(sq(e), { version: 1, art: 'einstellung', grund: 'pruefsignal_bestaetigt', saetze: [1900] });
  assert.equal(e.d.mwst_satz, '19');
  assert.match(e.d.buchungstext, /Steuerbetrag von PayPal passt dazu/);
  e = await paypalMitOrder('7', '19.00');
  assert.equal(sq(e).grund, 'steuer_passt_nicht');
  assert.equal(e.d.mwst_satz, 'keine');
  e = await paypalMitOrder('19', '0.00'); // Saetze C (08.12.2026): 0 ist nicht "fehlt"
  assert.deepEqual(sq(e), { version: 1, art: 'offen', grund: 'steuer_null' });
  assert.equal(e.d.mwst_satz, 'keine');
  assert.ok(e.d.buchungstext.includes('Steuersatz offen: PayPal meldet 0 € Umsatzsteuer, in der Integration ist ein Satz gewählt.'));
  e = await paypalMitOrder('19', null);
  assert.deepEqual(sq(e), { version: 1, art: 'einstellung', grund: 'plattform_ohne_angabe', saetze: [1900] });
  assert.equal(e.d.mwst_satz, '19');
});

// ── Ablefy, Wiederverkäufer, SumUp ───────────────────────────────────────────────────────────────────
test('Ablefy eigener Name (vat_rate 19): Satz laut Ablefy; Wiederverkäufer (Kundenrechnung 7 %, Einstellung 19): Einstellung plus Hinweis Gutschrift prüfen', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.ablefy_eigener_name();
  assert.deepEqual(sq(einnahme('ablefy_webhook')), { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [1900] });
  assert.deepEqual(sq(erstattung('ablefy_webhook')), { version: 1, art: 'original', grund: 'anteilig_einzelsatz', saetze: [1900] });
  const snap = await laufen('ablefy_reseller', { kern: 'an', satz: 'an' });
  const r = einnahme('ablefy_webhook');
  assert.equal(r.d.mwst_satz, '19', 'Kundensatz nie übernommen');
  assert.match(r.d.buchungstext, /Ablefy hat deinem Kunden einen anderen Satz berechnet: bitte die Gutschrift von Ablefy prüfen/);
  // sonst gleich dem Stand ohne Schalter
  const g = golden['an:ablefy_reseller'];
  for (const [p, f] of Object.entries(snap)) if (!p.includes('/dokumente/')) assert.deepEqual(f, g[p], p);
});

test('Digistore24 (Wiederverkäufer): Kundenrechnung 7 %, Einstellung 19: Hinweis Gutschrift prüfen, Betrag und Satz wie ohne Schalter; Kleinunternehmer und Erstattung ohne Hinweis', async () => {
  await laufen('digistore24', { kern: 'an', satz: 'an' });
  const e = einnahme('digistore24_webhook');
  const g = Object.entries(golden['an:digistore24']).map(([p, f]) => dekodiereFelder(f)).find((d) => d.typ === 'rechnung_ausgehend' && d.quelle === 'digistore24_webhook');
  assert.equal(e.d.betrag, g.betrag);
  assert.equal(e.d.mwst_satz, g.mwst_satz);
  assert.equal(e.d.buchungstext, `${g.buchungstext} · Satz aus deiner Einstellung. Digistore24 hat deinem Kunden einen anderen Satz berechnet: bitte die Gutschrift von Digistore24 prüfen (Stand 06.12.2026).`);
  assert.ok(!/Gutschrift von Digistore24 prüfen/.test(erstattung('digistore24_webhook').d.buchungstext));
  einrichten({ satz: 'an', status: 'ku' });
  await SZENARIEN.digistore24();
  assert.ok(!/Gutschrift von Digistore24 prüfen/.test(einnahme('digistore24_webhook').d.buchungstext));
});

test('CopeCart: mit Schalter dieselben Dokumente wie ohne (keine Plattformsätze); SumUp seit Saetze C mit Einzelabruf (test/saetze-c.test.mjs)', async () => {
  for (const name of ['copecart']) {
    for (const kern of ['an', 'aus']) assert.deepEqual(await laufen(name, { kern, satz: 'an' }), golden[`${kern}:${name}`], `${name} Kern ${kern}`);
  }
});

// ── Erstattungen (A6b nicht berühren) ─────────────────────────────────────────────────────────────────
test('Erstattungen: Buchung (Korrekturweg, Kern) wie ohne Schalter; nur satz_quelle kommt dazu (Stripe, PayPal, Mollie, Shopify, Ablefy)', async () => {
  for (const name of ['stripe', 'paypal', 'mollie_19', 'mollie_ohne_lines', 'shopify_19', 'ablefy_eigener_name']) {
    const snap = await laufen(name, { kern: 'an', satz: 'an' });
    const g = golden[`an:${name}`];
    const ohne = ohneSatzQuelle(snap);
    for (const [p, f] of Object.entries(ohneSatzQuelle(g))) {
      if (dekodiereFelder(f).typ !== 'rechnung_eingehend') continue;
      assert.deepEqual(ohne[p], f, `${name} ${p}`);
    }
    const r = erstattung(name.split('_')[0] + '_webhook');
    assert.equal(sq(r).art, 'original', name);
    assert.equal(sq(r).grund, 'anteilig_einzelsatz', name);
    assert.equal(await signaturOk(r), true, name);
  }
});

test('Erstattung: Teilbetrag einer gemischten Mollie-Zahlung: satz_quelle offen teilerstattung_gemischt; mit erstattung_anteilig bleibt der A6b-Weg aufteilung_offen', async () => {
  for (const extra of [[], ['erstattung_anteilig']]) {
    einrichten({ satz: 'an', extra });
    config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
    await mollieMitErstattung('tr_t', mollieZahlung('tr_t', { lines: MOLLIE_GEMISCHT, betrag: '34.50' }), '10.00');
    const r = erstattung('mollie_webhook');
    assert.deepEqual(sq(r), { version: 1, art: 'offen', grund: 'teilerstattung_gemischt', saetze: [1900, 700] });
    assert.equal(r.d.erstattung_status, 'ohne_bezug');
    if (extra.length) assert.equal(r.d.erstattung_grund, 'aufteilung_offen');
  }
});

test('Erstattung: volle Erstattung einer gemischten Mollie-Zahlung: original voll_mischsatz; Original ohne gültige Signatur (Schlüssel fehlt): original_fehlt', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.mollie_gemischt('plattform');
  assert.deepEqual(sq(erstattung('mollie_webhook')), { version: 1, art: 'original', grund: 'voll_mischsatz', saetze: [1900, 700] });
  einrichten({ satz: 'an' });
  delete env.PLATTFORM_DATEN_HMAC_KEY;
  await SZENARIEN.stripe();
  assert.equal(sq(erstattung('stripe_webhook')).grund, 'original_fehlt');
});

test('originalZurErstattung: ohne mitSatz genau das bisherige Ergebnis { beleg_id, gegenpartei }; mit mitSatz zusätzlich satz_quelle, Positionen, Betrag', async () => {
  einrichten({ satz: 'an' });
  await SZENARIEN.mollie_19();
  const pruefe = (belegId, daten) => plattformDatenPruefen(env, USER, belegId, daten.plattform_daten, daten[SIG_FELD]);
  const a = await originalZurErstattung({ uid: USER, token: 't', ref: 'mollie:tr_s1', pruefe });
  assert.deepEqual(Object.keys(a).sort(), ['beleg_id', 'gegenpartei']);
  const b = await originalZurErstattung({ uid: USER, token: 't', ref: 'mollie:tr_s1', pruefe, mitSatz: true });
  assert.deepEqual(b.satz_quelle, { version: 1, art: 'plattform', grund: 'einzelsatz', saetze: [1900] });
  assert.equal(b.brutto_cent, 11900);
  assert.deepEqual(b.positionen, [{ satz_bp: 1900, brutto_cent: 11900, netto_cent: 10000, ust_cent: 1900 }]);
});

// ── Einstellung "plattform" in der Integrationskarte ─────────────────────────────────────────────────
test('Einstellung "plattform": speichern nur mit Schalter und nur für Shopify, Mollie, Ablefy im eigenen Namen; get meldet den Block satzPlattform nur mit Schalter', async () => {
  // ohne Schalter: wie ein unbekannter Wert (Teil-Speichern ignoriert ihn, alter Satz bleibt), kein Block
  einrichten({ satz: 'aus' });
  config('shopify', { webhook_secret: S(SH) }, '19');
  let r = await settings({ action: 'save', plattform: 'shopify', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/shopify`).mwst_setting.stringValue, '19', JSON.stringify(r));
  r = await settings({ action: 'get', plattform: 'shopify' });
  assert.equal(r.status, 200);
  assert.equal('satzPlattform' in r.body, false);
  // mit Schalter
  einrichten({ satz: 'an' });
  config('shopify', { webhook_secret: S(SH) }, '19');
  r = await settings({ action: 'save', plattform: 'shopify', mwstSetting: 'plattform' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.mwstSetting, 'plattform');
  assert.equal(r.body.satzWarnung, undefined);
  assert.equal(docs.get(`users/${USER}/webhook_secrets/shopify`).mwst_setting.stringValue, 'plattform');
  r = await settings({ action: 'get', plattform: 'shopify' });
  assert.deepEqual(r.body.satzPlattform, { an: true, wertErlaubt: true });
  assert.equal(r.body.mwstSetting, 'plattform');
  // Digistore24 (Wiederverkäufer): nie
  config('digistore24', { passphrase: S(PASS) }, '19');
  r = await settings({ action: 'save', plattform: 'digistore24', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/digistore24`).mwst_setting.stringValue, '19');
  r = await settings({ action: 'get', plattform: 'digistore24' });
  assert.deepEqual(r.body.satzPlattform, { an: true, wertErlaubt: false });
  // Stripe (schickt nie einen Satz): nicht wählbar
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await settings({ action: 'save', plattform: 'stripe', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/stripe`).mwst_setting.stringValue, '19');
  // Ablefy: im eigenen Namen ja, als Wiederverkäufer nein (auch nicht beim Wechsel des Modells mit gespeichertem 'plattform')
  config('ablefy', { verkaufsmodell: S('reseller') }, '19');
  await settings({ action: 'save', plattform: 'ablefy', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/ablefy`).mwst_setting.stringValue, '19');
  assert.deepEqual((await settings({ action: 'get', plattform: 'ablefy' })).body.satzPlattform, { an: true, wertErlaubt: false });
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  assert.deepEqual((await settings({ action: 'get', plattform: 'ablefy' })).body.satzPlattform, { an: true, wertErlaubt: true });
  r = await settings({ action: 'save', plattform: 'ablefy', mwstSetting: 'plattform' });
  assert.equal(docs.get(`users/${USER}/webhook_secrets/ablefy`).mwst_setting.stringValue, 'plattform', JSON.stringify(r.body));
  r = await settings({ action: 'save', plattform: 'ablefy', verkaufsmodell: 'reseller' });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'MWST_PFLICHT');
  assert.equal(docs.get(`users/${USER}/webhook_secrets/ablefy`).verkaufsmodell.stringValue, 'eigener_name', 'Modellwechsel mit gespeichertem "plattform" abgelehnt');
});

test('Mollie mit Einstellung "Keine Angabe" (offen) und lines mit einem Satz: bleibt offen (keine_einstellung), nur "plattform" übernimmt', async () => {
  for (const [setting, art] of [['offen', 'offen'], ['plattform', 'plattform']]) {
    einrichten({ satz: 'an' });
    config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
    api.mollie.set('tr_o', mollieZahlung('tr_o', { lines: MOLLIE_7, betrag: '10.70' }));
    await mollie('tr_o');
    const e = einnahme('mollie_webhook');
    assert.equal(sq(e).art, art, setting);
    if (art === 'offen') { assert.equal(sq(e).grund, 'keine_einstellung'); assert.ok(e.d.buchungstext.includes(WK.SATZ_OFFEN_HINWEIS)); }
    else assert.equal(e.d.mwst_satz, '7');
  }
});

test('Konstanten: Plattformliste der Einstellung, Texte ohne verbotene Wörter', () => {
  assert.deepEqual([...WK.SATZ_PLATTFORM_WERT_PLATTFORMEN], ['shopify', 'mollie', 'ablefy', 'sumup']); // Saetze C (08.12.2026): SumUp schickt im Einzelabruf Sätze je Artikel
  assert.deepEqual(WK.MWST_SETTINGS_ERLAUBT, ['19', '7', 'keine', 'offen'], 'die Liste ohne Schalter bleibt');
  for (const re of [/steuerberat/i, /garant/i, /rechtssicher/i, /\bkorrekt/i]) assert.ok(!re.test(WK.HINWEIS_LAND_FEHLT_PLATTFORM));
});

test('Feldliste: alle mit Schalter geschriebenen plattform_daten nur mit erlaubten Feldern, satz_quelle genau in der erlaubten Form, Signatur gültig (alle Szenarien, Kern an/aus)', async () => {
  const { PLATTFORM_DATEN_SCHLUESSEL } = await import('../regel/plattform.js');
  let gezaehlt = 0;
  for (const kern of ['an', 'aus']) {
    for (const name of Object.keys(SZENARIEN)) {
      await laufen(name, { kern, satz: 'an', status: name === 'shopify_ku' ? 'ku' : 'regel' });
      for (const x of alle()) {
        if (!x.d.plattform_daten) continue;
        for (const k of Object.keys(x.d.plattform_daten)) assert.ok(PLATTFORM_DATEN_SCHLUESSEL.includes(k), `${name}: ${k}`);
        assert.equal(satzQuelleGueltig(sq(x)), true, `${name} ${x.d.typ}: ${JSON.stringify(sq(x))}`);
        assert.equal(await signaturOk(x), true, `${name} ${x.d.typ}`);
        gezaehlt++;
      }
    }
  }
  assert.ok(gezaehlt >= 30, `genug Belege geprüft (${gezaehlt})`);
});

// ── Gegenlesung 06.12.2026 (frische Opus-Lesung) ─────────────────────────────────────────────────────
test('Gegenlesung W-7: Kleinunternehmer nur laut Profilfeld (Steuerprofil nicht bestätigt) und Einstellung "plattform": Warnung KU_MIT_SATZ in der Antwort; bestätigtes Profil oder regelbesteuert: keine', async () => {
  for (const [fall, profil, kuFeld, erwartet] of [['nur Profilfeld KU', false, true, 'KU_MIT_SATZ'], ['bestätigtes Profil KU', true, true, null], ['Profilfeld regel', false, false, null]]) {
    einrichten({ satz: 'an', kern: 'aus', profil, status: profil ? 'ku' : 'regel' });
    docs.set(`users/${USER}/profil/settings`, kodiereFelder({ kleinunternehmer: kuFeld }));
    config('shopify', { webhook_secret: S(SH) }, '19');
    const r = await settings({ action: 'save', plattform: 'shopify', mwstSetting: 'plattform' });
    assert.equal(r.status, 200, fall + ' ' + JSON.stringify(r.body));
    assert.equal(docs.get(`users/${USER}/webhook_secrets/shopify`).mwst_setting.stringValue, 'plattform', fall);
    assert.equal(r.body.satzWarnung ? r.body.satzWarnung.code : null, erwartet, fall);
    if (erwartet) {
      assert.equal(r.body.satzWarnung.satz, 'plattform');
      assert.equal(r.body.satzWarnung.quelle, 'profilfeld');
      assert.match(r.body.satzWarnung.text, /Satz von der Plattform/);
      assert.match(r.body.satzWarnung.text, /Steuerprofil/);
    }
  }
});

test('Gegenlesung: Shopify in Euro, Kunde zahlt in Fremdwährung, Einstellung "plattform": Beleg offen MIT Grund im Buchungstext (nicht stumm)', async () => {
  einrichten({ satz: 'an' });
  config('shopify', { webhook_secret: S(SH) }, 'plattform');
  await shopify('orders/paid', shopifyBestellung({ presentment_currency: 'CHF' }));
  const e = einnahme('shopify_webhook');
  assert.equal(sq(e).grund, 'fremdwaehrung');
  assert.equal(e.d.mwst_satz, 'keine');
  assert.ok(e.d.buchungstext.includes(WK.SATZ_OFFEN_PRAEFIX), e.d.buchungstext);
  assert.match(e.d.buchungstext, /anderen Währung/);
  assert.equal(e.d.steuer.steuerfall, 'UNBEKANNT');
});

test('Gegenlesung: Kleinunternehmer, Mollie weist Steuer aus (Privatkunde): Hinweis nennt den Shop, nicht „in Mollie ausschalten“', async () => {
  einrichten({ satz: 'an', status: 'ku' });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, 'keine');
  api.mollie.set('tr_ku', mollieZahlung('tr_ku', { lines: MOLLIE_19, betrag: '119.00' }));
  await mollie('tr_ku');
  const e = einnahme('mollie_webhook');
  assert.equal(sq(e).grund, 'ku_steuer_ausgewiesen');
  assert.doesNotMatch(e.d.buchungstext, /Steuer in Mollie ausschalten/);
  assert.match(e.d.buchungstext, /in deinem Shop ausschalten/);
});

test('Gegenlesung: Einzelsatz mit vielen Zeilen (Rundung je Zeile): Plattform-Netto nur, wenn es höchstens 2 Cent vom Netto aus dem Satz abweicht (wie Shopify Stufe 2a), sonst Netto aus dem Satz (16,64 statt 16,60)', async () => {
  const ml = (betrag, steuer) => ({ type: 'physical', description: 'x', quantity: 1, totalAmount: { value: betrag, currency: 'EUR' }, vatRate: '19.00', vatAmount: { value: steuer, currency: 'EUR' } });
  for (const [n, erwartet] of [[3, 2.49], [20, 16.64]]) {
    einrichten({ satz: 'an' });
    config('mollie', { api_key: S('live_mollie_integrationstest') }, 'plattform');
    const betrag = (0.99 * n).toFixed(2);
    api.mollie.set('tr_r' + n, mollieZahlung('tr_r' + n, { lines: Array.from({ length: n }, () => ml('0.99', '0.16')), betrag }));
    await mollie('tr_r' + n);
    const e = einnahme('mollie_webhook');
    assert.equal(sq(e).grund, 'einzelsatz', String(n));
    assert.equal(e.d.mwst_satz, '19');
    assert.equal(e.d.betrag_netto ?? null, erwartet, `${n} Zeilen`);
  }
});
