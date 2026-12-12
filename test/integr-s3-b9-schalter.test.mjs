// Stufe 3, B9 (S13 Worker-Teil, S18): Schalter bericht_import, bericht_import_paypal, bericht_erinnerung (regel/gemeinsam.js), Pilotkonten über features_konten,
// Archiv-, Lösch- und Exportlisten, Prüferzugriff auf plattformberichte, Router. Alles erfunden. Fehlender Name = aus; config/features bleibt unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { FEATURES_BERICHT, FEATURES_KASSE, AGB_MINDESTFASSUNG_BERICHT, configBereinigen, configFuerKonto, featureAktiv, FEATURES_KONTEN_NAMEN, FEATURES_PHASE2 } from '../regel/gemeinsam.js';
import { kontoHash } from '../regel/konten-hash.js';
import { REGEL_SAMMLUNGEN } from '../regel/archiv.js';
import { AUFBEWAHRUNG_SAMMLUNGEN, istAufbewahrungsPfad } from '../regel/loeschlaeufe.js';
import { prueferDateiPfadOk } from '../worker.js';
import { regelAdminFeatures } from '../regel/admin-features.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'testKonto0000000000000001';
const FREMD = 'fremdKonto000000000000001';
const quelle = (datei) => readFileSync(new URL(`../${datei}`, import.meta.url), 'utf8');

test('Schalter: vier Namen (Version 6: bericht_import_ungeprueft), fehlender Name = aus, AGB-Mindestfassung ist leer (fail-closed)', () => {
  assert.deepEqual([...FEATURES_BERICHT], ['bericht_import', 'bericht_import_paypal', 'bericht_erinnerung', 'bericht_import_ungeprueft']);
  assert.equal(AGB_MINDESTFASSUNG_BERICHT, '2026-11-25-1'); // Bericht-Import nur Testkonto (05.12.2026): heutige AGB-Fassung
  for (const n of FEATURES_BERICHT) {
    assert.equal(featureAktiv(null, n), false, `${n} ohne Konfiguration`);
    assert.equal(featureAktiv({ kern_max: 'an', features: {} }, n), false, `${n} fehlt`);
    assert.equal(featureAktiv({ kern_max: 'an', features: { [n]: 'aus' } }, n), false);
    assert.equal(featureAktiv({ kern_max: 'an', features: { [n]: 'an' } }, n), false, `${n} an ohne Kontenliste (BERICHT_NUR_TESTKONTEN)`);
    assert.equal(featureAktiv({ kern_max: 'an', features: { [n]: 'an' }, features_konten: { [n]: [UID] } }, n), true);
    assert.equal(featureAktiv(configBereinigen({ kern_max: 'an', features: { [n]: 'vielleicht' } }), n), false, 'kaputter Wert gilt als aus');
  }
});

test('Schalter: bericht_import und bericht_import_paypal hängen am Kern (kern_max aus), bericht_erinnerung nicht', () => {
  const k = (n) => ({ kern_max: 'aus', features: { [n]: 'an' }, features_konten: { [n]: [UID] } });
  assert.equal(featureAktiv(k('bericht_import'), 'bericht_import'), false);
  assert.equal(featureAktiv(k('bericht_import_paypal'), 'bericht_import_paypal'), false);
  assert.equal(featureAktiv(k('bericht_erinnerung'), 'bericht_erinnerung'), true);
  assert.equal(featureAktiv({ kern_max: 'schatten', features: { bericht_import: 'an' }, features_konten: { bericht_import: [UID] } }, 'bericht_import'), true);
});

