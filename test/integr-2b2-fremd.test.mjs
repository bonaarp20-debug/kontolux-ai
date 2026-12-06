// Stufe 2b-II (Worker), W2 und W3: Feld fremd an Einnahmen in Fremdwährung (alle Plattformen) und Kursnachtrag. Rein (fremdFeldBauen, plattformAngaben, nachtragBerechnen) und
// Ende zu Ende über die Webhooks (In-Memory-Firestore): Schalter fremdwaehrung, Tabelle config/ust_kurse_<JJJJ>, Kern prüft nach. Zahlen von Hand gerechnet (Bauplan Y G1, G5, G6, G8, G9).
// Die Plattform-Payloads (balance_transaction, seller_receivable_breakdown, settlementAmount, total_price_set) sind nach der Dokumentation NACHGEBAUT, echte Daten fehlen (O1 bis O3, O9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { fremdFeldBauen, plattformAngaben, kundenbetragCent, fremdInfoVormerken, shopifyPresentment, istManagedMarkets, kategorieFuerSatz } from '../regel/fremd-feld.js';
import { nachtragVorpruefung, nachtragBerechnen, buchungstextNachUmrechnung, kursNachtragLauf, kursNachtragFuerKonto, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, api, docs, USER, featureSetzen, kvMap, env } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const SH = 'shopify_secret_test';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded') => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle)).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const einnahmen = (quelle = 'stripe_webhook') => alleDok(quelle).filter((x) => x.d.typ === 'rechnung_ausgehend');
const PROFIL = (status = 'regel') => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });
const IST = { gueltig_ab: '2020-01-01', art: 'ist', grundlage: 'nr1', genehmigung: { datum: '2020-01-01', aktenzeichen: 'AZ' }, bestaetigte_jahre: [2026, 2027] };
const TABELLE = (monate = ['2026-09', '2026-10']) => ({
  jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'],
  monate: Object.fromEntries(monate.map((m) => [m, { kurse: { USD: m === '2026-09' ? '1.1513' : '1.1202', GBP: '0.86828', JPY: '163.45', CHF: '0.93' }, gz: null, datum_schreiben: null, url: 'https://www.bundesfinanzministerium.de/x/uu-kurse-2026-csv.csv?__blob=publicationFile&v=13', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])),
});
function bereit({ features = ['fremdwaehrung'], kern = 'an', agb = true, profil = PROFIL(), tabelle = TABELLE(), setting = '19', konto = 'stripe' } = {}) {
  zuruecksetzen();
  plattformCacheLeeren();
  delete env.SHOPIFY_FREMD_FREIGABE;
  featureSetzen(features, 'an', kern);
  if (agb) setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (profil) setze(`users/${USER}/steuerprofil/aktuell`, profil);
  if (tabelle) setze('config/ust_kurse_2026', tabelle);
  if (konto === 'stripe') config('stripe', { stripe_signing_secret: S(SS) }, setting);
}
const stripeZahlung = (pi, cent, cur, t = [2026, 10, 15], extra = {}) => stripe(stripeEvt('evt_' + pi, { id: pi, amount_received: cent, currency: cur, created: unix(...t), description: 'Kurs', ...extra }));
const wirkungen = (d, id, profil = PROFIL(), regeln = { fremdwaehrung: true }) => K.alleWirkungen([K.belegFuerKern({ ...d, id }, profil, { regeln }).beleg], profil, { regeln });

// ── rein: fremdFeldBauen, plattformAngaben ───────────────────────────────────────────────────────────────
const beleg = (extra = {}, info = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, fremdInfo: { waehrung: 'USD', betrag_cent: 5950, mwst_setting: '19', ...info }, ...extra });

