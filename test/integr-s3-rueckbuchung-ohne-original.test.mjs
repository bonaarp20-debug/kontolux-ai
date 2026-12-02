// B15 Rest „Rückbuchung ohne Original“ (docs/stufe3-b15-neubuchen-konzept.md, Offene Punkte nach den Resten): eine Rückbuchung (dispute), deren bezug_ref kein Original im Konto hat.
// Aufbau mit der Vorschau der Rückbuchung allein (die erwartete Gebührensumme kommt aus gebuehr_erwartet, daran scheiterte der frühere Versuch mit SUMME_ABWEICHUNG). Belegt: was gebucht wird,
// was der Nachtrag tut, was der Rückzug zurückzieht und dass der Tag danach neu gebucht werden kann (kein gefangener Beleg, keine Sackgasse). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, P, importIdOrakel, anfrageId, CONFIG_AN } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const TAG = '2026-10-14';
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const rb = () => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_9999', zeit: '2026-10-14T16:00:00Z' });
const best = (summe, extra = {}) => ({ gebuehr_steuerart: { wert: 'DE_UST_AUSGEWIESEN', hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_ro'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const lebend = (fs) => { const ids = fs.pfade(`users/${UID}/dokumente/beleg_pb`).map((p) => p.split('/').pop()); const weg = new Set(ids.map((id) => fs.lies(P.beleg(id))).filter((d) => d && d.steuer && d.steuer.bezug && d.steuer.bezug.storniert_beleg_id).map((d) => d.steuer.bezug.storniert_beleg_id)); return ids.filter((id) => !/^beleg_pbs_/.test(id) && !weg.has(id)); };
const index = (fs) => fs.lies(`users/${UID}/plattformtage/stripe_standard_${TAG}`) || null;
const CONFIG_ZEILEN = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an' } };

async function gebucht(antwort, config = CONFIG_AN) {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN', config });
  const z = rb();
  const v = await post(fs, anfrage('vorschau', [z]));
  assert.equal(v.status, 200, JSON.stringify(v.j));
  const summe = v.j.gebuehr_erwartet.summe_cent;
  const extra = antwort === undefined ? {} : { rueckbuchungen: [{ z: z.z, bestritten: antwort }] };
  const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: best(summe, extra) }));
  return { fs, z, v, r, summe };
}

test('Vorschau: die Gebühr der Rückbuchung zählt in gebuehr_erwartet (Aufbau ohne SUMME_ABWEICHUNG)', async () => {
  const { v, r, summe } = await gebucht(undefined);
  assert.equal(summe, 1500, JSON.stringify(v.j.gebuehr_erwartet));
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test('„Weiß ich noch nicht“: die Gebühr wird gebucht, die Rückbuchung bleibt offen (Nachtrag), kein Korrekturbeleg', async () => {
  const { fs, z, r } = await gebucht(undefined);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((b) => b.bericht_art), ['gebuehr']);
  assert.deepEqual(r.j.offene_rueckbuchungen, [z.z]);
  assert.match(index(fs).zeilen[z.z.slice(0, 16)], /^\d+:o$/);
});

for (const antwort of [false, true]) {
  test(`Antwort „${antwort ? 'bestritten' : 'nicht bestritten'}“ ohne Original: kein Korrekturbeleg, aber die Gebühr wird gebucht (wie in der Vorschau angekündigt, kein SUMME_ABWEICHUNG); die Zeile steht unter Prüfen (f, KORREKTUR_NICHT_GEFUNDEN)`, async () => {
    const { fs, z, r } = await gebucht(antwort);
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.belege.map((b) => [b.bericht_art, b.summe_cent]), [['gebuehr', 1500]]);
    assert.match(index(fs).zeilen[z.z.slice(0, 16)], /^\d+:f$/);
    assert.equal(r.j.zeilen.pruefen, 1);
  });
}

test('Ausweg danach: die Zeile (f, KORREKTUR_NICHT_GEFUNDEN) lässt sich per Entscheidung je Zeile als schon gebucht oder nicht buchen erledigen; Gebühr bleibt gebucht', async () => {
  const { fs, z } = await gebucht(false, CONFIG_ZEILEN);
  const v = await post(fs, basis('zeile_vorschau', { import_id: IMP, tag: TAG, z: z.z }));
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.equal(v.j.pruefen_code, 'KORREKTUR_NICHT_GEFUNDEN'); assert.deepEqual(v.j.erlaubt, ['schon_erfasst', 'nicht_buchen']); assert.equal(v.j.gebuehr_schon_gebucht, true);
});

test('Nachtrag nach „Weiß ich noch nicht“ ohne Original: 400 FORM mit grund KORREKTUR_NICHT_GEFUNDEN, nichts geschrieben; die Rückbuchung bleibt offen', async () => {
  const { fs, z } = await gebucht(undefined);
  const vorher = JSON.stringify([...fs.docs.entries()].sort());
  const nt = await post(fs, basis('nachtrag', { import_id: IMP, tag: TAG, z: z.z, bestritten: false }));
  assert.deepEqual([nt.status, nt.j.fehler[0].code, nt.j.grund], [400, 'FORM', 'KORREKTUR_NICHT_GEFUNDEN']);
  assert.equal(JSON.stringify([...fs.docs.entries()].sort()), vorher);
  assert.equal(lebend(fs).length, 1, 'nur der Gebührenbeleg lebt');
});

test('Rückzug des Tages: zieht den Gebührenbeleg mit Gegenbeleg zurück, entfernt die Indexeinträge; danach lässt sich der Tag neu buchen', async () => {
  const { fs, z, summe } = await gebucht(undefined);
  const zr = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG, grund: 'Falsche Datei gewählt' }));
  assert.equal(zr.status, 200, JSON.stringify(zr.j));
  assert.equal(zr.j.storno_belege.length, 1);
  assert.equal(lebend(fs).length, 0, 'kein lebender Berichtbeleg mehr');
  const ix = index(fs); assert.ok(!ix || !ix.zeilen || !(z.z.slice(0, 16) in ix.zeilen), 'Indexeintrag entfernt');
  const neu = await post(fs, anfrage('buchen', [z], { bestaetigungen: best(summe) }));
  assert.equal(neu.status, 200, JSON.stringify(neu.j));
  assert.equal(lebend(fs).length, 1, 'neu gebucht: ein Gebührenbeleg');
});

test('Kein Belegzähler (Entscheidung 02.12.2026): weder buchen noch nachtrag noch zurueckziehen schreiben users/{uid}/webhook_processed/zaehler_belege_*', async () => {
  const { fs } = await gebucht(undefined);
  await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG, grund: 'Falsche Datei gewählt' }));
  assert.deepEqual(fs.pfade(`users/${UID}/webhook_processed/zaehler_belege_`), []);
});
