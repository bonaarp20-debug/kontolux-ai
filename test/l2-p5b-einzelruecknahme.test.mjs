// PHASE2-L2 Punkt 3: P5b-Einzelrücknahme (zeile_zuruecknehmen, Schalter p5b_einzelruecknahme, fehlt = aus). Nur Entscheidungen ohne eigenen Beleg (nicht_buchen, schon_erfasst):
// die Zeile wird wieder „Prüfen“, Protokolleintrag weg, Zuordnungs-Merker gelöscht; alle anderen: RUECKNAHME_NUR_TAG (Weg: Tag zurückziehen). Harness aus klaerung-p5b-worker.test.mjs. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
import { FEATURES_PHASE2 } from '../regel/gemeinsam.js';

const CONFIG = (einzel) => ({ ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an', ...(einzel ? { p5b_einzelruecknahme: 'an' } : {}) } });
const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_l2p3'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, ...o });
const entscheide = (fs, z, entscheidung, bestaetigungen) => post(fs, basis('zeile_entscheiden', { z, entscheidung, ...(bestaetigungen ? { bestaetigungen } : {}) }));
const zurueck = (fs, z, o = {}) => post(fs, basis('zeile_zuruecknehmen', { z, bestaetigt: true, ...o }));
const ERFASST = (betrag) => ({ typ: 'rechnung_ausgehend', betrag, betrag_netto: betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'manuell', absender: 'Kunde', createdAt: '2026-10-14T09:00:00.000Z' });
const unbekannt = (o = {}) => zeile({ ref: 'txn_TEST_0201', brutto: -500, gebuehr: 0, art: 'sonstiges', art_roh: 'xyz_fee', pruefen: 'ART_UNBEKANNT', ...o });
const einnahmeUnbekannt = (o = {}) => zeile({ ref: 'txn_TEST_0202', brutto: 2000, gebuehr: -60, art: 'sonstiges', art_roh: 'xyz_in', pruefen: 'ART_UNBEKANNT', ...o });
async function importMit(zeilen, einzel = true) {
  const fs = welt({ config: CONFIG(einzel), profil: PROFIL_REGEL, steuerart: 'UNKLAR', plattform: 'stripe' });
  const r = await post(fs, anfrage('buchen', zeilen, { plattform: 'stripe' }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return fs;
}
const indexZ = (fs, z) => fs.lies(P.index('stripe')).zeilen[z.slice(0, 16)];

test('L2-3 Schalter p5b_einzelruecknahme in FEATURES_PHASE2; ohne Schalter ist die Aktion unbekannt (400)', async () => {
  assert.ok(FEATURES_PHASE2.includes('p5b_einzelruecknahme'));
  const z = unbekannt(); const fs = await importMit([z], false);
  const r = await zurueck(fs, z.z); assert.equal(r.status, 400); assert.equal(r.j.fehler[0].code, 'AKTION_UNBEKANNT');
});

test('L2-3 nicht_buchen zurücknehmen: Zeile wieder Prüfen, Protokolleintrag weg, danach neu entscheidbar; ohne Entscheidung 409 KEINE_ENTSCHEIDUNG; ohne bestaetigt 400', async () => {
  const z = unbekannt(); const fs = await importMit([z]);
  const ohne = await zurueck(fs, z.z); assert.equal(ohne.status, 409); assert.equal(ohne.j.fehler[0].code, 'KEINE_ENTSCHEIDUNG');
  const r = await entscheide(fs, z.z, { art: 'nicht_buchen', grund: 'fremde_zeile', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.ok(indexZ(fs, z.z).endsWith(':g'));
  assert.equal((await zurueck(fs, z.z, { bestaetigt: false })).status, 400);
  const u = await zurueck(fs, z.z);
  assert.equal(u.status, 200, JSON.stringify(u.j)); assert.equal(u.j.ergebnis, 'zurueckgenommen');
  assert.ok(!indexZ(fs, z.z).endsWith(':g'), indexZ(fs, z.z));
  assert.equal(Object.hasOwn(fs.lies(P.protokoll(IMP)).entscheidungen || {}, z.z.slice(0, 16)), false);
  const neu = await entscheide(fs, z.z, { art: 'nicht_buchen', grund: 'sonstiges', grund_text: 'doch privat gewesen', bestaetigt: true, gebuehr_ausnehmen_bestaetigt: true });
  assert.equal(neu.status, 200, JSON.stringify(neu.j));
});

test('L2-3 schon_erfasst zurücknehmen: Merker gelöscht, Beleg des Nutzers bleibt; buchen_als (mit Beleg): RUECKNAHME_NUR_TAG', async () => {
  const z = einnahmeUnbekannt(); const g = unbekannt({ ref: 'txn_TEST_0209' }); const fs = await importMit([z, g]);
  fs.setze(P.beleg('beleg_manuell_0001'), ERFASST(20));
  const r = await entscheide(fs, z.z, { art: 'schon_erfasst', beleg_ids: ['beleg_manuell_0001'], bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const merker = [...fs.docs.keys()].filter((k) => k.includes('zuordnung_beleg_manuell_0001'));
  assert.equal(merker.length, 1);
  const u = await zurueck(fs, z.z);
  assert.equal(u.status, 200, JSON.stringify(u.j));
  assert.equal([...fs.docs.keys()].filter((k) => k.includes('zuordnung_beleg_manuell_0001')).length, 0);
  assert.ok(fs.lies(P.beleg('beleg_manuell_0001')));
  const b = await entscheide(fs, g.z, { art: 'buchen_als', ziel: 'gebuehr', bestaetigt: true }, { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 500 } });
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const n = await zurueck(fs, g.z); assert.equal(n.status, 409); assert.equal(n.j.fehler[0].code, 'RUECKNAHME_NUR_TAG');
});