test('W2 fremdFeldBauen: Datenvertrag Y 2.1 (Währung, Betrag in 1/100, art brutto, Satz, Kurs null, Quelle bmf_monat, Status vorläufig)', () => {
  assert.deepEqual(fremdFeldBauen(beleg()), { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt' });
  assert.equal(fremdFeldBauen(beleg({}, { mwst_setting: '7' })).satz_bp, 700);
  assert.equal(fremdFeldBauen(beleg({}, { mwst_setting: 'keine' })).satz_bp, 0, 'Kleinunternehmer: Satz 0');
  assert.equal(fremdFeldBauen(beleg({}, { mwst_setting: null })), null, 'ohne gewählten Satz bleibt der Beleg offen wie heute');
  assert.equal(fremdFeldBauen({ typ: 'rechnung_eingehend', fremdInfo: { waehrung: 'USD', betrag_cent: 100, mwst_setting: '19' } }), null, 'Erstattungen sind W4');
  assert.equal(fremdFeldBauen({ typ: 'rechnung_ausgehend' }), null);
  assert.equal(fremdFeldBauen(beleg({}, { waehrung: 'EUR' })), null);
});

test('W2 fremdFeldBauen: JPY (Stripe-Rohwert 10000 wird 1.000.000), drei Nachkommastellen und Währungen ohne BMF-Kurs = nicht_unterstuetzt, Mischsatz, Managed Markets, Auslandskunde, channel_liable', () => {
  const jpy = { typ: 'rechnung_ausgehend', betrag: 10000 };
  fremdInfoVormerken(jpy, 'JPY', 0, '19');
  assert.equal(jpy.fremdInfo.betrag_cent, 1000000);
  assert.equal(kundenbetragCent(12.34, 2), 1234);
  assert.equal(kundenbetragCent(12.345, 3), null);
  assert.equal(fremdFeldBauen(jpy).betrag_cent, 1000000);
  const kwd = { typ: 'rechnung_ausgehend', betrag: 12.34 };
  fremdInfoVormerken(kwd, 'KWD', 3, '19');
  assert.equal(fremdFeldBauen(kwd).status, 'nicht_unterstuetzt');
  assert.equal(fremdFeldBauen(kwd).betrag_cent, null);
  assert.equal(fremdFeldBauen(beleg({}, { waehrung: 'AED' })).status, 'nicht_unterstuetzt', 'nicht in der BMF-Liste');
  assert.equal(fremdFeldBauen(beleg({ plattform_daten: { plattform_steuer: { saetze: [1900, 700] } } })).status, 'mischsatz');
  assert.equal(fremdFeldBauen(beleg({ plattform_daten: { plattform_steuer: { saetze: [1900, 1900] } } })).status, 'vorlaeufig_kurs_fehlt');
  assert.equal(fremdFeldBauen(beleg({}, { managed_markets: true })).status, 'klaerung_managed_markets');
  assert.equal(fremdFeldBauen(beleg({ plattform_daten: { fall: 'auslandskunde' } })), null, 'Auslandskunde: nie ein Satz aus der Einstellung');
  const oss = fremdFeldBauen(beleg({ plattform_daten: { fall: 'auslandskunde' } }, { oss: true }));
  assert.equal(oss.status, 'oss_ezb');
  assert.equal(oss.kurs_quelle, 'ezb_periodenende_oss');
  assert.equal(fremdFeldBauen(beleg({}, { channel_liable: true })), null);
  assert.equal(fremdFeldBauen(beleg({ plattform_daten: { plattform_steuer: { channel_liable: true } } })), null);
  assert.equal(K.fremdGueltig(fremdFeldBauen(beleg())), true, 'der Kern nimmt das Feld an');
  assert.equal(typeof fremdFeldBauen(beleg()).kurs, 'object');
});

test('W2 plattformAngaben: Stripe (balance_transaction), PayPal (seller_receivable_breakdown), Mollie (settlementAmount), Shopify (shop_money); fremde Währung und Müll = nichts', () => {
  assert.deepEqual(plattformAngaben('stripe', { balance_transaction: { currency: 'eur', amount: 5120, fee: 180, exchange_rate: 0.8603 } }), { euro_brutto_cent: 5120, gebuehr_euro_cent: 180, kurs_text: '0.8603', quelle_feld: 'balance_transaction' });
  assert.equal(plattformAngaben('stripe', { balance_transaction: { currency: 'usd', amount: 5120, fee: 180 } }), null);
  assert.equal(plattformAngaben('stripe', {}), null);
  const pp = plattformAngaben('paypal', { resource: { seller_receivable_breakdown: { gross_amount: { currency_code: 'EUR', value: '51.20' }, paypal_fee_in_receivable_currency: { currency_code: 'EUR', value: '1.20' }, receivable_amount: { currency_code: 'EUR', value: '50.00' }, exchange_rate: { value: '0.86' } } } });
  assert.deepEqual(pp, { euro_brutto_cent: 5120, gebuehr_euro_cent: 120, kurs_text: '0.86', quelle_feld: 'seller_receivable_breakdown' });
  const pp2 = plattformAngaben('paypal', { resource: { seller_receivable_breakdown: { gross_amount: { currency_code: 'USD', value: '59.50' }, paypal_fee_in_receivable_currency: { currency_code: 'EUR', value: '1.20' }, receivable_amount: { currency_code: 'EUR', value: '50.00' } } } });
  assert.deepEqual(pp2, { euro_netto_cent: 5000, gebuehr_euro_cent: 120, quelle_feld: 'seller_receivable_breakdown' }, 'netto plus Gebühr, Brutto rechnet der Kern');
  assert.equal(plattformAngaben('paypal', { resource: {} }), null);
  assert.deepEqual(plattformAngaben('mollie', { payment: { settlementAmount: { value: '51.20', currency: 'EUR' } } }), { euro_brutto_cent: 5120, quelle_feld: 'settlementAmount' });
  assert.equal(plattformAngaben('mollie', { payment: { settlementAmount: { value: '51.20', currency: 'USD' } } }), null);
  assert.deepEqual(plattformAngaben('shopify', { payload: { total_price_set: { shop_money: { amount: '36.50', currency_code: 'EUR' } } } }), { euro_brutto_cent: 3650, quelle_feld: 'total_price_set.shop_money' });
  for (const p of ['digistore24', 'copecart', 'ablefy']) assert.equal(plattformAngaben(p, { payload: {} }), null, p);
});

test('W2 Shopify (V5): presentment_money nur bei fremder Kundenwährung; Managed Markets nur über dokumentierte Kennungen', () => {
  const p = { currency: 'EUR', presentment_currency: 'USD', total_price_set: { shop_money: { amount: '36.50', currency_code: 'EUR' }, presentment_money: { amount: '40.00', currency_code: 'USD' } } };
  assert.deepEqual(shopifyPresentment(p, null), { waehrung: 'USD', betrag: 40 });
  assert.equal(shopifyPresentment({ ...p, total_price_set: { shop_money: p.total_price_set.shop_money } }, null), null, 'ohne presentment_money das heutige Verhalten (O1)');
  assert.equal(shopifyPresentment({ total_price_set: { presentment_money: { amount: '10', currency_code: 'EUR' } } }, null), null);
  assert.equal(shopifyPresentment(p, 'USD'), null, 'Shopwährung gleich Kundenwährung');
  assert.equal(istManagedMarkets({ payment_gateway_names: ['Global-e'] }), true);
  assert.equal(istManagedMarkets({ source_name: 'web', payment_gateway_names: ['shopify_payments'] }), false);
  assert.equal(istManagedMarkets({}), false);
});

// ── rein: Nachtrag (G1, G5, G6) ───────────────────────────────────────────────────────────────────────
const dokUsd = (extra = {}, fremd = {}) => ({
  typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 50, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', createdAt: '2026-10-15T10:00:00Z', quelle: 'stripe_webhook',
  name: 'Stripe: Kurs (USD)', absender: 'Stripe-Kunde', rechnungsnr: '',
  buchungstext: 'pi_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen. · Steuersatz offen: Betrag in Fremdwährung, Satz und Euro-Betrag folgen mit der Umrechnung (nicht im Beleg änderbar). · Einnahme in USD: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.',
  fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt', ...fremd }, ...extra,
});
const eintrag = (monat = '2026-10', kurs = '1.1202') => ({ kurs, monat, beleg: { gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: 'a', sha256: 's' } });
const OPT = { regeln: { fremdwaehrung: true } };

test('W3 Vorprüfung: Monat aus dem Kern-Beleg (Soll = Leistungsmonat, Ist = Zahlungsmonat), Berliner Tag, Profil fehlt/Status unbekannt = warten, endgültig und aktuell = nichts', () => {
  assert.deepEqual(nachtragVorpruefung(dokUsd(), 'a', PROFIL()).km, { monat: '2026-10', bezug: 'leistung' });
  assert.deepEqual(nachtragVorpruefung(dokUsd({ leistungsdatum: '2026-09-30', bezahlt_am: '2026-10-02' }), 'a', PROFIL()).km, { monat: '2026-09', bezug: 'leistung' }, 'G6: Soll, Leistung 30.09., Zahlung 02.10.');
  const ist = { ...PROFIL(), versteuerung_verlauf: [IST] };
  assert.deepEqual(nachtragVorpruefung(dokUsd({ leistungsdatum: '2026-09-30', bezahlt_am: '2026-10-02' }), 'a', ist).km, { monat: '2026-10', bezug: 'vereinnahmung' }, 'Ist: Monat der Zahlung');
  assert.equal(nachtragVorpruefung(dokUsd({ bezahlt_am: '2026-10-31', createdAt: '2026-10-31T23:30:00Z' }), 'a', PROFIL()).km.monat, '2026-10');
  assert.equal(nachtragVorpruefung(dokUsd(), 'a', null).aktion, 'warten', 'ohne Profil kein Kursmonat: warten');
  assert.equal(nachtragVorpruefung(dokUsd({}, { status: 'endgueltig', kurs: '1.1202', kurs_monat: '2026-10' }), 'a', PROFIL()).aktion, 'nichts');
  assert.equal(nachtragVorpruefung(dokUsd({}, { status: 'mischsatz' }), 'a', PROFIL()).aktion, 'nichts');
  assert.equal(nachtragVorpruefung(dokUsd({}, { kurs_quelle: 'ezb_periodenende_oss', status: 'oss_ezb' }), 'a', PROFIL()).aktion, 'nichts', 'OSS wird nicht durch den BMF-Nachtrag umgerechnet');
  assert.equal(nachtragVorpruefung({ ...dokUsd(), typ: 'rechnung_eingehend' }, 'a', PROFIL()).aktion, 'nichts');
  // endgültig, aber der Monat passt nicht mehr (Profil auf Ist umgestellt): neuer Kurs
  const e = nachtragVorpruefung(dokUsd({ leistungsdatum: '2026-09-30', bezahlt_am: '2026-10-02' }, { status: 'endgueltig', kurs: '1.1513', kurs_monat: '2026-09' }), 'a', ist);
  assert.equal(e.aktion, 'kurs_holen');
  assert.equal(e.km.monat, '2026-10');
});

test('W3 G1: 59,50 USD, Okt 1,1202: Euro 53,12, Netto 44,64, USt 8,48; Altfelder tragen die Zahl, Hinweise weg, ust_unklar entfällt, Kern bestätigt (Kz 81, EÜR 112/140)', () => {
  const dok = dokUsd();
  const km = nachtragVorpruefung(dok, 'a', PROFIL()).km;
  const r = nachtragBerechnen({ dok, id: 'a', profil: PROFIL(), km, kurs: eintrag(), optionen: OPT, sachkonto: () => '8400' });
  assert.equal(r.aktion, 'schreiben');
  assert.equal(r.felder.betrag, 53.12);
  assert.equal(r.felder.betrag_netto, 44.64);
  assert.equal(r.felder.mwst_satz, '19');
  assert.equal(r.felder.kategorie, 'Einnahmen 19%');
  assert.equal(r.felder.sachkonto, '8400');
  assert.deepEqual(r.entfernen, ['ust_unklar']);
  assert.equal(r.fremd.status, 'endgueltig');
  assert.equal(r.fremd.kurs, '1.1202');
  assert.equal(r.fremd.kurs_monat, '2026-10');
  assert.equal(r.fremd.kurs_bezug, 'leistung');
  assert.equal(r.fremd.euro_cent, 5312);
  assert.equal(r.fremd.kurs_beleg.version_param, '13');
  assert.ok(!/nicht in Euro umgerechnet/.test(r.felder.buchungstext) && !/Fremdwährung:/.test(r.felder.buchungstext) && !/Steuersatz offen/.test(r.felder.buchungstext));
  assert.match(r.felder.buchungstext, /^pi_1 · Umgerechnet aus 59,50 USD zum Monatskurs des Bundesfinanzministeriums für Oktober 2026 \(1 EUR = 1,1202 USD\)$/);
  const neu = { ...dok, ...r.felder }; delete neu.ust_unklar;
  const ws = wirkungen(neu, 'a');
  assert.ok(ws.every((w) => w.status === 'berechnet'), JSON.stringify(ws.map((w) => [w.kz, w.status])));
  assert.ok(ws.some((w) => w.welt === 'ust' && w.kz === 81 && w.netto_cent === 4464 && w.ust_cent === 848));
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 112 && w.netto_cent === 4464));
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 140 && w.netto_cent === 848));
  // Kursdifferenz G1: Gutschrift 51,20 EUR brutto
  const mitPl = nachtragBerechnen({ dok: dokUsd({}, { plattform: { euro_brutto_cent: 5120 } }), id: 'a', profil: PROFIL(), km, kurs: eintrag(), optionen: OPT });
  const neu2 = { ...dokUsd(), ...mitPl.felder }; delete neu2.ust_unklar;
  const w2 = wirkungen(neu2, 'a');
  assert.ok(w2.some((w) => w.welt === 'euer' && w.kz === 183 && w.rolle === 'kursdifferenz' && w.netto_cent === 192), 'G1: Kz 183 1,92');
});

