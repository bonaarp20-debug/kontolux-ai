// GC-P01-02 (Gesamtcheck, Freigabe-Claim): Die Firestore- und Storage-Regeln verlangen beim Schreiben den Custom Claim freigegeben: true.
// Diesen Claim setzt nur der Worker, und nur für Konten, die seine Prüfungen bestanden haben (kein Status „wartet“/„abgelehnt“, keine
// Wegwerf-Adresse, nicht gesperrt, Adresse bestätigt; neue Konten vorher durch IP-Zähler und VPN-Prüfung in kontenZaehlen).
// Drei Wege setzen ihn (Entzug: Ablehnen und jede Sperre über kontoSperren):
//   1. /freigabe-status (die App ruft es bei jedem Start, wenn ihr Token den Claim nicht trägt) über freigabeClaimSichern im Worker;
//   2. /admin/freigabe-claim (Notweg für einen einzelnen Kunden, mit Grund im Admin-Protokoll). Die normale Admin-Freigabe (Knopf bzw.
//      Mail-Link) setzt nur den Status „frei“; den Claim holt danach die App über /freigabe-status;
//   3. /admin/freigabe-nachtrag (einmaliger Nachtrag für alle Bestandskonten, seitenweise, Standard Trockenlauf).
// Dieses Modul ist rein bis auf den übergebenen fetch: keine globalen Zustände, damit es ohne Worker testbar ist.
// Custom Claims liegen im Feld customAttributes (JSON-String, höchstens 1000 Bytes). accounts:update ersetzt das GANZE Feld; deshalb wird
// immer gelesen, zusammengeführt und nur bei einer Änderung geschrieben (vorhandene Claims, z. B. künftige Rollen, bleiben erhalten).

export const FREIGABE_CLAIM = 'freigegeben';
const CLAIM_MAX_BYTES = 1000;
const IDT = 'https://identitytoolkit.googleapis.com/v1';
const PROJEKT = 'kontolux-ai';

// customAttributes (String, leer oder JSON-Objekt) -> Objekt; alles Unlesbare gilt als leer, damit ein kaputter Wert nie zum Absturz führt
export function claimsLesen(customAttributes) {
  if (!customAttributes || typeof customAttributes !== 'string') return {};
  try {
    const o = JSON.parse(customAttributes);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch (e) { return {}; }
}

export function hatFreigabeClaim(customAttributes) {
  return claimsLesen(customAttributes)[FREIGABE_CLAIM] === true;
}

// Neuer customAttributes-String mit (wert true) bzw. ohne (wert false) Freigabe-Claim; null, wenn sich nichts ändert
export function claimsMitFreigabe(customAttributes, wert) {
  const alt = claimsLesen(customAttributes);
  if (wert === true && alt[FREIGABE_CLAIM] === true) return null;
  if (wert !== true && !(FREIGABE_CLAIM in alt)) return null;
  const neu = { ...alt };
  if (wert === true) neu[FREIGABE_CLAIM] = true; else delete neu[FREIGABE_CLAIM];
  const text = JSON.stringify(neu);
  if (new TextEncoder().encode(text).length > CLAIM_MAX_BYTES) throw new Error('customAttributes zu groß');
  return text;
}

// Bestätigte Adresse wie verifyFirebaseToken im Worker: echtes Firebase-Flag oder Google-Anbieter mit derselben Adresse (SEC-F3 N-C)
export function adresseBestaetigt(nutzer) {
  if (!nutzer) return false;
  if (nutzer.emailVerified === true) return true;
  const email = String(nutzer.email || '').toLowerCase();
  return !!email && (nutzer.providerUserInfo || []).some((p) => p && p.providerId === 'google.com' && String(p.email || '').toLowerCase() === email);
}

// Entscheidung, ob ein Konto den Claim bekommt. status: KV status:<uid> (null, 'frei', 'wartet', 'abgelehnt'); wegwerf: istWegwerfMail(email)
export function freigabeEntscheiden({ status = null, gesperrt = false, bestaetigt = false, wegwerf = false } = {}) {
  if (gesperrt) return { frei: false, grund: 'gesperrt' };
  if (status === 'wartet') return { frei: false, grund: 'wartet' };
  if (status === 'abgelehnt') return { frei: false, grund: 'abgelehnt' };
  if (wegwerf) return { frei: false, grund: 'wegwerf' };
  if (!bestaetigt) return { frei: false, grund: 'unbestaetigt' };
  return { frei: true, grund: null };
}

// Setzt (wert true) oder entfernt den Claim. vorhanden: customAttributes, wenn schon bekannt (sonst accounts:lookup).
// Rückgabe { geaendert }. Wirft bei HTTP-Fehlern (Aufrufer entscheidet, ob das den Vorgang abbricht).
export async function freigabeClaimSchreiben(uid, wert, { fetchFn, authToken, vorhanden } = {}) {
  let alt = vorhanden;
  if (alt === undefined) {
    const res = await fetchFn(`${IDT}/accounts:lookup`, { method: 'POST', headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: [uid] }) });
    if (!res.ok) throw new Error(`accounts:lookup ${res.status}`);
    const daten = await res.json().catch(() => ({}));
    if (!daten.users || !daten.users[0]) throw new Error('Konto nicht gefunden');
    alt = daten.users[0].customAttributes || '';
  }
  const neu = claimsMitFreigabe(alt, wert);
  if (neu === null) return { geaendert: false };
  const res = await fetchFn(`${IDT}/accounts:update`, { method: 'POST', headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: uid, customAttributes: neu }) });
  if (!res.ok) throw new Error(`accounts:update ${res.status}`);
  return { geaendert: true };
}

