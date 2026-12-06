// regel/awin.js: AWIN-Anbindung für Affiliates (Publisher), Zweig awin, 06.12.2026. Endpunkt POST /awin und Abruf (Cron alle 3 Stunden, beim Verbinden, „Jetzt abrufen“).
// Entwurf und Datenmodell: App-Repo docs/roadmap-endspurt/15-awin-entwurf.md. Schalter awin (fehlt = aus): ausgeschaltet antwortet der Endpunkt 503 und der Cron fragt nichts ab;
// nur „trennen“ bleibt immer möglich (Rückweg nach einem Notaus).
//
// Grundsätze:
//   - Bucht NIE. Provisionen sind nur „erwartet“. Die Einnahme entsteht aus der Gutschrift bzw. dem Geldeingang über den normalen Beleg (§ 11 Abs. 1 EStG).
//   - Ein AWIN-Token gilt für ALLE Publisher-Konten des Nutzers. Der Nutzer wählt genau eine Publisher-ID; nur sie wird abgefragt und gespeichert. Die Kontenliste wird
//     nur zur Auswahl gezeigt, nie gespeichert.
//   - Der Token liegt nur verschlüsselt in users/{uid}/webhook_secrets/awin (AES-GCM mit TOKEN_ENCRYPTION_KEY, gleiches Verfahren wie die anderen Anbieter im Worker),
//     Firestore-Regeln sperren diese Sammlung für Clients. Er erscheint nie in Antworten, Logs, Meldungen oder Fehlertexten.
//   - Keine Kundendaten: siehe regel/awin-normal.js (Positivliste). Logs nur mit Codes.
// Aktionen (body.aktion): status | konten | verbinden | jetzt_abrufen | zuordnen | zuordnung_loesen | trennen. UID nur aus dem geprüften Token (body.userId setzt der Router).
// Achtung: body.token setzt der Router auf den Firebase-Token des Nutzers; der AWIN-Token heißt deshalb awin_token.
import { antwort, fehlerAntwort, featureAusAntwort, grundpruefung, configBereinigen, configFuerKonto, featureAktiv, schichtFuer, jetztIso, CONFIG_PFAD, istObjekt } from './gemeinsam.js';
import { schreibe, vorbedingungAus, FirestoreFehler, zeitstempel } from './firestore.js';
import { awinGet, AwinFehler, transaktionenUrl, kontenUrl, zahlungenUrl } from './awin-api.js';
import { transaktionenNormalisieren, zahlungenNormalisieren, kontenNormalisieren, centAus } from './awin-normal.js';
import { leererStand, standBereinigen, fensterPlanen, transaktionenAnwenden, zahlungenAnwenden, zahlungsFenster, meldungenFaellig, standFuerApp, zuordnungPruefen } from './awin-stand.js';
import { meldungBauen, meldungId, MELDUNG_SAMMLUNG } from './plattform-meldung.js';

export const AWIN_PFAD = '/awin';
export const FEATURE_AWIN = 'awin';
export const AKTIONEN = Object.freeze(['status', 'konten', 'verbinden', 'jetzt_abrufen', 'zuordnen', 'zuordnung_loesen', 'trennen']);
export const AWIN_AUFRUFE_MAX = 8; // AWIN-Aufrufe je Lauf und Konto (Legacy-Grenze 20 je Minute und Nutzer)
export const KNOPF_WARTEN_SEK = 5 * 60; // „Jetzt abrufen“ höchstens alle 5 Minuten
export const LIMIT_WARTEN_MIN_SEK = 60;
export const TOKEN_FEHLER_WARTEN_SEK = 24 * 3600; // abgelehnter Schlüssel: Cron versucht es erst nach einem Tag wieder (der Nutzer muss neu verbinden)
export const CRON_KONTEN_MAX = 30;
export const KV_PRAEFIX = 'awin_sync_u:';
export const KV_CURSOR = 'awin_cron_cursor';
export const MELDUNG_ART_AUSZAHLUNG = 'awin_auszahlung_offen';
export const MELDUNG_ART_VERBINDUNG = 'awin_verbindung';
const BUDGET_FIRESTORE = 25;
const TOKEN_MUSTER = /^[\x21-\x7e]{20,4096}$/; // sichtbare ASCII-Zeichen, keine Leerzeichen
const PUBLISHER_MUSTER = /^[0-9]{1,12}$/;
const ZAHLUNG_MUSTER = /^[0-9]{1,20}$/;
const BELEG_MUSTER = /^[A-Za-z0-9_-]{1,128}$/;

