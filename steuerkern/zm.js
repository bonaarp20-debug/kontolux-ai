// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// zm.js: Zahlenliste für die Zusammenfassende Meldung (§ 18a UStG) zum Abtippen (Phase 2, Paket K1.4, CK L2).
//
// zmZahlenliste(belege, zeitraum, profil?)
//   belege: Kern-Belege (wie alleWirkungen, Daten am Dokument eingeschlossen). zeitraum: 'JJJJ-MM' (Meldezeitraum Monat, § 18a Abs. 1 S. 1) oder 'JJJJ-Qn'
//   (Kalendervierteljahr, wenn die ig. Lieferungen im Quartal und den vier Vorquartalen je höchstens 50.000 EUR betragen, § 18a Abs. 1 S. 2; die Wahl trifft der Nutzer).
//   profil (optional): mit Profil zählen nur Lieferungen aus der Zeit der Regelbesteuerung (Tag der Leistung); Kleinunternehmer melden nichts (§ 18a Abs. 4 UStG,
//   UStAE 18a.1 Abs. 1 S. 4, docs/quellen/ustae-stand-2026-11-13-18a-1.md).
//   Ergebnis: [{ land, ust_id, summe_cent, art: 'L' }] je Abnehmer (§ 18a Abs. 7 S. 1 Nr. 1), sortiert nach land, ust_id; [] = keine ig. Lieferung im Zeitraum;
//   null = ungültige Eingabe. Nur vollständige ig. Lieferungen (wirkung.js auslandWareFehlt), ohne Korrekturbelege (die rechnet der Kern nicht, sie sind ausgeschlossen).
//   Meldezeitraum je Lieferung (§ 18a Abs. 8 S. 1, docs/quellen/ustg-18a.md Z. 74): Monat der Rechnung, spätestens der auf die Lieferung folgende Monat.
//   Sonstige Leistungen (art 'S', § 18a Abs. 2) rechnet die Liste ohne Kern-Option nicht: A_NICHT_STEUERBAR_EU_B2B_DL bleibt beim bisherigen Weg (Zahlenliste der App).
//
// Kern -31 (B1, E5): optionen (wie alleWirkungen) als 4. Argument. Ohne die Optionen ware_korrektur und eu_leistung (oder ohne Profil) rechnet die Liste genau wie bisher.
//   ware_korrektur: Art L aus den berechneten Wirkungen mit Kz 41 (Original im Meldezeitraum nach § 18a Abs. 8 S. 1, auch bei Ist; Skonto, Storno, Gutschrift und
//     Rückzahlung im Meldezeitraum der Änderung, § 18a Abs. 7 S. 2 mit § 17 UStG: unbezahlter Teil am Wirkdatum, bezahlter Teil mit der Rückzahlung). Damit gilt ZM = Kz 41.
//   eu_leistung: Art S aus den berechneten Wirkungen mit Kz 21: Meldezeitraum ist das Quartal der Ausführung (§ 18a Abs. 2 S. 1, Abs. 8 S. 2); bei monatlicher Meldung
//     gehört sie in die Meldung für den letzten Monat des Quartals (§ 18a Abs. 2 S. 2; die Wahl nach Abs. 3 mit Anzeige an das BZSt bildet Kontolux nicht ab).
//   Kunde (Land, USt-IdNr.) steht am Beleg; bei Korrekturen prüft wirkung.js, dass er dem Original entspricht. Summe je Land, USt-IdNr. und Art, auch negativ (UStAE 18a.4
//   Abs. 1 S. 4); ergibt die Saldierung genau 0, bleibt die Zeile mit 0 stehen (UStAE 18a.4 Abs. 2: „0“ ist zu melden).
import { quartalVon } from './daten.js';
import { auslandWareFehlt, igLieferungTag, alleWirkungen, regelAn } from './wirkung.js';
import { KORREKTUR_ARTEN } from './beleg.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const ZEITRAUM = /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/;
const ROLLEN = Object.freeze(['umsatz', 'anzahlung', 'minderung']);
const sortiere = (liste) => liste.sort((a, b) => (a.land !== b.land ? (a.land < b.land ? -1 : 1) : a.ust_id !== b.ust_id ? (a.ust_id < b.ust_id ? -1 : 1) : a.art < b.art ? -1 : a.art > b.art ? 1 : 0));

