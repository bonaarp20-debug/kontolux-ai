// Integrationen Stufe 2b-I (Worker): S1 plattform_ref an jeder neuen Einnahme, S2 Original finden, S3 Erstattung als Korrekturbeleg hinter dem Schalter
// erstattung_korrektur. In-Memory-Firestore und nachgebaute Plattformen wie in integr-s1-*.test.mjs. Kein Netz, keine echten Daten, keine Secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { steuerGueltig } from '../regel/drift.js';
import { zuruecksetzen, config, post, belege, w, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded', extra = {}) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj }, ...extra });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle))
  .map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f), f }));
const PROFIL = (status = 'regel') => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });

// Konto mit allem, was der Schalter braucht: config/features (kern_max an), Zustimmung zur Fassung B, bestätigtes Profil
function bereit({ features = ['erstattung_korrektur'], kern = 'an', agb = true, status = 'regel', profil = true } = {}) {
  featureSetzen(features, 'an', kern);
  if (agb) setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (profil) setze(`users/${USER}/steuerprofil/aktuell`, PROFIL(status));
}
const stripeKonto = (satz = '19') => config('stripe', { stripe_signing_secret: S(SS) }, satz);
const stripeZahlung = (pi = 'pi_1', euro = 119, t = [2026, 3, 10], extra = {}) => stripe(stripeEvt('evt_' + pi, { id: pi, amount_received: Math.round(euro * 100), currency: 'eur', created: unix(...t), description: 'Coaching', ...extra }));
const stripeErstattung = (re = 're_1', pi = 'pi_1', euro = 59.5, t = [2026, 5, 12], extra = {}) => stripe(stripeEvt('evt_' + re, { id: re, object: 'refund', amount: Math.round(euro * 100), currency: 'eur', status: 'succeeded', payment_intent: pi, charge: 'ch_1', created: unix(...t), ...extra }, 'refund.created'));
const erstattungen = (quelle = 'stripe_webhook') => alleDok(quelle).filter((x) => x.d.typ === 'rechnung_eingehend');
const einnahmen = (quelle = 'stripe_webhook') => alleDok(quelle).filter((x) => x.d.typ === 'rechnung_ausgehend');

const ALTE_FELDER = ['name', 'typ', 'betrag', 'absender', 'rechnungsnr', 'manuell', 'bezahlt', 'mwst_satz', 'createdAt', 'quelle', 'bezahlt_am', 'buchungstext', 'betrag_netto', 'gebuchter_tag'].sort();
// Phase-1-Nachtrag H-b (04.12.2026): Stripe-Erstattungen tragen seitdem auch ohne Schalter die Kennung re_… im Feld stripe_erstattung_ref (ohne Steuerwirkung; Anker der App für gescheiterte Paare)
const ALTE_FELDER_STRIPE = [...ALTE_FELDER, 'stripe_erstattung_ref'].sort();

// Digistore24 und CopeCart (Signaturen wie in den Stufe-1-Tests)
const PASS = 'digistore_passphrase_test';
const COPE = 'copecart_shared_secret_test';
const zahlungDigi = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-03-10', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'EUR', ...extra });
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };

// ── Schalter aus: Verhalten wie heute ────────────────────────────────────────────────────────────────────
test('Schalter fehlt: Stripe-Erstattung wird geschrieben wie heute (genau die alten Felder, kein steuer, keine Marker), auch mit Original', async () => {
  zuruecksetzen(); stripeKonto(); bereit({ features: [] });
  await stripeZahlung('pi_1');
  await stripeErstattung();
  const r = erstattungen()[0];
  assert.deepEqual(Object.keys(r.d).sort(), ALTE_FELDER_STRIPE);
  assert.equal(r.d.steuer, undefined);
  assert.equal(r.d.schema_version, undefined);
});

test('Schalter an, aber ohne Zustimmung zur AGB-Fassung (agb_zustimmung leer): wie aus', async () => {
  zuruecksetzen(); stripeKonto(); bereit({ agb: false });
  await stripeZahlung('pi_1'); await stripeErstattung();
  assert.deepEqual(Object.keys(erstattungen()[0].d).sort(), ALTE_FELDER_STRIPE);
});

test('Schalter an, aber kern_max aus (Notaus des Kerns): wie aus', async () => {
  zuruecksetzen(); stripeKonto(); bereit({ kern: 'aus' });
  await stripeZahlung('pi_1'); await stripeErstattung();
  assert.deepEqual(Object.keys(erstattungen()[0].d).sort(), ALTE_FELDER_STRIPE);
});