test('W3 G6: Soll, Leistung 30.09., Zahlung 02.10.: Kurs September 1,1513, Euro 51,68, USt 8,25; Kz 81 im September, EÜR-Einnahme am Zahlungstag', () => {
  const dok = dokUsd({ leistungsdatum: '2026-09-30', bezahlt_am: '2026-10-02' });
  const km = nachtragVorpruefung(dok, 'a', PROFIL()).km;
  const r = nachtragBerechnen({ dok, id: 'a', profil: PROFIL(), km, kurs: eintrag('2026-09', '1.1513'), optionen: OPT });
  assert.equal(r.aktion, 'schreiben');
  assert.equal(r.felder.betrag, 51.68);
  assert.equal(r.felder.betrag_netto, 43.43);
  const neu = { ...dok, ...r.felder }; delete neu.ust_unklar;
  const ws = wirkungen(neu, 'a');
  const kz81 = ws.find((w) => w.welt === 'ust' && w.kz === 81);
  assert.equal(kz81.periode, '2026-Q3', 'September liegt im dritten Quartal (Profil ohne Monatsmelder)');
  assert.equal(kz81.ust_cent, 825);
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 112 && w.datum_wirk === '2026-10-02'));
});

test('W3 G5 Kleinunternehmer: Euro 53,12 (Satz 0, nie 59,50), Kz 111; Kursgewinn mit Plattform-Gutschrift 53,50: Kz 111 plus Vermerk Kz 119', () => {
  const dok = dokUsd({ mwst_satz: 'keine' }, { satz_bp: 0, plattform: { euro_brutto_cent: 5350 } });
  const prof = PROFIL('ku');
  const km = nachtragVorpruefung(dok, 'a', prof).km;
  const r = nachtragBerechnen({ dok, id: 'a', profil: prof, km, kurs: eintrag(), optionen: OPT });
  assert.equal(r.aktion, 'schreiben');
  assert.equal(r.felder.betrag, 53.12);
  assert.equal(r.felder.betrag_netto, 53.12);
  assert.equal(r.felder.mwst_satz, 'keine');
  assert.equal(r.felder.kategorie, 'Einnahmen steuerfrei');
  const neu = { ...dok, ...r.felder }; delete neu.ust_unklar;
  const ws = wirkungen(neu, 'a', prof);
  const k111 = ws.filter((w) => w.welt === 'euer' && w.kz === 111).map((w) => w.netto_cent).sort();
  assert.deepEqual(k111, [38, 5312]);
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 119 && w.netto_cent === 38));
});