export const cfgPfad = (uid) => `users/${uid}/webhook_secrets/awin`;
export const standPfad = (uid) => `users/${uid}/awin_stand/aktuell`;
const belegPfad = (uid, id) => `users/${uid}/dokumente/${id}`;

// ── Verschlüsselung (gleiches Verfahren wie worker.js tokenVerschluesseln: Schlüssel = SHA-256 über TOKEN_ENCRYPTION_KEY, AES-GCM, IV 12 Byte, Base64) ──
async function schluessel(geheim) {
  if (!geheim) throw new Error('TOKEN_ENCRYPTION_KEY fehlt');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(geheim));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const ausB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
export async function verschluesseln(klartext, geheim) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await schluessel(geheim), new TextEncoder().encode(klartext));
  return { ct: b64(new Uint8Array(ct)), iv: b64(iv) };
}
export async function entschluesseln(ct, iv, geheim) {
  const klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ausB64(iv) }, await schluessel(geheim), ausB64(ct));
  return new TextDecoder().decode(klar);
}

const heuteAus = (deps, jetzt) => (typeof deps.heute === 'function' ? deps.heute() : jetzt.slice(0, 10));
const awinFetch = (deps) => deps.awinFetch || ((...a) => fetch(...a));
const plusSek = (iso, sek) => new Date(Date.parse(iso) + sek * 1000).toISOString();

async function featureFuer(fs, uid) {
  const d = await fs.get(CONFIG_PFAD);
  const config = configFuerKonto(configBereinigen(d ? d.daten : null), uid);
  return featureAktiv(config, FEATURE_AWIN);
}

// Fehlertexte für die App (Alltagssprache, ohne Interna)
export const FEHLER_TEXTE = Object.freeze({
  TOKEN_UNGUELTIG: 'AWIN hat deinen API-Schlüssel abgelehnt. Er ist vielleicht abgelaufen oder wurde gelöscht. Erstelle in AWIN unter „API credentials“ einen neuen und verbinde neu.',
  KEIN_ZUGRIFF: 'Mit diesem Schlüssel darf Kontolux die gewählte Publisher-ID nicht lesen. Prüfe in AWIN, ob du noch Zugriff auf dieses Konto hast.',
  NICHT_GEFUNDEN: 'Diese Publisher-ID kennt AWIN nicht (mehr). Verbinde neu und wähle dein Konto aus der Liste.',
  AWIN_LIMIT: 'AWIN bremst gerade zu viele Anfragen. Kontolux versucht es später automatisch noch einmal.',
  AWIN_NICHT_ERREICHBAR: 'AWIN ist gerade nicht erreichbar. Kontolux versucht es später automatisch noch einmal.',
  AWIN_ANTWORT_UNBEKANNT: 'AWIN hat Daten in einer unerwarteten Form geschickt. Kontolux hat nichts geändert und versucht es später noch einmal.',
  AWIN_ANFRAGE: 'AWIN hat die Anfrage nicht angenommen. Kontolux versucht es später noch einmal.',
});
const fehlerExtra = (code) => ({ meldung: FEHLER_TEXTE[code] || FEHLER_TEXTE.AWIN_NICHT_ERREICHBAR });

