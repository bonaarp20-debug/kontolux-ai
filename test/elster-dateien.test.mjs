// ELSTER E2: Protokoll elster_dateien (regel/elster-dateien.js). Schalter elster_dateien (fehlt = aus) mit Kontenliste, strenge Eingabeprüfung, nie Steuernummer,
// unveränderlich bis auf abgegeben_am (einmal), Idempotenz, Liste nur eigenes Konto, Archiv-/Löschlisten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { kontoHash } from '../regel/konten-hash.js';
import {
  regelElsterDateien, AKTION_EINTRAGEN, AKTION_ABGEGEBEN, AKTION_LISTE, idFuer, dateiPfad, eintragFehler, werteFehler, elsterAktivFuerKonto, STNR_MUSTER,
} from '../regel/elster-dateien.js';
import { REGEL_SAMMLUNGEN } from '../regel/archiv.js';
import { AUFBEWAHRUNG_SAMMLUNGEN } from '../regel/loeschlaeufe.js';

const UID = 'nutzerElster00000000000001';
const ANDERE = 'nutzerElster00000000000002';
const SHA = 'ab'.repeat(32);
const JETZT = '2026-12-06T09:30:00.000Z';
const deps = (fs, extra = {}) => ({ fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => JETZT, heute: () => '2026-12-06', ...extra });
const an = (fs, konten) => fs.setze('config/features', { kern_max: 'an', features: { elster_dateien: 'an', elster_zm_datei: 'an', elster_oss_datei: 'an' }, ...(konten ? { features_konten: { elster_dateien: konten } } : {}) });
const eintrag = (extra = {}) => ({
  aktion: AKTION_EINTRAGEN, anfrage_id: 'elster-0000001', art: 'zm', zeitraum: '2026-Q4', formularjahr: 2026, korrektur: false, datei_sha256: SHA,
  dateiname: `kontolux-zm-2026-Q4-${SHA.slice(0, 8)}.csv`, groesse: 180, kern_version: '2026.12.11-30', modul_version: 'elster-zm-1', format_stand: 'zm-v3.2.1',
  werte: { zeilen: 1, summe_cent: 200000, summe_euro: 2000, land_FR_euro: 2000 }, stnr_pseudonym: 'cd'.repeat(32), ...extra,
});
const rufe = async (fs, body, uid = UID, d = {}) => { const r = await regelElsterDateien({ userId: uid, ...body }, {}, {}, deps(fs, d)); return { status: r.status, json: await r.json() }; };
const ID = idFuer('zm', '2026-Q4', SHA);

test('Schalter fehlt oder aus: 503, nichts geschrieben; Kontenliste: nur Konten auf der Liste (auch gehasht), kaputte Liste = niemand', async () => {
  const fs = fakeFirestore();
  assert.equal((await rufe(fs, eintrag())).status, 503);
  fs.setze('config/features', { kern_max: 'an', features: { elster_dateien: 'aus' } });
  assert.equal((await rufe(fs, eintrag())).status, 503);
  assert.equal(fs.log.commits, 0);
  assert.equal(elsterAktivFuerKonto({ kern_max: 'an', features: { elster_dateien: 'an' }, features_konten: { elster_dateien: [kontoHash(UID)] } }, UID), true);
  assert.equal(elsterAktivFuerKonto({ kern_max: 'an', features: { elster_dateien: 'an' }, features_konten: { elster_dateien: [kontoHash(UID)] } }, ANDERE), false);
  assert.equal(elsterAktivFuerKonto({ kern_max: 'an', features: { elster_dateien: 'an' }, features_konten: { elster_dateien: 'kaputt' } }, UID), false);
  assert.equal(elsterAktivFuerKonto({ kern_max: 'an', features: { elster_dateien: 'an' }, features_konten: 'kaputt' }, UID), false);
  assert.equal(elsterAktivFuerKonto({ kern_max: 'an', features: { elster_dateien: 'an' }, features_konten: { kasse: [] } }, UID), true, 'Liste anderer Funktion stört nicht');
  assert.equal(elsterAktivFuerKonto(null, UID), false);
  an(fs, [kontoHash(ANDERE)]);
  assert.equal((await rufe(fs, eintrag())).status, 503);
  assert.equal((await rufe(fs, eintrag(), ANDERE)).status, 200);
});

