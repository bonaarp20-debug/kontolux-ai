// regel/satzregeln.js: F7 „Produktregeln“ (Endspurt Saetze C, 08.12.2026; Bauplan docs/roadmap-endspurt/03-reparaturen-steuersaetze.md 1.3 und 1.4 F7, App-Repo).
// Der Nutzer kann für ein Produkt einer Plattform einen Umsatzsteuersatz merken („für dieses Produkt merken“). Die Regel gilt erst nach seiner ausdrücklichen Bestätigung,
// wird nie aus Beträgen abgeleitet, lässt sich jederzeit ändern oder löschen und wirkt nur, wenn die Plattform selbst keinen Satz schickt (regel/satzquelle.js E8,
// Reihenfolge Plattformsatz -> Produktregel -> Einstellung -> offen). Nie über den Kleinunternehmer-Status hinweg (E3 entscheidet vorher).
//
// Ablage: users/{uid}/satz_regeln/{id}. Nur der Worker liest und schreibt (Firestore-Regeln: kein Zugriff für den Client, kein Eintrag nötig, Standard verweigert).
// Felder (abschließend, REGEL_SCHLUESSEL): version, plattform, schluessel, satz ('19' | '7'), bestaetigt_am (ISO), geaendert_am (ISO).
// Datenschutz: nur Produktkennung aus dem Katalog des Händlers (SumUp-Produktname, PayPal-Artikelnummer sku), keine Kundendaten, keine Beträge.
// Reine Funktionen bis auf die drei Leser/Schreiber am Ende (Token und fetch von außen, Budget je Aufruf); die Schreiber werfen nicht, sie melden { ok, code }.
import { erzeugeSchicht, schreibe } from './firestore.js';
import { istObjekt, sha256Hex } from './gemeinsam.js';

export const REGEL_SAMMLUNG = 'satz_regeln';
export const REGEL_VERSION = 1;
export const REGEL_SCHLUESSEL = Object.freeze(['version', 'plattform', 'schluessel', 'satz', 'bestaetigt_am', 'geaendert_am']);
// Plattformen, deren Zahlungen Produktkennungen tragen, wenn sie keinen Satz schicken (regel/plattform.js produkteAusEvent)
export const REGEL_PLATTFORMEN = Object.freeze(['sumup', 'paypal']);
export const REGEL_SAETZE = Object.freeze({ 19: 1900, 7: 700 });
export const REGEL_MAX = 200; // höchstens so viele Regeln je Konto (eine Listenseite, eine Unteranfrage beim Buchen)
const ID_MUSTER = /^r_[0-9a-f]{32}$/;

// Produktkennung säubern: Steuerzeichen raus, Leerraum zusammenfassen, höchstens 60 Zeichen. null = unbrauchbar.
export function regelSchluessel(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return s.length >= 1 ? s : null;
}

export async function regelId(plattform, schluessel) {
  return `r_${(await sha256Hex(`${plattform}|${schluessel}`)).slice(0, 32)}`;
}

// Eingabe aus der App prüfen. bestaetigt muss genau true sein (ausdrückliche Bestätigung des Nutzers). Ergebnis { ok: true, plattform, schluessel, satz } oder { ok: false, code }.
export function regelEingabePruefen(body) {
  const b = istObjekt(body) ? body : {};
  if (!REGEL_PLATTFORMEN.includes(b.regelPlattform)) return { ok: false, code: 'PLATTFORM' };
  const schluessel = regelSchluessel(b.schluessel);
  if (!schluessel) return { ok: false, code: 'SCHLUESSEL' };
  if (b.satz !== '19' && b.satz !== '7') return { ok: false, code: 'SATZ' };
  if (b.bestaetigt !== true) return { ok: false, code: 'BESTAETIGUNG' };
  return { ok: true, plattform: b.regelPlattform, schluessel, satz: b.satz };
}

