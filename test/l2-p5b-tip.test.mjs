// PHASE2-L2 Punkt 4 (CK L8): PayPal-Trinkgeld (Spalte tip) als Teil des Umsatzes, nur mit Schalter p5b_tip und Bestätigung (zusatz_geklaert mit tip_als_umsatz 'enthalten' | 'zusaetzlich').
// Andere Zusatzspalten (sales tax, Gebühren) bleiben beim Weg von Hand. Harness aus klaerung-p5b-worker.test.mjs. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
import { FEATURES_PHASE2 } from '../regel/gemeinsam.js';
import { tipCent } from '../regel/plattformbericht-zeilen.js';

const CONFIG = (tip) => ({ ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an', ...(tip ? { p5b_tip: 'an' } : {}) } });
const IMP_PP = importIdOrakel({ profil_id: 'paypal_aktivitaet' });
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_l2p4'), userId: UID, token: 'TESTTOKEN', plattform: 'paypal', konto_ref: 'standard', import_id: IMP_PP, tag: TAG, ...o });
const best = { gebuehr_steuerart: { wert: 'STEUERFREI_LAUT_ANBIETER', hinweis_version: '2026-11-1', gebuehr_summe_cent: 50 }, einnahme_fehlt: true };
async function lauf(tipAn, zusatz) {
  const pp = zeile({ ref: 'PAYPAL_TEST_0601', brutto: 1000, gebuehr: -50, zusatz, bezug_ref: 'PAYPAL_TEST_0601' }, 'paypal');
  const fs = welt({ config: CONFIG(tipAn), profil: PROFIL_REGEL, steuerart: 'STEUERFREI_LAUT_ANBIETER', plattform: 'paypal' });
  const r = await post(fs, anfrage('buchen', [pp], { plattform: 'paypal' }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const ent = (e) => post(fs, basis('zeile_entscheiden', { z: pp.z, entscheidung: { art: 'zusatz_geklaert', spalten: Object.keys(zusatz).filter((k) => zusatz[k] !== '0.00').sort(), bestaetigt: true, ...e }, bestaetigungen: best }));
  return { fs, pp, ent };
}

test('L2-4 tipCent und Schalter', () => {
  assert.ok(FEATURES_PHASE2.includes('p5b_tip'));
  assert.deepEqual(['1.50', '2', '0.5', '-1.20', 'x', '1.505'].map((t) => tipCent({ zusatz: { tip: t } })), [150, 200, 50, -120, null, null]);
});
test('L2-4 ohne Schalter: tip_als_umsatz abgelehnt (409), ohne das Feld bleibt zusatz_geklaert wie bisher', async () => {
  const { ent } = await lauf(false, { tip: '2.00', 'sales tax': '0.00' });
  const r = await ent({ tip_als_umsatz: 'zusaetzlich' }); assert.equal(r.status, 409); assert.equal(r.j.grund, 'tip_nicht_moeglich');
});
test('L2-4 zusaetzlich: Einnahme 10,00 + 2,00 Trinkgeld = 12,00; enthalten: 10,00; Protokoll mit tip_cent', async () => {
  const a = await lauf(true, { tip: '2.00', 'sales tax': '0.00' });
  const r = await a.ent({ tip_als_umsatz: 'zusaetzlich' });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 1200], ['gebuehr', 50]]);
  const e = a.fs.lies(P.protokoll(IMP_PP)).entscheidungen[a.pp.z.slice(0, 16)];
  assert.deepEqual([e.tip_als_umsatz, e.tip_cent], ['zusaetzlich', 200]);
  const b = await lauf(true, { tip: '2.00', 'sales tax': '0.00' });
  const r2 = await b.ent({ tip_als_umsatz: 'enthalten' });
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.deepEqual(r2.j.belege.map((x) => [x.bericht_art, x.summe_cent]).sort(), [['einnahme', 1000], ['gebuehr', 50]]);
});
test('L2-4 weitere Zusatzspalte (sales tax) neben tip: kein Vorschlag (Weg von Hand), ungültiger Wert 400', async () => {
  const a = await lauf(true, { tip: '2.00', 'sales tax': '1.00' });
  const r = await a.ent({ tip_als_umsatz: 'zusaetzlich' }); assert.equal(r.status, 409); assert.equal(r.j.grund, 'tip_nicht_moeglich');
  const f = await a.ent({ tip_als_umsatz: 'ja' }); assert.equal(f.status, 400);
});
