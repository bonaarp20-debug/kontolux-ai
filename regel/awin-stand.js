// regel/awin-stand.js: AWIN-Anbindung (Zweig awin, 06.12.2026). Rein: der gespeicherte Stand users/{uid}/awin_stand/aktuell und wie neue Abrufergebnisse ihn ändern.
// Buchungsregel (für alle Affiliate-Netzwerke, docs/roadmap-endspurt/15-awin-entwurf.md): Provisionen sind nur „erwartet“. Der Stand bucht nichts und wirkt nicht auf
// EÜR oder Voranmeldung. Die Einnahme entsteht erst aus der Gutschrift bzw. Auszahlung am Tag des Geldeingangs (§ 11 Abs. 1 EStG), über den normalen Beleg.
// Idempotenz: jede Transaktion steht unter ihrer AWIN-Kennung (Schlüssel 't'+id). Derselbe Abruf zweimal ergibt denselben Stand (Test „Doppelabruf“).
import { tagPlus, tageZwischen, FENSTER_TAGE_MAX } from './awin-api.js';

export const STAND_VERSION = 1;
export const OFFEN_MAX = 4000; // Grenze gegen ein zu großes Dokument (Firestore 1 MiB); darüber werden die ältesten weggelassen und gekuerzt gesetzt
export const BEZAHLT_MAX = 3000;
export const ABGELEHNT_TAGE = 120;
export const ABGELEHNT_MAX = 400;
export const ZAHLUNGEN_MAX = 36;
export const ERSTABRUF_TAGE = 93; // drei Fenster zu 31 Tagen
export const UEBERLAPPUNG_TAGE = 2;
export const NACHPRUEFEN_AB_TAGEN = 45; // bestätigte, noch nicht bezahlte Provisionen älter als das werden einmal je Lauf nachgeprüft
export const MELDUNG_FRIST_TAGE = 14; // Auszahlung ohne zugeordneten Beleg: nach 14 Tagen Hinweis „zu prüfen“

const schluessel = (id) => `t${id}`;
const istObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function leererStand(publisherId, jetzt) {
  return {
    version: STAND_VERSION,
    publisher_id: String(publisherId),
    erstellt_am: jetzt,
    stand_am: null,
    cursor_t: null, // letzter Tag, bis zu dem neue Transaktionen gelesen sind (dateType transaction)
    cursor_v: null, // letzter Tag, bis zu dem Statuswechsel gelesen sind (dateType validation)
    offen: {},
    abgelehnt: {},
    bezahlt: {},
    zahlungen: [],
    zahlungen_lesbar: null,
    unlesbar: 0,
    gekuerzt: false,
    fehler: null,
    warten_bis: null,
    letzter_knopf: null,
  };
}

// Gelesenen Stand absichern (fehlende oder kaputte Felder auf leer), damit ein altes oder beschädigtes Dokument nie einen Fehler auslöst
export function standBereinigen(roh, publisherId, jetzt) {
  const s = leererStand(publisherId, jetzt);
  if (!istObj(roh) || String(roh.publisher_id || '') !== String(publisherId)) return s; // andere Publisher-ID: alter Stand gilt nicht
  for (const k of ['erstellt_am', 'stand_am', 'cursor_t', 'cursor_v', 'warten_bis', 'letzter_knopf']) if (typeof roh[k] === 'string') s[k] = roh[k];
  for (const k of ['offen', 'abgelehnt', 'bezahlt']) if (istObj(roh[k])) s[k] = roh[k];
  if (Array.isArray(roh.zahlungen)) s.zahlungen = roh.zahlungen.filter(istObj);
  if (typeof roh.zahlungen_lesbar === 'boolean') s.zahlungen_lesbar = roh.zahlungen_lesbar;
  if (Number.isSafeInteger(roh.unlesbar)) s.unlesbar = roh.unlesbar;
  s.gekuerzt = roh.gekuerzt === true;
  if (istObj(roh.fehler) && typeof roh.fehler.code === 'string') s.fehler = { code: roh.fehler.code.slice(0, 40), am: typeof roh.fehler.am === 'string' ? roh.fehler.am : null };
  return s;
}

