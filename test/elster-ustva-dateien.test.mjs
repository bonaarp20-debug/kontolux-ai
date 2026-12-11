// ELSTER UStVA-Datei (Zweig elster-ustva, 11.12.2026): Protokoll für UStVA-XML-Dateien (regel/elster-dateien.js). Eigener Schalter elster_ustva_datei (fehlt = aus,
// Kontenliste fail-closed) zusätzlich zu elster_dateien; feste Werte-Liste (nur Kennzahl -> volle Euro bzw. Cent, berichtigt 0/1); Parität zur App (regel/elster-werte.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { kontoHash } from '../regel/konten-hash.js';
import { regelElsterDateien, AKTION_EINTRAGEN, ART_FEATURES, WERTE_FELDER, werteListeFehler } from '../regel/elster-dateien.js';
import { FEATURES_ELSTER, FEATURES_KONTEN_NAMEN } from '../regel/gemeinsam.js';

const UID = 'nutzerElster00000000000001';
const ANDERE = 'nutzerElster00000000000002';
const SHA = 'ef'.repeat(32);
const deps = (fs) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2027-01-10T09:30:00.000Z', heute: () => '2027-01-10' });
const ustva = (extra = {}) => ({ aktion: AKTION_EINTRAGEN, anfrage_id: 'elustva-0000001', art: 'ustva', zeitraum: '2026-12', formularjahr: 2026, korrektur: false, datei_sha256: SHA,
  dateiname: `kontolux-ustva-2026-12-${SHA.slice(0, 8)}.xml`, groesse: 640, kern_version: '2026.12.11-35', modul_version: 'elster-ustva-xml-1', format_stand: 'ustva-2026-eric-45.2.6.0',
  werte: { berichtigt: 0, kz81_euro: 5000, kz86_euro: 333, kz39_cent: 120000, kz83_cent: -22669 }, stnr_pseudonym: 'ab'.repeat(32), ...extra });
const rufe = async (fs, body, uid = UID) => { const r = await regelElsterDateien({ userId: uid, ...body }, {}, {}, deps(fs)); return { status: r.status, json: await r.json() }; };
const cfg = (fs, features, konten) => fs.setze('config/features', { kern_max: 'an', features, ...(konten ? { features_konten: konten } : {}) });

test('UStVA braucht elster_ustva_datei zusätzlich zu elster_dateien (fehlt = aus), sonst 503 und nichts geschrieben', async () => {
  assert.equal(ART_FEATURES.ustva, 'elster_ustva_datei');
  assert.ok(FEATURES_ELSTER.includes('elster_ustva_datei') && FEATURES_KONTEN_NAMEN.includes('elster_ustva_datei'));
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an' });
  assert.equal((await rufe(fs, ustva())).status, 503);
  cfg(fs, { elster_dateien: 'aus', elster_ustva_datei: 'an' });
  assert.equal((await rufe(fs, ustva())).status, 503);
  assert.equal(fs.log.commits, 0);
  cfg(fs, { elster_dateien: 'an', elster_ustva_datei: 'an' });
  const r = await rufe(fs, ustva());
  assert.equal(r.status, 200); assert.equal(r.json.id, `ustva_2026-12_${SHA.slice(0, 16)}`);
  const b = await rufe(fs, ustva({ anfrage_id: 'elustva-0000002', korrektur: true, datei_sha256: 'ab'.repeat(32), dateiname: `kontolux-ustva-2026-Q4-${'ab'.repeat(4)}-berichtigt.xml`, zeitraum: '2026-Q4', werte: { berichtigt: 1, kz83_cent: 0 } }));
  assert.equal(b.status, 200, 'Quartal, berichtigt');
});

test('Kontenliste: nur Konten auf der Liste, kaputte Liste = niemand', async () => {
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an', elster_ustva_datei: 'an' }, { elster_ustva_datei: [kontoHash(UID)] });
  assert.equal((await rufe(fs, ustva())).status, 200);
  assert.equal((await rufe(fs, ustva(), ANDERE)).status, 503);
  cfg(fs, { elster_dateien: 'an', elster_ustva_datei: 'an' }, { elster_ustva_datei: 'kaputt' });
  assert.equal((await rufe(fs, ustva({ anfrage_id: 'elustva-0000003' }))).status, 503);
});

test('Werte: nur Kennzahlen der UStVA mit passender Einheit, ganze Zahlen; Steuernummer, Texte und fremde Felder abgelehnt', async () => {
  const fs = fakeFirestore();
  cfg(fs, { elster_dateien: 'an', elster_ustva_datei: 'an' });
  for (const werte of [{ kz81_cent: 1 }, { kz83_euro: 1 }, { kz09_euro: 1 }, { steuernummer: 1 }, { kz83_cent: '1' }, { kz83_cent: 1.5 }, { zeilen: 2 }, { notiz: '9198081508152' }]) {
    const r = await rufe(fs, ustva({ werte }));
    assert.equal(r.status, 400, JSON.stringify(werte));
    assert.ok(['WERTE_FELD_UNERLAUBT', 'WERTE_UNGUELTIG', 'STNR_VERBOTEN'].includes(r.json.fehler[0].code), JSON.stringify(werte));
  }
  assert.equal(fs.log.commits, 0);
  assert.equal(werteListeFehler('ustva', { berichtigt: 1, kz35_euro: 10, kz36_cent: 160, kz66_cent: -5 }), null);
});

test('Parität: Werte-Liste gleich der App (regel/elster-werte.js), wenn der App-Checkout daneben liegt', () => {
  const app = new URL('../../Kontolux/regel/elster-werte.js', import.meta.url);
  if (!existsSync(app)) return;
  const q = readFileSync(app, 'utf8');
  assert.ok(q.includes(`ustva: ${WERTE_FELDER.ustva.toString()},`), 'ustva');
});
