// Integrationen Stufe 2a, Restfehler aus 00-GESAMTBERICHT 2.2 E: CopeCart-Datum (a), Stripe-Erstattung gescheitert (b), Stripe-Zahlungstag (d),
// Shopify gemischte Sätze (f), Digistore24-Sortierung (h), Tagesbewegung auf den Zahlungstag (i).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, belege, w, S, docs, stripeSigniert, shopifySigniert, USER } from './integr-s1-helfer.mjs';
import { copecartZahlungsdatum, stripeZahlungszeitpunkt, stripeErstattungGescheitertId, shopifyEinheitlicherSatz, tagesBewegungDatum } from '../worker.js';

const tagBerlin = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const SS = 'whsec_integrationstest_123456';
const stripeEvt = (id, obj, typ = 'payment_intent.succeeded', created) => JSON.stringify({ id, type: typ, livemode: true, ...(created ? { created } : {}), data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const COPE = 'copecart_shared_secret_test';
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };
const PASS = 'digistore_passphrase_test';

// ── (a) CopeCart: Datum ohne Zeitzone ───────────────────────────────────────────────────────────────────────
test('(a) CopeCart: reine Funktion: ohne Zone gilt der genannte Kalendertag (Berlin), mit Zone der exakte Zeitpunkt, Ziffern sind Unix-Sekunden', () => {
  const tag = (x) => tagBerlin(copecartZahlungsdatum(x));
  assert.equal(tag('2026-06-25 23:30:00'), '2026-06-25', 'Sommerzeit, Tagesrand: nicht der 26.');
  assert.equal(tag('2026-12-31T23:30:00'), '2026-12-31', 'Jahresgrenze Winter');
  assert.equal(tag('2026-03-29 00:30:00'), '2026-03-29', 'Tag der Zeitumstellung');
  assert.equal(tag('2026-10-25 02:30'), '2026-10-25');
  assert.equal(tag('2026-09-21'), '2026-09-21');
  assert.equal(tag('2026-09-22T20:40:07+02:00'), '2026-09-22', 'mit Zone: exakter Zeitpunkt');
  assert.equal(tag('2026-12-31T23:30:00Z'), '2027-01-01', 'UTC-Angabe mit Zone: in Berlin schon der 1.1.');
  assert.equal(tag('2026-06-25T22:30:00Z'), '2026-06-26');
  assert.equal(tag('1790000000'), tagBerlin(new Date(1790000000 * 1000)));
  const jetzt = new Date('2026-11-28T10:00:00Z');
  assert.equal(copecartZahlungsdatum('kein datum', jetzt), jetzt);
  assert.equal(copecartZahlungsdatum(undefined, jetzt), jetzt);
});

test('(a) CopeCart über den Webhook: "2026-06-25 23:30:00" bucht am 25.06., "2026-12-31T23:30:00" am 31.12., "…Z" am 01.01.', async () => {
  zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, '19');
  const basis = { event_type: 'payment.made', order_id: 'o', transaction_type: 'sale', transaction_amount: 119.0, transaction_earned_amount: 85.0, payment_status: 'paid', product_name: 'Kurs' };
  for (const [i, d] of ['2026-06-25 23:30:00', '2026-12-31T23:30:00', '2026-12-31T23:30:00Z'].entries()) {
    const r = await cope({ ...basis, transaction_id: 'd' + i, transaction_date: d });
    assert.equal(r.text, 'OK');
  }
  const tage = belege('copecart_webhook').map((b) => w(b, 'bezahlt_am')).sort();
  assert.deepEqual(tage, ['2026-06-25', '2026-12-31', '2027-01-01']);
});

// ── (b) Stripe: Erstattung gescheitert ──────────────────────────────────────────────────────────────────────
const refund = (extra = {}) => ({ id: 're_1', amount: 3000, currency: 'eur', status: 'pending', payment_intent: 'pi_1', created: 1790000000, ...extra });

