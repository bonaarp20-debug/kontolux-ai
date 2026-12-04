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
//   Sonstige Leistungen (art 'S', § 18a Abs. 2) rechnet die Liste nicht: A_NICHT_STEUERBAR_EU_B2B_DL bleibt beim bisherigen Weg (Zahlenliste der App).
import { istDatum, addiereMonate, monatsende, quartalVon } from './daten.js';
import { auslandWareFehlt } from './wirkung.js';
import { KORREKTUR_ARTEN } from './beleg.js';

const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const ZEITRAUM = /^\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/;

export function zmZahlenliste(belege, zeitraum, profil = null) {
  if (!Array.isArray(belege) || typeof zeitraum !== 'string' || !ZEITRAUM.test(zeitraum)) return null;
  const quartal = zeitraum.includes('Q');
  const summen = new Map();
  for (const b of belege) {
    const s = istObjekt(b) ? b.steuer : null;
    if (!istObjekt(s) || s.wirkungslos === true || s.steuerfall !== 'A_IG_LIEFERUNG' || KORREKTUR_ARTEN.includes(s.beleg_art)) continue;
    if (auslandWareFehlt(b, s, profil, !istObjekt(profil)) !== null) continue;
    const spaetestens = monatsende(addiereMonate(s.leistung.bis, 1));
    const tag = istDatum(s.rechnungsdatum) && s.rechnungsdatum < spaetestens ? s.rechnungsdatum : spaetestens;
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