// ── Abruf für ein Konto ─────────────────────────────────────────────────────────────────────────────
// Liest Transaktionen (Fenster aus fensterPlanen), Zahlungen und die Provisionen neuer Zahlungen, ändert den Stand, schreibt ihn und die fälligen Meldungen.
// Wirft nie wegen AWIN: Fehler stehen in stand.fehler (Rückgabe { ok, fehler }). Firestore-Fehler werfen (Aufrufer entscheidet).
export async function abrufFuerKonto({ fs, uid, token, standDok, publisherId, deps, jetzt, heute, grund }) {
  const fetchA = awinFetch(deps);
  const stand = standDok ? standBereinigen(standDok.daten, publisherId, jetzt) : leererStand(publisherId, jetzt);
  if (grund === 'cron' && stand.warten_bis && stand.warten_bis > jetzt) return { ok: true, uebersprungen: 'warten' };
  let aufrufe = 0;
  let fehler = null;
  let wo = null;
  const erstabruf = !stand.cursor_t;
  const lies = async (url) => { aufrufe++; return awinGet(url, token, fetchA); };
  try {
    for (const f of fensterPlanen(stand, heute)) {
      if (aufrufe >= AWIN_AUFRUFE_MAX) break;
      const n = transaktionenNormalisieren(await lies(transaktionenUrl(publisherId, f.von, f.bis, f.art)));
      if (!n) throw new AwinFehler('AWIN_ANTWORT_UNBEKANNT', 200);
      transaktionenAnwenden(stand, n.transaktionen, heute);
      stand.unlesbar = Math.min(99999, (stand.unlesbar || 0) + n.unlesbar);
      if (f.art === 'transaction' && (!stand.cursor_t || f.bis > stand.cursor_t)) stand.cursor_t = f.bis;
      if (f.zweck === 'status' && (!stand.cursor_v || f.bis > stand.cursor_v)) stand.cursor_v = f.bis;
    }
    if (erstabruf && stand.cursor_t) stand.cursor_v = stand.cursor_t; // der Erstabruf liest den aktuellen Status aller Provisionen der letzten 93 Tage
    if (aufrufe < AWIN_AUFRUFE_MAX) {
      try {
        const z = zahlungenNormalisieren(await lies(zahlungenUrl(publisherId)));
        if (!z) throw new AwinFehler('AWIN_ANTWORT_UNBEKANNT', 200);
        stand.zahlungen_lesbar = true;
        zahlungenAnwenden(stand, z);
      } catch (e) {
        // Rolle ohne „Full Access“: Auszahlungen nicht lesbar (Doku list-payments: 403). Kein Abbruch, die Karte erklärt den Weg über die Gutschrift von Hand.
        if (e instanceof AwinFehler && (e.art === 'KEIN_ZUGRIFF' || e.art === 'NICHT_GEFUNDEN')) stand.zahlungen_lesbar = false;
        else throw e;
      }
      for (const f of zahlungsFenster(stand, heute, 2)) {
        if (aufrufe >= AWIN_AUFRUFE_MAX) break;
        const n = transaktionenNormalisieren(await lies(transaktionenUrl(publisherId, f.von, f.bis, f.art)));
        if (!n) throw new AwinFehler('AWIN_ANTWORT_UNBEKANNT', 200);
        transaktionenAnwenden(stand, n.transaktionen, heute);
        const zz = stand.zahlungen.find((x) => x.id === f.zahlung_id);
        if (zz) zz.tx_gelesen = true;
      }
    }
    stand.fehler = null;
    stand.warten_bis = null;
  } catch (e) {
    if (!(e instanceof AwinFehler)) throw e;
    fehler = e.art;
    wo = e.wo || 'sonst';
    stand.fehler = { code: e.art, am: jetzt };
    if (e.art === 'AWIN_LIMIT') stand.warten_bis = plusSek(jetzt, Math.max(LIMIT_WARTEN_MIN_SEK, e.wartenSek || 0));
    else if (e.art === 'TOKEN_UNGUELTIG' || e.art === 'KEIN_ZUGRIFF' || e.art === 'NICHT_GEFUNDEN') stand.warten_bis = plusSek(jetzt, TOKEN_FEHLER_WARTEN_SEK);
    else stand.warten_bis = null;
    try { console.warn('awin_abruf ' + JSON.stringify({ code: e.art, status: e.status || 0, wo: e.wo || 'sonst', aufrufe, grund })); } catch { /* nichts */ }
  }
  stand.stand_am = jetzt;
  if (grund === 'knopf') stand.letzter_knopf = jetzt;
  try {
    await fs.commit([schreibe.setzen(standPfad(uid), stand, vorbedingungAus(standDok))]);
  } catch (e) {
    if (e instanceof FirestoreFehler && e.art === 'konflikt') return { ok: !fehler, fehler, wo, konflikt: true, stand }; // ein paralleler Lauf hat geschrieben: dessen Stand gilt
    throw e;
  }
  await meldungenSchreiben({ fs, uid, stand, heute, jetzt, fehler });
  return { ok: !fehler, fehler, wo, stand, aufrufe };
}

