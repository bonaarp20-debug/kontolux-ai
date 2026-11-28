// Stufe 3, B9 (S9): HMAC-Signatur der Tagespakete und der Bericht-Belege (regel/plattformbericht-signatur.js), echte Signaturprüfung für berichtBelegPruefen
// und eigene Prüfung der Storno-Belege (BD-M1, regel/beleg-echtheit.js). Alles erfunden; das Orakel rechnet mit node:crypto unabhängig vom Modul.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UID, SCHLUESSEL, hmacOrakel, kanonischOrakel, sha } from './integr-s3-b9-helfer.mjs';
import { paketSignieren, paketPruefen, belegSignieren, belegSigPruefen, SIG_SCHLUESSEL_MIN } from '../regel/plattformbericht-signatur.js';
import { berichtBelegPruefen, stornoBelegPruefen, STORNO_BELEG_PRAEFIX } from '../regel/beleg-echtheit.js';
import { stornoBelegId } from '../regel/plattformbericht-plan.js';

const ENV = { PLATTFORMBERICHT_HMAC_KEY: SCHLUESSEL };
const PID = 'pp_stripe_20261014_5c1e0a9d7b3f_1_1';
const SHA = sha('zeilen');
const BID = `beleg_pb_${sha('beleg1').slice(0, 32)}`;
const BERICHT = { import_id: '5c1e0a9d7b3f48268e0d4a1c9b7f3e52', paket_ids: [PID], zeilen_anzahl: 2, sha256: sha('z1,z2') };

test('Paket: HMAC wie im Vertrag (Abschnitt 10.2) über Version, uid, paket_id und sha256; Orakel von Hand', async () => {
  const sig = await paketSignieren(ENV, UID, PID, SHA);
  assert.deepEqual(Object.keys(sig).sort(), ['alg', 'mac', 'v']);
  assert.deepEqual([sig.v, sig.alg], [1, 'HS256']);
  assert.equal(sig.mac, hmacOrakel(`kontolux.plattformbericht.v1\n${UID}\n${PID}\n${SHA}`));
  assert.deepEqual(await paketPruefen(ENV, UID, PID, SHA, sig), { ok: true, v: 1 });
});

test('Paket: falsche uid, paket_id, sha256, Version, Form oder Schlüssel ergibt ungültig; nichts wirft', async () => {
  const sig = await paketSignieren(ENV, UID, PID, SHA);
  assert.equal((await paketPruefen(ENV, 'TESTUID0002', PID, SHA, sig)).ok, false);
  assert.equal((await paketPruefen(ENV, UID, PID.replace('_1_1', '_1_2'), SHA, sig)).ok, false);
  assert.equal((await paketPruefen(ENV, UID, PID, sha('anders'), sig)).ok, false);
  for (const s of [undefined, null, 'x', { ...sig, mac: sig.mac.slice(1) }, { ...sig, alg: 'HS512' }, { ...sig, v: 2 }, { ...sig, v: 0 }]) assert.equal((await paketPruefen(ENV, UID, PID, SHA, s)).ok, false, JSON.stringify(s));
  assert.equal((await paketPruefen({ PLATTFORMBERICHT_HMAC_KEY: 'x'.repeat(40) }, UID, PID, SHA, sig)).ok, false, 'anderer Schlüssel');
});

test('Schlüssel fehlt oder ist zu kurz: es wird nicht signiert (null), nie mit Standardwert', async () => {
  assert.equal(SIG_SCHLUESSEL_MIN, 32);
  for (const env of [{}, undefined, { PLATTFORMBERICHT_HMAC_KEY: '' }, { PLATTFORMBERICHT_HMAC_KEY: 'kurz' }, { PLATTFORMBERICHT_HMAC_KEY: 'x'.repeat(31) }, { PLATTFORMBERICHT_HMAC_KEY: 12345 }, { PLATTFORM_DATEN_HMAC_KEY: SCHLUESSEL }]) {
    assert.equal(await paketSignieren(env, UID, PID, SHA), null);
    assert.equal(await belegSignieren(env, UID, BID, BERICHT), null);
  }
  assert.ok(await paketSignieren({ PLATTFORMBERICHT_HMAC_KEY: 'x'.repeat(32) }, UID, PID, SHA));
});

