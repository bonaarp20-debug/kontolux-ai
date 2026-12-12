// regel/kv-altbestand.js (Gesamtcheck rest-1, 12.12.2026): einmal nötige, NUR LESENDE Prüfung vor dem Löschen der alten Cloudflare-KV-Kopien
// (PROFIL_KV, ABO_KV, PDF_RESULTS). Seit dem EU-Umzug (09.12.2026, regel/eu-speicher.js) liegt live alles im Durable Object mit jurisdiction eu;
// die alten KV-Namensräume sollen bis 31.12.2026 gelöscht werden (Datenschutzerklärung, Gegenlesung P12-02/P10 M5).
// Je Namensraum loggt die Prüfung NUR ZAHLEN: Übernahme-Merker im EU-Speicher vorhanden (ja/nein), Anzahl Schlüssel im alten KV, davon im EU-Speicher
// vorhanden, Anzahl Einträge im EU-Speicher. Nie Schlüsselnamen oder Werte. Sie liest keine Werte, schreibt nichts, löscht nichts und löst die
// Übernahme im EU-Speicher nicht aus (eigene Leseaktionen 'pruefstand' und 'pruefliste').
// Zeitplan: im stündlichen Cron (LOESCH_CRON, 30 * * * *), aber nur einmal am Tag (Lauf um 03:30 UTC) und nur bis KV_ALTBESTAND_BIS; danach still.
import { NAMENSRAEUME } from './eu-speicher.js';

export const KV_ALTBESTAND_BIS = '2026-12-31';
export const KV_ALTBESTAND_STUNDE_UTC = 3;
const SEITEN_MAX = 200; // höchstens 200 Seiten zu 1000 Schlüsseln je Namensraum (Schutz vor Endlosschleifen); mehr wird als unvollständig gemeldet

export function kvAltbestandFaellig(jetzt = new Date()) {
  const d = jetzt instanceof Date ? jetzt : new Date(jetzt);
  if (Number.isNaN(d.getTime())) return false;
  return d.toISOString().slice(0, 10) <= KV_ALTBESTAND_BIS && d.getUTCHours() === KV_ALTBESTAND_STUNDE_UTC;
}

async function euRufen(bindung, raum, auftrag) {
  const eu = bindung.jurisdiction('eu');
  const res = await eu.get(eu.idFromName(raum)).fetch('https://eu-speicher/', { method: 'POST', body: JSON.stringify({ raum, ...auftrag }) });
  if (!res.ok) throw new Error('EU-Speicher ' + res.status);
  return res.json();
}

// Ein Namensraum: { raum, merker, alt, davon_im_eu, eu, vollstaendig } (nur Zahlen und Wahrheitswerte)
async function raumPruefen(rohEnv, raum) {
  const ergebnis = { raum, merker: null, alt: null, davon_im_eu: null, eu: null, vollstaendig: true };
  const alt = rohEnv[raum];
  if (!alt || typeof alt.list !== 'function') { ergebnis.fehler = 'alt_fehlt'; return ergebnis; }
  const stand = await euRufen(rohEnv.EU_SPEICHER, raum, { op: 'pruefstand' });
  ergebnis.merker = stand.merker === true;
  ergebnis.eu = Number(stand.anzahl) || 0;
  // EU-Schlüssel seitenweise in eine Menge (nur im Speicher dieses Laufs)
  const imEu = new Set();
  let cursor; let seiten = 0;
  do {
    const s = await euRufen(rohEnv.EU_SPEICHER, raum, { op: 'pruefliste', cursor, limit: 1000 });
    for (const k of Array.isArray(s.schluessel) ? s.schluessel : []) imEu.add(k);
    cursor = s.cursor; seiten++;
  } while (cursor && seiten < SEITEN_MAX);
  if (cursor) ergebnis.vollstaendig = false;
  // Alter KV: nur list (Schlüssel), keine Werte
  let n = 0; let treffer = 0; let kvCursor; seiten = 0;
  do {
    const s = await alt.list(kvCursor ? { cursor: kvCursor } : {});
    for (const e of (s && Array.isArray(s.keys)) ? s.keys : []) { n++; if (imEu.has(e.name)) treffer++; }
    kvCursor = s && !s.list_complete ? s.cursor : undefined; seiten++;
  } while (kvCursor && seiten < SEITEN_MAX);
  if (kvCursor) ergebnis.vollstaendig = false;
  ergebnis.alt = n; ergebnis.davon_im_eu = treffer;
  return ergebnis;
}

export async function kvAltbestandPruefen(rohEnv, { log = (...a) => console.log(...a), jetzt = new Date(), immer = false } = {}) {
  if (!immer && !kvAltbestandFaellig(jetzt)) return null;
  if (!rohEnv || rohEnv.SPEICHER_EU !== 'an' || !rohEnv.EU_SPEICHER) { log('[kv-altbestand]', JSON.stringify({ aktiv: false })); return []; }
  const alle = [];
  for (const raum of NAMENSRAEUME) {
    let e;
    try { e = await raumPruefen(rohEnv, raum); } catch (err) { e = { raum, fehler: 'lesefehler' }; }
    alle.push(e);
    log('[kv-altbestand]', JSON.stringify(e)); // nur Zahlen, Namensraum und Wahrheitswerte
  }
  return alle;
}