// Eine Seite des Nachtrags für Bestandskonten (accounts:batchGet wie listUsers des Admin SDK, mit nextPageToken).
// deps: { fetchFn, authToken, statusLesen(uid) -> Promise<string|null>, istWegwerf(email) -> bool, stichtagMs (FREIGABE_ZAEHLEN_AB als ms, sonst NaN) }
// Gegenlesung B6: Konten, die ab dem Stichtag angelegt wurden, überspringt der Nachtrag (Grund 'nach_stichtag'). Sie bekommen den Claim nur über
// /freigabe-status, nachdem IP-Zähler und VPN-Prüfung gelaufen sind; sonst ließe sich die Zählung über den Nachtrag umgehen. Altkonten davor
// sind der Zweck des Nachtrags. Ohne gültigen Stichtag gilt die Sonderregel nicht.
// trocken: nichts schreiben, nur zählen. Rückgabe: Zähler, übersprungene Konten mit Grund (zur Prüfung von Hand), nächste Seite.
export async function nachtragSeite({ seite = '', trocken = true, groesse = 100 } = {}, deps) {
  const q = new URLSearchParams({ maxResults: String(Math.min(Math.max(groesse | 0, 1), 500)) });
  if (seite) q.set('nextPageToken', seite);
  // fetch nie als Methode aufrufen (deps.fetchFn(…)): Workers werfen dann „Illegal invocation“ (live 12.12.2026)
  const { fetchFn } = deps;
  const res = await fetchFn(`${IDT}/projects/${PROJEKT}/accounts:batchGet?${q}`, { headers: { Authorization: `Bearer ${deps.authToken}` } });
  if (!res.ok) throw new Error(`accounts:batchGet ${res.status}`);
  const daten = await res.json().catch(() => ({}));
  const bericht = { geprueft: 0, schon: 0, gesetzt: 0, uebersprungen: {}, liste: [], fehler: 0, naechsteSeite: daten.nextPageToken || '' };
  for (const u of daten.users || []) {
    if (!u || !u.localId) continue;
    bericht.geprueft++;
    if (hatFreigabeClaim(u.customAttributes)) { bericht.schon++; continue; }
    if (Number.isFinite(deps.stichtagMs) && Number(u.createdAt) >= deps.stichtagMs) {
      bericht.uebersprungen.nach_stichtag = (bericht.uebersprungen.nach_stichtag || 0) + 1;
      bericht.liste.push({ uid: u.localId, email: u.email || null, grund: 'nach_stichtag' });
      continue;
    }
    const e = freigabeEntscheiden({
      status: await deps.statusLesen(u.localId),
      gesperrt: u.disabled === true,
      bestaetigt: adresseBestaetigt(u),
      wegwerf: deps.istWegwerf(u.email),
    });
    if (!e.frei) {
      bericht.uebersprungen[e.grund] = (bericht.uebersprungen[e.grund] || 0) + 1;
      bericht.liste.push({ uid: u.localId, email: u.email || null, grund: e.grund });
      continue;
    }
    if (trocken) { bericht.gesetzt++; continue; }
    try {
      const r = await freigabeClaimSchreiben(u.localId, true, { fetchFn: deps.fetchFn, authToken: deps.authToken, vorhanden: u.customAttributes || '' });
      if (r.geaendert) bericht.gesetzt++; else bericht.schon++;
    } catch (err) {
      bericht.fehler++;
      bericht.liste.push({ uid: u.localId, email: u.email || null, grund: 'fehler' });
    }
  }
  return bericht;
}