// Fenster für einen Lauf. Ergebnis: [{ art: 'transaction'|'validation', von, bis, zweck }], höchstens max Einträge, älteste zuerst.
export function fensterPlanen(stand, heute, max = 6) {
  const plan = [];
  const stueckeln = (von, bis, art, zweck, grenze) => {
    let a = von;
    let n = 0;
    while (tageZwischen(a, bis) >= 0 && n < grenze) {
      const e = tageZwischen(a, bis) > FENSTER_TAGE_MAX - 1 ? tagPlus(a, FENSTER_TAGE_MAX - 1) : bis;
      plan.push({ art, von: a, bis: e, zweck });
      a = tagPlus(e, 1);
      n++;
    }
  };
  if (!stand.cursor_t) {
    stueckeln(tagPlus(heute, -(ERSTABRUF_TAGE - 1)), heute, 'transaction', 'erstabruf', 3);
  } else {
    stueckeln(tagPlus(stand.cursor_t, -UEBERLAPPUNG_TAGE), heute, 'transaction', 'neu', 2);
    stueckeln(tagPlus(stand.cursor_v || stand.cursor_t, -UEBERLAPPUNG_TAGE), heute, 'validation', 'status', 2);
    // Nachprüfen: die älteste bestätigte, noch nicht bezahlte Provision (Bezahlt-Kennzeichen ändert das Bestätigungsdatum nicht und käme sonst nie wieder)
    const alt = Object.values(stand.offen).filter((t) => istObj(t) && t.s === 'a' && typeof t.v === 'string' && tageZwischen(t.v, heute) > NACHPRUEFEN_AB_TAGEN)
      .map((t) => t.v).sort()[0];
    if (alt) plan.push({ art: 'validation', von: alt, bis: tagPlus(alt, FENSTER_TAGE_MAX - 1) < heute ? tagPlus(alt, FENSTER_TAGE_MAX - 1) : heute, zweck: 'nachpruefen' });
  }
  return plan.slice(0, max);
}

// Normalisierte Transaktionen in den Stand übernehmen (ändert stand). heute: für das Aufräumen der Ablehnungen.
export function transaktionenAnwenden(stand, liste, heute) {
  for (const t of liste) {
    const k = schluessel(t.id);
    if (t.s === 'x') { // gelöscht: verschwindet überall (Doku: Statuswert deleted)
      delete stand.offen[k]; delete stand.abgelehnt[k]; delete stand.bezahlt[k];
      continue;
    }
    if (t.s === 'd') { // abgelehnt: nicht mehr erwartet, nur noch zur Info gezählt
      delete stand.offen[k]; delete stand.bezahlt[k];
      stand.abgelehnt[k] = { c: t.c, w: t.w, t: t.t, v: t.v };
      continue;
    }
    if (t.bz === true || t.z) { // ausgezahlt: gehört zu einer Zahlung (paymentId), nicht mehr „erwartet“
      delete stand.offen[k]; delete stand.abgelehnt[k];
      stand.bezahlt[k] = { z: t.z || null, c: t.c, w: t.w, t: t.t };
      continue;
    }
    delete stand.abgelehnt[k]; delete stand.bezahlt[k];
    stand.offen[k] = { s: t.s, c: t.c, w: t.w, t: t.t, v: t.v, a: t.a };
  }
  aufraeumen(stand, heute);
  return stand;
}

function aufraeumen(stand, heute) {
  const grenze = tagPlus(heute, -ABGELEHNT_TAGE);
  for (const [k, v] of Object.entries(stand.abgelehnt)) if (!istObj(v) || String(v.v || v.t || '') < grenze) delete stand.abgelehnt[k];
  kappen(stand.abgelehnt, ABGELEHNT_MAX, (v) => String(v.v || v.t || ''));
  if (kappen(stand.offen, OFFEN_MAX, (v) => String(v.t || ''))) stand.gekuerzt = true;
  // bezahlt: nur für die gespeicherten Zahlungen nötig (Summe je Zahlung); Einträge ohne bekannte Zahlung bleiben bis zur Grenze
  if (Object.keys(stand.bezahlt).length > BEZAHLT_MAX) {
    const bekannte = new Set(stand.zahlungen.map((z) => z.id));
    for (const [k, v] of Object.entries(stand.bezahlt)) if (!bekannte.has(v && v.z)) delete stand.bezahlt[k];
    kappen(stand.bezahlt, BEZAHLT_MAX, (v) => String(v.t || ''));
  }
}

