// PayPal PAYMENT.CAPTURE.REVERSED (Bericht DC P-M1): PayPal kehrt eine Capture um (Rückbuchung/Streitfall). Vorher mit 200 ignoriert, die Einnahme blieb zu hoch.
// Jetzt wie PAYMENT.CAPTURE.REFUNDED: Geldabfluss mit Bezug auf die Capture (Link 'up' der Refund-Ressource), Art 'rueckbuchung', Dedup über event.id
// und zusätzlich über die Refund-ID (kein Doppelbuchen, falls REFUNDED und REVERSED dieselbe Ressource melden). Unklare Fälle: Hinweis "zu prüfen" im Buchungstext.
// In-Memory-Firestore wie integr-s1-*.test.mjs. Kein Netz, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { zuruecksetzen, config, post, belege, w, S, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';

const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const cfg = () => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
const capture = (id = 'E1', cap = 'CAP1', wert = '119.00') => post('paypal', JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-03-10T09:00:00Z', resource: { id: cap, amount: { value: wert, currency_code: 'EUR' } } }), H());
const refundRes = (rid, cap, wert, extra = {}) => ({ id: rid, ...(wert === null ? {} : { amount: { value: wert, currency_code: 'EUR' } }), status: 'COMPLETED', ...(cap ? { links: [{ rel: 'up', href: `https://api.paypal.com/v2/payments/captures/${cap}` }] } : {}), ...extra });
const ereignis = (typ, id, res) => post('paypal', JSON.stringify({ id, event_type: typ, create_time: '2026-05-12T09:00:00Z', resource: res }), H());
const ausgaben = () => belege('paypal_webhook').filter((f) => w(f, 'typ') === 'rechnung_eingehend');
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = () => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.quelle?.stringValue === 'paypal_webhook').map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));

test('REVERSED nach COMPLETED bucht einen Geldabfluss (Rückbuchung) über den Betrag der Umkehrung', async () => {
  zuruecksetzen(); cfg();
  await capture();
  const r = await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('REV1', 'CAP1', '119.00'));
  assert.equal(r.status, 200, r.text);
  assert.ok(JSON.parse(r.text).docId, 'Beleg geschrieben');
  const a = ausgaben();
  assert.equal(a.length, 1);
  assert.equal(w(a[0], 'betrag'), 119);
  assert.equal(w(a[0], 'bezahlt_am'), '2026-05-12');
  assert.match(w(a[0], 'name'), /^PayPal-Rückbuchung/);
  assert.match(w(a[0], 'buchungstext'), /^PayPal-Rückbuchung/);
  assert.doesNotMatch(w(a[0], 'buchungstext'), /zu prüfen/);
});

test('REVERSED: dieselbe Zustellung zweimal bucht nur einmal (Dedup über event.id)', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('REV1', 'CAP1', '50.00'));
  const r = await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('REV1', 'CAP1', '50.00'));
  assert.equal(r.status, 200);
  assert.equal(ausgaben().length, 1);
});

test('REVERSED und REFUNDED zur selben Refund-ID buchen nur einmal (beide Reihenfolgen)', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('R1', 'CAP1', '119.00'));
  const r = await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '119.00'));
  assert.equal(r.status, 200);
  assert.equal(ausgaben().length, 1);

  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '119.00'));
  const r2 = await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('R1', 'CAP1', '119.00'));
  assert.equal(r2.status, 200);
  assert.equal(ausgaben().length, 1);
  assert.match(w(ausgaben()[0], 'name'), /Rückerstattung/, 'die zuerst gebuchte Erstattung bleibt');
});

test('Gleichzeitige Zustellung REFUNDED und REVERSED zur selben Refund-ID bucht nur einmal (atomar über die Beleg-ID)', async () => {
  zuruecksetzen(); cfg();
  await capture();
  const [a, b] = await Promise.all([
    ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '119.00')),
    ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('R1', 'CAP1', '119.00')),
  ]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal(ausgaben().length, 1);
});

test('Abbruch vor dem Merker je Refund-ID: das zweite Ereignis bucht trotzdem nicht doppelt', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '119.00'));
  for (const p of [...docs.keys()].filter((k) => k.includes('/webhook_processed/') && k.includes('paypal_rueck_'))) docs.delete(p); // Merker nie geschrieben
  const r = await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('R1', 'CAP1', '119.00'));
  assert.equal(r.status, 200);
  assert.equal(ausgaben().length, 1);
});

