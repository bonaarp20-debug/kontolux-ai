// regel/awin-api.js: AWIN-Anbindung (Zweig awin, 06.12.2026). Nur die HTTP-Aufrufe an AWIN, ohne Speicher. Der Token geht NUR im Kopf „Authorization: Bearer“ mit,
// nie in der Adresse, nie in Logs, nie in Fehlertexten.
// Belegt (abgerufen 06.12.2026):
//   - Token: persönlicher Zugriffs-Token (PAT oder „Classic Token“) von der Seite „API credentials“; „Send your PAT in the Authorization header of every request“;
//     der Token gehört dem Nutzer und gilt für jedes Konto, das er sieht (help.awin.com/apidocs/api-authentication). OAuth2 nennt die Seite nicht.
//   - Legacy-API (Basis https://api.awin.com): GET /accounts (type=publisher), GET /publishers/{id}/transactions/ mit startDate, endDate (höchstens 31 Tage),
//     timezone, dateType transaction|validation (help.awin.com/apidocs/returns-a-list-of-transactions-for-a-given-publisher, …/returns-information-about-accounts-for-a-given-user).
//   - Neue API (Basis https://api.awin.com/public): GET /v1/publishers/{id}/payments (limit 1–100, offset), braucht die Rolle „Full Access“, sonst 403 (help.awin.com/apidocs/list-payments).
//   - Grenzen: Legacy 20 Aufrufe je Minute und Nutzer, neue API 5 je Sekunde; 429 mit Retry-After (help.awin.com/apidocs/introduction-to-awins-apis, …/response-codes).
// accessToken (Gegenlesung 06.12.2026): Die Referenzseiten einzelner Endpunkte (z. B. Transaktionen) führen zusätzlich einen Pflicht-Parameter accessToken in der Adresse.
// Die Seite zur Authentifizierung nennt nur den Kopf („Send your PAT in the Authorization header of every request“, kein Wort zu accessToken), ebenso success.awin.com
// „How do I generate my publisher API access token“ („include your token in the HTTP headers“, Authorization: Bearer). Wir schicken den Token darum NUR im Kopf.
// Live-Test: Nimmt AWIN die Kontenliste mit dem Kopf an, lehnt aber direkt danach die Transaktionen mit 401 ab, schreibt awin.js „awin_kopf_verdacht“ (nur Codes,
// Endpunktart „wo“, Status) ins Log; dann ist zu entscheiden (der Token in der Adresse wäre schlechter: Logs von Zwischenstellen).
// Weiterleitungen werden nicht verfolgt (redirect: 'manual'), damit der Kopf mit dem Token nie bei einem anderen Host landet; eine 3xx-Antwort gilt als unbekannte Antwort.

export const AWIN_BASIS = 'https://api.awin.com';
export const AWIN_BASIS_NEU = 'https://api.awin.com/public';
export const ZEITZONE = 'Europe/Berlin';
export const FENSTER_TAGE_MAX = 31;

export class AwinFehler extends Error {
  // art: TOKEN_UNGUELTIG (401) | KEIN_ZUGRIFF (403) | NICHT_GEFUNDEN (404) | AWIN_LIMIT (429) | AWIN_NICHT_ERREICHBAR (5xx, Netz) | AWIN_ANTWORT_UNBEKANNT | AWIN_ANFRAGE (400/422)
  // wo: Endpunktart (konten | transaktionen | zahlungen | sonst), nur für Logs; nie die Adresse selbst
  constructor(art, status = 0, wartenSek = null, wo = 'sonst') {
    super(art);
    this.name = 'AwinFehler';
    this.art = art;
    this.status = status;
    this.wartenSek = wartenSek;
    this.wo = wo;
  }
}