test('W3 Weitere Kurse: GBP netto-Beispiel G8 und JPY G9 laufen über denselben Weg; Kurs fehlt = warten; ausgesetzt = nicht unterstützt; Satz offen = nichts', () => {
  const prof = PROFIL();
  const gbp = dokUsd({ betrag: 137.05 }, { waehrung: 'GBP', betrag_cent: 13705 });
  const kmG = nachtragVorpruefung(gbp, 'a', prof).km;
  const rg = nachtragBerechnen({ dok: gbp, id: 'a', profil: prof, km: kmG, kurs: eintrag('2026-10', '0.86828'), optionen: OPT });
  assert.equal(rg.fremd.euro_cent, 15784, '137,05 / 0,86828 = 157,84');
  const jpy = dokUsd({ betrag: 10000 }, { waehrung: 'JPY', betrag_cent: 1000000 });
  const rj = nachtragBerechnen({ dok: jpy, id: 'a', profil: prof, km: kmG, kurs: eintrag('2026-10', '163.45'), optionen: OPT });
  assert.equal(rj.fremd.euro_cent, 6118, 'G9: 61,18');
  assert.equal(nachtragBerechnen({ dok: gbp, id: 'a', profil: prof, km: kmG, kurs: null, optionen: OPT }).aktion, 'warten');
  assert.equal(nachtragBerechnen({ dok: gbp, id: 'a', profil: prof, km: kmG, kurs: { ausgesetzt: true }, optionen: OPT }).aktion, 'nicht_unterstuetzt');
  const offen = dokUsd();
  delete offen.fremd.satz_bp;
  assert.equal(nachtragBerechnen({ dok: offen, id: 'a', profil: prof, km: kmG, kurs: eintrag(), optionen: OPT }).aktion, 'nichts');
});

test('W3 festgeschriebener Zeitraum: nichts am Beleg schreiben, Klärliste (V7); auch der bisherige Zeitraum eines endgültigen Belegs zählt', () => {
  const dok = dokUsd();
  const km = nachtragVorpruefung(dok, 'a', PROFIL()).km;
  const r = nachtragBerechnen({ dok, id: 'a', profil: PROFIL(), km, kurs: eintrag(), optionen: OPT, fest: new Set(['ust-2026-Q4']) });
  assert.equal(r.aktion, 'klaerliste');
  assert.equal(r.grund, 'zeitraum_festgeschrieben');
  assert.ok(r.perioden.includes('ust-2026-Q4'));
  const r2 = nachtragBerechnen({ dok, id: 'a', profil: PROFIL(), km, kurs: eintrag(), optionen: OPT, fest: new Set(['euer-2026-10']) });
  assert.equal(r2.aktion, 'klaerliste', 'EÜR-Monat der Zahlung festgeschrieben');
  const r3 = nachtragBerechnen({ dok, id: 'a', profil: PROFIL(), km, kurs: eintrag(), optionen: OPT, fest: new Set(['ust-2026-Q3']) });
  assert.equal(r3.aktion, 'schreiben', 'ein anderer Zeitraum stört nicht');
});

test('W3 buchungstextNachUmrechnung: ohne Hinweise bleibt nichts, was der Sperrenerkennung auffällt; Fremdtext vorher bleibt', () => {
  const t = buchungstextNachUmrechnung('Kunde A · Fremdwährung: 1,00 USD, nicht in Euro umgerechnet, bitte prüfen.', { waehrung: 'USD', betragCent: 100, kurs: '1.1202', monat: '2026-10' });
  assert.ok(t.startsWith('Kunde A · Umgerechnet aus 1,00 USD'));
  assert.ok(!(t.includes('Fremdwährung:') && t.includes('nicht in Euro umgerechnet')));
  assert.equal(buchungstextNachUmrechnung('', { waehrung: 'JPY', betragCent: 1000000, kurs: '163.45', monat: '2026-03' }).startsWith('Umgerechnet aus 10000,00 JPY'), true);
  assert.deepEqual(kategorieFuerSatz(1900), { mwst_satz: '19', kategorie: 'Einnahmen 19%' });
  assert.equal(kategorieFuerSatz(1234), null);
});

// ── Ende zu Ende über die Webhooks ────────────────────────────────────────────────────────────────────
test('W2/W3 Stripe USD mit Kurs in der Tabelle: sofort endgültig, Altfelder in Euro, Kern rechnet Kz 81 (G1), Merker im KV, Rest wie eine Euro-Einnahme (Sachkonto)', async () => {
  bereit();
  await stripeZahlung('pi_u1', 5950, 'usd');
  await stripeZahlung('pi_e1', 11900, 'eur');
  const u = einnahmen().find((x) => x.d.plattform_ref === 'stripe:pi_u1').d;
  const e = einnahmen().find((x) => x.d.plattform_ref === 'stripe:pi_e1').d;
  assert.equal(u.betrag, 53.12);
  assert.equal(u.betrag_netto, 44.64);
  assert.equal(u.mwst_satz, '19');
  assert.equal(u.kategorie, 'Einnahmen 19%');
  assert.equal(u.sachkonto, e.sachkonto, 'wie eine Euro-Einnahme');
  assert.equal(u.ust_unklar, undefined);
  assert.equal(u.fremd.status, 'endgueltig');
  assert.equal(u.fremd.kurs, '1.1202');
  assert.equal(u.fremd.waehrung, 'USD');
  assert.equal(u.fremd.betrag_cent, 5950);
  assert.equal(u.fremd.satz_bp, 1900);
  assert.equal(e.fremd, undefined, 'Euro-Belege bekommen kein fremd');
  assert.ok(!/nicht in Euro umgerechnet/.test(u.buchungstext));
  const ws = wirkungen(u, 'x');
  assert.ok(ws.some((w) => w.welt === 'ust' && w.kz === 81 && w.netto_cent === 4464 && w.ust_cent === 848));
  assert.ok(kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`), 'Konto ist für den Tageslauf vorgemerkt');
  assert.ok(!kvMap.has(`${KURSOFFEN_PRAEFIX}nobody`));
});

test('W2/W3 Stripe USD ohne Kurs (Monat fehlt in der Tabelle): vorläufig mit fremd, Sofortsperre bleibt (ust_unklar, Fremdbetrag nur als Hinweis); mit Kern-Option zählt der Beleg nirgends', async () => {
  bereit({ tabelle: TABELLE(['2026-09']) });
  await stripeZahlung('pi_u1', 5950, 'usd');
  const u = einnahmen()[0].d;
  assert.equal(u.fremd.status, 'vorlaeufig_kurs_fehlt');
  assert.equal(u.fremd.kurs, null);
  assert.equal(u.ust_unklar, true);
  assert.equal(u.betrag, 59.5, 'Altfeld wie bisher (Stufe 1), nicht gerechnet');
  assert.match(u.buchungstext, /Fremdwährung: 59,50 USD, nicht in Euro umgerechnet/);
  const ws = wirkungen(u, 'x');
  assert.ok(!ws.some((w) => w.welt === 'ust' && w.kz === 81 && w.status === 'berechnet'));
  assert.ok(ws.every((w) => w.status !== 'berechnet' || w.welt !== 'euer'), 'keine EÜR-Zahl');
});

test('W2 Schalter aus, kern_max aus, ohne AGB-Zustimmung: kein Feld fremd, Verhalten wie heute', async () => {
  for (const o of [{ features: [] }, { kern: 'aus' }, { agb: false }]) {
    bereit(o);
    await stripeZahlung('pi_u1', 5950, 'usd');
    const u = einnahmen()[0].d;
    assert.equal(u.fremd, undefined, JSON.stringify(o));
    assert.equal(u.betrag, 59.5);
    assert.match(u.buchungstext, /Fremdwährung: 59,50 USD/);
    assert.ok(!kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`));
  }
});

