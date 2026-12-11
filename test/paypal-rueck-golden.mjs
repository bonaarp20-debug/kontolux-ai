// PayPal-Rückbuchung (05.12.2026, Gegenlesung): Erstattungen/Rückbuchungen von PayPal bilden die Beleg-ID seitdem aus der Refund-ID (paypal_rueck_<id>) statt aus
// event.id (atomarer Schutz gegen Doppelbuchung REFUNDED/REVERSED). Die Golden-Dateien bleiben Stand bee6c57; für den Vergleich wird nur die neue ID auf die alte
// zurückgeführt (Inhalt unverändert), danach wie im Schnappschuss nach ID sortiert.
import crypto from 'node:crypto';
import { USER } from './integr-s1-helfer.mjs';

const id = (schluessel) => `beleg_webhook_${crypto.createHash('sha256').update(`${USER}|${schluessel}`).digest('hex').slice(0, 32)}`;
// paare: [[event.id, Refund-ID]]
export function paypalRueckAlteIds(sz, paare) {
  let t = JSON.stringify(sz);
  for (const [evt, rid] of paare) t = t.split(id(`paypal_rueck_${rid}`)).join(id(evt));
  const k = JSON.parse(t);
  if (k && k.dokumente) k.dokumente = Object.fromEntries(Object.entries(k.dokumente).sort(([a], [b]) => (a < b ? -1 : 1)));
  return k;
}

// Stripe-Erstattung (11.12.2026, Gegenlesung B3): refund.created bildet die Beleg-ID seitdem aus der Refund-ID (stripe_refund_<id>) statt aus event.id, wie der Weg über
// refund.updated (atomarer Schutz gegen Doppelbuchung bei umgekehrter oder gleichzeitiger Reihenfolge). Golden unverändert; nur die neue ID wird auf die alte zurückgeführt.
// paare: [[event.id, Refund-ID]]
export function stripeRueckAlteIds(sz, paare) {
  let t = JSON.stringify(sz);
  for (const [evt, rid] of paare) t = t.split(id(`stripe_refund_${rid}`)).join(id(evt));
  const k = JSON.parse(t);
  if (k && k.dokumente) k.dokumente = Object.fromEntries(Object.entries(k.dokumente).sort(([a], [b]) => (a < b ? -1 : 1)));
  return k;
}
