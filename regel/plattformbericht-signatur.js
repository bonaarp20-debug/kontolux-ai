// regel/plattformbericht-signatur.js: Stufe 3, B9 (Schritt S9): HMAC-Signatur der Tagespakete (plattformpakete/{id}.sig) und der Bericht-Belege (dokumente/{id}.bericht_sig).
// Wahrheit: Datenvertrag Version 5, Abschnitte 8 und 10.2; Muster regel/plattform-signatur.js (eigener Schlüssel, eigene Nachrichtenpräfixe).
//   Paket:  sig = { v, alg: 'HS256', mac }, mac = base64url(HMAC-SHA256(Schlüssel v, 'kontolux.plattformbericht.v' + v + '\n' + uid + '\n' + paket_id + '\n' + sha256))
//   Beleg:  bericht_sig = 'v<v>.<mac>' (ein Text, damit berichtBelegPruefen ihn als Text findet), mac = base64url(HMAC-SHA256(Schlüssel v,
//           'kontolux.plattformbericht.beleg.v' + v + '\n' + uid + '\n' + beleg_id + '\n' + kanonisches JSON von bericht))
// uid und ID in der Nachricht verhindern das Umkopieren auf einen anderen Beleg oder in ein anderes Konto. Signiert wird die Form, die Firestore zurückgibt (REST-Kodierung hin und zurück).
// Schlüssel (Secrets, nie im Repo): PLATTFORMBERICHT_HMAC_KEY (aktuell) mit PLATTFORMBERICHT_HMAC_KEY_VERSION (Standard 1); Rotation: neuen Schlüssel setzen, VERSION hochzählen, den alten unter
// PLATTFORMBERICHT_HMAC_KEY_V<alte Version> behalten. Mindestlänge 32 Zeichen, kürzere gelten als fehlend. FAIL-CLOSED: ohne Schlüssel wird nichts signiert (null); der Endpunkt
// antwortet dann SCHLUESSEL_FEHLT und schreibt nichts. Diese Funktionen werfen nie nach außen.
import { kanonisch } from './gemeinsam.js';
import { kodiereWert, dekodiereWert } from './firestore.js';

export const SIG_ALG = 'HS256';
export const SIG_VERSION_STANDARD = 1;
export const SIG_SCHLUESSEL_MIN = 32;
export const GRUENDE = Object.freeze({ FEHLT: 'signatur_fehlt', UNGUELTIG: 'signatur_ungueltig', SCHLUESSEL_FEHLT: 'schluessel_fehlt' });
const PAKET_PRAEFIX = 'kontolux.plattformbericht.v';
const BELEG_PRAEFIX = 'kontolux.plattformbericht.beleg.v';
const MAC_MUSTER = /^[A-Za-z0-9_-]{43}$/;
const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function aktuelleVersion(env) {
  const n = Number(env && typeof env === 'object' ? env.PLATTFORMBERICHT_HMAC_KEY_VERSION : undefined);
  return Number.isSafeInteger(n) && n >= 1 && n <= 999 ? n : SIG_VERSION_STANDARD;
}
export function schluesselFuer(env, version) {
  if (!env || typeof env !== 'object' || !Number.isSafeInteger(version) || version < 1) return null;
  const k = version === aktuelleVersion(env) ? env.PLATTFORMBERICHT_HMAC_KEY : env[`PLATTFORMBERICHT_HMAC_KEY_V${version}`];
  return typeof k === 'string' && k.length >= SIG_SCHLUESSEL_MIN ? k : null;
}
export const schluesselVorhanden = (env) => schluesselFuer(env, aktuelleVersion(env)) !== null;

const wieGespeichert = (x) => dekodiereWert(kodiereWert(x));
const b64url = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const ausB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const hmacSchluessel = (geheim, nutzung) => crypto.subtle.importKey('raw', new TextEncoder().encode(geheim), { name: 'HMAC', hash: 'SHA-256' }, false, [nutzung]);
async function mac(geheim, nachricht) { return b64url(await crypto.subtle.sign('HMAC', await hmacSchluessel(geheim, 'sign'), new TextEncoder().encode(nachricht))); }
async function macOk(geheim, macText, nachricht) {
  return crypto.subtle.verify('HMAC', await hmacSchluessel(geheim, 'verify'), ausB64url(macText), new TextEncoder().encode(nachricht)); // konstante Zeit
}

const paketNachricht = (uid, paketId, sha256, v) => `${PAKET_PRAEFIX}${v}\n${uid}\n${paketId}\n${sha256}`;
const belegNachricht = (uid, belegId, bericht, v) => `${BELEG_PRAEFIX}${v}\n${uid}\n${belegId}\n${kanonisch(wieGespeichert(bericht))}`;

/** { v, alg, mac } oder null (kein Schlüssel, unbrauchbare Eingabe). */
export async function paketSignieren(env, uid, paketId, sha256) {
  try {
    if (!uid || !paketId || typeof sha256 !== 'string' || !sha256) return null;
    const v = aktuelleVersion(env); const geheim = schluesselFuer(env, v);
    if (!geheim) return null;
    return { v, alg: SIG_ALG, mac: await mac(geheim, paketNachricht(uid, paketId, sha256, v)) };
  } catch { return null; }
}
/** { ok: true, v } oder { ok: false, grund }. sig wie aus Firestore gelesen. */
export async function paketPruefen(env, uid, paketId, sha256, sig) {
  try {
    if (sig === undefined || sig === null) return { ok: false, grund: GRUENDE.FEHLT };
    if (!istObjekt(sig) || !Number.isSafeInteger(sig.v) || sig.v < 1 || sig.alg !== SIG_ALG || typeof sig.mac !== 'string' || !MAC_MUSTER.test(sig.mac)) return { ok: false, grund: GRUENDE.UNGUELTIG };
    if (!uid || !paketId || typeof sha256 !== 'string') return { ok: false, grund: GRUENDE.UNGUELTIG };
    const geheim = schluesselFuer(env, sig.v);
    if (!geheim) return { ok: false, grund: GRUENDE.SCHLUESSEL_FEHLT };
    return (await macOk(geheim, sig.mac, paketNachricht(uid, paketId, sha256, sig.v))) ? { ok: true, v: sig.v } : { ok: false, grund: GRUENDE.UNGUELTIG };
  } catch { return { ok: false, grund: GRUENDE.UNGUELTIG }; }
}

/** 'v<v>.<mac>' oder null. */
export async function belegSignieren(env, uid, belegId, bericht) {
  try {
    if (!uid || !belegId || !istObjekt(bericht)) return null;
    const v = aktuelleVersion(env); const geheim = schluesselFuer(env, v);
    if (!geheim) return null;
    return `v${v}.${await mac(geheim, belegNachricht(uid, belegId, bericht, v))}`;
  } catch { return null; }
}
/** true nur bei gültiger Signatur. belegDok: { id, daten } wie von berichtBelegPruefen (sigPruefen). */
export async function belegSigPruefen(env, uid, { id, daten } = {}) {
  try {
    if (!uid || !id || !istObjekt(daten) || !istObjekt(daten.bericht) || typeof daten.bericht_sig !== 'string') return false;
    const m = /^v([1-9]\d{0,2})\.([A-Za-z0-9_-]{43})$/.exec(daten.bericht_sig);
    if (!m) return false;
    const v = Number(m[1]); const geheim = schluesselFuer(env, v);
    if (!geheim) return false;
    return (await macOk(geheim, m[2], belegNachricht(uid, id, daten.bericht, v))) === true;
  } catch { return false; }
}