test('W2 Schalter an, aber Satz offen (Integration ohne gewählten Satz): kein fremd, Satz-offen-Hinweis wie heute', async () => {
  bereit({ setting: null });
  await stripeZahlung('pi_u1', 5950, 'usd');
  const u = einnahmen()[0].d;
  assert.equal(u.fremd, undefined);
  assert.ok(u.buchungstext.includes('Steuersatz offen'));
});

test('W2/W3 Kleinunternehmer Stripe USD: Euro 53,12, Kz 111, Satz 0', async () => {
  bereit({ setting: 'keine', profil: PROFIL('ku') });
  await stripeZahlung('pi_k1', 5950, 'usd');
  const u = einnahmen()[0].d;
  assert.equal(u.betrag, 53.12);
  assert.equal(u.fremd.satz_bp, 0);
  assert.equal(u.mwst_satz, 'keine');
  assert.equal(u.kategorie, 'Einnahmen steuerfrei');
  const ws = wirkungen(u, 'x', PROFIL('ku'));
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 111 && w.netto_cent === 5312));
});

test('W2 JPY (Stripe-Rohwert 10000): Betrag 1.000.000 in 1/100, Euro 61,18 mit Testkurs 163,45 (G9)', async () => {
  bereit();
  await stripeZahlung('pi_j1', 10000, 'jpy');
  const u = einnahmen()[0].d;
  assert.equal(u.fremd.betrag_cent, 1000000);
  assert.equal(u.fremd.euro_cent, 6118);
  assert.equal(u.betrag, 61.18);
});

test('W2 Stripe mit API-Schlüssel: balance_transaction liefert die Euro-Gutschrift (Brutto 51,20, Gebühr), der Kern bucht die Kursdifferenz Kz 183 1,92 (G1); ohne Schlüssel kein Abruf', async () => {
  bereit();
  config('stripe', { stripe_signing_secret: S(SS), api_key: S('sk_live_testschluessel_1234567890') }, '19');
  const orig = globalThis.fetch;
  const abrufe = [];
  globalThis.fetch = async (u, i) => {
    if (String(u).startsWith('https://api.stripe.com/')) { abrufe.push(String(u)); return new Response(JSON.stringify({ id: 'ch_1', balance_transaction: { id: 'txn_1', currency: 'eur', amount: 5120, fee: 180, exchange_rate: 0.8603 } }), { status: 200 }); }
    return orig(u, i);
  };
  try { await stripeZahlung('pi_u1', 5950, 'usd', [2026, 10, 15], { latest_charge: 'ch_1' }); } finally { globalThis.fetch = orig; }
  assert.equal(abrufe.length, 1);
  assert.match(abrufe[0], /\/v1\/charges\/ch_1\?expand\[\]=balance_transaction$/);
  const u = einnahmen()[0].d;
  assert.deepEqual(u.fremd.plattform, { euro_brutto_cent: 5120, gebuehr_euro_cent: 180, kurs_text: '0.8603', quelle_feld: 'balance_transaction' });
  const ws = wirkungen(u, 'x');
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 183 && w.rolle === 'kursdifferenz' && w.netto_cent === 192));
  // ohne Schlüssel: kein Abruf, keine Euro-Angabe, Kern meldet den offenen Abgleich
  bereit();
  const abrufe2 = [];
  globalThis.fetch = async (url, i) => { if (String(url).startsWith('https://api.stripe.com/')) { abrufe2.push(1); return new Response('{}', { status: 200 }); } return orig(url, i); };
  try { await stripeZahlung('pi_u2', 5950, 'usd', [2026, 10, 15], { latest_charge: 'ch_2' }); } finally { globalThis.fetch = orig; }
  assert.equal(abrufe2.length, 0);
  assert.equal(einnahmen()[0].d.fremd.plattform, undefined);
});

test('W2 PayPal USD: seller_receivable_breakdown wird als Plattform-Gutschrift übernommen (nachgebaute Payload, O3); Erstattung hier noch nicht (W4)', async () => {
  bereit({ konto: null });
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  const H = { 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() };
  const bd = { gross_amount: { currency_code: 'EUR', value: '51.20' }, paypal_fee_in_receivable_currency: { currency_code: 'EUR', value: '1.20' }, receivable_amount: { currency_code: 'EUR', value: '50.00' }, exchange_rate: { value: '0.8603' } };
  await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-10-15T09:00:00Z', resource: { id: 'CAP-1', amount: { value: '59.50', currency_code: 'USD' }, seller_receivable_breakdown: bd } }), H);
  const u = einnahmen('paypal_webhook')[0].d;
  assert.equal(u.fremd.status, 'endgueltig');
  assert.equal(u.fremd.plattform.euro_brutto_cent, 5120);
  assert.equal(u.fremd.plattform.gebuehr_euro_cent, 120);
  assert.equal(u.betrag, 53.12);
});

test('W2 Mollie USD: settlementAmount in EUR wird Plattform-Gutschrift; ohne settlementAmount nur fremd', async () => {
  bereit({ konto: null });
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_m1', { id: 'tr_m1', status: 'paid', amount: { value: '59.50', currency: 'USD' }, settlementAmount: { value: '51.20', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-10-15T10:00:00+02:00', metadata: {}, _links: {} });
  api.mollie.set('tr_m2', { id: 'tr_m2', status: 'paid', amount: { value: '59.50', currency: 'USD' }, description: 'Workshop', paidAt: '2026-10-15T10:00:00+02:00', metadata: {}, _links: {} });
  for (const id of ['tr_m1', 'tr_m2']) await post('mollie', new URLSearchParams({ id }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  const l = einnahmen('mollie_webhook');
  assert.equal(l.find((x) => x.d.plattform_ref === 'mollie:tr_m1').d.fremd.plattform.euro_brutto_cent, 5120);
  assert.equal(l.find((x) => x.d.plattform_ref === 'mollie:tr_m2').d.fremd.plattform, undefined);
});

