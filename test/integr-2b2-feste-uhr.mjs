// Feste Uhr für die Rückfalltests (integr-2b2-rueckfall*): Die Golden-Dateien enthalten legacy_hash, und der enthält den Berliner Tag von createdAt (steuerkern/drift.js).
// Ohne feste Uhr wären die Tests nur am Tag der Aufnahme (28.11.2026) grün. Die Uhr steht auf den 28.11.2026, 12:00 UTC (Berlin: 13:00, gleicher Kalendertag). Date() ohne Argumente und
// Date.now() liefern diese Zeit; Date mit Argument und alle statischen Funktionen bleiben unverändert. Die Uhr läuft nicht weiter (alle Zeitstempel eines Laufs sind gleich).
export const FESTE_UHR_MS = Date.UTC(2026, 10, 28, 12, 0, 0);

export async function mitFesterUhr(fn) {
  const Echt = globalThis.Date;
  class FestDate extends Echt {
    constructor(...a) { if (a.length === 0) super(FESTE_UHR_MS); else super(...a); }
    static now() { return FESTE_UHR_MS; }
  }
  globalThis.Date = FestDate;
  try { return await fn(); } finally { globalThis.Date = Echt; }
}