test('Schalter an, config/features nicht lesbar (Fehler): wie aus, Webhook antwortet 200', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  api.fsFehler = (url) => (url.includes('/config/features') ? new Response('{}', { status: 500 }) : null);
  const r = await stripeErstattung();
  api.fsFehler = null;
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(erstattungen()[0].d).sort(), ALTE_FELDER_STRIPE);
});

// ── S3 Korrekturbeleg ────────────────────────────────────────────────────────────────────────────────────
test('S3 Stripe: Erstattung 59,50 zu einer Zahlung 119 (19 %) wird ein Korrekturbeleg v2 mit Bezug aufs Original und Rückzahlung; Altfelder wie heute', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  await stripeErstattung();
  const orig = einnahmen()[0];
  const r = erstattungen()[0];
  assert.equal(r.d.typ, 'rechnung_eingehend');
  assert.equal(r.d.betrag, 59.5);
  assert.equal(r.d.mwst_satz, 'keine');
  assert.equal(r.d.bezahlt, true);
  assert.equal(r.d.bezahlt_am, '2026-05-12');
  assert.equal(r.d.schema_version, 2);
  assert.equal(r.d.erstattung, true);
  assert.equal(r.d.korrektur_art, 'erstattung');
  assert.equal(r.d.ursprung_id, orig.id);
  assert.equal(r.d.plattform_ref, 'stripe:re_1');
  assert.equal(r.d.datum, '2026-05-12');
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  const s = r.d.steuer;
  assert.equal(s.beleg_art, 'gutschrift_erteilt');
  assert.equal(s.korrektur_grund, 'rueckabwicklung');
  assert.equal(s.bezug.korrigiert_beleg_id, orig.id);
  assert.equal(s.bezug.plattform_ref, 'stripe:pi_1');
  assert.deepEqual(s.rueckzahlung, { datum: '2026-05-12', betrag_cent: 5950 });
  assert.equal(s.wirkdatum, '2026-05-12');
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.equal(s.herkunft.weg, 'stripe_webhook');
  assert.ok(s.migration.flags.includes('plattform_erstattung'));
  assert.ok(typeof s.migration.legacy_hash === 'string' && s.migration.legacy_hash.length > 4);
  // Der Drift-Wächter des Kerns bestätigt das gespeicherte steuer
  assert.equal(steuerGueltig(r.d, r.id, PROFIL()).gueltig, true);
});

test('S3 Kern rechnet die Erstattung richtig: Minderung 50,00 / 9,50 im Zeitraum der Rückzahlung (Mai, Quartal 2), der Verkauf bleibt im ersten Quartal, EÜR Kz 183 brutto', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1'); await stripeErstattung();
  const profil = PROFIL();
  const belegeK = [einnahmen()[0], erstattungen()[0]].map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil).beleg);
  const ws = K.alleWirkungen(belegeK, profil, {});
  const minderung = ws.filter((x) => x.welt === 'ust' && x.rolle === 'minderung');
  assert.equal(minderung.length, 1);
  assert.equal(minderung[0].periode, '2026-Q2', 'Quartal der Rückzahlung (Profil ohne Monatsmelder)');
  assert.equal(minderung[0].ust_cent, -950);
  assert.ok(ws.some((x) => x.welt === 'ust' && x.periode === '2026-Q1' && x.kz === 81 && x.rolle === 'umsatz'));
  assert.ok(ws.some((x) => x.welt === 'euer' && x.kz === 183 && x.datum_wirk === '2026-05-12'));
});

test('S3 Teilerstattungen: zwei mal 59,50 auf 119 gehen, die dritte übersteigt das Ursprungsentgelt: Markierung statt Buchung', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  await stripeErstattung('re_1', 'pi_1', 59.5); await stripeErstattung('re_2', 'pi_1', 59.5); await stripeErstattung('re_3', 'pi_1', 10);
  const l = Object.fromEntries(erstattungen().map((x) => [x.d.plattform_ref, x.d]));
  assert.equal(l['stripe:re_1'].erstattung_status, 'zugeordnet');
  assert.equal(l['stripe:re_2'].erstattung_status, 'zugeordnet');
  assert.equal(l['stripe:re_3'].erstattung_status, 'ohne_bezug');
  assert.equal(l['stripe:re_3'].erstattung_grund, 'ueber_ursprungsentgelt');
  assert.equal(l['stripe:re_3'].steuer, undefined);
  assert.equal(l['stripe:re_3'].ursprung_id, undefined);
  assert.equal(l['stripe:re_3'].erstattung, true);
  assert.equal(l['stripe:re_3'].betrag, 10);
});

