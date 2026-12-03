// Nachlesung CJ S-2 (App-Repo docs/integrationen-analyse/CJ-nachlesung-schlussrunde.md): gescheiterte Stripe-Erstattung. Ohne erstattung_korrektur war die Erstattung ohne Steuerwirkung
// gebucht; Erstattung und Gegenbuchung heben sich auf. Der Text der Gegenbuchung darf nicht in Richtung „Abzug in ELSTER“ lenken: Er sagt, dass sich beide aufheben, und dass ein schon
// gemachter Abzug zurückzunehmen ist (sonst meldet der Nutzer zu wenig Umsatzsteuer). Die App erkennt das Paar an der Kennung der Erstattung (re_…) in beiden Buchungstexten
// (regel/plattform-erstattung.js, stripeGescheiterteErstattungen); diese Form sichert der Test hier ab. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, S, stripeSigniert, featureSetzen, docs, USER } from './integr-s1-helfer.mjs';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';

const SS = 'whsec_integrationstest_123456';
const ev = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, created: 1790100000, data: { object: obj } });
const st = (b) => post('stripe', b, stripeSigniert(b, SS));

test('CJ S-2: Gegenbuchung ohne Satz sagt „heben sich auf“ und „Abzug zurücknehmen“; Kennung re_… in beiden Buchungstexten (Anker der App)', async () => {
  zuruecksetzen(); featureSetzen([], 'an', 'an'); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  await st(ev('evt_p', { id: 'pi_1', amount_received: 3000, currency: 'eur', created: 1790000000 }, 'payment_intent.succeeded'));
  await st(ev('evt_r', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'pending', payment_intent: 'pi_1', created: 1790050000 }, 'refund.created'));
  const r = await st(ev('evt_f', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'failed', payment_intent: 'pi_1' }, 'refund.failed'));
  assert.equal(r.status, 200, r.text);
  const alle = belege('stripe_webhook').map((b) => dekodiereFelder(b.fields || b));
  const gegen = alle.find((d) => d.typ === 'rechnung_ausgehend' && /Gegenbuchung/.test(d.name || ''));
  const erst = alle.find((d) => d.typ === 'rechnung_eingehend');
  assert.equal(gegen.name, 'Stripe: Erstattung gescheitert (Gegenbuchung)');
  assert.match(gegen.buchungstext, /^Gegenbuchung: Die Erstattung re_1 /);
  assert.match(erst.buchungstext, /^re_1( |$)/);
  assert.match(gegen.buchungstext, /heben sich auf/);
  assert.match(gegen.buchungstext, /schon selbst in ELSTER .*abgezogen, nimm diesen Abzug zurück/);
  assert.doesNotMatch(gegen.buchungstext, /darum steht auch hier kein Steuersatz \(sonst zählte/);
});
