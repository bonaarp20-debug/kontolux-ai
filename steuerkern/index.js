// Quelle: Kontolux/steuerkern. Im Worker-Repo nicht editieren (scripts/sync-steuerkern.mjs).
// index.js: öffentliche API des Steuerkerns (Konzept 2.2.2). Nur Re-Exporte.
// Reihenfolge der Module: VERSION, geld, daten, tabellen, steuerprofil.

export { KERN_VERSION } from './VERSION.js';
export * from './geld.js';
export * from './daten.js';
export * from './tabellen.js';
export * from './steuerprofil.js';
export * from './beleg.js';
export * from './wirkung.js';
export * from './ustva.js';
export * from './euer.js';
export * from './auswertung.js';
export * from './hinweise.js';
export * from './zahlenliste.js';
export * from './migration.js';
export * from './drift.js';
export * from './oss.js';
export * from './kasse.js';
// PHASE2-P0 (Kern-Schnittstelle -30): neue Module, noch Stubs ohne Wirkung (docs/phase2/kern30-schnittstelle.md)
export * from './korrektur-anteilig.js';
export * from './zm.js';
export * from './gruppe.js';
// Kern -33 (Zweig ust-jahr): Meldehilfe Umsatzsteuer-Jahreserklärung (USt 2 A)
export * from './ustjahr.js';
// Kern -34 (Zweig euer-av, Paket E7): Meldehilfe Anlage AVEÜR und Ergänzung der Anlage EÜR um Abschreibungen
export * from './aveuer.js';
// Kern -35 (Zweig gewst): Meldehilfe Gewerbesteuererklärung (GewSt 1 A, Einzelunternehmer)
export * from './gewst.js';
