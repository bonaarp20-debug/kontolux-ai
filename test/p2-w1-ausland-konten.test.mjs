// Kern-Wunsch W-1, Worker-Teil (Auftrag Fixrunde CU): Kontenliste für „ausland“ (Kern-Option rc_eingang) und Kern-Optionen je Konto (kernOptionenFuerKontoLaden wendet die
// Kontenliste selbst an, auch wenn der Aufrufer die globale Konfiguration übergibt). Ohne Liste unverändert. App-Teil (normiereKonten/kernOptionen) offen bei A. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { configBereinigen, kernOptionenFuerKontoLaden, FEATURES_KONTEN_NAMEN } from '../regel/gemeinsam.js';

const A = 'kontoPilotAusland000000001'.slice(0, 28);
const B = 'kontoAnderesAusland0000001'.slice(0, 28);
const fs = { list: async () => ({ dokumente: [{ daten: { version: '2026-11-25-1' } }] }) };
const roh = (konten) => ({ kern_max: 'an', features: { ausland: 'an' }, ...(konten ? { features_konten: konten } : {}) });

test('W-1 Worker: ausland steht auf der Kontenliste; rc_eingang nur für das Pilotkonto, auch mit globaler Konfiguration; ohne Liste für alle', async () => {
  assert.ok(FEATURES_KONTEN_NAMEN.includes('ausland'));
  const mit = configBereinigen(roh({ ausland: [A] }));
  assert.deepEqual(mit.features_konten.ausland, [A]);
  assert.equal((await kernOptionenFuerKontoLaden(A, mit, { fs })).regeln.rc_eingang, true);
  assert.equal((await kernOptionenFuerKontoLaden(B, mit, { fs })).regeln.rc_eingang, false);
  const ohne = configBereinigen(roh(null));
  assert.equal((await kernOptionenFuerKontoLaden(B, ohne, { fs })).regeln.rc_eingang, true);
});