// Meldungen „zu prüfen“ (Datenvertrag regel/plattform-meldung.js, Sammlung plattform_meldungen): Auszahlung ohne Beleg (nach 14 Tagen), Verbindung gestört
// (Schlüssel, Zugriff). Gleiche ID für denselben Anlass (meldungId): nie doppelt; eine erledigte Meldung bleibt erledigt. Fehler brechen nichts ab.
const meldungPfad = (uid, id) => `users/${uid}/${MELDUNG_SAMMLUNG}/${id}`;
async function meldungAnlegen(fs, uid, m) {
  if (!m) return;
  try {
    const id = await meldungId(uid, m);
    const { erstellt_am, ...rest } = m;
    await fs.commit([schreibe.anlegen(meldungPfad(uid, id), { ...rest, erstellt_am: zeitstempel(erstellt_am) })]);
  } catch { /* gibt es schon (Konflikt) oder Schreibfehler: der nächste Lauf versucht es wieder */ }
}
async function meldungenSchreiben({ fs, uid, stand, heute, jetzt, fehler }) {
  for (const z of meldungenFaellig(stand, heute)) {
    await meldungAnlegen(fs, uid, meldungBauen({ art: MELDUNG_ART_AUSZAHLUNG, plattform: 'awin', ref: z.id, tag: z.tag, betragCent: z.cent, waehrung: z.w, jetzt }));
  }
  if (fehler === 'TOKEN_UNGUELTIG' || fehler === 'KEIN_ZUGRIFF' || fehler === 'NICHT_GEFUNDEN') {
    await meldungAnlegen(fs, uid, meldungBauen({ art: MELDUNG_ART_VERBINDUNG, plattform: 'awin', ref: `verbindung_${heute.slice(0, 7)}`, tag: heute, jetzt }));
  }
}
async function meldungErledigt(fs, uid, z, jetzt) {
  try {
    const m = meldungBauen({ art: MELDUNG_ART_AUSZAHLUNG, plattform: 'awin', ref: z.id, tag: z.tag, betragCent: z.cent, waehrung: z.w, jetzt });
    if (!m) return;
    await fs.commit([schreibe.aendern(meldungPfad(uid, await meldungId(uid, m)), { status: 'erledigt', erledigt_am: zeitstempel(jetzt) }, ['status', 'erledigt_am'], { exists: true })]);
  } catch { /* keine Meldung da (noch nicht fällig) oder Schreibfehler: der Nutzer kann sie selbst erledigen */ }
}

