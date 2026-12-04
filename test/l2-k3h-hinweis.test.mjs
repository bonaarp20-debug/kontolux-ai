// PHASE2-L2 Punkt 5 (K3-H, Schalter k3_hinweis): Gutschein-Hinweis aus Shopify line_items[].gift_card bzw. Mollie lines[].type 'gift_card' in plattform_steuer (signiert mit den
// Plattformdaten), nur mit opts.k3Hinweis; ohne: byte-gleich. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plattformSteuerAusEvent, plattformAuswerten } from '../regel/plattform.js';
import { FEATURES_PHASE2 } from '../regel/gemeinsam.js';

const SHOP = { taxes_included: true, total_price: '73.80', total_tax: '3.80', tax_lines: [{ rate: 0.19, price: '3.80', title: 'MwSt' }],
  line_items: [{ price: '23.80', quantity: 1, tax_lines: [{ rate: 0.19, price: '3.80' }] }, { price: '50.00', quantity: 1, gift_card: true, tax_lines: [] }] };
const MOLLIE = { lines: [{ type: 'physical', totalAmount: { value: '23.80' }, vatAmount: { value: '3.80' }, vatRate: '19.00' }, { type: 'gift_card', totalAmount: { value: '50.00' }, vatAmount: { value: '0.00' }, vatRate: '0.00' }] };

test('L2-5 Schalter k3_hinweis; ohne opts byte-gleich; mit opts Hinweis Shopify/Mollie', () => {
  assert.ok(FEATURES_PHASE2.includes('k3_hinweis'));
  for (const [pl, p, q] of [['shopify', SHOP, 'shopify_gift_card'], ['mollie', MOLLIE, 'mollie_gift_card']]) {
    const ohne = plattformSteuerAusEvent(pl, p, {}, {});
    const mit = plattformSteuerAusEvent(pl, p, {}, { k3Hinweis: true });
    assert.equal(ohne.gutschein_hinweis, undefined, pl);
    assert.deepEqual(mit.gutschein_hinweis, { quelle: q, brutto_cent: 5000 }, pl);
    const { gutschein_hinweis: _g, ...rest } = mit; void _g;
    assert.deepEqual(rest, ohne, pl + ': sonst gleich');
  }
});
test('L2-5 plattformAuswerten trägt den Hinweis in plattform_daten (nur mit k3Hinweis), ohne Gutschein kein Feld', () => {
  const r = plattformAuswerten('shopify', SHOP, { k3Hinweis: true });
  assert.deepEqual(r.daten.plattform_steuer.gutschein_hinweis, { quelle: 'shopify_gift_card', brutto_cent: 5000 });
  const o = plattformAuswerten('shopify', SHOP, {});
  assert.equal(o.daten.plattform_steuer.gutschein_hinweis, undefined);
  const ohneGs = plattformSteuerAusEvent('shopify', { ...SHOP, line_items: [SHOP.line_items[0]], total_price: '23.80' }, {}, { k3Hinweis: true });
  assert.equal(ohneGs.gutschein_hinweis, undefined);
});