test('Zustellungswiederholung einer alten Erstattung (Beleg-ID aus event.id, Merker event.id gesetzt) bucht nicht neu', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '19.00'));
  for (const p of [...docs.keys()].filter((k) => k.includes('paypal_rueck_'))) docs.delete(p); // Zustand vor dem Fix: nur event.id-Merker
  await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '19.00'));
  assert.equal(ausgaben().length, 1);
});

test('Erstattung und Rückbuchung mit verschiedenen Refund-IDs buchen beide', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REFUNDED', 'E3', refundRes('R1', 'CAP1', '19.00'));
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E4', refundRes('R2', 'CAP1', '100.00'));
  assert.deepEqual(ausgaben().map((f) => w(f, 'betrag')).sort((x, y) => x - y), [19, 100]);
});

test('REVERSED ohne Capture-Bezug: gebucht mit sichtbarem Hinweis "zu prüfen" und Weg', async () => {
  zuruecksetzen(); cfg();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E5', refundRes('R5', null, '20.00'));
  const a = ausgaben();
  assert.equal(a.length, 1);
  assert.equal(w(a[0], 'betrag'), 20);
  assert.match(w(a[0], 'buchungstext'), /zu prüfen/);
  assert.match(w(a[0], 'buchungstext'), /PayPal/);

});

test('REVERSED-Betrag: negatives Vorzeichen zählt als Betrag, ohne amount gilt seller_payable_breakdown.gross_amount, ohne beides kein stiller Erfolg', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E6', refundRes('R6', 'CAP1', '-30.00'));
  assert.equal(w(ausgaben()[0], 'betrag'), 30);

  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E7', refundRes('R7', 'CAP1', null, { seller_payable_breakdown: { gross_amount: { currency_code: 'EUR', value: '40.00' } } }));
  assert.equal(w(ausgaben()[0], 'betrag'), 40);

  zuruecksetzen(); cfg();
  await capture();
  const r = await ereignis('PAYMENT.CAPTURE.REVERSED', 'E8', refundRes('R8', 'CAP1', null));
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).ignored, 'rueckbuchung_ohne_betrag_zu_pruefen');
  assert.equal(ausgaben().length, 0);
});

test('REVERSED mit Status ungleich COMPLETED: Hinweis "zu prüfen"', async () => {
  zuruecksetzen(); cfg();
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E9', refundRes('R9', 'CAP1', '119.00', { status: 'PENDING' }));
  assert.match(w(ausgaben()[0], 'buchungstext'), /zu prüfen/);
});

test('Mit Schalter erstattung_korrektur: Korrekturbeleg Art rueckbuchung mit Bezug auf die Capture', async () => {
  zuruecksetzen(); cfg();
  featureSetzen(['erstattung_korrektur'], 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  setze(`users/${USER}/steuerprofil/aktuell`, { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' });
  await capture();
  await ereignis('PAYMENT.CAPTURE.REVERSED', 'E2', refundRes('REV1', 'CAP1', '119.00'));
  const orig = alleDok().find((x) => x.d.typ === 'rechnung_ausgehend');
  const r = alleDok().find((x) => x.d.typ === 'rechnung_eingehend');
  assert.equal(r.d.korrektur_art, 'rueckbuchung');
  assert.equal(r.d.erstattung_status, 'zugeordnet');
  assert.equal(r.d.ursprung_id, orig.id);
  assert.equal(r.d.plattform_ref, 'paypal:REV1');
});

test('Andere PayPal-Ereignisse bleiben unverändert ignoriert (z. B. CUSTOMER.DISPUTE.CREATED, PAYMENT.SALE.REVERSED)', async () => {
  zuruecksetzen(); cfg();
  for (const [i, typ] of ['CUSTOMER.DISPUTE.CREATED', 'PAYMENT.SALE.REVERSED', 'PAYMENT.CAPTURE.DENIED'].entries()) {
    const r = await ereignis(typ, `X${i}`, refundRes(`RX${i}`, 'CAP1', '5.00'));
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.text).ignored, typ);
  }
  assert.equal(belege('paypal_webhook').length, 0);
});
