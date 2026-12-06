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
  // Welle A, A6a-Nachtrag S2 (06.12.2026, Datenvertrag Version 2): dieselbe Transaktion kam nach einer Meldung ohne Buchung doch noch mit Betrag/Anteil. Nicht automatisch gebucht
  // (der Nutzer kann schon von Hand gebucht haben); betrag_cent ist der Betrag, den Kontolux sonst gebucht hätte. Weg nach richtung.
  betrag_nachgeliefert: null,
  // AWIN (Zweig awin, 06.12.2026, regel/awin.js): Auszahlung ohne zugeordneten Beleg (Gutschrift hochladen oder Bankeingang zuordnen); ref = paymentId
  awin_auszahlung_offen: 'gutschrift_zuordnen',
  // AWIN: Verbindung gestört (Schlüssel abgelehnt, kein Zugriff auf die Publisher-ID); ref = Monat (eine Meldung je Monat), kein Betrag
  awin_verbindung: 'verbindung_pruefen',
});
export const MELDUNG_VERSION_NACHGELIEFERT = 2;
export const MELDUNG_PLATTFORMEN = Object.freeze(['paypal', 'digistore24', 'copecart', 'awin']); // copecart: Welle A (06.12.2026), wie Digistore24 (anteil_fehlt); awin: Zweig awin
const REF_MUSTER = /^[A-Za-z0-9_.\-]{1,80}$/;
const TAG_MUSTER = /^\d{4}-\d{2}-\d{2}$/;

// Rein: Inhalt des Eintrags. ref: Kennung der Zahlung/Erstattung bei der Plattform (ohne Präfix). bezugRef: Kennung der ursprünglichen Zahlung/Bestellung. betragCent: Betrag zur Orientierung (z. B. Kundenpreis), sonst null.
export function meldungBauen({ art, plattform, ref, bezugRef = null, richtung = 'einnahme', tag = null, betragCent = null, waehrung = null, affiliate = false, vorherId = null, vorherStatus = null, jetzt = new Date().toISOString() }) {
  if (!Object.prototype.hasOwnProperty.call(MELDUNG_ARTEN, art) || !MELDUNG_PLATTFORMEN.includes(plattform)) return null;
  const r = String(ref ?? '').replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 80);
  if (!REF_MUSTER.test(r)) return null;
  const b = bezugRef == null ? '' : String(bezugRef).replace(/[^A-Za-z0-9_.\-]/g, '_').slice(0, 80);
  const ri = richtung === 'erstattung' ? 'erstattung' : 'einnahme';
  const weg = MELDUNG_ARTEN[art] || (ri === 'erstattung' ? 'erstattung_von_hand' : 'einnahme_von_hand');
  const nachgeliefert = art === 'betrag_nachgeliefert';
  return {
    version: nachgeliefert ? MELDUNG_VERSION_NACHGELIEFERT : MELDUNG_VERSION,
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
    // S2: nur bei betrag_nachgeliefert (die bisherigen Arten bleiben byte-gleich): ID und Stand der früheren Meldung derselben Transaktion
    ...(nachgeliefert ? { vorher_id: MELDUNG_ID_MUSTER.test(String(vorherId || '')) ? vorherId : null, vorher_status: vorherStatus === 'erledigt' ? 'erledigt' : 'offen' } : {}),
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

// ── Lesen und „erledigt“ für die App (A6a). Firestore-Regeln bleiben unverändert (kein Client-Zugriff auf die Sammlung): die App fragt über /webhook-settings
// (Aktionen meldungen, meldung_erledigt und im Feld meldungen der Aktion get). Ausgegeben werden nur die Felder des Datenvertrags.
export const MELDUNG_ID_MUSTER = /^m_[0-9a-f]{32}$/;
const AUSGABE_FELDER = ['art', 'plattform', 'ref', 'bezug_ref', 'richtung', 'weg', 'tag', 'betrag_cent', 'waehrung', 'affiliate_angabe', 'status', 'erstellt_am', 'erledigt_am'];
const AUSGABE_FELDER_NACHGELIEFERT = ['vorher_id', 'vorher_status']; // S2: nur bei Meldungen, die sie tragen (Ausgabe der bisherigen Arten unverändert)
const decode = (v) => {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  return null;
};
export function meldungAusgabe(name, fields) {
  const out = { id: String(name || '').split('/').pop() };
  for (const k of AUSGABE_FELDER) out[k] = fields && k in fields ? decode(fields[k]) : null;
  for (const k of AUSGABE_FELDER_NACHGELIEFERT) if (fields && k in fields) out[k] = decode(fields[k]);
  out.affiliate_angabe = out.affiliate_angabe === true;
  return out;
}

// Offene (oder alle) Meldungen des Kontos, neueste zuerst, höchstens max. plattform: nur diese Plattform. Ergebnis { ok, meldungen, offen } | { ok: false }.
export async function meldungenLesen({ uid, token, fetchFn = (...a) => fetch(...a), plattform = null, nurOffen = true, max = 50 }) {
  try {
    const alle = [];
    let seite = '';
    for (let i = 0; i < 5; i++) { // höchstens 5 Seiten zu 100 (Meldungen sind selten; Grenze gegen Schleifen)
      const res = await fetchFn(`${FIRESTORE_BASIS}/users/${encodeURIComponent(uid)}/${MELDUNG_SAMMLUNG}?pageSize=100${seite ? `&pageToken=${encodeURIComponent(seite)}` : ''}`, { headers: { Authorization: `Bearer ${token}` } });
      if (res.status === 404) break;
      if (!res.ok) return { ok: false };
      const j = await res.json();
      for (const d of Array.isArray(j.documents) ? j.documents : []) alle.push(meldungAusgabe(d.name, d.fields || {}));
      if (!j.nextPageToken) break;
      seite = j.nextPageToken;
    }
    const passend = alle.filter((m) => (!plattform || m.plattform === plattform) && (!nurOffen || m.status === 'offen'));
    passend.sort((a, b) => String(b.erstellt_am || '').localeCompare(String(a.erstellt_am || '')));
    return { ok: true, meldungen: passend.slice(0, max), offen: passend.filter((m) => m.status === 'offen').length };
  } catch {
    return { ok: false };
  }
}

// Setzt eine Meldung auf erledigt (nur status und erledigt_am, Vorbedingung: existiert). Ergebnis { ok, status } | { ok: false, code }.
export async function meldungErledigen({ uid, token, fetchFn = (...a) => fetch(...a), id, jetzt = new Date().toISOString() }) {
  if (!MELDUNG_ID_MUSTER.test(String(id || ''))) return { ok: false, code: 'FORM' };
  try {
    const maske = ['status', 'erledigt_am'].map((k) => `updateMask.fieldPaths=${k}`).join('&');
    const res = await fetchFn(`${FIRESTORE_BASIS}/users/${encodeURIComponent(uid)}/${MELDUNG_SAMMLUNG}/${id}?${maske}&currentDocument.exists=true`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: kodiereFelder({ status: 'erledigt', erledigt_am: zeitstempel(jetzt) }) }),
    });
    if (res.ok) return { ok: true, status: 'erledigt' };
    if (res.status === 404) return { ok: false, code: 'NICHT_GEFUNDEN' };
    return { ok: false, code: 'FEHLER' };
  } catch {
    return { ok: false, code: 'FEHLER' };
  }
}