test('Schlüsselrotation: neue Version signiert, alte Belege bleiben mit PLATTFORMBERICHT_HMAC_KEY_V<alt> prüfbar', async () => {
  const alt = await paketSignieren(ENV, UID, PID, SHA);
  const neuEnv = { PLATTFORMBERICHT_HMAC_KEY: 'NEUER-SCHLUESSEL-0123456789-0123456789', PLATTFORMBERICHT_HMAC_KEY_VERSION: '2', PLATTFORMBERICHT_HMAC_KEY_V1: SCHLUESSEL };
  const neu = await paketSignieren(neuEnv, UID, PID, SHA);
  assert.equal(neu.v, 2);
  assert.equal(neu.mac, hmacOrakel(`kontolux.plattformbericht.v2\n${UID}\n${PID}\n${SHA}`, 'NEUER-SCHLUESSEL-0123456789-0123456789'));
  assert.equal((await paketPruefen(neuEnv, UID, PID, SHA, alt)).ok, true, 'alte Signatur mit altem Schlüssel');
  assert.equal((await paketPruefen(neuEnv, UID, PID, SHA, neu)).ok, true);
  assert.equal((await paketPruefen({ PLATTFORMBERICHT_HMAC_KEY: neuEnv.PLATTFORMBERICHT_HMAC_KEY, PLATTFORMBERICHT_HMAC_KEY_VERSION: '2' }, UID, PID, SHA, alt)).grund, 'schluessel_fehlt');
});

test('Beleg: bericht_sig ist ein Text, HMAC über uid, beleg_id und das kanonische JSON von bericht; Orakel von Hand', async () => {
  const sig = await belegSignieren(ENV, UID, BID, BERICHT);
  assert.equal(typeof sig, 'string');
  assert.match(sig, /^v1\.[A-Za-z0-9_-]{43}$/);
  assert.equal(sig, 'v1.' + hmacOrakel(`kontolux.plattformbericht.beleg.v1\n${UID}\n${BID}\n${kanonischOrakel(BERICHT)}`));
  assert.equal(await belegSigPruefen(ENV, UID, { id: BID, daten: { bericht: BERICHT, bericht_sig: sig } }), true);
});

test('Beleg: jede Änderung an bericht, beleg_id, uid oder Signatur macht sie ungültig', async () => {
  const sig = await belegSignieren(ENV, UID, BID, BERICHT);
  const ok = (uid, id, bericht, s) => belegSigPruefen(ENV, uid, { id, daten: { bericht, bericht_sig: s } });
  assert.equal(await ok(UID, BID, BERICHT, sig), true);
  assert.equal(await ok(UID, BID, { ...BERICHT, import_id: 'f'.repeat(32) }, sig), false);
  assert.equal(await ok(UID, BID, { ...BERICHT, zeilen_anzahl: 3 }, sig), false);
  assert.equal(await ok(UID, BID, { ...BERICHT, paket_ids: [] }, sig), false);
  assert.equal(await ok(UID, BID, { ...BERICHT, z: 'a'.repeat(32) }, sig), false);
  assert.equal(await ok('TESTUID0002', BID, BERICHT, sig), false);
  assert.equal(await ok(UID, `beleg_pb_${sha('beleg2').slice(0, 32)}`, BERICHT, sig), false);
  for (const s of [undefined, '', 'v1.', 'v1.abc', sig.replace('v1.', 'v9.'), sig.slice(0, 4) + (sig[4] === 'A' ? 'B' : 'A') + sig.slice(5), 42, null]) assert.equal(await ok(UID, BID, BERICHT, s), false, String(s));
  assert.equal(await belegSigPruefen({}, UID, { id: BID, daten: { bericht: BERICHT, bericht_sig: sig } }), false, 'ohne Schlüssel');
  assert.equal(await belegSigPruefen(ENV, UID, { id: BID, daten: { bericht_sig: sig } }), false, 'ohne bericht');
});

