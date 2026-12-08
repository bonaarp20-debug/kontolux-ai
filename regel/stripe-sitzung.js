// regel/stripe-sitzung.js: F3 Stripe (Endspurt Saetze C, 08.12.2026), nur mit Schalter satz_plattform.
// Stripe schickt beim payment_intent.succeeded keine Steuer (PaymentIntent ohne Steuerfelder). Ohne einen API-Schlüssel des Nutzers (den Kontolux heute nicht verlangt und
// nicht speichert) bleibt nur das Ereignis checkout.session.completed: Es trägt total_details.amount_tax ("Tax and discount details for the computed total amount",
// docs.stripe.com/api/checkout/sessions/object, abgerufen 08.12.2026), aber keinen Satz je Position (line_items ist "includable", kommt im Ereignis nicht mit).
// Deshalb nur ein Prüfsignal: Der Worker merkt den Steuerbetrag je PaymentIntent (users/{uid}/stripe_sitzungen/{pi}) und liest ihn beim payment_intent.succeeded;
// regel/satzquelle.js E10 vergleicht ihn mit der Einstellung (0 € = keine Angabe, weil amount_tax ohne Stripe Tax immer 0 ist). Kommt die Session NACH dem PaymentIntent
// (Stripe garantiert keine Reihenfolge), gilt wie bisher die Einstellung; der Worker merkt die Session dann nicht (Verknüpfung stripe_links/{pi} zeigt die gebuchte Zahlung).
// Gespeichert: version, steuer_cent, betrag_cent, waehrung, erstellt_am. Keine Namen, E-Mails, Adressen, Kartendaten.
import { erzeugeSchicht, schreibe } from './firestore.js';
import { istObjekt } from './gemeinsam.js';

export const SITZUNG_SAMMLUNG = 'stripe_sitzungen';
export const SITZUNG_VERSION = 1;
export const SITZUNG_SCHLUESSEL = Object.freeze(['version', 'steuer_cent', 'betrag_cent', 'waehrung', 'erstellt_am']);
const PI_MUSTER = /^pi_[A-Za-z0-9]{6,80}$/;

// Rein: Eintrag aus der Session oder { grund }. Nur bezahlte Sessions im Modus payment mit PaymentIntent, in Euro, mit ganzzahligem amount_tax.
export function sitzungEintrag(session, jetzt = new Date().toISOString()) {
  const s = istObjekt(session) ? session : {};
  if (s.object !== 'checkout.session' || s.mode !== 'payment') return { grund: 'keine_zahlung' };
  const pi = typeof s.payment_intent === 'string' ? s.payment_intent : (istObjekt(s.payment_intent) && typeof s.payment_intent.id === 'string' ? s.payment_intent.id : null);
  if (!pi || !PI_MUSTER.test(pi)) return { grund: 'ohne_payment_intent' };
  if (s.payment_status !== 'paid') return { grund: 'nicht_bezahlt' };
  if (String(s.currency || '').toLowerCase() !== 'eur') return { grund: 'fremdwaehrung' };
  const st = istObjekt(s.total_details) ? s.total_details.amount_tax : undefined;
  if (!Number.isSafeInteger(st) || st < 0 || !Number.isSafeInteger(s.amount_total) || s.amount_total <= 0) return { grund: 'unlesbar' };
  return { pi, daten: { version: SITZUNG_VERSION, steuer_cent: st, betrag_cent: s.amount_total, waehrung: 'EUR', erstellt_am: jetzt } };
}

// schonGebucht (optional): async (pi) => true, wenn die Zahlung schon gebucht ist; dann wird nichts gemerkt (Gegenlesung 08.12.2026: kein liegen gebliebener Eintrag).
// Lesefehler dabei: wie bisher merken (der Eintrag enthält nur Zahlen).
export async function stripeSitzungMerken({ uid, token, fetchFn, session, jetzt, schonGebucht = null }) {
  const e = sitzungEintrag(session, jetzt);
  if (!e.daten) return { ok: false, grund: e.grund };
  if (typeof schonGebucht === 'function') {
    let gebucht = false;
    try { gebucht = (await schonGebucht(e.pi)) === true; } catch { gebucht = false; }
    if (gebucht) return { ok: false, grund: 'zahlung_schon_gebucht' };
  }
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    await fs.commit([schreibe.setzen(`users/${uid}/${SITZUNG_SAMMLUNG}/${e.pi}`, e.daten)]);
    return { ok: true };
  } catch { return { ok: false, grund: 'schreibfehler' }; }
}

// Ergebnis { sitzung: { steuer_cent } | { } , pfad } oder {}. Betrag oder Währung passen nicht zum PaymentIntent: { sitzung: {} } (Angabe vorhanden, aber nicht schlüssig -> offen).
export async function stripeSitzungLesen({ uid, token, fetchFn, paymentIntent, betragCent, waehrung }) {
  if (typeof paymentIntent !== 'string' || !PI_MUSTER.test(paymentIntent)) return {};
  const pfad = `users/${uid}/${SITZUNG_SAMMLUNG}/${paymentIntent}`;
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(pfad);
    if (!d) return {};
    const x = d.daten;
    const passt = istObjekt(x) && x.version === SITZUNG_VERSION && Number.isSafeInteger(x.steuer_cent) && x.steuer_cent >= 0 && x.waehrung === 'EUR'
      && String(waehrung || '').toLowerCase() === 'eur' && Number.isSafeInteger(betragCent) && x.betrag_cent === betragCent;
    return { sitzung: passt ? { steuer_cent: x.steuer_cent } : {}, pfad };
  } catch { return {}; }
}

export async function stripeSitzungLoeschen({ token, fetchFn, pfad }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    await fs.commit([schreibe.loeschen(pfad)]);
    return true;
  } catch { return false; }
}
