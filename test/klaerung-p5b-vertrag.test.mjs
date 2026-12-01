// Klärungsweg P5b: Vertrag v7 (docs/plattformbericht-vertrag-v7.md): Kopfzeile, Prüfsumme, Gleichlauf mit dem Code (Arten, Codes, Fehlercodes), Kopie im App-Repo, v6 bleibt unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { ENTSCHEIDUNGS_ARTEN, NICHT_BUCHEN_GRUENDE, LOKAL_CODES, ZIELE, AKTIONEN_ZEILEN, FEATURE_ZEILEN } from '../regel/plattformbericht-zeilen-form.js';
import { erlaubteArten } from '../regel/plattformbericht-zeilen.js';

const lies = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const v7 = lies('../docs/plattformbericht-vertrag-v7.md');
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const ohneSumme = (t) => t.split('\n').filter((l) => !l.startsWith('sha256_inhalt: ')).join('\n');

test('v7: Kopfzeile (Version 7, Basis 6) und Prüfsumme stimmen; v6 trägt weiter Version 6', () => {
  assert.match(v7, /^vertrag_version: 7\nbasis_version: 6\n/);
  const m = /^sha256_inhalt: ([0-9a-f]{64})$/m.exec(v7);
  assert.ok(m, 'Kopfzeile sha256_inhalt fehlt');
  assert.equal(sha(ohneSumme(v7)), m[1]);
  assert.match(lies('../docs/plattformbericht-vertrag.md'), /^vertrag_version: 6\n/);
});

test('v7: Aktionen, Schalter, Entscheidungsarten, Gründe, Ziele und lokale Codes im Vertrag gleich dem Code', () => {
  assert.equal(FEATURE_ZEILEN, 'bericht_zeilen_entscheiden'); assert.ok(v7.includes('`bericht_zeilen_entscheiden`'));
  for (const a of AKTIONEN_ZEILEN) assert.ok(v7.includes(`\`${a}\``), a);
  for (const x of [...ENTSCHEIDUNGS_ARTEN, ...NICHT_BUCHEN_GRUENDE, ...LOKAL_CODES, ...ZIELE]) assert.ok(v7.includes(`\`${x}\``), x);
});

test('v7: Tabelle „erlaubt bei“ im Vertrag gleich erlaubteArten() je Code', () => {
  const codes = ['ART_UNBEKANNT', 'MOEGLICHERWEISE_GEDECKT', 'BETRAG_WEICHT_AB', 'DECKUNG_FEHLT', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG', 'ZUSATZBETRAG', 'ZEITRAUM_FESTGESCHRIEBEN', 'FREMDWAEHRUNG', 'UMRECHNUNG', 'GEBUEHR_RUECKGABE'];
  const zeilen = v7.split('\n').filter((l) => l.startsWith('| '));
  for (const code of codes) {
    const z = zeilen.find((l) => l.split('|')[1].includes(`\`${code}\``));
    assert.ok(z, `Vertragszeile für ${code}`);
    const erlaubt = [...z.split('|')[2].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]).sort();
    assert.deepEqual(erlaubt, erlaubteArten(code).slice().sort(), code);
  }
});

test('v7: jeder Fehlercode, den der Code zurückgibt, steht im Vertrag', () => {
  const quelle = lies('../regel/plattformbericht-zeilen.js');
  const codes = new Set([...quelle.matchAll(/fehl\(c, \d{3}, '([A-Z_]+)'/g)].map((m) => m[1]));
  assert.ok(codes.size >= 10, [...codes].join(','));
  for (const c of codes) assert.ok(v7.includes(`\`${c}\``), c);
});

test('v7: gleiche Datei im App-Repo (wenn daneben vorhanden), gleiche Prüfsumme', () => {
  const pfad = new URL('../../Kontolux/docs/plattformbericht-vertrag-v7.md', import.meta.url);
  if (!existsSync(pfad)) return;
  assert.equal(readFileSync(pfad, 'utf8'), v7);
});