test('W2 Digistore24 und CopeCart USD: Betrag in der Währung (Verkäuferanteil brutto), keine Euro-Angabe der Plattform (nicht belegt), Nachtrag mit Kurs', async () => {
  bereit({ konto: null });
  const PASS = 'digistore_passphrase_test';
  config('digistore24', { passphrase: S(PASS) }, '19');
  const f = { event: 'on_payment', api_mode: 'live', transaction_id: 't2', order_id: 'O2', transaction_date: '2026-10-15', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'USD' };
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  await post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  const d = einnahmen('digistore24_webhook')[0].d;
  assert.equal(d.fremd.betrag_cent, 11900, '100 USD netto plus 19 % = 119 USD');
  assert.equal(d.fremd.plattform, undefined);
  assert.equal(d.fremd.status, 'endgueltig');
  assert.equal(d.betrag, 106.23, '119,00 USD / 1,1202');
  const COPE = 'copecart_shared_secret_test';
  config('copecart', { webhook_secret: S(COPE) }, '19');
  const body = JSON.stringify({ event_type: 'payment.made', transaction_id: 'c2', order_id: 'CO2', transaction_earned_amount: 100, transaction_currency: 'USD', transaction_date: '2026-10-15T10:00:00Z', product_name: 'Kurs', payment_status: 'paid' });
  await post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') });
  const c = einnahmen('copecart_webhook')[0].d;
  assert.equal(c.fremd.waehrung, 'USD');
  assert.equal(c.fremd.status, 'endgueltig');
});

test('W2 Ablefy USD und Shopify-Shop in USD: gleicher Weg', async () => {
  bereit({ konto: null });
  env.SHOPIFY_FREMD_FREIGABE = 'an';
  config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'AB2', id: 'p2', created_at: '15.10.2026 14:54', revenue: '119.00', currency: 'USD', product: { name: 'Kurs' } }), { 'Content-Type': 'application/json' });
  const a = einnahmen('ablefy_webhook')[0].d;
  assert.equal(a.fremd.waehrung, 'USD');
  assert.equal(a.fremd.status, 'endgueltig');
  config('shopify', { webhook_secret: S(SH) }, '19');
  const o = shopifySigniert('orders/paid', { id: 4712, name: '#2', total_price: '40.00', currency: 'USD', presentment_currency: 'USD', email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], ...DE }, SH);
  await post('shopify', o.body, o.headers);
  const s = einnahmen('shopify_webhook')[0].d;
  assert.equal(s.fremd.betrag_cent, 4000);
  assert.equal(s.fremd.status, 'endgueltig');
  assert.equal(s.betrag, 35.71, '40,00 USD / 1,1202');
});

const DE = { shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' }, payment_gateway_names: ['shopify_payments'] }; // Gegenlesung AR: V5 nur für Inlandskunden mit bekanntem Gateway
test('W2 Shopify V5: Shop in EUR, Kunde zahlt in USD (presentment_money): fremd mit dem USD-Betrag, shop_money als Plattform-Gutschrift, Euro-Betrag zum BMF-Kurs; ohne presentment_money wie heute', async () => {
  bereit({ konto: null, features: ['plattform', 'fremdwaehrung'] }); // Gegenlesung AT (N5): V5 nur mit Feature plattform
  env.SHOPIFY_FREMD_FREIGABE = 'an'; // Gegenlesung AR M2: Freigabe O1/O2 (sonst kein rechnender Shopify-Zweig)
  config('shopify', { webhook_secret: S(SH) }, '19');
  const mit = shopifySigniert('orders/paid', { id: 5001, name: '#5', total_price: '36.50', currency: 'EUR', presentment_currency: 'USD', total_price_set: { shop_money: { amount: '36.50', currency_code: 'EUR' }, presentment_money: { amount: '40.00', currency_code: 'USD' } }, email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], ...DE }, SH);
  await post('shopify', mit.body, mit.headers);
  const ohne = shopifySigniert('orders/paid', { id: 5002, name: '#6', total_price: '36.50', currency: 'EUR', presentment_currency: 'USD', email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], ...DE }, SH);
  await post('shopify', ohne.body, ohne.headers);
  const l = einnahmen('shopify_webhook');
  const a = l.find((x) => x.d.plattform_ref === 'shopify:5001').d;
  assert.equal(a.fremd.waehrung, 'USD');
  assert.equal(a.fremd.betrag_cent, 4000);
  assert.equal(a.fremd.plattform.euro_brutto_cent, 3650);
  assert.equal(a.fremd.status, 'endgueltig');
  assert.equal(a.betrag, 35.71);
  const b = l.find((x) => x.d.plattform_ref === 'shopify:5002').d;
  assert.equal(b.fremd, undefined, 'ohne presentment_money (O1) wie heute');
  assert.equal(b.betrag, 36.5);
  // Kursdifferenz: Gutschrift 36,50 gegen BMF 35,71 ergibt Kursgewinn 0,79 (Kz 103)
  const ws = wirkungen(a, 'x');
  assert.ok(ws.some((w) => w.welt === 'euer' && w.kz === 103 && w.netto_cent === 79));
});