// Behält die neuesten max Einträge (nach Sortierwert). Ergebnis: true, wenn etwas weggelassen wurde.
function kappen(map, max, wert) {
  const eintraege = Object.entries(map);
  if (eintraege.length <= max) return false;
  eintraege.sort((x, y) => wert(x[1]).localeCompare(wert(y[1])));
  for (const [k] of eintraege.slice(0, eintraege.length - max)) delete map[k];
  return true;
}

// Zahlungen (Auszahlungen) übernehmen: Zuordnung zu einem Beleg bleibt erhalten, neueste zuerst, höchstens ZAHLUNGEN_MAX.
export function zahlungenAnwenden(stand, liste) {
  const alt = new Map(stand.zahlungen.map((z) => [z.id, z]));
  for (const z of liste) {
    const vorher = alt.get(z.id) || {};
    alt.set(z.id, { ...z, beleg_id: vorher.beleg_id || null, zugeordnet_am: vorher.zugeordnet_am || null, abweichung_bestaetigt: vorher.abweichung_bestaetigt === true, tx_gelesen: vorher.tx_gelesen === true });
  }
  stand.zahlungen = [...alt.values()].sort((a, b) => String(b.tag).localeCompare(String(a.tag)) || String(b.id).localeCompare(String(a.id))).slice(0, ZAHLUNGEN_MAX);
  return stand;
}

// Zahlungen, deren Provisionen noch nicht gelesen sind (tx_gelesen fehlt): Fenster nach Bestätigungsdatum bis zum Periodenende (31 Tage zurück), neueste zuerst.
// Zahlungen, deren Periode vor dem Erstabruf endet, gelten als gelesen (ihre Provisionen stehen nie in „erwartet“).
export function zahlungsFenster(stand, heute, max = 2) {
  const grenze = tagPlus(heute, -(ERSTABRUF_TAGE - 1));
  const aus = [];
  for (const z of stand.zahlungen) {
    if (z.tx_gelesen === true) continue;
    const bis = z.ende && z.ende <= heute ? z.ende : (z.tag <= heute ? z.tag : heute);
    if (bis < grenze) { z.tx_gelesen = true; continue; }
    if (aus.length < max) aus.push({ art: 'validation', von: tagPlus(bis, -(FENSTER_TAGE_MAX - 1)), bis, zweck: 'zahlung', zahlung_id: z.id });
  }
  return aus;
}

// Summen für die Anzeige (je Währung, nie umgerechnet)
export function summen(stand) {
  const erwartet = {};
  for (const t of Object.values(stand.offen)) {
    if (!istObj(t)) continue;
    const e = (erwartet[t.w] ||= { offen_cent: 0, offen_anzahl: 0, bestaetigt_cent: 0, bestaetigt_anzahl: 0 });
    if (t.s === 'a') { e.bestaetigt_cent += t.c; e.bestaetigt_anzahl++; } else { e.offen_cent += t.c; e.offen_anzahl++; }
  }
  const abgelehnt = {};
  for (const t of Object.values(stand.abgelehnt)) {
    if (!istObj(t)) continue;
    const e = (abgelehnt[t.w] ||= { cent: 0, anzahl: 0 });
    e.cent += t.c; e.anzahl++;
  }
  const jeZahlung = {};
  for (const b of Object.values(stand.bezahlt)) {
    if (!istObj(b) || !b.z) continue;
    const e = (jeZahlung[b.z] ||= { cent: 0, anzahl: 0, waehrungen: new Set() });
    e.cent += b.c; e.anzahl++; e.waehrungen.add(b.w);
  }
  return { erwartet, abgelehnt, jeZahlung };
}