// ── Endpunkt ───────────────────────────────────────────────────────────────────────────────────────────
export async function regelAwin(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: false, maxZeichen: 12000 });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const uid = body.userId;
  const aktion = body.aktion;
  if (!AKTIONEN.includes(aktion)) return fehlerAntwort(400, 'AKTION_UNBEKANNT', cors);
  const jetzt = jetztIso(deps);
  const heute = heuteAus(deps, jetzt);
  try {
    const fs = await schichtFuer({ ...deps, budget: BUDGET_FIRESTORE });
    if (aktion === 'trennen') return await trennen({ fs, uid, cors, deps }); // immer erlaubt (Rückweg)
    if (!(await featureFuer(fs, uid))) return featureAusAntwort(cors);
    if (typeof deps.bremse === 'function' && (aktion === 'konten' || aktion === 'verbinden') && !deps.bremse(`awin|${aktion}|${uid}`, 10, 10 * 60 * 1000)) return fehlerAntwort(429, 'ZU_VIELE_VERSUCHE', cors);
    if (aktion === 'konten') return await konten({ body, cors, deps });
    if (aktion === 'verbinden') return await verbinden({ fs, uid, body, cors, deps, env, jetzt, heute });
    const gelesen = await fs.batchGet([cfgPfad(uid), standPfad(uid)]);
    const cfgDok = gelesen.get(cfgPfad(uid));
    const standDok = gelesen.get(standPfad(uid));
    const cfg = cfgDok && istObjekt(cfgDok.daten) ? cfgDok.daten : null;
    const verbunden = !!(cfg && cfg.enabled === true && PUBLISHER_MUSTER.test(String(cfg.publisher_id || '')) && cfg.token_ct && cfg.token_iv);
    if (aktion === 'status') {
      if (!verbunden) return antwort({ ok: true, verbunden: false }, 200, cors);
      const stand = standDok ? standBereinigen(standDok.daten, cfg.publisher_id, jetzt) : leererStand(cfg.publisher_id, jetzt);
      return antwort({ ok: true, verbunden: true, publisher_id: String(cfg.publisher_id), verbunden_am: cfg.verbunden_am || null, stand: standFuerApp(stand) }, 200, cors);
    }
    if (!verbunden) return fehlerAntwort(409, 'NICHT_VERBUNDEN', cors);
    if (aktion === 'jetzt_abrufen') {
      const alt = standDok && istObjekt(standDok.daten) && typeof standDok.daten.letzter_knopf === 'string' ? standDok.daten.letzter_knopf : null;
      if (alt && Date.parse(jetzt) - Date.parse(alt) < KNOPF_WARTEN_SEK * 1000) {
        const sek = Math.ceil((KNOPF_WARTEN_SEK * 1000 - (Date.parse(jetzt) - Date.parse(alt))) / 1000);
        return fehlerAntwort(429, 'ABRUF_WARTEN', cors, { warten_sek: sek });
      }
      let token;
      try { token = await entschluesseln(cfg.token_ct, cfg.token_iv, env && env.TOKEN_ENCRYPTION_KEY); } catch { return fehlerAntwort(409, 'NEU_VERBINDEN', cors); }
      const r = await abrufFuerKonto({ fs, uid, token, standDok, publisherId: String(cfg.publisher_id), deps, jetzt, heute, grund: 'knopf' });
      const neu = await fs.get(standPfad(uid));
      const stand = neu ? standBereinigen(neu.daten, cfg.publisher_id, jetzt) : r.stand;
      return antwort({ ok: true, verbunden: true, publisher_id: String(cfg.publisher_id), abruf: r.fehler ? { fehler: r.fehler, ...fehlerExtra(r.fehler) } : { fehler: null }, stand: standFuerApp(stand) }, 200, cors);
    }
    if (aktion === 'zuordnen' || aktion === 'zuordnung_loesen') return await zuordnen({ fs, uid, body, cors, deps, standDok, cfg, jetzt, aktion });
    return fehlerAntwort(400, 'AKTION_UNBEKANNT', cors);
  } catch (e) {
    if (e instanceof FirestoreFehler && e.art === 'konflikt') return fehlerAntwort(409, 'KONFLIKT', cors);
    try { console.error('regel_awin_fehler ' + JSON.stringify({ art: String(e && e.name || 'Error').slice(0, 40) })); } catch { /* nichts */ }
    return fehlerAntwort(500, 'SERVER_FEHLER', cors);
  }
}

function tokenAusBody(body) {
  const t = typeof body.awin_token === 'string' ? body.awin_token.trim() : '';
  return TOKEN_MUSTER.test(t) ? t : null;
}