test('W2 Shopify Managed Markets (Global-e): Klärung, nie gerechnet', async () => {
  bereit({ konto: null, features: ['plattform', 'fremdwaehrung'] });
  env.SHOPIFY_FREMD_FREIGABE = 'an';
  config('shopify', { webhook_secret: S(SH) }, '19');
  const m = shopifySigniert('orders/paid', { id: 5003, name: '#7', total_price: '36.50', currency: 'EUR', presentment_currency: 'USD', payment_gateway_names: ['Global-e'], total_price_set: { shop_money: { amount: '36.50', currency_code: 'EUR' }, presentment_money: { amount: '40.00', currency_code: 'USD' } }, email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' } }, SH);
  await post('shopify', m.body, m.headers);
  const a = einnahmen('shopify_webhook')[0].d;
  assert.equal(a.fremd.status, 'klaerung_managed_markets');
  assert.equal(a.ust_unklar, true);
  assert.equal(a.betrag, 36.5, 'nicht umgerechnet');
});

// ── Nachtrag über den Tageslauf ────────────────────────────────────────────────────────────────────────
function deps2() {
  return { token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-03', jetzt: '2026-11-03T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: (k) => (k === 'Einnahmen 19%' ? '8400' : null) };
}
test('W3 Tageslauf: Beleg wartet ohne Kurs, nach dem Eintrag in die Tabelle trägt der Lauf nach (Audit-Eintrag, Merker weg); ein zweiter Lauf ändert nichts', async () => {
  bereit({ tabelle: TABELLE(['2026-09']) });
  await stripeZahlung('pi_u1', 5950, 'usd');
  const id = einnahmen()[0].id;
  assert.equal(einnahmen()[0].d.fremd.status, 'vorlaeufig_kurs_fehlt');
  const r0 = await kursNachtragLauf(deps2());
  assert.equal(r0.geschrieben, 0);
  assert.ok(kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`), 'Merker bleibt, solange ein Beleg offen ist');
  setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
  const r1 = await kursNachtragLauf(deps2());
  assert.equal(r1.geschrieben, 1);
  const u = einnahmen()[0].d;
  assert.equal(u.fremd.status, 'endgueltig');
  assert.equal(u.betrag, 53.12);
  assert.equal(u.ust_unklar, undefined);
  assert.equal(u.sachkonto, '8400');
  const audit = [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/audit_v2/e`)).map(([, f]) => dekodiereFelder(f));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].aktion, 'kurs_nachtrag');
  assert.deepEqual(audit[0].details.ids, [id]);
  assert.ok(!JSON.stringify(audit[0].details).includes('53'), 'keine Beträge im Protokoll');
  assert.ok(!kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`), 'nichts mehr offen: Merker entfernt');
  const vorher = JSON.stringify(dekodiereFelder(docs.get(`users/${USER}/dokumente/${id}`)));
  await kursNachtragFuerKonto({ uid: USER, deps: deps2(), mitEndgueltig: true });
  assert.equal(JSON.stringify(dekodiereFelder(docs.get(`users/${USER}/dokumente/${id}`))), vorher);
});

test('W3 festgeschriebener Zeitraum: der Lauf lässt den Beleg unverändert und legt einen Klärlisten-Eintrag an (V7); der Merker bleibt', async () => {
  bereit({ tabelle: TABELLE(['2026-09']) });
  await stripeZahlung('pi_u1', 5950, 'usd');
  const id = einnahmen()[0].id;
  setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
  setze(`users/${USER}/festschreibung/ust-2026-Q4`, { status: 'festgeschrieben' });
  const vorher = JSON.stringify(dekodiereFelder(docs.get(`users/${USER}/dokumente/${id}`)));
  const r = await kursNachtragLauf(deps2());
  assert.equal(r.geschrieben, 0);
  assert.equal(r.klaerliste, 1);
  assert.equal(JSON.stringify(dekodiereFelder(docs.get(`users/${USER}/dokumente/${id}`))), vorher);
  const k = dekodiereFelder(docs.get(KLAERLISTE(USER, id)));
  assert.equal(k.grund, 'zeitraum_festgeschrieben');
  assert.ok(k.perioden.includes('ust-2026-Q4'));
  assert.equal(k.kurs_monat, '2026-10');
  assert.ok(kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`));
});

test('W3 Schalter fremdwaehrung aus oder ohne Zustimmung: der Lauf schreibt nichts', async () => {
  bereit({ tabelle: TABELLE(['2026-09']) });
  await stripeZahlung('pi_u1', 5950, 'usd');
  setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
  featureSetzen([], 'an', 'an');
  assert.equal((await kursNachtragFuerKonto({ uid: USER, deps: deps2() })).aus, true);
  featureSetzen(['fremdwaehrung'], 'an', 'an');
  docs.delete(`users/${USER}/agb_zustimmung/z1`);
  assert.equal((await kursNachtragFuerKonto({ uid: USER, deps: deps2() })).aus, true);
  assert.equal(einnahmen()[0].d.fremd.status, 'vorlaeufig_kurs_fehlt');
});

test('W3 Soll-/Ist-Wechsel: ein endgültiger Beleg mit abweichendem Kursmonat bekommt beim Monatsprüflauf den passenden Kurs (nicht festgeschrieben)', async () => {
  // Leistung 30.09., Zahlung 02.10., Soll: September; danach Profil auf Ist: Oktober
  bereit({ tabelle: TABELLE(['2026-09', '2026-10']) });
  const body = stripeEvt('evt_u9', { id: 'pi_u9', amount_received: 5950, currency: 'usd', created: unix(2026, 10, 2) });
  await stripe(body);
  const id = einnahmen()[0].id;
  // Soll: Leistungstag = Zahlungstag, also Oktober; Leistungsdatum nachträglich auf September gesetzt wie ein Nutzer es im Belegarchiv tut
  const pfad = `users/${USER}/dokumente/${id}`;
  const roh = dekodiereFelder(docs.get(pfad));
  assert.equal(roh.fremd.kurs_monat, '2026-10');
  docs.set(pfad, { ...docs.get(pfad), ...kodiereFelder({ leistungsdatum: '2026-09-30' }) });
  // Altfeld geändert: der Beleg ist jetzt nicht mehr konsistent (K5 würde ihn ausschließen), der Prüflauf trägt den September-Kurs nach
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps2(), mitEndgueltig: true });
  assert.equal(r.geschrieben, 1);
  const d = dekodiereFelder(docs.get(pfad));
  assert.equal(d.fremd.kurs_monat, '2026-09');
  assert.equal(d.fremd.kurs, '1.1513');
  assert.equal(d.betrag, 51.68);
});

