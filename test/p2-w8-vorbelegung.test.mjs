// Phase 2, Paket W8 (P4 Worker), Teil ohne Kern (BO 2.9, BP 3.6): Vorbelegung der Aufteilung einer Shopify-Erstattung je Satz aus refund_line_items (plus Versand-Erstattung).
// Nur ein Vorschlag für den Dialog (A6, K5 mit Bestätigung), nie gebucht. Die Vorbelegung gilt NUR, wenn ihre Summe auf den Cent dem erstatteten Betrag entspricht; sonst null (nie raten).
// Die Buchung je Satz (korrekturVorschlag, letzte Erstattung schließt auf den Cent) wartet auf Z2 (Gerüst test/geruest-p2-w.mjs). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shopifyErstattungVorbelegung } from '../regel/erstattung-anteilig.js';

const rli = (rate, subtotal, tax) => ({ quantity: 1, subtotal, total_tax: tax, line_item: { tax_lines: [{ rate, price: tax }] } });
const refund = (extra = {}) => ({ id: 1, order_id: 9, refund_line_items: [rli(0.19, '20.00', '3.80'), rli(0.07, '10.00', '0.70')], transactions: [{ kind: 'refund', status: 'success', amount: '34.50', currency: 'EUR' }], order_adjustments: [], ...extra });

test('W8 Vorbelegung: Summe passt (19 % 23,80 und 7 % 10,70 = 34,50): Vorschlag je Satz, Quelle shopify', () => {
  assert.deepEqual(shopifyErstattungVorbelegung(refund()), { quelle: 'shopify', verteilung: 'positionen', positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], summe_cent: 3450 });
});

test('W8 Vorbelegung: erstatteter Versand (order_adjustments shipping_refund) zählt mit seinem Satz dazu', () => {
  const r = refund({ transactions: [{ kind: 'refund', status: 'success', amount: '39.26', currency: 'EUR' }], order_adjustments: [{ kind: 'shipping_refund', amount: '-4.00', tax_amount: '-0.76' }] });
  // Versand ohne Satzangabe: Satz aus tax_amount/amount (0,76 / 4,00 = 19 %)
  assert.deepEqual(shopifyErstattungVorbelegung(r).positionen, [{ satz_bp: 1900, brutto_cent: 2856 }, { satz_bp: 700, brutto_cent: 1070 }]);
});

test('W8 Mutationswächter: weicht die Summe ab (Teilbetrag, Rundung, fehlende Zeile), gibt es KEINE Vorbelegung', () => {
  for (const amount of ['34.49', '34.51', '20.00', '0.00']) assert.equal(shopifyErstattungVorbelegung(refund({ transactions: [{ kind: 'refund', status: 'success', amount, currency: 'EUR' }] })), null, amount);
  assert.equal(shopifyErstattungVorbelegung(refund({ refund_line_items: [rli(0.19, '20.00', '3.80')] })), null);
});

test('W8: keine Vorbelegung bei Fremdwährung, fehlgeschlagener Transaktion, unbekanntem Satz, leeren Zeilen, kaputter Form', () => {
  assert.equal(shopifyErstattungVorbelegung(refund({ transactions: [{ kind: 'refund', status: 'success', amount: '34.50', currency: 'USD' }] })), null);
  assert.equal(shopifyErstattungVorbelegung(refund({ transactions: [{ kind: 'refund', status: 'failure', amount: '34.50', currency: 'EUR' }] })), null);
  assert.equal(shopifyErstattungVorbelegung(refund({ refund_line_items: [rli(0.16, '20.00', '3.20'), rli(0.07, '10.00', '0.70')], transactions: [{ kind: 'refund', status: 'success', amount: '33.90', currency: 'EUR' }] })), null);
  assert.equal(shopifyErstattungVorbelegung(refund({ refund_line_items: [] })), null);
  for (const x of [null, 'x', {}, { refund_line_items: 'x' }]) assert.equal(shopifyErstattungVorbelegung(x), null);
});

test('W8: nur ein Satz in der Erstattung ist keine Aufteilung (null; der bisherige Weg mit einem Satz gilt)', () => {
  assert.equal(shopifyErstattungVorbelegung(refund({ refund_line_items: [rli(0.19, '20.00', '3.80')], transactions: [{ kind: 'refund', status: 'success', amount: '23.80', currency: 'EUR' }] })), null);
});
