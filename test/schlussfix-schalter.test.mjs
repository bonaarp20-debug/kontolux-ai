// Schlussfixrunde Phase 1 (CE-Gegenlesung im App-Repo, docs/integrationen-analyse/CE-gegenlesung-phase1-gesamt.md):
//  S1  /admin/features setzt config/features.lese_modus ('voll' | 'speicher' | 'eingegrenzt', null entfernt) und erhält ihn bei jeder anderen Schalteränderung
//      (vorher: 400 FELD_NICHT_ERLAUBT, und jedes Schreiben löschte den Notaus still).
//  H6  Steht bericht_buchen in config/features nicht auf 'an' (aus ODER fehlt, wie jeder Worker-Schalter), bucht der Worker nicht: buchen, nachtrag,
//      zeile_entscheiden, zeilen_ausnehmen, auszahlung_bank, monat_vollstaendig antworten 503 FEATURE_AUS. Der Rückzug (zurueckziehen) bleibt als Ausweg offen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelAdminFeatures } from '../regel/admin-features.js';
import { configBereinigen } from '../regel/gemeinsam.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

function admin() {
  const fs = fakeFirestore();
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-03T09:00:00.000Z', verifiziere: async () => ({ email: 'chef@beispiel.de' }), istAdmin: () => true, adminLog: async () => {} };
  const rufe = async (body) => { const r = await regelAdminFeatures({ json: async () => body }, 'Bearer x', {}, {}, d); return { status: r.status, json: await r.json() }; };
  return { fs, rufe };
}

test('S1: lese_modus über /admin/features setzbar (voll, speicher, eingegrenzt) und mit null entfernbar; Antwort nennt ihn', async () => {
  const { fs, rufe } = admin();
  fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an' }, version: 3, schema: 1 });
  for (const m of ['voll', 'speicher', 'eingegrenzt']) {
    const r = await rufe({ lese_modus: m, grund: 'Notaus Leseweg Test' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(fs.lies('config/features').lese_modus, m);
    assert.equal(r.json.config.lese_modus, m);
  }
  const weg = await rufe({ lese_modus: null, grund: 'Notaus Leseweg aufheben' });
  assert.equal(weg.status, 200);
  assert.equal('lese_modus' in fs.lies('config/features'), false);
});

test('S1: eine Schalteränderung lässt lese_modus stehen; ungültiger Wert 400 ohne Schreiben', async () => {
  const { fs, rufe } = admin();
  fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an' }, lese_modus: 'voll', version: 3, schema: 1 });
  const r = await rufe({ features: { kasse: 'an' }, grund: 'Kasse einschalten' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.lies('config/features').lese_modus, 'voll', 'Notaus bleibt');
  assert.equal(fs.lies('config/features').features.kasse, 'an');
  const vorher = JSON.stringify(fs.lies('config/features'));
  for (const falsch of ['VOLL ', 'alles', 7, true, {}]) {
    const x = await rufe({ lese_modus: falsch, grund: 'Falscher Wert Test' });
    assert.deepEqual([x.status, x.json.fehler[0].code], [400, 'LESE_MODUS_UNGUELTIG'], JSON.stringify(falsch));
  }
  assert.equal(JSON.stringify(fs.lies('config/features')), vorher, 'nichts geschrieben');
  const lesen = await rufe({ lesen: true });
  assert.equal(lesen.json.config.lese_modus, 'voll');
});

test('S1: configBereinigen behält nur gültige lese_modus-Werte', () => {
  assert.equal(configBereinigen({ kern_max: 'an', features: {}, lese_modus: 'speicher' }).lese_modus, 'speicher');
  assert.equal('lese_modus' in configBereinigen({ kern_max: 'an', features: {}, lese_modus: 'quatsch' }), false);
  assert.equal('lese_modus' in configBereinigen({ kern_max: 'an', features: {} }), false);
});

// ── H6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const best = (wert, summe) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_h6'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const verkauf = () => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001' });
const MIT = (wert) => ({ ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_buchen: wert } });

test('H6: bericht_buchen ausdrücklich aus: buchen und die übrigen buchenden Aktionen 503 FEATURE_AUS, nichts geschrieben; Vorschau geht', async () => {
  const fs = welt({ config: MIT('aus'), steuerart: 'DE_UST_AUSGEWIESEN' });
  const vorher = JSON.stringify([...fs.docs.entries()].sort());
  const v = await post(fs, anfrage('vorschau', [verkauf()]));
  assert.equal(v.status, 200, JSON.stringify(v.j));
  const b = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }));
  assert.deepEqual([b.status, b.j.fehler[0].grund], [503, 'FEATURE_AUS'], JSON.stringify(b.j));
  for (const [aktion, extra] of [['nachtrag', { import_id: IMP, tag: TAG, z: 'a'.repeat(32) }], ['auszahlung_bank', { import_id: IMP }], ['monat_vollstaendig', { monat: '2026-10', vollstaendig: true }]]) {
    const r = await post(fs, basis(aktion, extra));
    assert.equal(r.status, 503, aktion + ' ' + JSON.stringify(r.j));
  }
  assert.equal(JSON.stringify([...fs.docs.entries()].sort()), vorher, 'nichts geschrieben');
});

test('H6: Rückzug bleibt mit bericht_buchen aus erreichbar (Ausweg); fehlt der Name, bucht der Worker auch nicht (fail-closed)', async () => {
  const fs = welt({ config: MIT('an'), steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' });
  const b = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }));
  assert.equal(b.j.ergebnis, 'gebucht', JSON.stringify(b.j));
  fs.setze('config/features', MIT('aus'));
  const r = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG }));
  assert.deepEqual([r.status, r.j.ergebnis], [200, 'zurueckgezogen'], JSON.stringify(r.j));
  const ohne = { ...CONFIG_AN, features: { ...CONFIG_AN.features } };
  delete ohne.features.bericht_buchen;
  const fs2 = welt({ config: ohne, steuerart: 'DE_UST_AUSGEWIESEN' });
  fs2.setze(P.beleg('beleg_webhook_TEST_0001'), fs.lies(P.beleg('beleg_webhook_TEST_0001')));
  const vorher2 = JSON.stringify([...fs2.docs.entries()].sort());
  const b2 = await post(fs2, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }));
  assert.deepEqual([b2.status, b2.j.fehler && b2.j.fehler[0].grund], [503, 'FEATURE_AUS'], 'fehlender Name = aus: ' + JSON.stringify(b2.j));
  assert.equal(JSON.stringify([...fs2.docs.entries()].sort()), vorher2, 'nichts geschrieben');
});