test('(b) reine Funktion: nur refund.failed / refund.updated mit Status failed oder canceled gelten als gescheitert', () => {
  const ev = (type, o) => ({ type, data: { object: o } });
  assert.equal(stripeErstattungGescheitertId(ev('refund.failed', refund({ status: 'failed' }))), 're_1');
  assert.equal(stripeErstattungGescheitertId(ev('refund.failed', { id: 're_2', amount: 5 })), 're_2');
  assert.equal(stripeErstattungGescheitertId(ev('refund.updated', refund({ status: 'canceled' }))), 're_1');
  assert.equal(stripeErstattungGescheitertId(ev('refund.updated', refund({ status: 'succeeded' }))), null);
  assert.equal(stripeErstattungGescheitertId(ev('refund.updated', refund({ status: 'pending' }))), null);
  assert.equal(stripeErstattungGescheitertId(ev('refund.created', refund({ status: 'failed' }))), null);
  assert.equal(stripeErstattungGescheitertId(ev('refund.failed', refund({ id: 'x y', status: 'failed' }))), null, 'ungültige ID');
});

test('(b) pending gebuchte Erstattung scheitert: genau eine Gegenbuchung (Einnahme, gleicher Betrag, Hinweis), idempotent bei refund.updated und Wiederholung', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  let r = await stripe(stripeEvt('evt_rc', refund(), 'refund.created'));
  assert.equal(r.status, 200, r.text);
  const abfluss = belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend');
  assert.equal(abfluss.length, 1); assert.equal(w(abfluss[0], 'betrag'), 30);
  assert.ok(docs.has(`users/${USER}/webhook_processed/stripe_refund_pending_re_1`), 'Marker für die gebuchte pending-Erstattung');
  r = await stripe(stripeEvt('evt_rf', refund({ status: 'failed', failure_reason: 'lost_or_stolen_card' }), 'refund.failed', 1790100000));
  assert.equal(r.status, 200, r.text);
  const gegen = belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend');
  assert.equal(gegen.length, 1, 'eine Gegenbuchung');
  assert.equal(w(gegen[0], 'betrag'), 30);
  assert.match(w(gegen[0], 'name'), /Erstattung gescheitert \(Gegenbuchung\)/);
  assert.match(w(gegen[0], 'buchungstext'), /Gegenbuchung: Die Erstattung re_1 zu pi_1 ist bei Stripe gescheitert, Grund laut Stripe: lost_or_stolen_card/);
  assert.equal(w(gegen[0], 'kategorie'), 'Einnahmen 19%');
  assert.equal(w(gegen[0], 'bezahlt_am'), tagBerlin(new Date(1790100000 * 1000)));
  // dasselbe Ereignis nochmal, und refund.updated mit failed: kein zweiter Beleg
  r = await stripe(stripeEvt('evt_rf', refund({ status: 'failed' }), 'refund.failed', 1790100000));
  assert.equal(JSON.parse(r.text).dedup, true);
  r = await stripe(stripeEvt('evt_ru', refund({ status: 'failed' }), 'refund.updated', 1790100100));
  assert.equal(r.status, 200);
  assert.equal(belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 1, 'nach refund.updated immer noch eine');
});

test('(b) ohne gebuchte Erstattung (nie gebucht) entsteht keine Gegenbuchung; refund.updated mit succeeded bucht nichts', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  let r = await stripe(stripeEvt('evt_x1', refund({ id: 're_9', status: 'failed' }), 'refund.failed'));
  assert.equal(r.status, 200); assert.equal(JSON.parse(r.text).ignored, 'erstattung_nicht_gebucht');
  assert.equal(belege('stripe_webhook').length, 0);
  r = await stripe(stripeEvt('evt_x3', refund({ id: 're_8', status: 'succeeded' }), 'refund.updated'));
  assert.equal(r.status, 200);
  assert.equal(belege('stripe_webhook').length, 0, 'refund.updated bucht keine Erstattung');
});