test('Pilotkonten: features_konten wirkt für die drei Namen wie beim Kassenbuch (Hash oder Klar-UID, [] = niemand, kaputte Form = niemand)', () => {
  const roh = (konten) => ({ kern_max: 'an', features: { bericht_import: 'an', bericht_import_paypal: 'an', bericht_erinnerung: 'an', kasse: 'an' }, features_konten: konten });
  const f = (konten, uid, name) => featureAktiv(configFuerKonto(configBereinigen(roh(konten)), uid), name);
  assert.equal(f({ bericht_import: [kontoHash(UID)] }, UID, 'bericht_import'), true);
  assert.equal(f({ bericht_import: [kontoHash(UID)] }, FREMD, 'bericht_import'), false);
  assert.equal(f({ bericht_import: [UID] }, UID, 'bericht_import'), true, 'Klar-UID gilt weiter');
  assert.equal(f({ bericht_import: [kontoHash(UID)] }, FREMD, 'bericht_erinnerung'), false, 'Bericht-Schalter ohne eigene Liste: aus (BERICHT_NUR_TESTKONTEN)');
  assert.equal(f({ bericht_import_paypal: [kontoHash(UID)] }, FREMD, 'bericht_import_paypal'), false);
  assert.equal(f({ bericht_erinnerung: [] }, UID, 'bericht_erinnerung'), false);
  for (const kaputt of ['alle', 7, null, true, [UID]]) {
    for (const n of FEATURES_BERICHT) assert.equal(f(kaputt, UID, n), false, `${JSON.stringify(kaputt)} ${n}`); // keine lesbare Form: alle drei Funktionen mit leerer Liste
  }
  for (const kaputt of ['alle', { 0: UID }, 5, null]) assert.equal(f({ bericht_import: kaputt }, UID, 'bericht_import'), false, `Liste kaputt: ${JSON.stringify(kaputt)}`); // nur die genannte Funktion
  assert.equal(f({ kasse: [kontoHash(UID)] }, UID, 'bericht_import'), false, 'Kassenliste schaltet den Bericht-Import nicht frei (ohne eigene Liste aus)');
  assert.deepEqual([...FEATURES_KONTEN_NAMEN], [...FEATURES_KASSE, ...FEATURES_BERICHT, 'klaerungsdialog', 'klaerung_fremd', // Phase-1-Nachtrag H3: alle übrigen Schalter des Drehbuchs
    'integrationen_verwalten', 'fremdwaehrung_sperre', 'fremdwaehrung', 'ust_kurse', 'erstattung_korrektur', 'erstattung_altfall', 'mischsatz', 'mischsatz_b', 'satz_plattform', 'bericht_lesen', 'bericht_buchen', 'bericht_zeilen_entscheiden',
    ...FEATURES_PHASE2, 'ausland', 'integration_paypal', 'integration_copecart', 'integration_ablefy', 'elster_dateien', 'dauerfrist_hilfe', 'elster_zm_datei', 'elster_oss_datei', 'elster_kasse_datei', 'eu_leistung', 'drittland_leistung', 'vorsteuer_ausland', 'wertabgabe', 'ust_jahreserklaerung', 'euer_aveuer', 'gewst_meldehilfe', 'eu_ku_meldung', 'elster_ustva_datei', 'awin', 'affiliate_gutschrift', 'oberflaeche_neu']); // VEREINFACHUNG: oberflaeche_neu (FEATURES_OBERFLAECHE, nur Kontenliste der App); ELSTER UStVA-Datei: elster_ustva_datei (FEATURES_ELSTER, Kontenliste); EU-KU: eu_ku_meldung (FEATURES_ELSTER, nur Kontenliste); EUER-AV: euer_aveuer (FEATURES_ELSTER, nur Kontenliste); UST-JAHR: ust_jahreserklaerung (FEATURES_ELSTER, nur Kontenliste); AF2: affiliate_gutschrift (FEATURES_MARKT, nur Kontenliste); KERN-F2: drittland_leistung, vorsteuer_ausland, wertabgabe (FEATURES_ELSTER); KERN-B: eu_leistung (FEATURES_ELSTER); AWIN: awin; PHASE2-P0: Schalter der Phase 2; W-1: ausland (Kern-Option je Konto); Plattform-Pause 05.12.2026; ELSTER E2: elster_dateien; E3: elster_zm_datei, elster_oss_datei; E8: elster_kasse_datei
});

test('Kasse unverändert: dieselben Antworten wie vorher für Kassenlisten (kein Name der Kasse wandert)', () => {
  const r = configBereinigen({ kern_max: 'an', features: { kasse: 'an' }, features_konten: { kasse: [kontoHash(UID)], oss: [UID] } });
  assert.deepEqual(r.features_konten, { kasse: [kontoHash(UID)] });
  assert.equal(featureAktiv(configFuerKonto(r, FREMD), 'kasse'), false);
  assert.equal(featureAktiv(configFuerKonto(r, UID), 'kasse'), true);
  assert.equal(configBereinigen({ kern_max: 'an', features: { kasse: 'an' } }).features_konten, undefined, 'ohne Liste keine Einschränkung');
});

test('/admin/features nimmt Pilotlisten für die drei Bericht-Namen an und speichert Hashes', async () => {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: {} });
  const anfrage = (body) => new Request('https://x.example/admin/features', { method: 'POST', body: JSON.stringify(body) });
  const deps = { adminToken: async () => 't', fetchFn: fs.fetchFn, verifiziere: async () => ({ uid: 'ADMINUID000001', email: 'a@example.com', emailVerified: true }), istAdmin: () => true, adminLog: async () => {}, schicht: undefined };
  const r = await regelAdminFeatures(anfrage({ features: { bericht_import: 'an' }, features_konten: { bericht_import: [UID], bericht_erinnerung: [] }, grund: 'Pilot Test' }), 'Bearer x', {}, {}, deps);
  assert.equal(r.status, 200, await r.clone().text());
  const d = fs.lies('config/features');
  assert.deepEqual(d.features_konten.bericht_import, [kontoHash(UID)]);
  assert.deepEqual(d.features_konten.bericht_erinnerung, []);
  const r2 = await regelAdminFeatures(anfrage({ features_konten: { oss: [UID] }, grund: 'Pilot Test' }), 'Bearer x', {}, {}, deps);
  assert.equal(r2.status, 400, 'andere Namen bleiben abgelehnt');
});

