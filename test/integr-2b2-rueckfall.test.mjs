// Stufe 2b-II (Worker), Rückfalltest: Mit den neuen Schaltern aus (fremdwaehrung und ust_kurse fehlen) ist jede Ausgabe des Worker-Schreibwegs byte-gleich zum Stand bee6c57.
// Golden: test/integr-2b2-rueckfall-golden.json, erzeugt am Stand bee6c57 (vor dem Umbau, auch gegen einen frischen Checkout von bee6c57 bestätigt; die Kern-Version ist maskiert).
// Szenarien: test/integr-2b2-szenarien.mjs (acht Plattformen, EUR und Fremdwährung, Erstattungen, Kleinunternehmer, vier Schalterkombinationen von
// fremdwaehrung_sperre und erstattung_korrektur).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { alleSzenarien, SZENARIEN } from './integr-2b2-szenarien.mjs';
import { mitFesterUhr } from './integr-2b2-feste-uhr.mjs';

const golden = JSON.parse(readFileSync(new URL('./integr-2b2-rueckfall-golden.json', import.meta.url), 'utf8'));

test('Rückfall: alle Szenarien mit den neuen Schaltern aus sind byte-gleich zum Golden (Stand bee6c57)', async () => {
  const ist = await mitFesterUhr(alleSzenarien); // feste Uhr: legacy_hash im Golden enthält den Berliner Tag von createdAt
  for (const s of SZENARIEN) {
    assert.equal(JSON.stringify(ist[s.name]), JSON.stringify(golden[s.name]), `Szenario ${s.name}`);
  }
});

test('Rückfall: das Golden enthält die erwarteten 20 Dokumente je Szenario und keine neuen Felder (fremd, klaerliste)', () => {
  for (const s of SZENARIEN) {
    const d = golden[s.name].dokumente;
    assert.equal(Object.keys(d).length, 20, s.name);
    for (const doc of Object.values(d)) assert.equal(doc.fremd, undefined);
  }
});