test('U-M4: Eine als succeeded gebuchte Erstattung, die später scheitert (refund.failed, refund.updated), wird genau einmal gegengebucht', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await stripe(stripeEvt('evt_rc2', refund({ id: 're_8', status: 'succeeded' }), 'refund.created'));
  assert.ok(docs.has(`users/${USER}/webhook_processed/stripe_refund_pending_re_8`), 'Marker für jede gebuchte Erstattung');
  await stripe(stripeEvt('evt_x2', refund({ id: 're_8', status: 'failed' }), 'refund.failed'));
  await stripe(stripeEvt('evt_x4', refund({ id: 're_8', status: 'failed' }), 'refund.updated'));
  const gegen = belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend');
  assert.equal(gegen.length, 1);
  assert.equal(w(gegen[0], 'betrag'), 30);
  assert.equal(belege('stripe_webhook').length, 2, 'Erstattung und eine Gegenbuchung');
});

test('(b) Kleinunternehmer-Konto: Gegenbuchung ohne Satz-Kategorie (Satz keine gewählt)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  await stripe(stripeEvt('evt_k1', refund(), 'refund.created'));
  await stripe(stripeEvt('evt_k2', refund({ status: 'failed' }), 'refund.failed'));
  const gegen = belege('stripe_webhook').find((b) => w(b, 'typ') === 'rechnung_ausgehend');
  assert.equal(w(gegen, 'mwst_satz'), 'keine');
  assert.equal(w(gegen, 'betrag'), 30);
});

// ── (d) Stripe: Zahlungstag statt Anlage des PaymentIntent ──────────────────────────────────────────────────
test('(d) Stripe: reine Funktion: Reihenfolge Ereigniszeit, Anlage (Charge-Zeitpunkte zählen nicht: bei SEPA ist die Charge schon Tage vor dem Erfolg angelegt)', () => {
  assert.equal(stripeZahlungszeitpunkt({ created: 300 }, { created: 100, latest_charge: { created: 500 } }), 300);
  assert.equal(stripeZahlungszeitpunkt({ created: 300 }, { created: 100, latest_charge: 'ch_1', charges: { data: [{ created: 400 }] } }), 300, 'U-M5: event.created vor charges.data[0].created');
  assert.equal(stripeZahlungszeitpunkt({}, { created: 100, charges: { data: [{ created: 400 }] } }), 100);
  assert.equal(stripeZahlungszeitpunkt({}, {}), 0);
});

test('(d) Stripe über den Webhook: verzögerte Zahlung (PaymentIntent vor 6 Tagen angelegt, vor 3 Tagen bezahlt) bucht am Zahlungstag; ohne Ereigniszeit wie bisher die Anlage', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const jetztS = Math.floor(Date.now() / 1000);
  const angelegt = jetztS - 6 * 86400, bezahlt = jetztS - 3 * 86400;
  await stripe(stripeEvt('evt_d1', { id: 'pi_d1', amount_received: 1000, currency: 'eur', created: angelegt, description: 'Kurs' }, 'payment_intent.succeeded', bezahlt));
  await stripe(stripeEvt('evt_d2', { id: 'pi_d2', amount_received: 1000, currency: 'eur', created: angelegt }));
  const liste = belege('stripe_webhook');
  const mit = liste.find((b) => w(b, 'buchungstext') === 'pi_d1'), ohne = liste.find((b) => w(b, 'buchungstext') === 'pi_d2');
  assert.equal(w(mit, 'bezahlt_am'), tagBerlin(new Date(bezahlt * 1000)));
  assert.equal(w(ohne, 'bezahlt_am'), tagBerlin(new Date(angelegt * 1000)));
});

// ── (f) Shopify: gemischte Sätze ────────────────────────────────────────────────────────────────────────────
const SHOP = 'shopify_geheimnis_test';
const shopify = (obj, id) => { const sh = shopifySigniert('orders/paid', obj, SHOP, id); return post('shopify', sh.body, sh.headers); };
const bestellung = (extra = {}) => ({ id: 77001, name: '#2001', currency: 'EUR', email: 'k@example.com', processed_at: '2026-09-26T10:15:00+02:00', ...extra });

