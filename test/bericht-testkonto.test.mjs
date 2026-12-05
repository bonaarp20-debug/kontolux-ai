// Bericht-Import „nur Testkonto“ (Jona 05.12.2026): live testbar NUR für Konten auf der Kontenliste (config/features.features_konten); für Kunden erst nach Phase 3 mit
// neuer AGB-Fassung. Harte Sperre im Code (BERICHT_NUR_TESTKONTEN): jeder Bericht-Schalter wirkt nur mit Kontenliste; 'an' ohne Liste = aus; /admin/features lehnt 'an' ohne Liste ab.
// Ohne Schalter bleibt alles wie heute. ERFUNDENE Konten, keine echte Mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AGB_MINDESTFASSUNG_BERICHT, AGB_MINDESTFASSUNG_KASSE, BERICHT_NUR_TESTKONTEN, FEATURES_BERICHT_NUR_TESTKONTEN, FEATURES_BERICHT, FEATURES_KONTEN_NAMEN,
  configBereinigen, configFuerKonto, featureAktiv,
} from '../regel/gemeinsam.js';
import { regelAdminFeatures } from '../regel/admin-features.js';
import { kontoHash } from '../regel/konten-hash.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { welt, lauf, uidN, CONFIG_AN as ERINNERUNG_AN } from './integr-s3-erinnerung-helfer.mjs';

const TEST = 'testKonto0000000000000001';
const FREMD = 'fremdKonto000000000000001';
const NAMEN = ['bericht_lesen', 'bericht_import', 'bericht_import_paypal', 'bericht_import_ungeprueft', 'bericht_erinnerung', 'bericht_buchen', 'bericht_zeilen_entscheiden'];
const alleAn = () => Object.fromEntries(NAMEN.map((n) => [n, 'an']));

test('Mindestfassung des Berichtsimports = heutige AGB-Fassung (2026-11-25-1), nicht mehr null', () => {
  assert.equal(AGB_MINDESTFASSUNG_BERICHT, '2026-11-25-1');
  assert.equal(AGB_MINDESTFASSUNG_BERICHT, AGB_MINDESTFASSUNG_KASSE);
});

test('Sperre: Konstante an, umfasst alle Bericht-Schalter (jeder bericht_*-Name der Kontenliste)', () => {
  assert.equal(BERICHT_NUR_TESTKONTEN, true);
  assert.deepEqual([...FEATURES_BERICHT_NUR_TESTKONTEN].sort(), [...NAMEN].sort());
  for (const n of FEATURES_BERICHT) assert.ok(FEATURES_BERICHT_NUR_TESTKONTEN.includes(n), n);
  for (const n of FEATURES_KONTEN_NAMEN.filter((x) => x.startsWith('bericht_'))) assert.ok(FEATURES_BERICHT_NUR_TESTKONTEN.includes(n), n);
});

test("'an' ohne Kontenliste = aus (global und je Konto); mit Liste nur für die Konten der Liste", () => {
  const ohne = configBereinigen({ kern_max: 'an', features: alleAn() });
  for (const n of NAMEN) {
    assert.equal(featureAktiv(ohne, n), false, `global ${n}`);
    assert.equal(featureAktiv(configFuerKonto(ohne, TEST), n), false, `Konto ${n}`);
    assert.equal(configFuerKonto(ohne, TEST).features[n], 'aus', `Konto ${n}: auch wer features direkt liest, sieht aus`);
  }
  const mit = configBereinigen({ kern_max: 'an', features: alleAn(), features_konten: Object.fromEntries(NAMEN.map((n) => [n, [kontoHash(TEST)]])) });
  for (const n of NAMEN) {
    assert.equal(featureAktiv(configFuerKonto(mit, TEST), n), true, `Testkonto ${n}`);
    assert.equal(featureAktiv(configFuerKonto(mit, FREMD), n), false, `fremdes Konto ${n}`);
  }
  // Liste nur für bericht_import: die übrigen Bericht-Schalter bleiben ohne eigene Liste aus
  const teil = configBereinigen({ kern_max: 'an', features: alleAn(), features_konten: { bericht_import: [TEST] } });
  assert.equal(featureAktiv(configFuerKonto(teil, TEST), 'bericht_import'), true);
  assert.equal(featureAktiv(configFuerKonto(teil, TEST), 'bericht_buchen'), false);
  // leere Liste = niemand
  const leer = configBereinigen({ kern_max: 'an', features: { bericht_import: 'an' }, features_konten: { bericht_import: [] } });
  assert.equal(featureAktiv(configFuerKonto(leer, TEST), 'bericht_import'), false);
});