test('Eintragen: Dokument mit festen Feldern, Serverzeit, abgegeben_am null, Aufbewahrung, kein Steuernummer-Feld', async () => {
  const fs = fakeFirestore(); an(fs);
  const r = await rufe(fs, eintrag());
  assert.equal(r.status, 200); assert.deepEqual(r.json, { ok: true, id: ID });
  const d = fs.lies(dateiPfad(UID, ID));
  assert.deepEqual(Object.keys(d).sort(), ['abgegeben_am', 'abgegeben_eingetragen_am', 'anfrage_id', 'art', 'aufbewahrung_bis', 'datei_sha256', 'dateiname', 'erzeugt_am', 'format_stand',
    'formularjahr', 'groesse', 'kern_version', 'korrektur', 'modul_version', 'schema', 'stnr_pseudonym', 'werte', 'zeitraum'].sort());
  assert.equal(d.erzeugt_am, JETZT); assert.equal(d.abgegeben_am, null); assert.equal(d.aufbewahrung_bis, '2036-12-31'); assert.equal(d.korrektur, false);
  assert.ok(!Object.keys(d).some((k) => /steuernummer|ust_?id(?!.*zeilen)|name_fuer|stnr_salz/i.test(k) && k !== 'stnr_pseudonym'));
  assert.ok(fs.pfade(`users/${UID}/elster_dateien/`).length === 1);
});
test('Idempotenz: gleiche Anfrage = idempotent, gleiche Datei mit neuer anfrage_id = schon_vorhanden; nie überschrieben', async () => {
  const fs = fakeFirestore(); an(fs);
  await rufe(fs, eintrag());
  const c = fs.log.commits;
  assert.deepEqual((await rufe(fs, eintrag())).json, { ok: true, id: ID, idempotent: true });
  assert.deepEqual((await rufe(fs, eintrag({ anfrage_id: 'elster-0000002', modul_version: 'anders-1' }))).json, { ok: true, id: ID, schon_vorhanden: true });
  assert.equal(fs.log.commits, c);
  assert.equal(fs.lies(dateiPfad(UID, ID)).modul_version, 'elster-zm-1');
});
test('Ablehnung falscher Eingaben (je Feld eigener Code), nichts geschrieben', async () => {
  const fs = fakeFirestore(); an(fs);
  const faelle = [
    [{ art: 'lohn' }, 'ART_UNGUELTIG'], [{ zeitraum: '2026-13' }, 'ZEITRAUM_UNGUELTIG'], [{ art: 'oss', dateiname: `kontolux-oss-2026-11-${SHA.slice(0, 8)}.csv`, zeitraum: '2026-11' }, 'ZEITRAUM_UNGUELTIG'],
    [{ formularjahr: 2020 }, 'FORMULARJAHR_UNGUELTIG'], [{ formularjahr: '2026' }, 'FORMULARJAHR_UNGUELTIG'], [{ korrektur: 'nein' }, 'KORREKTUR_UNGUELTIG'],
    [{ datei_sha256: 'AB'.repeat(32) }, 'PRUEFSUMME_UNGUELTIG'], [{ dateiname: 'datei.csv' }, 'DATEINAME_UNGUELTIG'], [{ dateiname: `kontolux-zm-2026-Q4-${SHA.slice(0, 8)}.xml` }, 'DATEINAME_UNGUELTIG'],
    [{ dateiname: `kontolux-zm-2026-Q3-${SHA.slice(0, 8)}.csv` }, 'DATEINAME_UNGUELTIG'], [{ groesse: 0 }, 'GROESSE_UNGUELTIG'], [{ groesse: 6e6 }, 'GROESSE_UNGUELTIG'],
    [{ modul_version: '' }, 'VERSION_UNGUELTIG'], [{ format_stand: '<x>' }, 'VERSION_UNGUELTIG'], [{ stnr_pseudonym: '9198081508152' }, 'PSEUDONYM_UNGUELTIG'],
    [{ werte: [] }, 'WERTE_UNGUELTIG'], [{ werte: { a: 1.5 } }, 'WERTE_UNGUELTIG'], [{ werte: { a: '<script>' } }, 'WERTE_UNGUELTIG'], [{ werte: { 'a b': 1 } }, 'WERTE_UNGUELTIG'],
    [{ werte: { a: { b: { c: { d: { e: { f: 1 } } } } } } }, 'WERTE_UNGUELTIG'], [{ werte: { l: Array(600).fill('y'.repeat(35)) } }, 'WERTE_ZU_GROSS'],
    [{ steuernummer: '9198081508152' }, 'SCHLUESSEL_UNBEKANNT'], [{ name: 'Erika' }, 'SCHLUESSEL_UNBEKANNT'], [{ ust_id: 'DE123456789' }, 'SCHLUESSEL_UNBEKANNT'],
  ];
  for (const [aenderung, code] of faelle) {
    const r = await rufe(fs, eintrag(aenderung));
    assert.equal(r.status, 400, JSON.stringify(aenderung)); assert.equal(r.json.fehler[0].code, code, JSON.stringify(aenderung));
  }
  assert.equal(fs.log.commits, 0);
  const berichtigt = await rufe(fs, eintrag({ korrektur: true, dateiname: `kontolux-zm-2026-Q4-${SHA.slice(0, 8)}-berichtigt.csv` }));
  assert.equal(berichtigt.status, 200);
});
test('Datenschutz: jede Steuernummer in werte, Schlüsseln oder Textfeldern wird mit STNR_VERBOTEN abgelehnt; USt-IdNr. der Kunden und Cent-Zahlen nicht', async () => {
  const fs = fakeFirestore(); an(fs);
  for (const s of ['9198081508152', '198/815/08152', '198 815 08152', '66815/08156', '400/8150/8159', '815/08152', '99/815/0815/2', '053 815 08158', '919881508152']) {
    assert.equal((await rufe(fs, eintrag({ werte: { notiz: `a ${s}` } }))).json.fehler[0].code, 'STNR_VERBOTEN', s);
    assert.equal((await rufe(fs, eintrag({ werte: { l: [{ x: s }] } }))).json.fehler[0].code, 'STNR_VERBOTEN', s);
    const amStueck = s.replace(/[ /]/g, '');
    if (amStueck.length >= 10) { // 8 Ziffern ohne Trenner (Bayern ohne FFF) sind als Nummer nicht erkennbar
      assert.equal(werteFehler({ [amStueck]: 1 }), 'STNR_VERBOTEN', 'als Schlüssel');
      assert.equal((await rufe(fs, eintrag({ modul_version: amStueck }))).json.fehler[0].code, 'STNR_VERBOTEN', 'im Versionsfeld');
    }
  }
  assert.equal(fs.log.commits, 0);
  assert.equal(werteFehler({ zeilen: [{ ustid: 'FR12345678901', summe: 1234567890123 }], kz83_cent: -99999999999 }), null);
  assert.ok(!STNR_MUSTER.test('2026-12-06') && !STNR_MUSTER.test('elster-zm-1') && !STNR_MUSTER.test('2026.12.11-30'));
});
test('Abgegeben: einmalig mit Datum (nicht in der Zukunft, nicht vor der Erzeugung); gleiches Datum idempotent, anderes 409; fremdes Konto 404', async () => {
  const fs = fakeFirestore(); an(fs);
  await rufe(fs, eintrag());
  const ab = (extra) => ({ aktion: AKTION_ABGEGEBEN, anfrage_id: 'elster-abgabe-01', id: ID, abgegeben_am: '2026-12-06', ...extra });
  assert.equal((await rufe(fs, ab({ abgegeben_am: '2026-12-07' }))).json.fehler[0].code, 'ABGABEDATUM_UNGUELTIG');
  assert.equal((await rufe(fs, ab({ abgegeben_am: '2026-12-05' }))).json.fehler[0].code, 'ABGABEDATUM_UNGUELTIG');
  assert.equal((await rufe(fs, ab({ abgegeben_am: '06.12.2026' }))).json.fehler[0].code, 'ABGABEDATUM_UNGUELTIG');
  assert.equal((await rufe(fs, ab({ id: '../x' }))).json.fehler[0].code, 'ID_UNGUELTIG');
  assert.equal((await rufe(fs, ab({ werte: {} }))).json.fehler[0].code, 'SCHLUESSEL_UNBEKANNT');
  assert.equal((await rufe(fs, ab({}), ANDERE)).status, 404);
  const r = await rufe(fs, ab({}));
  assert.deepEqual(r.json, { ok: true, id: ID });
  const d = fs.lies(dateiPfad(UID, ID));
  assert.equal(d.abgegeben_am, '2026-12-06'); assert.equal(d.abgegeben_eingetragen_am, JETZT); assert.equal(d.datei_sha256, SHA, 'Rest unverändert');
  assert.deepEqual((await rufe(fs, ab({}))).json, { ok: true, id: ID, idempotent: true });
  fs.setze('x', {});
  assert.equal((await rufe(fs, ab({ abgegeben_am: '2026-12-06' }))).status, 200);
  const r2 = await rufe(fs, ab({ abgegeben_am: '2026-12-06' }), UID, { heute: () => '2026-12-08' });
  assert.equal(r2.status, 200);
  assert.equal((await rufe(fs, ab({ abgegeben_am: '2026-12-08' }), UID, { heute: () => '2026-12-08' })).json.fehler[0].code, 'SCHON_ABGEGEBEN');
});
test('Liste: nur eigenes Konto, Filter, neueste zuerst, ohne anfrage_id; auch bei Schalter aus lesbar; schreibt nichts', async () => {
  const fs = fakeFirestore(); an(fs);
  await rufe(fs, eintrag());
  const sha2 = 'cd'.repeat(32);
  await rufe(fs, eintrag({ anfrage_id: 'elster-0000003', datei_sha256: sha2, dateiname: `kontolux-zm-2026-Q4-${sha2.slice(0, 8)}.csv` }), UID, { jetzt: () => '2026-12-06T10:00:00.000Z' });
  await rufe(fs, eintrag({ anfrage_id: 'elster-0000004' }), ANDERE);
  fs.setze('config/features', { kern_max: 'an', features: {} });
  const c = fs.log.commits;
  const r = await rufe(fs, { aktion: AKTION_LISTE, anfrage_id: 'elster-liste-01' });
  assert.equal(r.status, 200);
  assert.equal(r.json.dateien.length, 2);
  assert.equal(r.json.dateien[0].datei_sha256, sha2, 'neueste zuerst');
  assert.ok(r.json.dateien.every((d) => !('anfrage_id' in d)));
  assert.equal((await rufe(fs, { aktion: AKTION_LISTE, anfrage_id: 'elster-liste-02', art: 'oss' })).json.dateien.length, 0);
  assert.equal((await rufe(fs, { aktion: AKTION_LISTE, anfrage_id: 'elster-liste-03', zeitraum: '2026-Q4' })).json.dateien.length, 2);
  assert.equal((await rufe(fs, { aktion: AKTION_LISTE, anfrage_id: 'elster-liste-04', art: 'x' })).status, 400);
  assert.equal(fs.log.commits, c);
});
test('Grundprüfung: ohne Anmeldung 401, ohne anfrage_id 400, unbekannte Aktion 400, zu großer Körper 400', async () => {
  const fs = fakeFirestore(); an(fs);
  assert.equal((await regelElsterDateien({ ...eintrag() }, {}, {}, deps(fs))).status, 401);
  assert.equal((await rufe(fs, eintrag({ anfrage_id: undefined }))).status, 400);
  assert.equal((await rufe(fs, { aktion: 'elster_alles', anfrage_id: 'elster-0000009' })).json.fehler[0].code, 'AKTION_UNBEKANNT');
  assert.equal((await rufe(fs, eintrag({ werte: { x: 'a'.repeat(31000) } }))).json.fehler[0].code, 'BODY_ZU_GROSS');
});
test('Archiv, Kontolöschung, Export und Aufbewahrung kennen elster_dateien', () => {
  assert.ok(REGEL_SAMMLUNGEN.includes('elster_dateien'));
  assert.ok(AUFBEWAHRUNG_SAMMLUNGEN.includes('elster_dateien'));
  assert.equal(eintragFehler(eintrag()), null);
});