test('(f) Shopify: reine Funktion: einheitlicher Satz erkannt, Mischung (Positionen oder Versand) nicht, Nullzeilen zählen nicht', () => {
  assert.equal(shopifyEinheitlicherSatz({ tax_lines: [{ price: '19.00', rate: 0.19 }] }), true);
  assert.equal(shopifyEinheitlicherSatz({}), true, 'ohne tax_lines: wie bisher');
  assert.equal(shopifyEinheitlicherSatz({ tax_lines: [{ price: '19.00', rate: 0.19 }, { price: '3.50', rate: 0.07 }] }), false);
  assert.equal(shopifyEinheitlicherSatz({ line_items: [{ tax_lines: [{ price: '19.00', rate: 0.19 }] }], shipping_lines: [{ tax_lines: [{ price: '0.70', rate: 0.07 }] }] }), false);
  assert.equal(shopifyEinheitlicherSatz({ tax_lines: [{ price: '19.00', rate: 0.19 }, { price: '0.00', rate: 0.07 }] }), true);
});

test('(f) Shopify über den Webhook: gemischte Sätze lassen das Plattform-Netto weg (Netto aus Brutto und Satz), einheitlicher Satz behält es', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SHOP) }, '19');
  await shopify(bestellung({ id: 1, total_price: '172.50', total_tax: '22.50', tax_lines: [{ price: '19.00', rate: 0.19 }, { price: '3.50', rate: 0.07 }] }), 'w1');
  await shopify(bestellung({ id: 2, total_price: '119.00', total_tax: '19.00', tax_lines: [{ price: '19.00', rate: 0.19 }] }), 'w2');
  await shopify(bestellung({ id: 3, total_price: '107.00', total_tax: '7.00', tax_lines: [{ price: '7.00', rate: 0.07 }] }), 'w3');
  const liste = belege('shopify_webhook');
  const netto = (betrag) => w(liste.find((b) => w(b, 'betrag') === betrag), 'betrag_netto');
  // Mischsatz A: Mischbestellung bekommt keinen Satz mehr ('gemischt', offen); kein Netto aus total_tax (150,00) und keines aus einem gewählten Satz (144,96): das Netto fällt auf den Brutto-Betrag
  assert.equal(netto(172.5), 172.5, 'gemischt: weder die 150,00 der Plattform noch 144,96 aus dem gewählten Satz');
  assert.equal(w(liste.find((b) => w(b, 'betrag') === 172.5), 'mwst_satz'), 'gemischt');
  assert.equal(netto(119), 100, 'einheitlich 19 %: Plattform-Netto bleibt');
  assert.equal(netto(107), 89.92, 'einheitlich 7 % bei gewähltem Satz 19 %: passt nicht zum Satz, weggelassen');
});

test('U-N9: Stammt der Satz nicht aus der Integration (Satz offen, kein Satz gewählt), bleibt das gelieferte Plattform-Netto erhalten; bei gewähltem Satz und abweichendem Netto weiter weggelassen', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S(SHOP) }, 'offen');
  await shopify(bestellung({ id: 21, total_price: '119.00', total_tax: '19.00', tax_lines: [{ price: '19.00', rate: 0.19 }] }), 'w21');
  const b = belege('shopify_webhook').find((x) => w(x, 'betrag') === 119);
  assert.equal(w(b, 'mwst_satz'), 'keine');
  assert.equal(w(b, 'betrag_netto'), 100, 'Plattform-Netto bleibt, Satz offen');
});

