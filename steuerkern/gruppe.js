// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// gruppe.js: Prüfung einer Klärungsgruppe (aufgeteilte Rechnung, Feld klaerung_gruppe { id, gesamt_cent, teile } am Dokument; Phase 2, Paket K2.1, E-K3-4 c).
// PHASE2-P0: nur die Schnittstelle (docs/phase2/kern30-schnittstelle.md). Stub ohne Wirkung, gibt null zurück ("nicht geprüft").
// Kein Kern-Weg ruft ihn auf. K2.1 baut ihn (Gerüst scripts/geruest-kern30.mjs, Abschnitt K2.1).
//
// gruppePruefen(belege)
//   belege: alle Kern-Belege des Kontos (ein Beleg gehört zur Gruppe, wenn klaerung_gruppe.id gleich ist).
//   Ergebnis (gebaut): Map/Objekt je Gruppen-ID { ok: bool, grund: null | 'gruppe_unvollstaendig' | 'gruppe_summe_abweichend', belege: [ID, ...] }.
//   Fehlt ein Teil oder weicht die Summe der Teile von gesamt_cent ab, gelten die vorhandenen Teile als UNBEKANNT mit diesem Grund.

export function gruppePruefen(belege) { // eslint-disable-line no-unused-vars
  return null;
}
