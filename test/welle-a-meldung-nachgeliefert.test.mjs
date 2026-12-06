// Welle A (06.12.2026), A6a-Nachtrag S2: Hat eine Plattform zuerst eine Meldung ohne Buchung ausgelöst (PayPal-Rückbuchung ohne Betrag, Digistore24 ohne Anteil) und kommt dieselbe Transaktion
// später mit Betrag/Anteil, bucht der Worker NICHT automatisch (der Nutzer kann schon von Hand gebucht haben: Doppelbuchung). Stattdessen: neue Meldung „betrag_nachgeliefert“ mit dem nun
// bekannten Betrag; eine noch offene alte Meldung wird geschlossen. Wiederholung und Reihenfolge: idempotent. Ohne vorherige Meldung bucht alles wie bisher.
// In-Memory-Firestore wie rep-a4-a6a.test.mjs, alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dekodiereFelder } from '../regel/firestore.js';
import { MELDUNG_SAMMLUNG, meldungBauen } from '../regel/plattform-meldung.js';
import { zuruecksetzen, config, post, belege, w, S, docs, USER, settings, api } from './integr-s1-helfer.mjs';

const PASS = 'digistore_passphrase_test';
const zahlung = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-09-21', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR', ...extra });
function sende(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cfg = () => config('digistore24', { passphrase: S(PASS), gutschrift_mit_ust: S('ja') }, '19');
const meldungen = () => [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/${MELDUNG_SAMMLUNG}/`)).map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
const nach = (art) => meldungen().filter((m) => m.d.art === art);
const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const cfgPP = () => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
const reversed = (id, betrag) => post('paypal', JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: '2026-05-12T09:00:00Z', resource: { id: 'R8', status: 'COMPLETED', ...(betrag ? { amount: { value: betrag, currency_code: 'EUR' } } : {}), links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } }), H());
const refunded = (id, betrag, refundId = 'R8') => post('paypal', JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.REFUNDED', create_time: '2026-05-14T09:00:00Z', resource: { id: refundId, status: 'COMPLETED', amount: { value: betrag, currency_code: 'EUR' }, links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } }), H());
const erstattungen = () => belege('paypal_webhook').filter((f) => w(f, 'typ') === 'rechnung_eingehend');

test('S2 meldungBauen betrag_nachgeliefert: eigene Art, Betrag ist der Plattformbetrag, Verweis auf die alte Meldung', () => {
  const m = meldungBauen({ art: 'betrag_nachgeliefert', plattform: 'digistore24', ref: 't1', bezugRef: 'O1', tag: '2026-09-22', betragCent: 6069, waehrung: 'EUR', vorherId: 'm_' + 'a'.repeat(32), vorherStatus: 'erledigt', jetzt: '2026-09-22T10:00:00.000Z' });
  assert.deepEqual(m, { version: 2, art: 'betrag_nachgeliefert', plattform: 'digistore24', ref: 't1', bezug_ref: 'O1', richtung: 'einnahme', weg: 'einnahme_von_hand', tag: '2026-09-22', betrag_cent: 6069, waehrung: 'EUR', affiliate_angabe: false, status: 'offen', erstellt_am: '2026-09-22T10:00:00.000Z', vorher_id: 'm_' + 'a'.repeat(32), vorher_status: 'erledigt' });
  // die bisherigen Arten bleiben byte-gleich (Version 1, keine neuen Felder)
  assert.deepEqual(Object.keys(meldungBauen({ art: 'anteil_fehlt', plattform: 'digistore24', ref: 't1' })).includes('vorher_id'), false);
  assert.equal(meldungBauen({ art: 'anteil_fehlt', plattform: 'digistore24', ref: 't1' }).version, 1);
});

test('S2 Digistore24: Meldung offen, danach dieselbe Transaktion mit Anteil → kein Beleg, neue Meldung mit Betrag, alte geschlossen; Wiederholung ändert nichts', async () => {
  zuruecksetzen(); cfg();
  await sende(zahlung({ amount_vendor: undefined }));
  assert.equal(nach('anteil_fehlt')[0].d.status, 'offen');
  const r = await sende(zahlung());
  assert.deepEqual([r.status, r.text], [200, 'OK']);
  assert.equal(belege('digistore24_webhook').length, 0, 'nie automatisch neben einer möglichen Handbuchung');
  const alt = nach('anteil_fehlt')[0]; const neu = nach('betrag_nachgeliefert');
  assert.equal(alt.d.status, 'erledigt');
  assert.equal(neu.length, 1);
  assert.deepEqual([neu[0].d.ref, neu[0].d.bezug_ref, neu[0].d.richtung, neu[0].d.weg, neu[0].d.betrag_cent, neu[0].d.waehrung, neu[0].d.status, neu[0].d.vorher_id, neu[0].d.vorher_status],
    ['t1', 'O1', 'einnahme', 'einnahme_von_hand', 6069, 'EUR', 'offen', alt.id, 'offen']);
  await sende(zahlung()); await sende(zahlung());
  assert.equal(belege('digistore24_webhook').length, 0);
  assert.equal(meldungen().length, 2);
  // App: die neue Meldung kommt mit den Zusatzfeldern, die alten Felder bleiben
  const g = await settings({ action: 'get', plattform: 'digistore24' });
  assert.equal(g.body.meldungen.length, 1);
  assert.deepEqual([g.body.meldungen[0].art, g.body.meldungen[0].betrag_cent, g.body.meldungen[0].vorher_id, g.body.meldungen[0].vorher_status], ['betrag_nachgeliefert', 6069, alt.id, 'offen']);
  // Erledigt bleibt erledigt bei Wiederholung
  await settings({ action: 'meldung_erledigt', id: neu[0].id });
  await sende(zahlung());
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.meldungen.length, 0);
  assert.equal(belege('digistore24_webhook').length, 0);
});

test('S2 Digistore24: Meldung vom Nutzer schon erledigt (von Hand gebucht), danach mit Anteil → kein zweiter Beleg, neue Meldung (vorher_status erledigt)', async () => {
  zuruecksetzen(); cfg();
  await sende(zahlung({ amount_vendor: undefined }));
  const alt = nach('anteil_fehlt')[0];
  await settings({ action: 'meldung_erledigt', id: alt.id });
  await sende(zahlung());
  assert.equal(belege('digistore24_webhook').length, 0);
  const neu = nach('betrag_nachgeliefert');
  assert.deepEqual([neu.length, neu[0].d.vorher_status, nach('anteil_fehlt')[0].d.status], [1, 'erledigt', 'erledigt']);
});

test('S2 Digistore24: Erstattung ohne Anteil, danach mit Anteil → Meldung (Erstattung), kein Beleg; Zahlung ohne frühere Meldung bucht wie bisher', async () => {
  zuruecksetzen(); cfg();
  await sende(zahlung());
  await sende(zahlung({ event: 'on_refund', amount_vendor: undefined }));
  await sende(zahlung({ event: 'on_refund', amount_vendor: '-51.00' }));
  const l = belege('digistore24_webhook');
  assert.equal(l.length, 1, 'nur die Zahlung');
  assert.equal(w(l[0], 'betrag'), 60.69);
  const neu = nach('betrag_nachgeliefert');
  assert.deepEqual([neu.length, neu[0].d.richtung, neu[0].d.weg, neu[0].d.betrag_cent], [1, 'erstattung', 'erstattung_von_hand', 6069]);
  // andere Transaktion ohne Meldung: normal
  await sende(zahlung({ transaction_id: 't9' }));
  assert.equal(belege('digistore24_webhook').length, 2);
});

test('S2 Reihenfolge: erst mit Anteil gebucht, danach dieselbe Transaktion ohne Anteil → nichts Neues (schon verarbeitet), keine Meldung', async () => {
  zuruecksetzen(); cfg();
  await sende(zahlung());
  await sende(zahlung({ amount_vendor: undefined }));
  assert.equal(belege('digistore24_webhook').length, 1);
  assert.equal(meldungen().length, 0);
});

test('S2 PayPal: Rückbuchung ohne Betrag (Meldung), danach REFUNDED/REVERSED mit Betrag für dieselbe Refund-ID → keine Erstattung gebucht, Meldung mit Betrag; andere Refund-ID bucht normal', async () => {
  zuruecksetzen(); cfgPP();
  await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-03-10T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' } } }), H());
  await reversed('E8');
  const r = await refunded('E9', '119.00');
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).ignored, 'betrag_nachgeliefert_zu_pruefen');
  await reversed('E10', '119.00');
  assert.equal(erstattungen().length, 0);
  const neu = nach('betrag_nachgeliefert');
  assert.deepEqual([neu.length, neu[0].d.ref, neu[0].d.bezug_ref, neu[0].d.richtung, neu[0].d.betrag_cent, neu[0].d.waehrung, neu[0].d.vorher_status], [1, 'R8', 'CAP1', 'erstattung', 11900, 'EUR', 'offen']);
  assert.equal(nach('rueckbuchung_ohne_betrag')[0].d.status, 'erledigt');
  await refunded('E11', '20.00', 'R9');
  assert.equal(erstattungen().length, 1, 'andere Refund-ID: normale Erstattung');
});

test('S2 Lesefehler der Meldung: nicht buchen, Fehler (Plattform wiederholt), kein Beleg', async () => {
  zuruecksetzen(); cfg();
  api.fsFehler = (url, method) => (method === 'GET' && url.includes(`/${MELDUNG_SAMMLUNG}/`) ? new Response('{}', { status: 500 }) : null);
  const r = await sende(zahlung());
  api.fsFehler = null;
  assert.equal(r.status, 500);
  assert.equal(belege('digistore24_webhook').length, 0);
  const r2 = await sende(zahlung());
  assert.equal(r2.status, 200);
  assert.equal(belege('digistore24_webhook').length, 1, 'danach normal');
});

// Gegenlesung Welle A (06.12.2026): nie still verloren. Kann die Meldung ohne Buchung nicht geschrieben werden (Firestore-Fehler), antwortet der Webhook mit 500, die Plattform
// wiederholt; danach steht die Meldung da. Vorher: 200 „OK“ und nur ein Protokolleintrag (Vorgang für den Nutzer unsichtbar).
const meldungSchreibfehler = () => { api.fsFehler = (url, method) => (method === 'PATCH' && url.includes(`/${MELDUNG_SAMMLUNG}/`) ? new Response('{}', { status: 500 }) : null); };
test('Gegenlesung: Meldung nicht schreibbar → 500 (Digistore24, CopeCart, PayPal), Wiederholung schreibt sie, nie ein Beleg', async () => {
  zuruecksetzen(); cfg();
  meldungSchreibfehler();
  const r = await sende(zahlung({ amount_vendor: undefined }));
  api.fsFehler = null;
  assert.equal(r.status, 500);
  assert.equal(meldungen().length, 0);
  assert.equal((await sende(zahlung({ amount_vendor: undefined }))).status, 200);
  assert.equal(nach('anteil_fehlt').length, 1); assert.equal(belege('digistore24_webhook').length, 0);

  zuruecksetzen();
  const SECRET = 'copecart_shared_secret_test';
  config('copecart', { webhook_secret: S(SECRET) }, '19');
  const sendeCope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', SECRET).update(body).digest('base64') }); };
  const ev = { event_type: 'payment.made', transaction_id: 'c1', order_id: 'OC1', transaction_amount: '119.00', transaction_date: '2026-09-22', payment_status: 'paid', product_name: 'Kurs' };
  meldungSchreibfehler();
  const rc = await sendeCope(ev);
  api.fsFehler = null;
  assert.equal(rc.status, 500);
  assert.equal((await sendeCope(ev)).status, 200);
  assert.equal(nach('anteil_fehlt').length, 1); assert.equal(belege('copecart_webhook').length, 0);

  zuruecksetzen(); cfgPP();
  meldungSchreibfehler();
  const rp = await reversed('E8');
  api.fsFehler = null;
  assert.equal(rp.status, 500);
  assert.equal((await reversed('E8')).status, 200);
  assert.equal(nach('rueckbuchung_ohne_betrag').length, 1); assert.equal(erstattungen().length, 0);
});