// ── (h) Digistore24: Sortierung ohne Beachtung der Groß-/Kleinschreibung ────────────────────────────────────
function digi(felder, sortierung, passphrase = PASS) {
  const keys = Object.keys(felder).filter((k) => felder[k] !== '' && felder[k] !== '0');
  keys.sort(sortierung === 'ohne' ? (a, b) => { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : (a < b ? -1 : a > b ? 1 : 0); } : undefined);
  const sig = crypto.createHash('sha512').update(keys.map((k) => `${k}=${felder[k]}${passphrase}`).join('')).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...felder, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const dz = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 'h1', order_id: 'H1', transaction_date: '2026-09-21', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR', license_data_KEY1: 'abc', license_data_abc: 'x', Zusatz: 'y', ...extra });

test('(h) Digistore24: Signatur mit Sortierung ohne Groß-/Kleinschreibung (Doku) wird akzeptiert, die bisherige Code-Einheiten-Sortierung weiterhin; falsche Passphrase nie', async () => {
  zuruecksetzen(); config('digistore24', { passphrase: S(PASS) }, '19');
  let r = await digi(dz({ transaction_id: 'h1' }), 'ohne'); assert.equal(r.status, 200, r.text);
  r = await digi(dz({ transaction_id: 'h2' }), 'code'); assert.equal(r.status, 200, r.text);
  r = await digi(dz({ transaction_id: 'h3' }), 'ohne', 'falsche_passphrase'); assert.equal(r.status, 400);
  r = await digi(dz({ transaction_id: 'h4' }), 'code', 'falsche_passphrase'); assert.equal(r.status, 400);
  assert.equal(belege('digistore24_webhook').length, 2);
  // Sortierungen unterscheiden sich bei diesem Feldsatz wirklich
  const kleinSortiert = Object.keys(dz()).sort(); const ohne = Object.keys(dz()).sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1);
  assert.notDeepEqual(kleinSortiert, ohne);
});

test('(h) Digistore24: Feldnamen alle klein: weiter gültig (beide Sortierungen gleich)', async () => {
  zuruecksetzen(); config('digistore24', { passphrase: S(PASS) }, '19');
  const f = dz({ transaction_id: 'k1' }); delete f.license_data_KEY1; delete f.Zusatz;
  const r = await digi(f, 'code'); assert.equal(r.status, 200, r.text);
});

// ── (i) Tagesbewegung auf den Zahlungstag ───────────────────────────────────────────────────────────────────
test('(i) tagesBewegungDatum: gültiger Tag bis heute wird genommen; Zukunft, unlesbar oder unmöglich fällt auf heute', () => {
  const heute = '2026-11-28';
  assert.equal(tagesBewegungDatum('2026-11-25', heute), '2026-11-25');
  assert.equal(tagesBewegungDatum('2026-11-28', heute), '2026-11-28');
  assert.equal(tagesBewegungDatum('2026-11-29', heute), heute);
  assert.equal(tagesBewegungDatum('2027-01-05', heute), heute);
  assert.equal(tagesBewegungDatum('2026-02-30', heute), heute);
  assert.equal(tagesBewegungDatum('gestern', heute), heute);
  assert.equal(tagesBewegungDatum(undefined, heute), heute);
  assert.equal(tagesBewegungDatum(null, heute), heute);
});

test('(i) Plattformbeleg bucht die Tagesbewegung auf den Zahlungstag (bezahlt_am), nicht auf den Verarbeitungstag; gebuchter_tag stimmt damit überein', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const bezahlt = Math.floor(Date.now() / 1000) - 3 * 86400;
  const tag = tagBerlin(new Date(bezahlt * 1000));
  await stripe(stripeEvt('evt_i1', { id: 'pi_i1', amount_received: 2500, currency: 'eur', created: bezahlt - 86400 }, 'payment_intent.succeeded', bezahlt));
  const t = docs.get(`users/${USER}/tagesdaten/${tag}`);
  assert.ok(t, 'Tagesdokument am Zahlungstag');
  assert.equal(Number(t.einnahmen.doubleValue ?? t.einnahmen.integerValue), 25);
  assert.equal(docs.has(`users/${USER}/tagesdaten/${tagBerlin()}`), false, 'nicht auf den Verarbeitungstag');
  assert.equal(w(belege('stripe_webhook')[0], 'gebuchter_tag'), tag);
});