export function fehlerArtAusStatus(status) {
  if (status === 401) return 'TOKEN_UNGUELTIG';
  if (status === 403) return 'KEIN_ZUGRIFF';
  if (status === 404) return 'NICHT_GEFUNDEN';
  if (status === 429) return 'AWIN_LIMIT';
  if (status === 400 || status === 422) return 'AWIN_ANFRAGE';
  if (status >= 300 && status < 400) return 'AWIN_ANTWORT_UNBEKANNT'; // Weiterleitung: nicht verfolgt
  return 'AWIN_NICHT_ERREICHBAR';
}

function wartezeit(res) {
  const roh = res && res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : null;
  const n = Number.parseInt(String(roh || ''), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 24 * 3600) : null;
}

// Endpunktart aus der Adresse (nur der Pfad, ohne Abfrage), für Logs
export function endpunktArt(url) {
  let pfad = '';
  try { pfad = new URL(String(url)).pathname; } catch { return 'sonst'; }
  if (pfad === '/accounts') return 'konten';
  if (/\/transactions\/?$/.test(pfad)) return 'transaktionen';
  if (/\/payments$/.test(pfad)) return 'zahlungen';
  return 'sonst';
}

// Ein GET mit Token im Kopf. Liefert das JSON oder wirft AwinFehler. fetchFn ist in Tests eine Attrappe (keine echte AWIN-Anfrage).
export async function awinGet(url, token, fetchFn) {
  const wo = endpunktArt(url);
  if (typeof token !== 'string' || !token) throw new AwinFehler('TOKEN_UNGUELTIG', 0, null, wo);
  let res;
  try {
    res = await fetchFn(url, { method: 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  } catch {
    throw new AwinFehler('AWIN_NICHT_ERREICHBAR', 0, null, wo);
  }
  if (!res || !res.ok) {
    const status = res ? res.status : 0;
    throw new AwinFehler(fehlerArtAusStatus(status), status, wartezeit(res), wo);
  }
  try {
    return await res.json();
  } catch {
    throw new AwinFehler('AWIN_ANTWORT_UNBEKANNT', res.status, null, wo);
  }
}

const zweistellig = (n) => String(n).padStart(2, '0');
// YYYY-MM-DD + Uhrzeit im Format der Doku „yyyy-MM-ddThh:mm:ss“
export const startZeit = (tag) => `${tag}T00:00:00`;
export const endZeit = (tag) => `${tag}T23:59:59`;

export function tagPlus(tag, tage) {
  const d = new Date(`${tag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return `${d.getUTCFullYear()}-${zweistellig(d.getUTCMonth() + 1)}-${zweistellig(d.getUTCDate())}`;
}
export function tageZwischen(von, bis) {
  return Math.round((Date.parse(`${bis}T12:00:00Z`) - Date.parse(`${von}T12:00:00Z`)) / 86400000);
}

// Adresse der Transaktionsliste. Fenster von..bis (Tage, beide inklusive) darf höchstens 31 Tage umfassen (wirft sonst, Programmierfehler).
export function transaktionenUrl(publisherId, von, bis, dateType = 'transaction') {
  if (!/^[0-9]{1,20}$/.test(String(publisherId))) throw new Error('publisherId');
  if (!['transaction', 'validation'].includes(dateType)) throw new Error('dateType');
  if (tageZwischen(von, bis) < 0 || tageZwischen(von, bis) > FENSTER_TAGE_MAX - 1) throw new Error('Fenster');
  const q = new URLSearchParams({ startDate: startZeit(von), endDate: endZeit(bis), timezone: ZEITZONE, dateType });
  return `${AWIN_BASIS}/publishers/${publisherId}/transactions/?${q.toString()}`;
}

export const kontenUrl = () => `${AWIN_BASIS}/accounts?type=publisher`;
export const zahlungenUrl = (publisherId, limit = 25) => {
  if (!/^[0-9]{1,20}$/.test(String(publisherId))) throw new Error('publisherId');
  return `${AWIN_BASIS_NEU}/v1/publishers/${publisherId}/payments?limit=${Math.max(1, Math.min(100, limit))}&offset=0`;
};
