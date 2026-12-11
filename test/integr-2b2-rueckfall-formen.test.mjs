// Korrektur nach Gegenlesung AR (N2): Rückfalltest über die weiteren Payload-Formen (siehe integr-2b2-szenarien-formen.mjs). Golden aus einem frischen Checkout von bee6c57.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alleFormenSzenarien } from './integr-2b2-szenarien-formen.mjs';
import { SZENARIEN } from './integr-2b2-szenarien.mjs';
import { mitFesterUhr } from './integr-2b2-feste-uhr.mjs';
import { paypalRueckAlteIds, stripeRueckAlteIds } from './paypal-rueck-golden.mjs';

const golden = JSON.parse(readFileSync(new URL('./integr-2b2-rueckfall-formen-golden.json', import.meta.url), 'utf8'));
// Phase-1-Nachtrag H-b (04.12.2026): Feld stripe_erstattung_ref (Kennung re_…, ohne Steuerwirkung) an Stripe-Erstattungen ohne Schalter; verglichen wird ohne dieses eine Feld (Golden bleibt bee6c57).
const ohneStripeRef = (sz) => { const k = JSON.parse(JSON.stringify(sz)); for (const d of Object.values(k.dokumente || {})) if (d && Object.hasOwn(d, 'stripe_erstattung_ref')) { assert.equal(d.quelle, 'stripe_webhook'); assert.match(d.stripe_erstattung_ref, /^re_[A-Za-z0-9]+$/); delete d.stripe_erstattung_ref; } return k; };

test('Rückfall (Formen): presentment_money, latest_charge/balance_transaction, PayPal-Aufschlüsselungen, Mollie settlementAmount, 50 + 50, Rückbuchung: mit den neuen Schaltern aus byte-gleich zu bee6c57', async () => {
  const ist = await mitFesterUhr(alleFormenSzenarien); // feste Uhr: legacy_hash im Golden enthält den Berliner Tag von createdAt
  // Ausnahme (gewollt, Bauplan 8.2 Abschnitt 3): Ist erstattung_korrektur an, wird die zweite Teilerstattung 50 + 50 (re_f2) zum Korrekturbeleg (K9 Restbetragsregel) statt kern_summe.
  const ohneK9 = (d, s) => { const o = { ...d.dokumente }; if (s.features.includes('erstattung_korrektur')) for (const [id, x] of Object.entries(o)) if (x.plattform_ref === 'stripe:re_f2') delete o[id]; return { ...d, dokumente: o }; };
  for (const s of SZENARIEN) assert.equal(JSON.stringify(ohneK9(ohneStripeRef(stripeRueckAlteIds(paypalRueckAlteIds(ist[s.name], [['F3', 'RF-F1']]), [['evt_fr1', 're_f1'], ['evt_fr2', 're_f2'], ['evt_fr3', 're_f3']])), s)), JSON.stringify(ohneK9(golden[s.name], s)), `Szenario ${s.name}`);
  const mitK = ist.erstattung.dokumente;
  const k9 = Object.values(mitK).find((x) => x.plattform_ref === 'stripe:re_f2');
  assert.ok(k9 && k9.korrektur_art === 'erstattung' && k9.steuer, 'zweite Teilerstattung ist ein Korrekturbeleg');
});

test('Rückfall (Formen): das Golden trägt die Formen wirklich (Shopify-Bestellungen mit presentment, Erstattungen, kein Feld fremd)', () => {
  for (const s of SZENARIEN) {
    const docs = Object.values(golden[s.name].dokumente);
    assert.ok(docs.length >= 14, `${s.name}: ${docs.length} Dokumente`);
    assert.ok(docs.filter((d) => d.quelle === 'shopify_webhook').length >= 5, 'Shopify');
    for (const d of docs) assert.equal(d.fremd, undefined);
  }
});