// Vergleich Auszahlungsbetrag mit der Summe der zugehörigen Provisionen. Ob AWIN in der Zahlung die USt mit auszahlt, ist in der API-Doku nicht belegt:
// gleich = Zahlung entspricht den Provisionen (netto bzw. ohne USt), 19 = Zahlung entspricht Provisionen plus 19 % (auf den Cent, ±1 je Rundung), sonst unklar.
export function betragsArt(zahlungCent, provisionCent) {
  if (!Number.isSafeInteger(zahlungCent) || !Number.isSafeInteger(provisionCent) || provisionCent <= 0) return 'unklar';
  if (Math.abs(zahlungCent - provisionCent) <= 1) return 'gleich';
  if (Math.abs(zahlungCent - Math.round(provisionCent * 1.19)) <= 1) return 'plus19';
  return 'unklar';
}

// Auszahlungen ohne zugeordneten Beleg, älter als die Frist: dafür entsteht ein Hinweis „zu prüfen“ (Plattform-Meldung)
export function meldungenFaellig(stand, heute, frist = MELDUNG_FRIST_TAGE) {
  return stand.zahlungen.filter((z) => !z.beleg_id && typeof z.tag === 'string' && tageZwischen(z.tag, heute) >= frist && z.cent > 0);
}

// Was die App sehen darf (keine Transaktionskennungen in Mengen, keine Programmkennungen): Summen, Zahlungen mit Zuordnung, die neuesten erwarteten Provisionen
export function standFuerApp(stand) {
  const s = summen(stand);
  const neueste = Object.values(stand.offen).filter(istObj).sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 20)
    .map((t) => ({ status: t.s === 'a' ? 'bestaetigt' : 'offen', cent: t.c, waehrung: t.w, tag: t.t }));
  return {
    publisher_id: stand.publisher_id,
    stand_am: stand.stand_am,
    erwartet: s.erwartet,
    abgelehnt: s.abgelehnt,
    neueste,
    zahlungen: stand.zahlungen.map((z) => {
      const p = s.jeZahlung[z.id];
      const provCent = p && p.waehrungen.size === 1 && p.waehrungen.has(z.w) ? p.cent : null;
      return { id: z.id, cent: z.cent, waehrung: z.w, tag: z.tag, ende: z.ende || null, beleg_id: z.beleg_id || null, zugeordnet_am: z.zugeordnet_am || null,
        abweichung_bestaetigt: z.abweichung_bestaetigt === true, provision_cent: provCent, provision_anzahl: p ? p.anzahl : 0, betrags_art: provCent === null ? 'unklar' : betragsArt(z.cent, provCent) };
    }),
    zahlungen_lesbar: stand.zahlungen_lesbar,
    unlesbar: stand.unlesbar,
    gekuerzt: stand.gekuerzt,
    fehler: stand.fehler,
    warten_bis: stand.warten_bis,
  };
}

// Prüft eine Zuordnung Auszahlung ↔ Beleg (Gutschrift oder Bankeingang). Beleg-Betrag in Cent (brutto, wie gebucht).
// passt: Betrag gleich der Auszahlung, oder gleich Auszahlung × 1,19 (falls die Auszahlung ohne USt gemeldet wird; unbelegt), jeweils ±1 Cent.
// Auszahlung in fremder Währung (Gegenlesung 06.12.2026): der Beleg steht in Euro, Kontolux rechnet nie um, also passt nichts automatisch (art 'waehrung'; nur mit Bestätigung).
export function zuordnungPruefen(zahlung, belegCent) {
  if (!Number.isSafeInteger(belegCent)) return { passt: false, art: 'betrag_fehlt' };
  if (typeof zahlung.w === 'string' && zahlung.w !== 'EUR') return { passt: false, art: 'waehrung' };
  if (Math.abs(belegCent - zahlung.cent) <= 1) return { passt: true, art: 'gleich' };
  if (Math.abs(belegCent - Math.round(zahlung.cent * 1.19)) <= 1) return { passt: true, art: 'plus19' };
  return { passt: false, art: 'abweichung', differenz_cent: belegCent - zahlung.cent };
}
