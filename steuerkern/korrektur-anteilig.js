// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// korrektur-anteilig.js: allgemeine Rest- und Korrekturfunktion für Belege mit mehreren Steuersätzen (Phase 2, Paket K2.2, P4-Kern).
// PHASE2-P0: nur die Schnittstelle (docs/phase2/kern30-schnittstelle.md). Beide Funktionen sind Stubs ohne Wirkung und geben null zurück
// ("noch nicht berechnet"). Kein Kern-Weg ruft sie auf. K2.2 baut sie (Gerüst scripts/geruest-kern30.mjs, Abschnitt K2.2).
//
// korrekturRest(originalSteuer, fruehere)
//   originalSteuer: steuer des Originalbelegs (positionen mit satz_bp, netto_cent, ust_cent).
//   fruehere: Liste der steuer-Teile der früheren Korrekturen zu diesem Original (negative Cent).
//   Ergebnis (gebaut): [{ satz_bp, netto_cent, ust_cent, brutto_cent }] je Satz, was noch korrigiert werden kann (nie unter 0, nie über das Original).
//
// korrekturVorschlag(originalSteuer, brutto, { verteilung: 'brutto_anteil' | 'positionen', positionen })
//   brutto: zu korrigierender Bruttobetrag in Cent (> 0). verteilung 'brutto_anteil': nach Bruttoanteil je Satz am Rest;
//   'positionen': nach den gewählten Positionen (positionen: [{ index, brutto_cent }]).
//   Ergebnis (gebaut): { teile: [{ satz_bp, netto_cent, ust_cent, brutto_cent }], rest_danach, schliesst_ab: bool } oder null bei ungültiger Eingabe.
//   Die letzte Korrektur schließt auf den Cent (Summe aller Korrekturen = Original).

export function korrekturRest(originalSteuer, fruehere) { // eslint-disable-line no-unused-vars
  return null;
}

export function korrekturVorschlag(originalSteuer, brutto, optionen) { // eslint-disable-line no-unused-vars
  return null;
}
