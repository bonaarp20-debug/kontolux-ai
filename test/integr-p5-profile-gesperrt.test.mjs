// Phase 1, Paket 5: Sperrtest. Die fünf neuen Berichtsprofile der App (SumUp, Mollie, Shopify, Digistore24, CopeCart, alle "ungeprueft") sind im Worker NICHT
// eingeschaltet. Dieser Test hält fest: Formprüfung, Plattformtabelle und Positivliste des Workers kennen sie nicht (Vertrag v5 nennt nur stripe und paypal).
// Wer eine Plattform einschaltet, muss diesen Test bewusst ändern (zusammen mit Vertrag v6, Positivliste, Plan, Prüfstufen-Anzeige). Alle Werte erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zeile, anfrage } from './integr-s3-b9-helfer.mjs';
import { anfrageFormPruefen, zeilenFormPruefen, PLATTFORMEN } from '../regel/plattformbericht-form.js';
import { POSITIVLISTE } from '../regel/plattformbericht-positivliste-daten.js';
import { ANBIETER_LAND } from '../regel/plattformbericht-plan.js';
import { PROFIL_VERSIONEN } from '../regel/plattformbericht-aktionen.js';

const NEU = { sumup: 'sumup_transaktionen', mollie: 'mollie_abrechnung', shopify: 'shopify_zahlungen', digistore24: 'digistore24_bericht', copecart: 'copecart_bericht' };

test('P5: Plattformtabelle, Positivliste, Anbieterland und Profilversionen des Workers kennen nur Stripe und PayPal', () => {
  assert.deepEqual(Object.keys(PLATTFORMEN).sort(), ['paypal', 'stripe']);
  assert.deepEqual(Object.keys(POSITIVLISTE.profile).sort(), ['paypal_aktivitaet', 'stripe_payout_itemized']);
  assert.deepEqual(Object.keys(ANBIETER_LAND).sort(), ['paypal_aktivitaet', 'stripe_payout_itemized']);
  assert.deepEqual(Object.keys(PROFIL_VERSIONEN).sort(), ['paypal_aktivitaet', 'stripe_payout_itemized']);
  for (const [p, id] of Object.entries(NEU)) {
    assert.equal(Object.hasOwn(PLATTFORMEN, p), false, p);
    assert.equal(Object.hasOwn(POSITIVLISTE.profile, id), false, id);
  }
});

test('P5: eine Anfrage vorschau und buchen mit einer der fünf neuen Plattformen oder Profile wird mit FORM abgelehnt (nichts gelesen, nichts geschrieben)', () => {
  for (const aktion of ['vorschau', 'buchen']) for (const [p, id] of Object.entries(NEU)) {
    const basis = anfrage(aktion, [zeile({ ref: 'TEST_p5_0001', brutto: 1000 })]);
    const r = anfrageFormPruefen({ ...basis, plattform: p, profil_id: id });
    assert.equal(r.ok, false, `${aktion}/${p}`);
    assert.equal(r.fehler.code, 'FORM'); assert.equal(r.fehler.feld, 'plattform');
    // auch mit passender Plattform von Stripe, aber fremdem Profil
    const r2 = anfrageFormPruefen({ ...basis, profil_id: id });
    assert.equal(r2.ok, false, `${aktion}/stripe+${id}`); assert.equal(r2.fehler.feld, 'profil_id');
  }
});

test('P5: Zeilen mit profil_id eines neuen Profils und Zusatzschlüssel ihrer Positivliste sind für die Formprüfung unbekannt (kein stilles Annehmen)', () => {
  const z = zeile({ ref: 'TEST_p5_0002', brutto: 1000 });
  for (const id of Object.values(NEU)) {
    const r = zeilenFormPruefen([{ ...z, profil_id: id, zusatz: { 'payment method': 'ideal' } }], { profil_id: id, zusatz_version: 1 });
    assert.equal(r.ok, false, id); assert.equal(r.fehler.code, 'SCHLUESSEL_UNBEKANNT', id);
  }
  const s = zeilenFormPruefen([{ ...z, zusatz: { 'card brand': 'visa' } }], { profil_id: 'stripe_payout_itemized', zusatz_version: 1 });
  assert.equal(s.ok, false); assert.equal(s.fehler.code, 'SCHLUESSEL_UNBEKANNT');
});
