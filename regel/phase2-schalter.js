// regel/phase2-schalter.js: Leser für die Schalter der Phase 2 (FEATURES_PHASE2 in regel/gemeinsam.js) an Stellen, die config/features sonst nicht lesen (Webhooks).
// Fail-closed: fehlt, nicht lesbar, ungleich 'an' oder Konto nicht auf der Kontenliste = aus. Eine Lesung. Wirft nie.
import { erzeugeSchicht } from './firestore.js';
import { CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, FEATURES_PHASE2 } from './gemeinsam.js';

export async function phase2SchalterAn(name, { token, fetchFn, uid }) {
  try {
    if (!FEATURES_PHASE2.includes(name)) return false;
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    return featureAktiv(configFuerKonto(configBereinigen(d ? d.daten : null), uid), name) === true;
  } catch { return false; }
}

// Phase 2 W3 (CF R2): Text an neuen Stripe-Erstattungen. Hinten angehängt: die Kennung re_… bleibt am Anfang (Anker der App für gescheiterte Erstattungen).
export const STRIPE_ERSTATTUNG_TEXT = 'Stripe-Rückerstattung';
export function stripeErstattungText(buchungstext) {
  const t = typeof buchungstext === 'string' ? buchungstext : '';
  if (t.split(' · ').includes(STRIPE_ERSTATTUNG_TEXT)) return t;
  return t ? `${t} · ${STRIPE_ERSTATTUNG_TEXT}` : STRIPE_ERSTATTUNG_TEXT;
}
