// M2 (Gegenlesung AZ): Hilfsfunktionen regel/beleg-echtheit.js (Schnittstelle fuer B9/B15; die Signaturpruefung selbst kommt mit B9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { berichtBelegPruefen, BERICHT_BELEG_PRAEFIX, belegIstServerGesperrt, idHatKassenPraefix } from '../regel/beleg-echtheit.js';

test('M2 Hilfsfunktion belegIstServerGesperrt: nur gesperrt === true (nie gesperrt_durch allein)', () => {
  assert.equal(belegIstServerGesperrt({ gesperrt: true, gesperrt_durch: ['kasse'] }), true);
  assert.equal(belegIstServerGesperrt({ gesperrt: true }), true);
  for (const x of [{ gesperrt_durch: ['kasse'] }, { gesperrt: false, gesperrt_durch: ['kasse'] }, { gesperrt: 'true' }, {}, null, undefined, 'x']) assert.equal(belegIstServerGesperrt(x), false, JSON.stringify(x));
});

test('M2 Hilfsfunktion berichtBelegPruefen: ID-Präfix, Protokoll (beleg_ids) und Signaturprüfung; ohne Signaturprüfer nie echt (fail-closed, B9/B15)', async () => {
  assert.equal(BERICHT_BELEG_PRAEFIX, 'beleg_pb_');
  const id = `beleg_pb_${'a'.repeat(32)}`;
  const daten = { gesperrt: true, gesperrt_durch: ['plattformbericht'], quelle: 'plattformbericht_stripe', bericht: { sha256: 'x' }, bericht_sig: 'sig' };
  const ok = async () => true;
  const nein = async () => false;
  const werfen = async () => { throw new Error('boom'); };
  const g = (o) => berichtBelegPruefen({ id, daten, protokollBelegIds: [id], sigPruefen: ok, ...o });
  assert.deepEqual(await g({}), { echt: true, grund: null });
  assert.deepEqual(await g({ sigPruefen: undefined }), { echt: false, grund: 'SIG_PRUEFUNG_FEHLT' }, 'Schnittstelle da, Prüfung kommt mit B9');
  assert.deepEqual(await g({ sigPruefen: nein }), { echt: false, grund: 'SIG_UNGUELTIG' });
  assert.deepEqual(await g({ sigPruefen: werfen }), { echt: false, grund: 'SIG_UNGUELTIG' });
  assert.deepEqual(await g({ id: 'beleg_zahlung_1', protokollBelegIds: ['beleg_zahlung_1'] }), { echt: false, grund: 'ID_PRAEFIX' });
  assert.deepEqual(await g({ id: `kasse_${'a'.repeat(32)}`, protokollBelegIds: [`kasse_${'a'.repeat(32)}`] }), { echt: false, grund: 'ID_PRAEFIX' });
  assert.deepEqual(await g({ protokollBelegIds: [] }), { echt: false, grund: 'NICHT_IM_PROTOKOLL' });
  assert.deepEqual(await g({ protokollBelegIds: undefined }), { echt: false, grund: 'NICHT_IM_PROTOKOLL' });
  assert.deepEqual(await g({ daten: { ...daten, gesperrt: false } }), { echt: false, grund: 'NICHT_GESPERRT' });
  assert.deepEqual(await g({ daten: { ...daten, gesperrt_durch: ['kasse'] } }), { echt: false, grund: 'NICHT_GESPERRT' });
  assert.deepEqual(await g({ daten: { ...daten, bericht_sig: undefined } }), { echt: false, grund: 'KEINE_SIGNATUR' });
  assert.deepEqual(await g({ daten: null }), { echt: false, grund: 'KEIN_BELEG' });
});

test('M2 Hilfsfunktion idHatKassenPraefix: nur IDs mit kasse_ (die Regeln lassen den Client solche IDs nicht anlegen)', () => {
  assert.equal(idHatKassenPraefix('kasse_abc_f1'), true);
  for (const x of ['beleg_pb_1', 'Kasse_x', 'xkasse_', '', null, undefined, 5]) assert.equal(idHatKassenPraefix(x), false, String(x));
});