// Gelesenes Dokument streng prüfen (nur genau die erlaubte Form zählt; alles andere wird übergangen, nie geraten).
export function regelGueltig(d) {
  if (!istObjekt(d)) return false;
  if (Object.keys(d).some((k) => !REGEL_SCHLUESSEL.includes(k))) return false;
  return d.version === REGEL_VERSION && REGEL_PLATTFORMEN.includes(d.plattform) && regelSchluessel(d.schluessel) === d.schluessel
    && (d.satz === '19' || d.satz === '7') && typeof d.bestaetigt_am === 'string' && d.bestaetigt_am.length > 0;
}

// Regeln einer Plattform als { [schluessel]: satz_bp } für regel/satzquelle.js (Eingabe produktRegeln). liste: Ergebnis von regelnLesen (dort schon streng geprüft). Rein.
export function regelnFuer(liste, plattform) {
  const m = Object.create(null);
  for (const r of Array.isArray(liste) ? liste : []) {
    if (istObjekt(r) && r.plattform === plattform && regelSchluessel(r.schluessel) === r.schluessel && (r.satz === '19' || r.satz === '7')) m[r.schluessel] = REGEL_SAETZE[r.satz];
  }
  return m;
}

// Für die App: { id, plattform, schluessel, satz, bestaetigt_am, geaendert_am }
const fuerApp = (id, d) => ({ id, plattform: d.plattform, schluessel: d.schluessel, satz: d.satz, bestaetigt_am: d.bestaetigt_am, geaendert_am: d.geaendert_am || d.bestaetigt_am });

// ---------------------------------------------------------------------------------------------
// Leser und Schreiber (eine Unteranfrage je Aufruf; Fehler: { ok: false })
// ---------------------------------------------------------------------------------------------
export async function regelnLesen({ uid, token, fetchFn }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const r = await fs.list(`users/${uid}/${REGEL_SAMMLUNG}`, { pageSize: REGEL_MAX });
    const regeln = [];
    for (const d of r.dokumente) {
      const id = String(d.pfad).split('/').pop();
      if (ID_MUSTER.test(id) && regelGueltig(d.daten)) regeln.push(fuerApp(id, d.daten));
    }
    regeln.sort((a, b) => (a.plattform === b.plattform ? a.schluessel.localeCompare(b.schluessel, 'de') : a.plattform < b.plattform ? -1 : 1));
    return { ok: true, regeln };
  } catch { return { ok: false, regeln: [] }; }
}

// Speichern (neu oder ändern). Nur nach regelEingabePruefen (bestaetigt === true). Höchstens REGEL_MAX Regeln (neue Regel bei voller Liste: code VOLL).
export async function regelSpeichern({ uid, token, fetchFn, eingabe, jetzt = new Date().toISOString(), anzahl = 0 }) {
  try {
    const e = regelEingabePruefen(eingabe);
    if (!e.ok) return e;
    const id = await regelId(e.plattform, e.schluessel);
    const fs = erzeugeSchicht({ token, fetchFn, budget: 2 });
    const alt = await fs.get(`users/${uid}/${REGEL_SAMMLUNG}/${id}`);
    if (!alt && anzahl >= REGEL_MAX) return { ok: false, code: 'VOLL' };
    const bestaetigt = alt && regelGueltig(alt.daten) && alt.daten.satz === e.satz ? alt.daten.bestaetigt_am : jetzt;
    const daten = { version: REGEL_VERSION, plattform: e.plattform, schluessel: e.schluessel, satz: e.satz, bestaetigt_am: bestaetigt, geaendert_am: jetzt };
    await fs.commit([schreibe.setzen(`users/${uid}/${REGEL_SAMMLUNG}/${id}`, daten)]);
    return { ok: true, regel: fuerApp(id, daten) };
  } catch { return { ok: false, code: 'SCHREIBFEHLER' }; }
}

export async function regelLoeschen({ uid, token, fetchFn, id }) {
  if (typeof id !== 'string' || !ID_MUSTER.test(id)) return { ok: false, code: 'FORM' };
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    await fs.commit([schreibe.loeschen(`users/${uid}/${REGEL_SAMMLUNG}/${id}`)]);
    return { ok: true, id };
  } catch { return { ok: false, code: 'SCHREIBFEHLER' }; }
}
