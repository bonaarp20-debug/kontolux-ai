// regel/plattform-meldung.js: A6a (Endspurt 06.12.2026), Baustein M „Plattform-Meldung ohne Buchung“.
// Manche Plattform-Nachrichten lassen sich nicht sicher buchen (PayPal-Rückbuchung ohne Betrag, Digistore24 ohne Verkäuferanteil). Bisher stand das nur im
// Fehlerprotokoll des Workers; der Nutzer sah nichts (Sackgasse). Jetzt legt der Worker einen Eintrag users/{uid}/plattform_meldungen/{id} an, den die App in der
// Integrationskarte und im Dashboard („zu prüfen“) zeigt, mit dem Ausweg „von Hand buchen“ und „erledigt“.
// Datenvertrag: docs/roadmap-endspurt/04-schnittstelle-A6a-A5.md (App-Repo). Felder nur hier ändern, Version erhöhen.
// Keine Kundendaten (E-Mail, Name) im Eintrag: nur Plattform, Art, Kennung der Zahlung, Tag, Betrag zur Orientierung.
// Wirft nie (Webhooks lehnen nie ab); ein Schreibfehler steht im Protokoll, die Plattform bekommt trotzdem ihre Erfolgsantwort.
import { FIRESTORE_BASIS, kodiereFelder, zeitstempel } from './firestore.js';
import { sha256Hex } from './gemeinsam.js';

export const MELDUNG_SAMMLUNG = 'plattform_meldungen';
export const MELDUNG_VERSION = 1;
// art -> Weg, den die App anbietet (Text und Knopf bestimmt die App aus art und weg)
export const MELDUNG_ARTEN = Object.freeze({
  rueckbuchung_ohne_betrag: 'erstattung_von_hand', // PayPal: Rückbuchung (Käuferschutz, Chargeback) ohne Betrag in der Nachricht
  anteil_fehlt: null, // Digistore24: Verkäuferanteil fehlt oder ist 0; Weg nach richtung (Einnahme oder Erstattung)
});
export const MELDUNG_PLATTFORMEN = Object.freeze(['paypal', 'digistore24']);
const REF_MUSTER = /^[A-Za-z0-9_.\-]{1,80}$/;
const TAG_MUSTER = /^\d{4}-\d{2}-\d{2}$/;

// Rein: Inhalt des Eintrags. ref: Kennung der Zahlung/Erstattung bei der Plattform (ohne Präfix). bezugRef: Kennung der ursprünglichen Zahlung/Bestellung. betragCent: Betrag zur Orientierung (z. B. Kundenpreis), sonst null.
export function meldungBauen({ art, plattform, ref, bezugRef = null, richtung = 'einnahme', tag = null, betragCent = null, waehrung = null, affiliate = false, jetzt = new Date().toISOString() }) {
  if (!Object.prototype.hasOwnProperty.call(MELDUNG_ARTEN, art) || !MELDUNG_PLATTFORMEN.includes(plattform)) return null;
  const r = String(ref ?? '').replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 80);
  if (!REF_MUSTER.test(r)) return null;
  const b = bezugRef == null ? '' : String(bezugRef).replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 80);
  const ri = richtung === 'erstattung' ? 'erstattung' : 'einnahme';
  const weg = MELDUNG_ARTEN[art] || (ri === 'erstattung' ? 'erstattung_von_hand' : 'einnahme_von_hand');
  return {
    version: MELDUNG_VERSION,
    art,
    plattform,
    ref: r,
    bezug_ref: REF_MUSTER.test(b) ? b : null, // Bezug (Zahlung/Bestellung, auf die sich eine Erstattung bezieht), sonst null
    richtung: art === 'rueckbuchung_ohne_betrag' ? 'erstattung' : ri,
    weg,
    tag: typeof tag === 'string' && TAG_MUSTER.test(tag) ? tag : null,
    betrag_cent: Number.isSafeInteger(betragCent) && betragCent > 0 ? betragCent : null,
    waehrung: typeof waehrung === 'string' && /^[A-Z]{3}$/.test(waehrung) ? waehrung : null,
    affiliate_angabe: affiliate === true,
    status: 'offen',
    erstellt_am: jetzt,
  };
}

// ID aus uid, Plattform, Art und Kennung: dieselbe Nachricht (Wiederholung) ergibt denselben Eintrag
export async function meldungId(uid, m) {
  return `m_${(await sha256Hex(`${uid}|${m.plattform}|${m.art}|${m.richtung}|${m.ref}`)).slice(0, 32)}`;
}

// Schreibt den Eintrag, wenn es ihn noch nicht gibt (currentDocument.exists=false). Ergebnis { ok, id, neu } | { ok: false, grund }. Wirft nie.
export async function meldungSchreiben({ uid, token, fetchFn = (...a) => fetch(...a), meldung }) {
  try {
    if (!meldung || typeof uid !== 'string' || !uid) return { ok: false, grund: 'ungueltig' };
    const id = await meldungId(uid, meldung);
    const { erstellt_am, ...rest } = meldung;
    const felder = kodiereFelder({ ...rest, erstellt_am: zeitstempel(erstellt_am) });
    const res = await fetchFn(`${FIRESTORE_BASIS}/users/${encodeURIComponent(uid)}/${MELDUNG_SAMMLUNG}/${id}?currentDocument.exists=false`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: felder }),
    });
    if (res.ok) return { ok: true, id, neu: true };
    if (res.status === 409 || res.status === 412) return { ok: true, id, neu: false }; // gibt es schon (Wiederholung der Plattform); erledigt bleibt erledigt
    return { ok: false, grund: `http_${res.status}` };
  } catch {
    return { ok: false, grund: 'fehler' };
  }
}