test('S3 ohne Original (unbekannte Zahlung): wie heute plus Markierung "ohne Bezug", kein steuer', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeErstattung('re_9', 'pi_unbekannt');
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung, true);
  assert.equal(r.d.korrektur_art, 'erstattung');
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'nicht_gefunden');
  assert.equal(r.d.plattform_ref, 'stripe:re_9');
  assert.equal(r.d.datum, '2026-05-12');
  assert.equal(r.d.steuer, undefined);
  assert.equal(r.d.schema_version, undefined);
  assert.equal(r.d.mwst_satz, 'keine');
});

test('S3 Stripe-Erstattung ohne payment_intent (nur charge): kein sicherer Bezug, Markierung', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  await stripeErstattung('re_c', null);
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'kein_bezug');
});

test('S3 Kleinunternehmer (Status am Tag ku, Stufe 2b-II K10): Korrekturbeleg A_KU statt Markierung; Verkauf März, Erstattung Mai im selben Jahr: Kz 183 und Vermerk ku_umsatz_minderung', async () => {
  zuruecksetzen(); stripeKonto('keine'); bereit({ status: 'ku' });
  await stripeZahlung('pi_1'); await stripeErstattung();
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.equal(r.d.steuer.steuerfall, 'A_KU');
  assert.deepEqual(r.d.steuer.rueckzahlung, { datum: '2026-05-12', betrag_cent: 5950 });
  const profil = PROFIL('ku');
  const ws = K.alleWirkungen([einnahmen()[0], r].map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, { regeln: { plattform_erstattung: true } }).beleg), profil, { regeln: { plattform_erstattung: true } });
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 183 && w.status === 'berechnet' && w.netto_cent === 5950));
  assert.ok(ws.some((w) => w.rolle === 'ku_umsatz_minderung'));
  assert.ok(!ws.some((w) => w.welt === 'ust' && w.rolle === 'minderung'), 'keine USt-Minderung beim Kleinunternehmer');
});

test('S3 Original ohne Satz (Satz keine, Fremdwährung oder offen): keine Korrektur, Markierung "original_satz_unklar"', async () => {
  zuruecksetzen(); stripeKonto('keine'); bereit();
  await stripeZahlung('pi_1');
  await stripeErstattung();
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'original_satz_unklar');
});

test('S3 Erstattung in Fremdwährung: keine Korrektur (2b-II), Markierung "fremdwaehrung"', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_usd', 119, [2026, 3, 10], { currency: 'usd' });
  await stripeErstattung('re_usd', 'pi_usd', 50, [2026, 5, 12], { currency: 'usd' });
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'fremdwaehrung');
});

test('S3 Profil nicht bestätigt: keine Korrektur, Markierung', async () => {
  zuruecksetzen(); stripeKonto(); bereit({ profil: false });
  await stripeZahlung('pi_1'); await stripeErstattung();
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'profil_fehlt');
});

test('S3 Original später bezahlt als die Erstattung (Datum): kein Bezug', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1', 119, [2026, 6, 1]);
  await stripeErstattung('re_1', 'pi_1', 59.5, [2026, 5, 12]);
  assert.equal(erstattungen()[0].d.erstattung_grund, 'original_nach_erstattung');
});

test('S3 Festgeschriebener Zeitraum der Rückzahlung: kein stilles Umbuchen (J3 10 d), Markierung ohne_bezug / zeitraum_festgeschrieben statt Korrekturbeleg', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  setze(`users/${USER}/festschreibung/ust-2026-Q2`, { status: 'festgeschrieben' });
  await stripeZahlung('pi_1'); await stripeErstattung();
  const r = erstattungen()[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'zeitraum_festgeschrieben');
  assert.equal(r.d.steuer, undefined);
});

test('S3 Idempotenz: dasselbe Ereignis zweimal ergibt einen Beleg', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  const body = stripeEvt('evt_re_1', { id: 're_1', object: 'refund', amount: 5950, currency: 'eur', status: 'succeeded', payment_intent: 'pi_1', created: unix(2026, 5, 12) }, 'refund.created');
  await stripe(body); await stripe(body);
  assert.equal(erstattungen().length, 1);
});

