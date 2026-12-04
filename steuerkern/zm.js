// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// zm.js: Zahlenliste für die Zusammenfassende Meldung (§ 18a UStG) zum Abtippen (Phase 2, Paket K1.4).
// PHASE2-P0: nur die Schnittstelle (docs/phase2/kern30-schnittstelle.md). Stub ohne Wirkung, gibt null zurück ("noch nicht berechnet",
// NICHT "keine Meldung nötig"). Kein Kern-Weg ruft ihn auf. K1.4 baut ihn (Gerüst scripts/geruest-kern30.mjs, Abschnitt K1.4).
//
// zmZahlenliste(belege, zeitraum)
//   belege: Kern-Belege (wie alleWirkungen). zeitraum: 'JJJJ-MM' oder 'JJJJ-Qn' (Meldezeitraum offen bis Paket L, Frage L2).
//   Ergebnis (gebaut): [{ land, ust_id, summe_cent, art }] je Abnehmer, art 'L' (Lieferung, A_IG_LIEFERUNG) oder 'S' (sonstige Leistung,
//   A_NICHT_STEUERBAR_EU_B2B_DL); Reihenfolge nach land, ust_id.

export function zmZahlenliste(belege, zeitraum) { // eslint-disable-line no-unused-vars
  return null;
}