function zmAusWirkungen(belege, zeitraum, profil, optionen, mitL, mitS) {
  const quartal = zeitraum.includes('Q');
  const q = quartal ? zeitraum : quartalVon(`${zeitraum}-01`);
  const quartalsMonat = !quartal && Number(zeitraum.slice(5, 7)) % 3 === 0;
  const nachId = new Map();
  for (const b of belege) if (istObjekt(b) && typeof b.id === 'string') nachId.set(b.id, b);
  const summen = new Map();
  for (const w of alleWirkungen(belege, profil, optionen)) {
    if (!istObjekt(w) || w.welt !== 'ust' || w.status !== 'berechnet' || !ROLLEN.includes(w.rolle) || typeof w.datum_wirk !== 'string' || !Number.isSafeInteger(w.netto_cent)) continue;
    let art = null;
    if (w.kz === 41 && mitL && (quartal ? quartalVon(w.datum_wirk) : w.datum_wirk.slice(0, 7)) === zeitraum) art = 'L';
    else if (w.kz === 21 && mitS && quartalVon(w.datum_wirk) === q && (quartal || quartalsMonat)) art = 'S';
    if (art === null) continue;
    const b = nachId.get(w.beleg_id);
    const gp = b && istObjekt(b.steuer) && istObjekt(b.steuer.gegenpartei) ? b.steuer.gegenpartei : null;
    if (!gp || typeof gp.land !== 'string' || typeof gp.ust_id !== 'string') continue; // gerechnet wird nur mit Land und USt-IdNr. (wirkung.js)
    const land = gp.land.trim().toUpperCase();
    const ustId = gp.ust_id.replace(/[\s.\-]/g, '').toUpperCase();
    const k = `${land}|${ustId}|${art}`;
    const e = summen.get(k) || { land, ust_id: ustId, summe_cent: 0, art };
    e.summe_cent += w.netto_cent;
    summen.set(k, e);
  }
  return [...summen.values()]; // Gegenlesung KERN-B: Saldo 0 bleibt als Zeile (UStAE 18a.4 Abs. 2: „In diesem Fall ist ‚0‘ zu melden“)
}

export function zmZahlenliste(belege, zeitraum, profil = null, optionen) {
  if (!Array.isArray(belege) || typeof zeitraum !== 'string' || !ZEITRAUM.test(zeitraum)) return null;
  const mitL = regelAn(optionen, 'ware_korrektur');
  const mitS = regelAn(optionen, 'eu_leistung');
  if (istObjekt(profil) && (mitL || mitS)) {
    const neu = zmAusWirkungen(belege, zeitraum, profil, optionen, mitL, mitS);
    return sortiere(mitL ? neu : [...zmBisher(belege, zeitraum, profil), ...neu]);
  }
  return zmBisher(belege, zeitraum, profil);
}

// Bisheriger Weg (Kern -30): Art L aus den vollständigen ig. Lieferungen, ohne Korrekturbelege
function zmBisher(belege, zeitraum, profil) {
  const quartal = zeitraum.includes('Q');
  const summen = new Map();
  for (const b of belege) {
    const s = istObjekt(b) ? b.steuer : null;
    if (!istObjekt(s) || s.wirkungslos === true || s.steuerfall !== 'A_IG_LIEFERUNG' || KORREKTUR_ARTEN.includes(s.beleg_art)) continue;
    if (auslandWareFehlt(b, s, profil, !istObjekt(profil)) !== null) continue;
    const tag = igLieferungTag(s); // derselbe Tag wie Kz 41 (wirkung.js, § 18b S. 2)
    if ((quartal ? quartalVon(tag) : tag.slice(0, 7)) !== zeitraum) continue;
    const gp = s.gegenpartei;
    const land = gp.land.trim().toUpperCase();
    const ustId = gp.ust_id.replace(/[\s.\-]/g, '').toUpperCase();
    const k = `${land}|${ustId}`;
    const e = summen.get(k) || { land, ust_id: ustId, summe_cent: 0, art: 'L' };
    e.summe_cent += s.summe.netto_cent;
    summen.set(k, e);
  }
  return [...summen.values()].sort((a, b) => (a.land !== b.land ? (a.land < b.land ? -1 : 1) : a.ust_id < b.ust_id ? -1 : a.ust_id > b.ust_id ? 1 : 0));
}
