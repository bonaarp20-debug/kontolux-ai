// Integrationen Stufe 2b-I, S0: Sofortsperre Fremdwährung (Schalter fremdwaehrung_sperre). Beträge in Fremdwährung zählen nie als Euro (Funde F1 und F3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { dekodiereFelder } from '../regel/firestore.js';
import { klaerungEinheit } from '../regel/klaerung.js';
import { klaerungSperren, klaerungSperrCode, fremdwaehrungSperren, istFremdwaehrungstext } from '../regel/erstattung-korrektur.js';
import { FEATURES_INTEGRATIONEN_2B, FEATURES_MAX, FEATURE_NAME_MUSTER, FEATURES_RELEASE_B, FEATURES_KASSE, FEATURES_INTEGRATIONEN, configBereinigen } from '../regel/gemeinsam.js';
import { istFremdwaehrungsText } from '../worker.js';
import { zuruecksetzen, config, post, belege, w, S, stripeSigniert, shopifySigniert, docs, featureSetzen } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const unix = (j, m, t) => Math.floor(Date.UTC(j, m - 1, t, 11) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const usd = (pi = 'pi_usd') => stripe(stripeEvt('evt_' + pi, { id: pi, amount_received: 5950, currency: 'usd', created: unix(2026, 3, 10), description: 'Coaching' }));
const dok = () => { const f = belege('stripe_webhook')[0]; return { f, d: dekodiereFelder(f) }; };
const PROFIL = (status) => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });
const kernBeleg = (d, status) => K.belegFuerKern({ ...d, id: 'x1' }, PROFIL(status)).beleg;

test('S0 Schalter aus (fehlt): Fremdwährungs-Einnahme eines Kleinunternehmers bleibt wie heute (Kategorie steuerfrei, kein ust_unklar): der Kern rechnet sie als A_KU (Fund F1)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  await usd();
  const { f, d } = dok();
  assert.equal(f.ust_unklar, undefined);
  assert.equal(d.kategorie, 'Einnahmen steuerfrei');
  assert.equal(kernBeleg(d, 'ku').steuer.steuerfall, 'A_KU', 'heute: der Fremdbetrag zählt als Euro');
});

test('S0 Schalter an: Fremdwährung eines Kleinunternehmers wird offen (ust_unklar, ohne Kategorie), der Kern macht daraus UNBEKANNT statt A_KU', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine'); featureSetzen(['fremdwaehrung_sperre']);
  await usd();
  const { f, d } = dok();
  assert.equal(f.ust_unklar.booleanValue, true);
  assert.equal(d.kategorie, undefined);
  assert.equal(d.sachkonto, undefined);
  assert.equal(d.mwst_satz, 'keine');
  assert.equal(d.betrag, 59.5, 'Betrag und Hinweis bleiben');
  assert.match(d.buchungstext, /Fremdwährung: 59,50 USD/);
  const b = kernBeleg(d, 'ku');
  assert.equal(b.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(b.steuer.unbekannt_detail, 'ust_unklar_datev');
});

test('S0 Schalter an: Regelbesteuerter bekommt zusätzlich ust_unklar (Kern UNBEKANNT wie bisher), Euro-Einnahmen bleiben unverändert', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); featureSetzen(['fremdwaehrung_sperre']);
  await usd('pi_usd');
  await stripe(stripeEvt('evt_eur', { id: 'pi_eur', amount_received: 11900, currency: 'eur', created: unix(2026, 3, 10) }));
  const l = belege('stripe_webhook').map((f) => ({ f, d: dekodiereFelder(f) }));
  const u = l.find((x) => /USD/.test(x.d.buchungstext)), e = l.find((x) => !/USD/.test(x.d.buchungstext));
  assert.equal(u.f.ust_unklar.booleanValue, true);
  assert.equal(kernBeleg(u.d, 'regel').steuer.steuerfall, 'UNBEKANNT');
  assert.equal(e.f.ust_unklar, undefined);
  assert.equal(e.d.kategorie, 'Einnahmen 19%');
});

test('S0 Schalter an, aber nicht lesbar oder aus: wie heute', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine'); featureSetzen(['fremdwaehrung_sperre'], 'aus');
  await usd();
  assert.equal(dok().f.ust_unklar, undefined);
});