// ── Welle A, A6a-Nachtrag S2 (06.12.2026): später automatisch buchbare Transaktion mit früherer Meldung ──
// Vor dem automatischen Buchen fragt der Webhook, ob es zu derselben Transaktion (Plattform, Art, Richtung, Kennung) schon eine Meldung ohne Buchung gibt. Gibt es sie, hat der Nutzer
// den Vorgang vielleicht schon von Hand gebucht (Knopf „von Hand buchen“); eine automatische Buchung könnte doppelt zählen. Ob er das getan hat, lässt sich nicht sicher erkennen (der von Hand
// gebuchte Beleg trägt keine Kennung der Plattform), deshalb wird nie geraten: kein Beleg, sondern eine neue Meldung „betrag_nachgeliefert“ mit dem jetzt bekannten Betrag; eine noch offene
// alte Meldung wird geschlossen (sonst stünden zwei Knöpfe für denselben Vorgang da). Ergebnis { gefunden: false } | { gefunden: true, id, neu }. Wirft bei Lese- oder Schreibfehlern
// (der Webhook antwortet dann mit einem Fehler, die Plattform wiederholt; nie still buchen, nie still verwerfen).
export async function meldungNachlieferung({ uid, token, fetchFn = (...a) => fetch(...a), alt, betragCent, waehrung = null, tag = null, bezugRef = null, jetzt = new Date().toISOString() }) {
  const altM = meldungBauen({ art: alt.art, plattform: alt.plattform, ref: alt.ref, richtung: alt.richtung });
  if (!altM) return { gefunden: false };
  const altId = await meldungId(uid, altM);
  const res = await fetchFn(`${FIRESTORE_BASIS}/users/${encodeURIComponent(uid)}/${MELDUNG_SAMMLUNG}/${altId}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) return { gefunden: false };
  if (!res.ok) throw new Error(`Meldung nicht lesbar (http_${res.status})`);
  const j = await res.json();
  const altStatus = decode(j && j.fields && j.fields.status) === 'erledigt' ? 'erledigt' : 'offen';
  const neu = meldungBauen({ art: 'betrag_nachgeliefert', plattform: altM.plattform, ref: altM.ref, richtung: altM.richtung, bezugRef, tag, betragCent, waehrung, vorherId: altId, vorherStatus: altStatus, jetzt });
  const w = await meldungSchreiben({ uid, token, fetchFn, meldung: neu });
  if (!w.ok) throw new Error(`Meldung nicht geschrieben (${w.grund})`);
  if (altStatus === 'offen') {
    const e = await meldungErledigen({ uid, token, fetchFn, id: altId, jetzt });
    if (!e.ok && e.code !== 'NICHT_GEFUNDEN') throw new Error('alte Meldung nicht geschlossen');
  }
  return { gefunden: true, id: w.id, neu: w.neu };
}
