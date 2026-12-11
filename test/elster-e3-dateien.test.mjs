// ELSTER E3: Protokoll für ZM- und OSS-Dateien (regel/elster-dateien.js). Eigene Schalter je Dateiart (elster_zm_datei, elster_oss_datei; fehlt = aus, Kontenliste
// fail-closed) zusätzlich zu elster_dateien; feste Werte-Liste je Dateiart (nur Kennzahl -> ganze Zahl, keine Kunden-USt-IdNr.); Parität zur App (regel/elster-werte.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { kontoHash } from '../regel/konten-hash.js';
import { regelElsterDateien, AKTION_EINTRAGEN, ART_FEATURES, WERTE_FELDER, werteListeFehler, eintragFehler } from '../regel/elster-dateien.js';

const UID = 'nutzerElster00000000000001';
const ANDERE = 'nutzerElster00000000000002';
const SHA = 'cd'.repeat(32);
const deps = (fs) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2027-01-10T09:30:00.000Z', heute: () => '2027-01-10' });
const zm = (extra = {}) => ({ aktion: AKTION_EINTRAGEN, anfrage_id: 'elzm-00000001', art: 'zm', zeitraum: '2026-Q4', formularjahr: 2026, korrektur: false, datei_sha256: SHA,
  dateiname: `kontolux-zm-2026-Q4-${SHA.slice(0, 8)}.csv`, groesse: 160, kern_version: '2026.12.11-30', modul_version: 'elster-zm-csv-1', format_stand: 'zm-csv-v3.0-ve3.2.1',
  werte: { zeilen: 2, summe_cent: 1043804, summe_euro: 10436, land_AT_euro: 500, land_EL_euro: 700 }, stnr_pseudonym: 'ab'.repeat(32), ...extra });
const oss = (extra = {}) => zm({ anfrage_id: 'eloss-0000001', art: 'oss', dateiname: `kontolux-oss-2026-Q4-${SHA.slice(0, 8)}.csv`, modul_version: 'elster-oss-csv-1', format_stand: 'oss-bop-csv-v2.0',
  werte: { zeilen: 3, zahlbetrag_cent: 3900, summe_bemessung_cent: 30000, summe_steuer_cent: 3900, land_NL_steuer_cent: 3900, land_FR_berichtigung_cent: -800 }, ...extra });
const rufe = async (fs, body, uid = UID) => { const r = await regelElsterDateien({ userId: uid, ...body }, {}, {}, deps(fs)); return { status: r.status, json: await r.json() }; };
const cfg = (fs, features, konten) => fs.setze('config/features', { kern_max: 'an', features, ...(konten ? { features_konten: konten } : {}) });

test('ZM/OSS brauchen ihren eigenen Schalter zusätzlich zu elster_dateien (fehlt = aus), sonst 503 und nichts geschrieben', async () => {
  assert.deepEqual(ART_FEATURES, { zm: 'elster_zm_datei', oss: 'elster_oss_datei', kasse: 'elster_kasse_datei', ustva: 'elster_ustva_datei' }); // E8: kasse, ustva: Zweig elster-ustva (eigene Tests test/elster-ustva-dateien.test.mjs, test/elster-e8-kasse.test.mjs)
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an' });
  assert.equal((await rufe(fs, zm())).status, 503);
  assert.equal((await rufe(fs, oss())).status, 503);
  cfg(fs, { elster_dateien: 'an', elster_zm_datei: 'an' });
  assert.equal((await rufe(fs, zm())).status, 200);
  assert.equal((await rufe(fs, oss())).status, 503, 'OSS bleibt aus');
  cfg(fs, { elster_dateien: 'aus', elster_zm_datei: 'an', elster_oss_datei: 'an' });
  assert.equal((await rufe(fs, oss())).status, 503, 'ohne Protokoll-Schalter nichts');
  assert.equal(fs.log.commits, 1);
});

test('Kontenliste je Dateiart: nur Konten auf der Liste, kaputte Liste = niemand', async () => {
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an', elster_zm_datei: 'an' }, { elster_zm_datei: [kontoHash(UID)] });
  assert.equal((await rufe(fs, zm())).status, 200);
  assert.equal((await rufe(fs, zm(), ANDERE)).status, 503);
  cfg(fs, { elster_dateien: 'an', elster_zm_datei: 'an' }, { elster_zm_datei: 'kaputt' });
  assert.equal((await rufe(fs, zm({ anfrage_id: 'elzm-00000002' }))).status, 503);
});

test('Werte: feste Liste je Dateiart; USt-IdNr. der Kunden, Listen, Texte und fremde Felder werden abgelehnt', async () => {
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an', elster_zm_datei: 'an', elster_oss_datei: 'an' });
  for (const werte of [{ zeilen: [{ ustid: 'FR12345678901', summe: 2000, art: 'L' }] }, { FR12345678901: 2000 }, { land_FR12345678901_euro: 1 }, { notiz: 1 }, { kz81_cent: 1 }]) {
    const r = await rufe(fs, zm({ werte }));
    assert.equal(r.status, 400, JSON.stringify(werte)); assert.ok(['WERTE_FELD_UNERLAUBT', 'WERTE_UNGUELTIG'].includes(r.json.fehler[0].code), JSON.stringify(werte));
  }
  assert.equal((await rufe(fs, zm({ werte: { zeilen: '2' } }))).json.fehler[0].code, 'WERTE_UNGUELTIG');
  assert.equal((await rufe(fs, oss({ werte: { land_NL_euro: 1 } }))).json.fehler[0].code, 'WERTE_FELD_UNERLAUBT');
  assert.equal(fs.log.commits, 0);
  assert.equal((await rufe(fs, zm())).status, 200);
  assert.equal((await rufe(fs, oss())).status, 200);
  assert.equal(werteListeFehler('zm', {}), null);
  assert.equal(eintragFehler({ ...zm(), userId: UID, token: 't', werte: { zeilen: 1 } }), null);
});

test('Parität: Werte-Liste gleich der App (regel/elster-werte.js), wenn der App-Checkout daneben liegt', () => {
  const app = new URL('../../Kontolux/regel/elster-werte.js', import.meta.url);
  if (!existsSync(app)) return;
  const q = readFileSync(app, 'utf8');
  for (const [art, re] of Object.entries(WERTE_FELDER)) assert.ok(q.includes(`${art}: ${re.toString()},`), `${art}: ${re}`);
});