// Schritt 1: Publisher-Konten des Tokens zur Auswahl (nichts gespeichert)
async function konten({ body, cors, deps }) {
  const token = tokenAusBody(body);
  if (!token) return fehlerAntwort(400, 'TOKEN_FORM', cors, { meldung: 'Bitte füge deinen AWIN-API-Schlüssel vollständig ein (ohne Leerzeichen).' });
  try {
    const liste = kontenNormalisieren(await awinGet(kontenUrl(), token, awinFetch(deps)));
    if (!liste) return fehlerAntwort(502, 'AWIN_ANTWORT_UNBEKANNT', cors, fehlerExtra('AWIN_ANTWORT_UNBEKANNT'));
    if (!liste.length) return fehlerAntwort(404, 'KEIN_PUBLISHER', cors, { meldung: 'Zu diesem Schlüssel gibt es kein Publisher-Konto. Kontolux verbindet nur Publisher-Konten (Affiliate).' });
    return antwort({ ok: true, konten: liste.map(({ id, name }) => ({ id, name })) }, 200, cors);
  } catch (e) {
    if (e instanceof AwinFehler) return fehlerAntwort(e.art === 'TOKEN_UNGUELTIG' ? 400 : 502, e.art, cors, fehlerExtra(e.art));
    throw e;
  }
}

// Schritt 2: genau eine Publisher-ID wählen, prüfen, verschlüsselt speichern, erster Abruf
async function verbinden({ fs, uid, body, cors, deps, env, jetzt, heute }) {
  const token = tokenAusBody(body);
  const publisherId = typeof body.publisher_id === 'string' || typeof body.publisher_id === 'number' ? String(body.publisher_id).trim() : '';
  if (!token) return fehlerAntwort(400, 'TOKEN_FORM', cors, { meldung: 'Bitte füge deinen AWIN-API-Schlüssel vollständig ein (ohne Leerzeichen).' });
  if (!PUBLISHER_MUSTER.test(publisherId)) return fehlerAntwort(400, 'PUBLISHER_FORM', cors, { meldung: 'Bitte wähle genau ein Publisher-Konto aus der Liste.' });
  if (body.hinweis_alle_konten !== true) return fehlerAntwort(400, 'HINWEIS_FEHLT', cors, { meldung: 'Bitte bestätige den Hinweis, dass der Schlüssel für alle deine AWIN-Konten gilt.' });
  if (!env || !env.TOKEN_ENCRYPTION_KEY) return fehlerAntwort(503, 'SCHLUESSEL_FEHLT', cors);
  let liste;
  try {
    liste = kontenNormalisieren(await awinGet(kontenUrl(), token, awinFetch(deps)));
  } catch (e) {
    if (e instanceof AwinFehler) return fehlerAntwort(e.art === 'TOKEN_UNGUELTIG' ? 400 : 502, e.art, cors, fehlerExtra(e.art));
    throw e;
  }
  if (!liste) return fehlerAntwort(502, 'AWIN_ANTWORT_UNBEKANNT', cors, fehlerExtra('AWIN_ANTWORT_UNBEKANNT'));
  if (!liste.some((k) => k.id === publisherId)) return fehlerAntwort(400, 'PUBLISHER_NICHT_IM_TOKEN', cors, { meldung: 'Diese Publisher-ID gehört nicht zu deinem Schlüssel. Bitte wähle ein Konto aus der Liste.' });
  const { ct, iv } = await verschluesseln(token, env.TOKEN_ENCRYPTION_KEY);
  const gelesen = await fs.batchGet([cfgPfad(uid), standPfad(uid)]);
  const altCfg = gelesen.get(cfgPfad(uid));
  const altStand = gelesen.get(standPfad(uid));
  const cfg = { plattform: 'awin', enabled: true, publisher_id: publisherId, token_ct: ct, token_iv: iv, verbunden_am: jetzt, hinweis_alle_konten_am: jetzt, version: 1 };
  const writes = [schreibe.setzen(cfgPfad(uid), cfg, vorbedingungAus(altCfg))];
  // Andere Publisher-ID als vorher: alter Stand gilt nicht mehr (Zuordnungen gehörten zur alten ID); gleiche ID: Stand bleibt
  const altId = altStand && istObjekt(altStand.daten) ? String(altStand.daten.publisher_id || '') : '';
  if (altStand && altId !== publisherId) writes.push(schreibe.loeschen(standPfad(uid)));
  await fs.commit(writes);
  if (deps.kv) { try { await deps.kv.put(KV_PRAEFIX + uid, '1'); } catch { /* der Nutzer steht trotzdem im Stand; Knopf geht */ } }
  const standDok = altStand && altId === publisherId ? await fs.get(standPfad(uid)) : null;
  const r = await abrufFuerKonto({ fs, uid, token, standDok, publisherId, deps, jetzt, heute, grund: 'verbinden' });
  // Live-Test (awin-api.js, accessToken): Dieselbe Kontenliste hat den Schlüssel im Kopf eben angenommen. Lehnt AWIN direkt danach mit 401 ab, liegt es eher am Weg
  // (Kopf statt Adresse) als am Schlüssel. Nur Codes ins Log, nie Schlüssel oder Adresse.
  if (r.fehler === 'TOKEN_UNGUELTIG') { try { console.warn('awin_kopf_verdacht ' + JSON.stringify({ wo: r.wo || 'sonst', status: 401 })); } catch { /* nichts */ } }
  return antwort({ ok: true, verbunden: true, publisher_id: publisherId, abruf: r.fehler ? { fehler: r.fehler, ...fehlerExtra(r.fehler) } : { fehler: null }, stand: standFuerApp(r.stand) }, 200, cors);
}