test('Listen: sechs Sammlungen in Archiv, Löschlauf und Export; fünf davon unter Aufbewahrung; Status wird mit der Kontolöschung geräumt', () => {
  const alle = ['plattformbericht_status', 'plattformimporte', 'plattformpakete', 'plattformtage', 'plattformauszahlungen', 'plattformbank'];
  for (const s of alle) assert.ok(REGEL_SAMMLUNGEN.includes(s), `${s} in REGEL_SAMMLUNGEN (ARCHIV_SAMMLUNGEN, Kontolöschung, Export)`);
  for (const s of alle.filter((x) => x !== 'plattformbericht_status')) {
    assert.ok(AUFBEWAHRUNG_SAMMLUNGEN.includes(s), `${s} unter Aufbewahrung`);
    assert.equal(istAufbewahrungsPfad(`users/${UID}/${s}/x`), true, s);
  }
  assert.equal(AUFBEWAHRUNG_SAMMLUNGEN.includes('plattformbericht_status'), false, 'Einwilligung und Einstellungen sind keine Buchungsunterlage');
  const w = quelle('worker.js');
  assert.match(/const ARCHIV_LOESCHEN_COLLECTIONS = \[([^\]]*)\]/.exec(w)[1], /'plattformbericht_status'/, 'Einwilligung und Merker gehen mit der Kontolöschung (AY B-N10)');
  assert.ok(/EXPORT_SAMMLUNGEN_OHNE_CHATS = ARCHIV_SAMMLUNGEN/.test(w), 'der Datenexport folgt ARCHIV_SAMMLUNGEN');
});

test('Wächter: jede im Worker-Code unter users/{uid}/<Sammlung> beschriebene Sammlung des Berichtsimports steht in den Listen', () => {
  const wurzel = new URL('../', import.meta.url);
  const quellen = readdirSync(new URL('regel/', wurzel)).filter((f) => f.startsWith('plattformbericht') && f.endsWith('.js')).map((f) => readFileSync(new URL(`regel/${f}`, wurzel), 'utf8')).join('\n');
  const gefunden = new Set([...quellen.matchAll(/users\/\$\{[A-Za-z_.()]+\}\/([a-z_0-9]+)/g)].map((m) => m[1]));
  const ausnahmen = new Set(['webhook_secrets', 'webhook_processed', 'steuerprofil', 'festschreibung', 'audit_v2', 'dokumente', 'tagesdaten', 'tagesbuchungen', 'profil', 'agb_zustimmung', 'plattformberichte']);
  for (const n of gefunden) {
    if (ausnahmen.has(n)) continue;
    assert.ok(REGEL_SAMMLUNGEN.includes(n), `${n} fehlt in REGEL_SAMMLUNGEN`);
  }
  for (const n of ['plattformimporte', 'plattformpakete', 'plattformtage', 'plattformauszahlungen', 'plattformbank', 'plattformbericht_status']) assert.ok(gefunden.has(n), `der Endpunkt nutzt ${n}`);
});

test('Prüferzugriff: plattformberichte steht in PRUEFER_DATEI_ORDNER, andere Ordner bleiben draußen', () => {
  const uid = 'TESTUID0001AB';
  assert.equal(prueferDateiPfadOk(uid, `users/${uid}/plattformberichte/5c1e0a9d7b3f48268e0d4a1c9b7f3e52.zip`), true);
  assert.equal(prueferDateiPfadOk(uid, `users/${uid}/plattformberichte/..%2F..%2Fx.zip`), false, 'Pfadtricks bleiben abgelehnt');
  assert.equal(prueferDateiPfadOk(uid, `users/${uid}/plattformberichte`), false, 'kein Verzeichnis');
  assert.equal(prueferDateiPfadOk('FREMDEUID0002A', `users/${uid}/plattformberichte/a.zip`), false, 'fremdes Konto');
  assert.equal(prueferDateiPfadOk(uid, `users/${uid}/logo/a.png`), false);
  assert.equal(prueferDateiPfadOk(uid, `users/${uid}/plattformberichte2/a.zip`), false);
  assert.match(/const PRUEFER_DATEI_ORDNER = \[([^\]]*)\]/.exec(quelle('worker.js'))[1], /'plattformberichte'/);
});