test('Ohne Bericht-Schalter alles wie heute: andere Schalter ohne Liste an, dasselbe Objekt zurück', () => {
  const c = configBereinigen({ kern_max: 'an', features: { kasse: 'an', mischsatz: 'an', bericht_import: 'aus' } });
  assert.equal(configFuerKonto(c, TEST), c);
  assert.equal(featureAktiv(c, 'kasse'), true);
  assert.equal(featureAktiv(configFuerKonto(c, TEST), 'mischsatz'), true);
  assert.equal(featureAktiv(c, 'bericht_import'), false);
  assert.equal(featureAktiv(null, 'bericht_import'), false);
});

function adminUmgebung(start) {
  const fs = fakeFirestore();
  if (start) fs.setze('config/features', { ...start, version: 1, schema: 1 });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-05T09:00:00.000Z', verifiziere: async () => ({ email: 'chef@beispiel.de' }), istAdmin: () => true, adminLog: async () => {} };
  const rufe = async (body) => { const r = await regelAdminFeatures({ json: async () => body }, 'Bearer x', {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, rufe };
}

test("/admin/features: 'an' ohne Kontenliste für Bericht-Schalter abgelehnt (klare Meldung); mit Liste, 'aus' und andere Schalter gehen", async () => {
  const { fs, rufe } = adminUmgebung({ kern_max: 'an', features: { steuerprofil: 'an' } });
  for (const n of NAMEN) {
    const r = await rufe({ features: { [n]: 'an' }, grund: 'Testkonto Bericht' });
    assert.equal(r.status, 400, n);
    assert.equal(r.json.fehler[0].code, 'BERICHT_NUR_TESTKONTEN', n);
    assert.equal(r.json.fehler[0].name, n);
    assert.match(r.json.fehler[0].meldung, /Kontenliste/);
  }
  assert.equal(JSON.stringify(fs.docs.get('config/features')).includes('bericht_'), false, 'abgelehnt = nichts geschrieben');
  assert.equal((await rufe({ features: { bericht_import: 'aus' }, grund: 'Testkonto Bericht' })).status, 200);
  assert.equal((await rufe({ features: { mischsatz: 'an' }, grund: 'anderer Schalter' })).status, 200);
  assert.equal((await rufe({ features: { bericht_import: 'an' }, features_konten: { bericht_import: [TEST] }, grund: 'Testkonto Bericht' })).status, 200);
  // Liste liegt schon: 'an' für denselben Namen geht, Liste entfernen bei 'an' nicht
  assert.equal((await rufe({ features: { bericht_import: 'an' }, grund: 'Testkonto Bericht' })).status, 200);
  const weg = await rufe({ features_konten: { bericht_import: null }, grund: 'Liste weg' });
  assert.equal(weg.status, 400);
  assert.equal(weg.json.fehler[0].code, 'BERICHT_NUR_TESTKONTEN');
  assert.equal((await rufe({ features: { bericht_import: 'aus' }, features_konten: { bericht_import: null }, grund: 'Rückweg' })).status, 200);
});

test("/admin/features: ein Notaus (kern_max aus) bleibt möglich, auch wenn ein Altbestand 'an' ohne Liste trägt", async () => {
  const { rufe } = adminUmgebung({ kern_max: 'an', features: { bericht_import: 'an' } });
  assert.equal((await rufe({ kern_max: 'aus', grund: 'Notaus Test' })).status, 200);
});

test('Erinnerungsmail: ohne Kontenliste geht keine Mail raus; mit Liste nur an die Konten der Liste', async () => {
  const ohne = welt({ config: ERINNERUNG_AN_OHNE_LISTE(), konten: 2 });
  const e0 = await lauf(ohne);
  assert.equal(ohne.mails.length, 0);
  assert.equal(e0.aus, true);
  const mit = welt({ config: { ...ERINNERUNG_AN_OHNE_LISTE(), features_konten: { bericht_import: [uidN(1)], bericht_erinnerung: [kontoHash(uidN(1))] } }, konten: 3 });
  await lauf(mit);
  assert.deepEqual(mit.mails.map((m) => m.uid), [uidN(1)]);
  // nur auf einer der beiden Listen: keine Mail
  const halb = welt({ config: { ...ERINNERUNG_AN_OHNE_LISTE(), features_konten: { bericht_import: [uidN(1), uidN(2)], bericht_erinnerung: [uidN(1)] } }, konten: 2 });
  await lauf(halb);
  assert.deepEqual(halb.mails.map((m) => m.uid), [uidN(1)]);
});
function ERINNERUNG_AN_OHNE_LISTE() { return { kern_max: 'an', features: { ...ERINNERUNG_AN.features } }; }