test('berichtBelegPruefen mit der echten Signaturprüfung: echter Beleg ja, gefälschter Beleg (selbst angelegt, Felder kopiert) nein', async () => {
  const sig = await belegSignieren(ENV, UID, BID, BERICHT);
  const echt = { gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht: BERICHT, bericht_sig: sig, quelle: 'plattformbericht_stripe' };
  const sigPruefen = ({ id, daten }) => belegSigPruefen(ENV, UID, { id, daten });
  assert.deepEqual(await berichtBelegPruefen({ id: BID, daten: echt, protokollBelegIds: [BID], sigPruefen }), { echt: true, grund: null });
  assert.equal((await berichtBelegPruefen({ id: BID, daten: { ...echt, bericht: { ...BERICHT, zeilen_anzahl: 99 } }, protokollBelegIds: [BID], sigPruefen })).grund, 'SIG_UNGUELTIG');
  assert.equal((await berichtBelegPruefen({ id: BID, daten: { ...echt, gesperrt: false }, protokollBelegIds: [BID], sigPruefen })).grund, 'NICHT_GESPERRT');
  assert.equal((await berichtBelegPruefen({ id: BID, daten: { ...echt, bericht_sig: 'v1.' + 'A'.repeat(43) }, protokollBelegIds: [BID], sigPruefen })).grund, 'SIG_UNGUELTIG');
  assert.equal((await berichtBelegPruefen({ id: BID, daten: echt, protokollBelegIds: [], sigPruefen })).grund, 'NICHT_IM_PROTOKOLL');
  assert.equal((await berichtBelegPruefen({ id: BID, daten: echt, protokollBelegIds: [BID] })).grund, 'SIG_PRUEFUNG_FEHLT');
});

async function stornoDaten(origId = BID) {
  const id = await stornoBelegId({ uid: UID, beleg_id: origId });
  const bericht = { import_id: BERICHT.import_id, storno_von: origId, paket_ids: [], zeilen_anzahl: 2, sha256: BERICHT.sha256 };
  return { id, daten: { storno_von: origId, gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht, bericht_sig: await belegSignieren(ENV, UID, id, bericht) } };
}

test('Storno-Beleg (BD-M1): eigene Prüfung auf Präfix beleg_pbs_, abgeleitete ID, storno_von im Protokoll, gesperrt, Signatur, bericht.storno_von', async () => {
  assert.equal(STORNO_BELEG_PRAEFIX, 'beleg_pbs_');
  const { id, daten } = await stornoDaten();
  const sigPruefen = ({ id: i, daten: d }) => belegSigPruefen(ENV, UID, { id: i, daten: d });
  const args = { id, daten, uid: UID, protokollBelegIds: [BID], sigPruefen };
  assert.deepEqual(await stornoBelegPruefen(args), { echt: true, grund: null });
  assert.equal((await stornoBelegPruefen({ ...args, id: `beleg_pb_${sha('x').slice(0, 32)}` })).grund, 'ID_PRAEFIX');
  assert.equal((await stornoBelegPruefen({ ...args, id: `beleg_pbs_${sha('x').slice(0, 32)}` })).grund, 'ID_ABWEICHT', 'ID passt nicht zur abgeleiteten Storno-ID');
  assert.equal((await stornoBelegPruefen({ ...args, protokollBelegIds: [] })).grund, 'NICHT_IM_PROTOKOLL');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, gesperrt: false } })).grund, 'NICHT_GESPERRT');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, gesperrt_durch: ['kasse'] } })).grund, 'NICHT_GESPERRT');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, bericht_sig: undefined } })).grund, 'KEINE_SIGNATUR');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, storno_von: undefined } })).grund, 'STORNO_VON_FEHLT');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, bericht: { ...daten.bericht, storno_von: `beleg_pb_${sha('y').slice(0, 32)}` } } })).grund, 'STORNO_VON_ABWEICHT');
  assert.equal((await stornoBelegPruefen({ ...args, daten: { ...daten, bericht: { ...daten.bericht, zeilen_anzahl: 5 } } })).grund, 'SIG_UNGUELTIG');
  assert.equal((await stornoBelegPruefen({ ...args, sigPruefen: undefined })).grund, 'SIG_PRUEFUNG_FEHLT');
  assert.equal((await stornoBelegPruefen({ ...args, sigPruefen: async () => { throw new Error('x'); } })).grund, 'SIG_UNGUELTIG');
  assert.equal((await stornoBelegPruefen({ ...args, uid: undefined })).echt, false, 'ohne uid keine Ableitung der ID: nicht echt');
  // ein Beleg_pb_-Beleg ist nie ein echter Storno, ein Storno nie ein echter Bericht-Beleg
  assert.equal((await berichtBelegPruefen({ id, daten, protokollBelegIds: [id], sigPruefen })).grund, 'ID_PRAEFIX');
});
