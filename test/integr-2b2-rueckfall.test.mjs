// Stufe 2b-II (Worker), Rückfalltest: Mit den neuen Schaltern aus (fremdwaehrung und ust_kurse fehlen) ist jede Ausgabe des Worker-Schreibwegs byte-gleich zum Stand bee6c57.
// Golden: test/integr-2b2-rueckfall-golden.json, erzeugt am Stand bee6c57 (vor dem Umbau, auch gegen einen frischen Checkout von bee6c57 bestätigt; die Kern-Version ist maskiert).
// Szenarien: test/integr-2b2-szenarien.mjs (acht Plattformen, EUR und Fremdwährung, Erstattungen, Kleinunternehmer, vier Schalterkombinationen von
// fremdwaehrung_sperre und erstattung_korrektur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alleSzenarien, SZENARIEN } from './integr-2b2-szenarien.mjs';
import { mitFesterUhr } from './integr-2b2-feste-uhr.mjs';
import { paypalRueckAlteIds, stripeRueckAlteIds } from './paypal-rueck-golden.mjs';

const golden = JSON.parse(readFileSync(new URL('./integr-2b2-rueckfall-golden.json', import.meta.url), 'utf8'));

// Phase-1-Nachtrag H-b (04.12.2026): Stripe-Erstattungen tragen seitdem ohne Schalter das Feld stripe_erstattung_ref (Kennung re_…, ohne Steuerwirkung; Anker der App für gescheiterte
// Paare). Das Golden bleibt der Stand bee6c57; verglichen wird ohne dieses eine Feld, und das Feld darf nur an Stripe-Belegen mit einer Kennung re_… stehen.
function ohneStripeRef(szenario) {
  const k = JSON.parse(JSON.stringify(szenario));
  for (const doc of Object.values((k && k.dokumente) || {})) {
    if (doc && Object.hasOwn(doc, 'stripe_erstattung_ref')) {
      assert.equal(doc.quelle, 'stripe_webhook');
      assert.match(doc.stripe_erstattung_ref, /^re_[A-Za-z0-9]+$/);
      delete doc.stripe_erstattung_ref;
    }
  }
  return k;
}
test('Rückfall: alle Szenarien mit den neuen Schaltern aus sind byte-gleich zum Golden (Stand bee6c57)', async () => {
  const ist = await mitFesterUhr(alleSzenarien); // feste Uhr: legacy_hash im Golden enthält den Berliner Tag von createdAt
  let mitFeld = 0;
  for (const s of SZENARIEN) {
    mitFeld += Object.values(ist[s.name].dokumente || {}).filter((d) => d && d.stripe_erstattung_ref).length;
    assert.equal(JSON.stringify(ohneStripeRef(stripeRueckAlteIds(paypalRueckAlteIds(ist[s.name], [['E3', 'RF-1']]), [['evt_re1', 're_e1'], ['evt_ru1', 're_u1']]))), JSON.stringify(golden[s.name]), `Szenario ${s.name}`); // Beleg-ID der PayPal-Erstattung (05.12.)
  }
  assert.ok(mitFeld > 0, 'die Szenarien enthalten Stripe-Erstattungen mit dem neuen Feld');
});

test('Rückfall: das Golden enthält die erwarteten 20 Dokumente je Szenario und keine neuen Felder (fremd, klaerliste)', () => {
  for (const s of SZENARIEN) {
    const d = golden[s.name].dokumente;
    assert.equal(Object.keys(d).length, 20, s.name);
    for (const doc of Object.values(d)) assert.equal(doc.fremd, undefined);
  }
});