// Trennen: Schlüssel und Stand löschen, Abrufliste austragen. Belege und Meldungen bleiben. Idempotent.
async function trennen({ fs, uid, cors, deps }) {
  await fs.commit([schreibe.loeschen(cfgPfad(uid)), schreibe.loeschen(standPfad(uid))]);
  if (deps.kv) { try { await deps.kv.delete(KV_PRAEFIX + uid); } catch { /* der Cron räumt Konten ohne Schlüssel ab */ } }
  return antwort({ ok: true, verbunden: false, hinweis: 'Lösche den Schlüssel auch in AWIN unter „API credentials“, dann ist er überall ungültig.' }, 200, cors);
}

// Zuordnung Auszahlung ↔ Beleg (Gutschrift oder Bankeingang, schon als Einnahme gebucht). Bucht nichts. Abweichender Betrag nur mit ausdrücklicher Bestätigung.
async function zuordnen({ fs, uid, body, cors, deps, standDok, cfg, jetzt, aktion }) {
  const zahlungId = String(body.zahlung_id || '');
  if (!ZAHLUNG_MUSTER.test(zahlungId)) return fehlerAntwort(400, 'FORM', cors);
  if (!standDok) return fehlerAntwort(404, 'ZAHLUNG_UNBEKANNT', cors);
  const stand = standBereinigen(standDok.daten, cfg.publisher_id, jetzt);
  const z = stand.zahlungen.find((x) => x.id === zahlungId);
  if (!z) return fehlerAntwort(404, 'ZAHLUNG_UNBEKANNT', cors);
  if (aktion === 'zuordnung_loesen') {
    z.beleg_id = null; z.zugeordnet_am = null; z.abweichung_bestaetigt = false;
  } else {
    const belegId = String(body.beleg_id || '');
    if (!BELEG_MUSTER.test(belegId)) return fehlerAntwort(400, 'FORM', cors);
    if (stand.zahlungen.some((x) => x.id !== zahlungId && x.beleg_id === belegId)) return fehlerAntwort(409, 'BELEG_SCHON_ZUGEORDNET', cors, { meldung: 'Dieser Beleg gehört schon zu einer anderen AWIN-Auszahlung.' });
    const b = await fs.get(belegPfad(uid, belegId));
    const d = b && istObjekt(b.daten) ? b.daten : null;
    if (!d) return fehlerAntwort(404, 'BELEG_UNBEKANNT', cors);
    if (d.typ !== 'rechnung_ausgehend' || d.storniert === true || d.status === 'storniert') return fehlerAntwort(400, 'BELEG_KEINE_EINNAHME', cors, { meldung: 'Bitte wähle einen Beleg, der als Einnahme gebucht ist (die Gutschrift von AWIN oder den Geldeingang).' });
    const p = zuordnungPruefen(z, centAus(typeof d.betrag === 'number' ? d.betrag : String(d.betrag ?? '')));
    if (!p.passt && body.abweichung_bestaetigt !== true) return fehlerAntwort(409, 'BETRAG_WEICHT_AB', cors, { art: p.art, differenz_cent: p.differenz_cent ?? null, meldung: 'Der Betrag des Belegs passt nicht zur Auszahlung. Prüfe die Gutschrift. Ordne nur zu, wenn du sicher bist, dass es dieselbe Zahlung ist.' });
    z.beleg_id = belegId; z.zugeordnet_am = jetzt; z.abweichung_bestaetigt = !p.passt;
  }
  await fs.commit([schreibe.setzen(standPfad(uid), stand, vorbedingungAus(standDok))]);
  if (aktion === 'zuordnen') await meldungErledigt(fs, uid, z, jetzt);
  return antwort({ ok: true, stand: standFuerApp(stand) }, 200, cors);
}

