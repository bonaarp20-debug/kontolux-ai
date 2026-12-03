// Schlussfixrunde Phase 1, CE H1 (App-Repo docs/integrationen-analyse/CE-gegenlesung-phase1-gesamt.md): Stripe refund.failed. Die Gegenbuchung der gescheiterten Erstattung spiegelt
// deren Steuerwirkung: ohne Korrekturbeleg (Schalter erstattung_korrektur aus) war die Erstattung ohne Umsatzsteuer gebucht, also trägt auch die Gegenbuchung keinen Satz (vorher
// 19 % aus der Integration: die Umsatzsteuer des Verkaufs stand zweimal in der Voranmeldung). Mit Korrekturbeleg (Minderung) bleibt der Satz der Integration. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, S, stripeSigniert, featureSetzen, docs, USER } from './integr-s1-helfer.mjs';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';

const SS = 'whsec_integrationstest_123456';
const ev = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, created: 1790100000, data: { object: obj } });
const st = (b) => post('stripe', b, stripeSigniert(b, SS));
async function ablauf(features) {
  zuruecksetzen(); featureSetzen(features, 'an', 'an'); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder({ status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' }));
  await st(ev('evt_p', { id: 'pi_1', amount_received: 3000, currency: 'eur', created: 1790000000 }, 'payment_intent.succeeded'));
  await st(ev('evt_r', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'pending', payment_intent: 'pi_1', created: 1790050000 }, 'refund.created'));
  const r = await st(ev('evt_f', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'failed', payment_intent: 'pi_1' }, 'refund.failed'));
  assert.equal(r.status, 200, r.text);
  const alle = belege('stripe_webhook').map((b) => dekodiereFelder(b.fields || b));
  const gegen = alle.filter((d) => d.typ === 'rechnung_ausgehend' && /Gegenbuchung/.test(d.name || ''));
  assert.equal(gegen.length, 1);
  return { gegen: gegen[0], erst: alle.find((d) => d.typ === 'rechnung_eingehend') };
}

test('H1: ohne erstattung_korrektur (Erstattung ohne Steuerwirkung): Gegenbuchung ohne Satz und Kategorie, mit Begründung im Buchungstext', async () => {
  const { gegen, erst } = await ablauf([]);
  assert.equal(erst.mwst_satz, 'keine');
  assert.equal(gegen.mwst_satz, 'keine');
  assert.equal(gegen.kategorie, undefined);
  assert.match(gegen.buchungstext, /ohne Umsatzsteuer gebucht/);
  assert.equal(gegen.betrag, 30);
});

test('H1: mit erstattung_korrektur (Erstattung als Korrekturbeleg mit Minderung): Gegenbuchung mit dem Satz der Integration', async () => {
  const { gegen, erst } = await ablauf(['erstattung_korrektur']);
  assert.equal(erst.erstattung_status, 'zugeordnet');
  assert.equal(gegen.mwst_satz, '19');
  assert.equal(gegen.kategorie, 'Einnahmen 19%');
  assert.doesNotMatch(gegen.buchungstext, /ohne Umsatzsteuer gebucht/);
});
