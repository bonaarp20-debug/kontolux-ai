// Phase 2, Paket W4 (CI-phase2-ausfuehrungsplan.md 3.1; BR (2)): 409 korrektur_vorhanden beim Rückzug eines Bericht-Imports nennt die Zeiträume der Korrekturen und welche davon
// festgeschrieben sind (für den geführten Weg A2: entsperren → Korrektur löschen → zurückziehen → festschreiben). Additiv, nur mit Schalter korrektur_gefuehrt (fehlt = aus).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { appKorrektur } from './integr-s3-bericht-storno-helfer.mjs';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const verkauf = () => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001' });
const best = { gebuehr_steuerart: { wert: 'DE_UST_AUSGEWIESEN', hinweis_version: '2026-11-1', gebuehr_summe_cent: 1190 } };
const zieh = () => ({ aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_w4'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG });

// Die App-Korrektur des Helfers ist unbezahlt: sie wirkt nur in der Umsatzsteuer (keine EÜR-Zahlung), darum nur ust-Zeiträume.
async function mitKorrektur(config, wirkdatum, fest = []) {
  const fs = welt({ config, steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const r = await post(fs, anfrage('buchen', [verkauf()], { tage_erwartet: [TAG], bestaetigungen: best }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const id = [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_')).split('/').pop();
  const k = appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_W4');
  if (wirkdatum) k.steuer.wirkdatum = wirkdatum;
  fs.setze(P.beleg('beleg_app_W4'), k);
  for (const f of fest) fs.setze(P.festschreibung(f), { status: 'festgeschrieben' });
  return fs;
}
const AN = { ...CONFIG_AN, features: { ...CONFIG_AN.features, korrektur_gefuehrt: 'an' } };

test('W4 Schalter an: 409 korrektur_vorhanden nennt je Korrektur die Zeiträume und die festgeschriebenen davon (Weg entsperren)', async () => {
  const fs = await mitKorrektur(AN, '2027-01-20', ['ust-2027-Q1']);
  const r = await post(fs, zieh());
  assert.deepEqual([r.status, r.j.grund], [409, 'korrektur_vorhanden']);
  assert.deepEqual(r.j.korrekturen, ['beleg_app_W4']);
  assert.deepEqual(r.j.korrektur_zeitraeume, [{ id: 'beleg_app_W4', zeitraeume: ['ust-2027-Q1'], festgeschrieben: ['ust-2027-Q1'], weg: 'entsperren' }]);
});

test('W4 Schalter an, Korrektur in offenem Zeitraum: festgeschrieben leer, Weg löschen', async () => {
  const fs = await mitKorrektur(AN, '2026-12-20');
  const r = await post(fs, zieh());
  assert.deepEqual(r.j.korrektur_zeitraeume, [{ id: 'beleg_app_W4', zeitraeume: ['ust-2026-Q4'], festgeschrieben: [], weg: 'loeschen' }]);
});

test('W4 Rückfall: ohne Schalter (fehlt, aus, Konto nicht auf der Liste) ist die Antwort byte-gleich zu heute (kein neues Feld)', async () => {
  const roh = async (config) => { const fs = await mitKorrektur(config, '2027-01-20', ['ust-2027-Q1']); const r = await post(fs, zieh()); delete r.j.anfrage_id; return r; };
  const basis = await roh(CONFIG_AN);
  assert.equal(basis.j.korrektur_zeitraeume, undefined);
  assert.deepEqual(await roh({ ...CONFIG_AN, features: { ...CONFIG_AN.features, korrektur_gefuehrt: 'aus' } }), basis);
  assert.deepEqual(await roh({ ...AN, features_konten: { ...CONFIG_AN.features_konten, korrektur_gefuehrt: ['anderesKonto000000000000000'] } }), basis);
});