// ── Cron (alle 3 Stunden, Zeitplan wie der SumUp-Abruf) ─────────────────────────────────────────────────
// Konten aus der KV-Liste (Schlüssel je Nutzer, idempotent), reihum höchstens CRON_KONTEN_MAX je Lauf. Ein Fehler bei einem Konto stoppt die anderen nicht.
export async function awinCronLauf(deps) {
  const kv = deps.kv;
  if (!kv || typeof kv.list !== 'function') return { konten: 0 };
  const uids = [];
  let cursor;
  for (let seite = 0; seite < 20; seite++) {
    const r = await kv.list({ prefix: KV_PRAEFIX, ...(cursor ? { cursor } : {}) });
    for (const k of r.keys || []) { const u = k.name.slice(KV_PRAEFIX.length); if (/^[A-Za-z0-9]{6,128}$/.test(u)) uids.push(u); }
    if (r.list_complete !== false || !r.cursor) break;
    cursor = r.cursor;
  }
  if (!uids.length) return { konten: 0 };
  uids.sort();
  const letzter = (await kv.get(KV_CURSOR)) || '';
  const start = uids.findIndex((u) => u > letzter);
  const reihe = start < 0 ? uids : [...uids.slice(start), ...uids.slice(0, start)];
  const auswahl = reihe.slice(0, CRON_KONTEN_MAX);
  let bearbeitet = 0;
  let configFs;
  try { configFs = await schichtFuer({ ...deps, budget: 2 }); } catch { return { konten: 0 }; }
  const cfgRoh = await configFs.get(CONFIG_PFAD).catch(() => null);
  const configGesamt = configBereinigen(cfgRoh ? cfgRoh.daten : null);
  for (const uid of auswahl) {
    try {
      if (!featureAktiv(configFuerKonto(configGesamt, uid), FEATURE_AWIN)) continue; // Schalter aus: nichts abfragen (Liste bleibt, damit Einschalten ohne Neu-Verbinden wirkt)
      const jetzt = jetztIso(deps);
      const fs = await schichtFuer({ ...deps, budget: BUDGET_FIRESTORE });
      const gelesen = await fs.batchGet([cfgPfad(uid), standPfad(uid)]);
      const cfgDok = gelesen.get(cfgPfad(uid));
      const cfg = cfgDok && istObjekt(cfgDok.daten) ? cfgDok.daten : null;
      if (!cfg || cfg.enabled !== true || !cfg.token_ct) { await kv.delete(KV_PRAEFIX + uid).catch(() => {}); continue; } // getrennt: austragen
      const token = await entschluesseln(cfg.token_ct, cfg.token_iv, deps.tokenSchluessel);
      await abrufFuerKonto({ fs, uid, token, standDok: gelesen.get(standPfad(uid)), publisherId: String(cfg.publisher_id), deps, jetzt, heute: heuteAus(deps, jetzt), grund: 'cron' });
      bearbeitet++;
    } catch (e) {
      try { console.warn('awin_cron_konto ' + JSON.stringify({ art: String(e && e.name || 'Error').slice(0, 40) })); } catch { /* nichts */ }
    }
  }
  await kv.put(KV_CURSOR, auswahl[auswahl.length - 1]).catch(() => {});
  return { konten: bearbeitet };
}