// ── Kern-Modus 'an': gespeichertes steuer passt nach dem Nachtrag nicht mehr zu den Altfeldern ────────────
import { steuerGueltig } from '../regel/drift.js';
test('W3 Kern-Modus an: nach dem Nachtrag wird steuer neu gebildet (Drift-Wächter bestätigt, Steuerfall A_INLAND_19, Kz 81 aus steuer); ohne v2Neu wird das veraltete steuer entfernt (Altbeleg-Weg)', async () => {
  const alt = env.STEUERKERN_MODUS;
  env.STEUERKERN_MODUS = 'an';
  try {
    bereit({ tabelle: TABELLE(['2026-09']) });
    await stripeZahlung('pi_u1', 5950, 'usd');
    const id = einnahmen()[0].id;
    const pfad = `users/${USER}/dokumente/${id}`;
    let d = dekodiereFelder(docs.get(pfad));
    assert.equal(d.schema_version, 2);
    assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
    assert.equal(d.fremd.status, 'vorlaeufig_kurs_fehlt');
    const kopie = new Map(docs);
    setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
    // 1. ohne v2Neu: veraltetes steuer entfernt
    const d1 = { ...deps2() };
    await kursNachtragFuerKonto({ uid: USER, deps: d1, nurId: id });
    d = dekodiereFelder(docs.get(pfad));
    assert.equal(d.fremd.status, 'endgueltig');
    assert.equal(d.steuer, undefined);
    assert.equal(d.schema_version, undefined);
    assert.equal(wirkungen(d, id).find((w) => w.welt === 'ust' && w.kz === 81).netto_cent, 4464);
    // 2. über den Worker-Weg (v2Neu): zurücksetzen und den Cron laufen lassen
    docs.clear(); for (const [k, v] of kopie) docs.set(k, v);
    setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
    const w = (await import('../worker.js')).default;
    await w.scheduled({ cron: '0 3 * * *' }, env, {});
    d = dekodiereFelder(docs.get(pfad));
    assert.equal(d.fremd.status, 'endgueltig', 'der Cron trägt nach');
    assert.equal(d.schema_version, 2);
    // A3 (06.12.): der Kursnachtrag gibt dem Kern das Rechnungs- und Leistungsdatum mit (Zahltag wie im normalen Webhook-Weg, webhookDatumFuerKern) und setzt das Altfeld datum,
    // sonst bliebe der Beleg im Modus an UNBEKANNT / datum_fehlt und zählte nie (Sackgasse, Fund DF 2)
    assert.equal(steuerGueltig(d, id, PROFIL()).gueltig, true, 'legacy_hash passt zu den neuen Altfeldern');
    assert.equal(d.steuer.summe.brutto_cent, 5312);
    assert.equal(d.datum, '2026-10-15', 'Altfeld datum = Zahltag (Berliner Tag)');
    assert.equal(d.steuer.steuerfall, 'A_INLAND_19', 'nicht mehr UNBEKANNT');
    assert.equal(d.steuer.leistung.bis, '2026-10-15');
    const ws = K.alleWirkungen([K.belegFuerKern({ ...d, id }, PROFIL(), { regeln: { fremdwaehrung: true } }).beleg], PROFIL(), { regeln: { fremdwaehrung: true } });
    assert.equal(ws.find((w) => w.welt === 'ust' && w.kz === 81).netto_cent, 4464, 'Kz 81 aus dem gespeicherten steuer');
    assert.ok(ws.some((w) => w.welt === 'euer' && w.status === 'berechnet'), 'zählt in der EÜR');
    assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet' && w.status !== 'information'), 'keine offene Wirkung');
  } finally { if (alt === undefined) delete env.STEUERKERN_MODUS; else env.STEUERKERN_MODUS = alt; }
});

test('A3 Kern-Modus an: Kursnachtrag über den Cron mit vom Nutzer gesetztem Leistungsdatum (Vorrang vor dem Zahltag) und beim Kleinunternehmer (Satz keine): kein UNBEKANNT mehr', async () => {
  const alt = env.STEUERKERN_MODUS;
  env.STEUERKERN_MODUS = 'an';
  try {
    const w = (await import('../worker.js')).default;
    // 1. Regelbesteuert, Leistungsdatum 12.10. von Hand gesetzt, Zahlung 15.10.
    bereit({ tabelle: TABELLE(['2026-09']) });
    await stripeZahlung('pi_a3', 5950, 'usd');
    const id = einnahmen()[0].id;
    const pfad = `users/${USER}/dokumente/${id}`;
    docs.set(pfad, { ...docs.get(pfad), ...kodiereFelder({ leistungsdatum: '2026-10-12' }) });
    setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
    await w.scheduled({ cron: '0 3 * * *' }, env, {});
    let d = dekodiereFelder(docs.get(pfad));
    assert.equal(d.fremd.status, 'endgueltig');
    assert.equal(d.datum, '2026-10-12');
    assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
    assert.equal(steuerGueltig(d, id, PROFIL()).gueltig, true);
    // 2. Kleinunternehmer, Einstellung keine
    bereit({ tabelle: TABELLE(['2026-09']), profil: PROFIL('ku'), setting: 'keine' });
    await stripeZahlung('pi_a3k', 5000, 'usd');
    const idk = einnahmen()[0].id;
    setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
    await w.scheduled({ cron: '0 3 * * *' }, env, {});
    d = dekodiereFelder(docs.get(`users/${USER}/dokumente/${idk}`));
    assert.equal(d.fremd.status, 'endgueltig');
    assert.equal(d.datum, '2026-10-15');
    assert.notEqual(d.steuer.steuerfall, 'UNBEKANNT');
    assert.equal(steuerGueltig(d, idk, PROFIL('ku')).gueltig, true);
    const ws = wirkungen(d, idk, PROFIL('ku'));
    assert.ok(!ws.some((x) => x.welt === 'ust' && (x.kz === 81 || x.kz === 86)), 'keine USt beim Kleinunternehmer');
    assert.ok(ws.some((x) => x.welt === 'euer' && x.status === 'berechnet'), 'zählt in der EÜR');
  } finally { if (alt === undefined) delete env.STEUERKERN_MODUS; else env.STEUERKERN_MODUS = alt; }
});

// Welle A (06.12.2026), A3-S1: hat der Nutzer ein Leistungsdatum UND ein (anderes) datum gesetzt, überschreibt der Kursnachtrag datum nicht mehr mit dem Leistungsdatum.
// Der Kern bekommt Rechnungsdatum = datum, Leistungsdatum = leistungsdatum. Ohne datum (Normalfall Fremdwährung) bleibt alles wie in A3.
test('A3-S1 Kern-Modus an: Leistungsdatum 12.10. und datum 14.10. vom Nutzer: datum bleibt 14.10., Kern mit Rechnungsdatum 14.10. und Leistung 12.10.', async () => {
  const alt = env.STEUERKERN_MODUS;
  env.STEUERKERN_MODUS = 'an';
  try {
    const w = (await import('../worker.js')).default;
    bereit({ tabelle: TABELLE(['2026-09']) });
    await stripeZahlung('pi_s1', 5950, 'usd');
    const id = einnahmen()[0].id;
    const pfad = `users/${USER}/dokumente/${id}`;
    docs.set(pfad, { ...docs.get(pfad), ...kodiereFelder({ leistungsdatum: '2026-10-12', datum: '2026-10-14' }) });
    setze('config/ust_kurse_2026', TABELLE(['2026-09', '2026-10']));
    await w.scheduled({ cron: '0 3 * * *' }, env, {});
    const d = dekodiereFelder(docs.get(pfad));
    assert.equal(d.fremd.status, 'endgueltig');
    assert.equal(d.datum, '2026-10-14', 'datum des Nutzers bleibt');
    assert.equal(d.leistungsdatum, '2026-10-12');
    assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
    assert.equal(d.steuer.rechnungsdatum, '2026-10-14');
    assert.equal(d.steuer.leistung.bis, '2026-10-12');
    assert.equal(steuerGueltig(d, id, PROFIL()).gueltig, true);
  } finally { if (alt === undefined) delete env.STEUERKERN_MODUS; else env.STEUERKERN_MODUS = alt; }
});
