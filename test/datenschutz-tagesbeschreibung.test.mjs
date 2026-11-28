// Datenschutz H-1 (Gegenlesung AH): Tagesbeschreibung aus Plattform-Belegen ohne Käufer-E-Mail/-Name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plattformTagesBeschreibung } from '../worker.js';

const PLATTFORMEN = { stripe: 'Stripe', paypal: 'PayPal', mollie: 'Mollie', shopify: 'Shopify', digistore24: 'Digistore24', copecart: 'CopeCart', ablefy: 'Ablefy', sumup: 'SumUp' };

test('Einnahme: Plattformname statt absender (alle 8 Plattformen)', () => {
  for (const [p, n] of Object.entries(PLATTFORMEN)) {
    const t = plattformTagesBeschreibung({ quelle: `${p}_webhook`, absender: 'kaeufer@example.com' }, 'einnahme', 'Beleg von kaeufer@example.com');
    assert.equal(t, `${n}-Zahlung`, p);
    assert.ok(!t.includes('@') && !t.includes('kaeufer'));
  }
});

test('Einnahme: Shopify-Kundenname und unbekannte/Notfall-Quelle bleiben neutral', () => {
  assert.equal(plattformTagesBeschreibung({ quelle: 'shopify_webhook', absender: 'Erika Musterfrau' }, 'einnahme', 'x'), 'Shopify-Zahlung');
  assert.equal(plattformTagesBeschreibung({ quelle: 'webhook', absender: 'a@b.de' }, 'einnahme', 'x'), 'Plattform-Zahlung');
  assert.equal(plattformTagesBeschreibung({ absender: 'a@b.de' }, 'einnahme', 'x'), 'Plattform-Zahlung');
});

test('Ausgabe: Belegname, außer ein neutraler Text ist vorgegeben (Mollie-Händlertext)', () => {
  assert.equal(plattformTagesBeschreibung({ quelle: 'stripe_webhook', absender: 'k@example.com' }, 'ausgabe', 'Stripe-Rückerstattung'), 'Stripe-Rückerstattung');
  assert.equal(plattformTagesBeschreibung({ quelle: 'mollie_webhook', tagesbeschreibung: 'Mollie-Rückerstattung' }, 'ausgabe', 'Mollie-Rückerstattung: Rechnung von Max Mustermann September 2026'), 'Mollie-Rückerstattung');
});