test('S0 Shopify-Shop in USD (Kleinunternehmer) wird ebenfalls offen', async () => {
  zuruecksetzen(); const SH = 'shopify_signaturschluessel_1234567890'; config('shopify', { webhook_secret: S(SH) }, 'keine'); featureSetzen(['fremdwaehrung_sperre']);
  const x = shopifySigniert('orders/paid', { id: 1, name: '#1', total_price: '59.90', currency: 'USD', email: 'k@example.com', processed_at: '2026-09-24T12:00:00+02:00', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', x.body, x.headers);
  const f = belege('shopify_webhook')[0];
  assert.equal(f.ust_unklar.booleanValue, true);
  assert.equal(f.kategorie, undefined);
});

test('S0 Erstattung in Fremdwährung (typ eingehend) wird von der Einnahme-Sperre nicht angefasst', () => {
  const b = { typ: 'rechnung_eingehend', buchungstext: 'Fremdwährung: 10,00 USD, nicht in Euro umgerechnet, bitte prüfen.', mwst_satz: 'keine' };
  assert.equal(fremdwaehrungSperren(b), false);
  assert.equal(b.ust_unklar, undefined);
});

test('S0 klaerungEinheit: Belege mit Fremdwährungshinweis klärt die Sammelklärung nicht (Code fremdwaehrung), mit und ohne Sperre unterschiedlich', () => {
  const daten = { typ: 'rechnung_ausgehend', betrag: 59.5, quelle: 'stripe_webhook', mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-03-10', ust_unklar: true, createdAt: '2026-03-10T10:00:00Z', buchungstext: 'Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.' };
  const kontext = { profil: PROFIL('regel'), steuerwahl: 'inland_19', zeit: '2026-03-11T10:00:00Z', stichtag: '2026-03-11', anfrage_id: 'abc12345', festPerioden: [] };
  const ohne = klaerungEinheit('u1abcdef', 'b1', { daten, updateTime: 't' }, kontext);
  assert.equal(ohne.code, 'geklaert', 'heute lässt sich die Fremdwährung mit 19 % klären (Fund F3)');
  const mit = klaerungEinheit('u1abcdef', 'b1', { daten, updateTime: 't' }, { ...kontext, sperren: { fremdwaehrung: true, erstattung: false } });
  assert.equal(mit.code, 'fremdwaehrung');
  assert.equal(mit.write, null);
});

test('S0 klaerungSperren: aus Schaltern; ohne beide null (alles wie heute); klaerungSperrCode erkennt Fremdwährung und markierte Erstattung', () => {
  assert.equal(klaerungSperren(null, 'u1abcdef'), null);
  assert.equal(klaerungSperren(configBereinigen({ kern_max: 'an', features: { steuerprofil: 'an' } }), 'u1abcdef'), null);
  const s = klaerungSperren(configBereinigen({ kern_max: 'an', features: { fremdwaehrung_sperre: 'an', erstattung_korrektur: 'an' } }), 'u1abcdef');
  assert.deepEqual(s, { fremdwaehrung: true, erstattung: true });
  assert.equal(klaerungSperren(configBereinigen({ kern_max: 'aus', features: { erstattung_korrektur: 'an' } }), 'u1abcdef'), null, 'kern_max aus schaltet erstattung_korrektur mit ab');
  assert.equal(klaerungSperrCode({ quelle: 'stripe_webhook', buchungstext: 'Fremdwährung: 1,00 USD, nicht in Euro umgerechnet, bitte prüfen.' }, s), 'fremdwaehrung');
  assert.equal(klaerungSperrCode({ quelle: 'stripe_webhook', typ: 'rechnung_eingehend', erstattung: true }, s), 'erstattung');
  assert.equal(klaerungSperrCode({ quelle: 'stripe_webhook', typ: 'rechnung_eingehend', erstattung: true, steuer: { steuerfall: 'A_INLAND_19' } }, s), null, 'mit Korrekturbeleg nicht mehr offen');
  assert.equal(klaerungSperrCode({ quelle: 'manuell', buchungstext: 'Fremdwährung: 1,00 USD, nicht in Euro umgerechnet' }, s), null, 'nur Plattformbelege');
  assert.equal(klaerungSperrCode({ quelle: 'stripe_webhook', erstattung: true }, null), null);
});

test('Erkennung des Hinweistextes gleich der in worker.js', () => {
  for (const t of ['Fremdwährung: 1,00 USD, nicht in Euro umgerechnet, bitte prüfen.', 'Fremdwährung: nur halb', 'nicht in Euro umgerechnet', '', null, 'Stripe-Zahlung']) assert.equal(istFremdwaehrungstext(t), istFremdwaehrungsText(t), String(t));
});

test('Feature-Anzahl: die neuen Schalter passen unter die Grenze von 40 Einträgen in config/features (bekannte Namen zusammen)', () => {
  const bekannt = new Set([...FEATURES_RELEASE_B, ...FEATURES_KASSE, ...FEATURES_INTEGRATIONEN, ...FEATURES_INTEGRATIONEN_2B,
    'steuerprofil', 'migration', 'beleg_formular', 'voranmeldung', 'fristen', 'festschreibung', 'festschreibung_abgabe', 'euer', 'dashboard', 'zahlung', 'wechsel', 'umfang', 'ausland', 'rechnung', 'erechnung', 'datev_import', 'plattform', 'oss']);
  for (const n of FEATURES_INTEGRATIONEN_2B) assert.match(n, FEATURE_NAME_MUSTER);
  assert.equal(new Set(FEATURES_INTEGRATIONEN_2B).size, 2);
  assert.ok(bekannt.size <= FEATURES_MAX, `bekannte Namen: ${bekannt.size}`);
  assert.ok(bekannt.size <= 29, `Stand heute: 27 Namen im Lader der App plus 2 neue (Erwartung 29), gezählt ${bekannt.size}`);
});