test('S3 Webhook lehnt nie ab: Fehler beim Lesen des Originals (500 der Abfrage) schreibt die Erstattung wie heute', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  api.fsFehler = (url, m) => (url.endsWith(':runQuery') && m === 'POST' ? new Response('{}', { status: 500 }) : null);
  const r = await stripeErstattung();
  api.fsFehler = null;
  assert.equal(r.status, 200);
  const e = erstattungen()[0];
  assert.equal(e.d.steuer, undefined);
  assert.equal(e.d.erstattung, true);
});

// ── S2 je Plattform ──────────────────────────────────────────────────────────────────────────────────────
test('S2 PayPal: Original über die Capture-ID (plattform_ref), Erstattung wird Korrekturbeleg', async () => {
  zuruecksetzen(); bereit();
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const H = { 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() };
  await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-03-10T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' } } }), H);
  await post('paypal', JSON.stringify({ id: 'E2', event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-05-12T09:00:00Z', resource: { id: 'REF1', amount: { value: '30.00', currency_code: 'EUR' }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } }), H);
  const r = erstattungen('paypal_webhook')[0];
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.equal(r.d.steuer.bezug.korrigiert_beleg_id, einnahmen('paypal_webhook')[0].id);
  assert.equal(r.d.plattform_ref, 'paypal:REF1');
  assert.deepEqual(r.d.steuer.rueckzahlung, { datum: '2026-05-12', betrag_cent: 3000 });
});

test('S2 Shopify: Original über den Dedup-Schlüssel der Bestellung (auch ohne plattform_ref am alten Beleg), Satz 19', async () => {
  zuruecksetzen(); bereit();
  const SH = 'shopify_signaturschluessel_1234567890';
  config('shopify', { webhook_secret: S(SH) }, '19');
  const o = shopifySigniert('orders/paid', { id: 4711, name: '#1', total_price: '119.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-03-10T12:00:00+01:00', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  // Beleg aus der Zeit vor Stufe 2b: kein plattform_ref
  const od = einnahmen('shopify_webhook')[0];
  const [pfad] = [...docs.keys()].filter((p) => p.endsWith('/' + od.id));
  delete docs.get(pfad).plattform_ref;
  const x = shopifySigniert('refunds/create', { id: 99, order_id: 4711, currency: 'EUR', processed_at: '2026-05-12T12:00:00+02:00', transactions: [{ kind: 'refund', status: 'success', amount: '19.00', currency: 'EUR' }] }, SH);
  await post('shopify', x.body, x.headers);
  const r = erstattungen('shopify_webhook')[0];
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.equal(r.d.ursprung_id, od.id);
  assert.equal(r.d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(r.d.plattform_ref, 'shopify:refund_99');
});

test('S2 Mollie: Original über die aus der Zahlungs-ID gebildete Beleg-ID; Rückbuchung trägt korrektur_art rueckbuchung und Kennzeichen', async () => {
  zuruecksetzen(); bereit();
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_m1', { id: 'tr_m1', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  api.mollie.set('tr_m1', { ...api.mollie.get('tr_m1'), amountRefunded: { value: '20.00', currency: 'EUR' }, amountChargedBack: { value: '10.00', currency: 'EUR' }, _links: {} });
  api.mollieEmbedded.set('tr_m1', {
    refunds: [{ id: 're_m1', status: 'refunded', amount: { value: '20.00', currency: 'EUR' }, createdAt: '2026-05-12T10:00:00+02:00', description: 'Retoure' }],
    chargebacks: [{ id: 'chb_m1', amount: { value: '10.00', currency: 'EUR' }, createdAt: '2026-06-02T10:00:00+02:00', reason: { description: 'Streit' } }],
  });
  await post('mollie', new URLSearchParams({ id: 'tr_m1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  const l = Object.fromEntries(erstattungen('mollie_webhook').map((x) => [x.d.plattform_ref, x]));
  const orig = einnahmen('mollie_webhook')[0];
  assert.equal(l['mollie:re_m1'].d.erstattung_status, 'zugeordnet');
  assert.equal(l['mollie:re_m1'].d.korrektur_art, 'erstattung');
  assert.equal(l['mollie:re_m1'].d.ursprung_id, orig.id);
  const rb = l['mollie:chb_m1'];
  assert.equal(rb.d.erstattung_status, 'zugeordnet');
  assert.equal(rb.d.korrektur_art, 'rueckbuchung');
  assert.ok(rb.d.steuer.kennzeichen.includes('rueckbuchung'));
  assert.match(rb.d.buchungstext, /Streit offen: bitte nach Abschluss prüfen\./);
  assert.doesNotMatch(l['mollie:re_m1'].d.buchungstext, /Streit offen/);
  assert.deepEqual(rb.d.steuer.rueckzahlung, { datum: '2026-06-02', betrag_cent: 1000 });
});

test('S2 Digistore24: Original über transaction_id (Dedup-Schlüssel der Zahlung); Verkäuferanteil gegen Verkäuferanteil; Rückbuchung (on_chargeback)', async () => {
  zuruecksetzen(); bereit();
  config('digistore24', { passphrase: S(PASS) }, '19', USER);
  await digistore(zahlungDigi());
  await digistore(zahlungDigi({ event: 'on_refund', transaction_date: '2026-05-12', amount_vendor: '-50.00' }));
  await digistore(zahlungDigi({ event: 'on_chargeback', transaction_date: '2026-06-03', amount_vendor: '-10.00' }));
  const orig = einnahmen('digistore24_webhook')[0];
  const l = erstattungen('digistore24_webhook');
  assert.equal(l.length, 2);
  const refund = l.find((x) => x.d.korrektur_art === 'erstattung');
  const rb = l.find((x) => x.d.korrektur_art === 'rueckbuchung');
  assert.equal(refund.d.erstattung_status, 'zugeordnet');
  assert.equal(refund.d.steuer.bezug.korrigiert_beleg_id, orig.id);
  assert.equal(refund.d.betrag, 59.5);
  assert.equal(rb.d.erstattung_status, 'zugeordnet');
});

test('S2 CopeCart: Original über transaction_id (payment.made); Rückbuchung payment.charged_back', async () => {
  zuruecksetzen(); bereit();
  config('copecart', { webhook_secret: S(COPE) }, '19');
  const basis = { order_id: 'co1', transaction_id: 'ct1', transaction_currency: 'EUR', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' };
  await cope({ ...basis, event_type: 'payment.made', transaction_amount: 119, transaction_earned_amount: 100, transaction_date: '2026-03-10T12:00:00+01:00' });
  await cope({ ...basis, event_type: 'payment.refunded', transaction_amount: 59.5, transaction_earned_amount: 50, transaction_date: '2026-05-12T12:00:00+02:00' });
  const r = erstattungen('copecart_webhook')[0];
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.equal(r.d.steuer.bezug.korrigiert_beleg_id, einnahmen('copecart_webhook')[0].id);
  await cope({ ...basis, event_type: 'payment.charged_back', transaction_amount: 11.9, transaction_earned_amount: 10, transaction_date: '2026-06-03T12:00:00+02:00' });
  assert.equal(erstattungen('copecart_webhook').find((x) => x.d.korrektur_art === 'rueckbuchung').d.erstattung_status, 'zugeordnet');
});

test('S2 Ablefy: genau eine Zahlung zur Bestellung = sicher; zwei Zahlungen derselben Bestellung (Raten) = mehrdeutig, Markierung', async () => {
  zuruecksetzen(); bereit();
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const J = { 'Content-Type': 'application/json' };
  const zahl = (o, id, extra = {}) => post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: o, id, created_at: '10.03.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' }, ...extra }), J);
  const erst = (o, id, extra = {}) => post('ablefy', JSON.stringify({ event: 'refund.successful', order_id: o, id, created_at: '12.05.2026 14:54', revenue: '30.00', currency: 'EUR', product: { name: 'Kurs' }, ...extra }), J);
  await zahl('EIN', 'p1'); await erst('EIN', 'r1');
  await zahl('RATE', 'p2'); await zahl('RATE', 'p3', { created_at: '10.04.2026 14:54' }); await erst('RATE', 'r2');
  const l = erstattungen('ablefy_webhook');
  assert.equal(l.length, 2);
  const ein = l.map((x) => x.d.erstattung_status).sort();
  assert.deepEqual(ein, ['ohne_bezug', 'zugeordnet']);
  assert.equal(l.find((x) => x.d.erstattung_status === 'ohne_bezug').d.erstattung_grund, 'mehrdeutig');
});

test('S2 SumUp: ein REFUND nennt die Ursprungstransaktion nicht belegt: nie automatisch zugeordnet, Markierung ohne Bezug', async () => {
  zuruecksetzen(); bereit();
  const { worker, env, ctx, kvMap } = await import('./integr-s1-helfer.mjs');
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  api.sumupTransaktionen.push({ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 119, timestamp: '2026-03-10T10:00:00.000Z', payment_type: 'POS' });
  api.sumupTransaktionen.push({ transaction_id: 'tx-2', transaction_code: 'C1', type: 'REFUND', status: 'SUCCESSFUL', amount: 30, timestamp: '2026-05-12T10:00:00.000Z', payment_type: 'POS' });
  await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
  const e = einnahmen('sumup_webhook')[0];
  assert.equal(e.d.plattform_ref, 'sumup:tx-1');
  const r = erstattungen('sumup_webhook')[0];
  assert.equal(r.d.erstattung_status, 'ohne_bezug');
  assert.equal(r.d.erstattung_grund, 'kein_bezug');
  assert.equal(r.d.steuer, undefined);
});

test('S2 Original einer anderen Quelle oder ein bereits gelöschter Beleg zählt nicht (Mollie-ID-Ableitung trifft einen gelöschten Beleg)', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  await stripeZahlung('pi_1');
  const o = einnahmen()[0];
  const [pfad] = [...docs.keys()].filter((p) => p.endsWith('/' + o.id));
  docs.get(pfad).deleted = { booleanValue: true };
  await stripeErstattung();
  assert.equal(erstattungen()[0].d.erstattung_grund, 'nicht_gefunden');
});

test('S2 plattform_ref ist nicht signiert (E8): ein Beleg mit gleichem Verweis aus anderer Quelle wird nicht als Original genommen', async () => {
  zuruecksetzen(); stripeKonto(); bereit();
  setze(`users/${USER}/dokumente/fremd1`, { typ: 'rechnung_ausgehend', betrag: 119, quelle: 'shopify_webhook', mwst_satz: '19', bezahlt: true, bezahlt_am: '2026-03-10', plattform_ref: 'stripe:pi_1' });
  await stripeErstattung();
  assert.equal(erstattungen()[0].d.erstattung_grund, 'nicht_gefunden');
});

// ── S2 Reihenfolge der Suche (reine Einheit mit nachgebildeter Schicht) ──────────────────────────────────────
import { originalFinden } from '../regel/erstattung-korrektur.js';
const fake = (dokumente, abfrageErgebnis = []) => {
  const log = [];
  return { log, async get(pfad) { log.push('get ' + pfad.split('/').pop()); const d = dokumente[pfad.split('/').pop()]; return d ? { pfad, daten: d } : null; }, async runQuery() { log.push('query'); return abfrageErgebnis; } };
};
const ORIG = { typ: 'rechnung_ausgehend', quelle: 'x_webhook', bezahlt: true };
test('S2 Reihenfolge: abgeleitete Beleg-ID zuerst; gefunden = keine Abfrage; plattform_daten.bezug.beleg_id als zweite Quelle; zuletzt plattform_ref', async () => {
  let fs = fake({ abc123: ORIG });
  assert.equal((await originalFinden(fs, 'u1', { abgeleiteteIds: ['abc123'], bezugRef: 'x:1' }, 'x_webhook')).id, 'abc123');
  assert.deepEqual(fs.log, ['get abc123']);
  fs = fake({ pdbeleg: ORIG });
  assert.equal((await originalFinden(fs, 'u1', { abgeleiteteIds: ['nichtda1'], bezugRef: 'x:1' }, 'x_webhook', ['pdbeleg'])).id, 'pdbeleg');
  assert.deepEqual(fs.log, ['get nichtda1', 'get pdbeleg']);
  fs = fake({}, [{ pfad: 'users/u1/dokumente/viaRef1', daten: ORIG }]);
  assert.equal((await originalFinden(fs, 'u1', { bezugRef: 'x:1' }, 'x_webhook')).id, 'viaRef1');
  assert.deepEqual(fs.log, ['query']);
  fs = fake({}, [{ pfad: 'users/u1/dokumente/a11111', daten: ORIG }, { pfad: 'users/u1/dokumente/b22222', daten: ORIG }]);
  assert.deepEqual(await originalFinden(fs, 'u1', { bezugRef: 'x:1' }, 'x_webhook'), { grund: 'mehrdeutig' });
  fs = fake({});
  assert.deepEqual(await originalFinden(fs, 'u1', {}, 'x_webhook'), { grund: 'nicht_gefunden' });
  assert.deepEqual(fs.log, [], 'ohne jeden Verweis keine Unteranfrage');
});
