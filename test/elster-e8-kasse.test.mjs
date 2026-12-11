// ELSTER E8 (Zweig elster-146a, 11.12.2026): Protokoll für die XML-Datei zur Mitteilung über elektronische Aufzeichnungssysteme (§ 146a Abs. 4 AO, art 'kasse',
// regel/elster-dateien.js). Eigener Schalter elster_kasse_datei (fehlt = aus, Kontenliste fail-closed) zusätzlich zu elster_dateien; Werte nur Anzahlen der Systeme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { kontoHash } from '../regel/konten-hash.js';
import { regelElsterDateien, AKTION_EINTRAGEN, ART_FEATURES, WERTE_FELDER } from '../regel/elster-dateien.js';
import { FEATURES_ELSTER } from '../regel/gemeinsam.js';

const UID = 'nutzerElster00000000000001';
const ANDERE = 'nutzerElster00000000000002';
const SHA = 'ef'.repeat(32);
const deps = (fs) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-11T09:30:00.000Z', heute: () => '2026-12-11' });
const kasse = (extra = {}) => ({ aktion: AKTION_EINTRAGEN, anfrage_id: 'elkasse-00000001', art: 'kasse', zeitraum: '2026-12-11', formularjahr: 2026, korrektur: false, datei_sha256: SHA,
  dateiname: `kontolux-kasse-2026-12-11-${SHA.slice(0, 8)}.xml`, groesse: 2400, kern_version: null, modul_version: 'elster-kasse-xml-1', format_stand: 'Aufzeichnung146a-1-14.0',
  werte: { systeme: 3, systeme_aktiv: 2 }, stnr_pseudonym: 'ab'.repeat(32), ...extra });
const rufe = async (fs, body, uid = UID) => { const r = await regelElsterDateien({ userId: uid, ...body }, {}, {}, deps(fs)); return { status: r.status, json: await r.json() }; };
const cfg = (fs, features, konten) => fs.setze('config/features', { kern_max: 'an', features, ...(konten ? { features_konten: konten } : {}) });

test('Kassenmeldung: eigener Schalter elster_kasse_datei zusätzlich zu elster_dateien (fehlt = aus), Name in FEATURES_ELSTER', async () => {
  assert.equal(ART_FEATURES.kasse, 'elster_kasse_datei');
  assert.ok(FEATURES_ELSTER.includes('elster_kasse_datei'));
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an' });
  assert.equal((await rufe(fs, kasse())).status, 503);
  cfg(fs, { elster_dateien: 'aus', elster_kasse_datei: 'an' });
  assert.equal((await rufe(fs, kasse())).status, 503, 'ohne Protokoll-Schalter nichts');
  cfg(fs, { elster_dateien: 'an', elster_kasse_datei: 'an' });
  const r = await rufe(fs, kasse());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.log.commits, 1);
});

test('Kassenmeldung: Kontenliste fail-closed; Werte nur systeme/systeme_aktiv als ganze Zahlen; Dateiname und Zeitraum wie der Rahmen der App', async () => {
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an', elster_kasse_datei: 'an' }, { elster_kasse_datei: [kontoHash(UID)] });
  assert.equal((await rufe(fs, kasse(), ANDERE)).status, 503);
  cfg(fs, { elster_dateien: 'an', elster_kasse_datei: 'an' });
  for (const werte of [{ systeme: '3' }, { name: 1 }, { idnr: 86095742719 }, { systeme: 1, bs: 'Laden' }]) {
    const x = await rufe(fs, kasse({ werte }));
    assert.equal(x.status, 400, JSON.stringify(werte));
  }
  assert.equal((await rufe(fs, kasse({ dateiname: 'kontolux-kasse-2026-12-11-00000000.xml' }))).status, 400);
  assert.equal((await rufe(fs, kasse({ zeitraum: '2026-12' }))).status, 400);
  assert.equal(fs.log.commits, 0);
  assert.ok(WERTE_FELDER.kasse.test('systeme') && WERTE_FELDER.kasse.test('systeme_aktiv') && !WERTE_FELDER.kasse.test('summe_cent'));
});
