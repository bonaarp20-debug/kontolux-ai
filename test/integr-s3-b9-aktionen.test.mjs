// Stufe 3, B9: Aktionen nachtrag, zurueckziehen, auszahlung_bank, monat_vollstaendig von POST /plattformbericht (regel/plattformbericht-aktionen.js). Alles erfunden.
// Wahrheit: docs/plattformbericht-vertrag.md Version 5, Abschnitte 7.4 bis 7.7, 8, 10; Gegenlesung BD-M1 (Storno-Belege), O9 (Storno als Gegenbeleg, Kern-Nachbau).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { belegSigPruefen } from '../regel/plattformbericht-signatur.js';
import { stornoBelegPruefen, berichtBelegPruefen } from '../regel/beleg-echtheit.js';
import { stornoBelegId, stornoRechnungsnr } from '../regel/plattformbericht-plan.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, DATEI, P, CONFIG_AN, PROFIL_REGEL, BEST_RC, JETZT, sha, belegIdOrakel, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
// Seit dem Abschluss von B9 ist zurueckziehen für alle Steuerfälle gesperrt (Bericht-Storno fehlt im Kern, siehe integr-s3-b9-zurueck-sperre.test.mjs). Die innere Logik wird hier nur mit der
// Test-Tür deps.berichtStornoVorhanden === true geprüft; sie bleibt für den späteren Kern-Zweig Bericht-Storno erhalten.
const TUER = { deps: { berichtStornoVorhanden: true } };
const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001', ...extra });
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const rueckbuchung = (o = {}) => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z', ...o });
const best = (wert, summe, extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const mitOriginal = (fs) => fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG());
const alle = (fs, p) => fs.pfade(`users/${UID}/${p}`);
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const sigPruefen = ({ id, daten }) => belegSigPruefen(ENV, UID, { id, daten });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_akt'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });

// Tag mit offener Rückbuchung (Gebührenteil gebucht)
async function mitOffenerRueckbuchung(fs) {
  mitOriginal(fs);
  const rb = rueckbuchung();
  const r = await post(fs, anfrage('buchen', [rb], { bestaetigungen: best('RC_13B_EU', 1500) }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return rb;
}
async function gebuehrTag(fs, steuerart = 'DE_UST_AUSGEWIESEN', extra = {}) {
  mitOriginal(fs);
  const z = verkauf();
  const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: best(steuerart, 1190), ...extra }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  return { z, r };
}

// ── nachtrag ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('nachtrag: bucht genau einen Korrekturbeleg zur offenen Rückbuchung (eigener Commit), Beleg-ID gleich der aus buchen, Index o wird g, Protokoll, Tagesbewegung, Audit, Zähler', async () => {
  const fs = welt(); const rb = await mitOffenerRueckbuchung(fs);
  assert.equal(fs.lies(P.protokoll(IMP)).status, 'teilweise');
  const belege0 = alle(fs, 'dokumente').filter((p) => p.includes('beleg_pb_')).length;
  fs.log.commits = 0;
  const r = await post(fs, basis('nachtrag', { import_id: IMP, tag: TAG, z: rb.z, bestritten: false }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const id = belegIdOrakel({ bericht_art: 'korrektur', steuerschluessel: 'korrektur/-/-/-', zs: [rb.z] });
  assert.deepEqual([r.j.ergebnis, r.j.beleg_id, r.j.z, r.j.protokoll.status], ['gebucht', id, rb.z, 'gebucht']);
  assert.equal(fs.log.commits, 1, 'ein eigener Commit');
  assert.equal(alle(fs, 'dokumente').filter((p) => p.includes('beleg_pb_')).length, belege0 + 1, 'genau ein Beleg mehr');
  const d = fs.lies(P.beleg(id));
  assert.deepEqual([d.typ, d.erstattung, d.korrektur_art, d.ursprung_id, d.plattform_ref, d.quelle, d.gesperrt, d.gesperrt_durch], ['rechnung_eingehend', true, 'rueckbuchung', 'beleg_webhook_TEST_0001', 'stripe:dp_TEST_0001', 'plattformbericht_stripe', true, ['plattformbericht']]);
  assert.deepEqual(d.rueckbuchung, { bestritten: false });
  assert.ok(d.steuer.kennzeichen.includes('rueckbuchung'));
  assert.equal(d.steuer.rueckzahlung.betrag_cent, 11900);
  assert.equal(d.bericht.z, rb.z);
  assert.equal(await belegSigPruefen(ENV, UID, { id, daten: d }), true);
  assert.equal((await berichtBelegPruefen({ id, daten: d, protokollBelegIds: fs.lies(P.protokoll(IMP)).beleg_ids, sigPruefen })).echt, true);
  assert.equal(fs.lies(P.tb(id)).richtung, 'ausgabe');
  assert.equal(fs.lies(P.index('stripe')).zeilen[rb.z.slice(0, 16)], '0:g');
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual(p.nachtraege.map((n) => [n.z, n.bestritten]), [[rb.z, false]]);
  assert.deepEqual(p.offene_rueckbuchungen, []);
  assert.ok(p.beleg_ids.includes(id));
  assert.equal(fs.lies(P.zaehler('2026-11')).anzahl, 2, 'Gebührenbeleg und Korrekturbeleg');
  const e = fs.lies(`users/${UID}/audit_v2/e0000000002`);
  assert.equal(e.aktion, 'bericht_nachtrag');
  assert.equal(JSON.stringify(e).includes('11900'), false);
  // dieselbe ID wie bei einer Buchung mit bestritten: false
  const fs2 = welt(); mitOriginal(fs2);
  const r2 = await post(fs2, anfrage('buchen', [rb], { bestaetigungen: best('RC_13B_EU', 1500, { rueckbuchungen: [{ z: rb.z, bestritten: false }] }) }));
  assert.equal(r2.j.belege.find((x) => x.bericht_art === 'korrektur').beleg_id, id, 'Nachtrag erzeugt dieselbe ID');
});

test('nachtrag: zweiter Aufruf nichts_zu_buchen; unbekannter Import 404; z nicht offen FORM; Festschreibung 409 ohne Schreiben; Original fehlt: nichts geschrieben', async () => {
  const fs = welt(); const rb = await mitOffenerRueckbuchung(fs);
  const n = (o = {}) => basis('nachtrag', { import_id: IMP, tag: TAG, z: rb.z, bestritten: true, ...o });
  assert.deepEqual([(await post(fs, n({ import_id: 'f'.repeat(32) }))).status, (await post(fs, n({ import_id: 'f'.repeat(32) }))).j.fehler[0].code], [404, 'IMPORT_UNBEKANNT']);
  const falsch = await post(fs, n({ z: 'a'.repeat(32) }));
  assert.deepEqual([falsch.status, falsch.j.fehler[0].code, falsch.j.feld], [400, 'FORM', 'z']);
  // festgeschrieben
  fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
  const vorher = abbild(fs);
  const fest = await post(fs, n());
  assert.deepEqual([fest.status, fest.j.fehler[0].code, fest.j.zeitraum], [409, 'FESTGESCHRIEBEN', 'ust-2026-Q4']);
  assert.equal(abbild(fs), vorher);
  fs.docs.delete(P.festschreibung('ust-2026-Q4'));
  // Original gelöscht: kein Korrekturbeleg, nichts geschrieben
  const orig = fs.docs.get(P.beleg('beleg_webhook_TEST_0001')); fs.docs.delete(P.beleg('beleg_webhook_TEST_0001'));
  const vorher2 = abbild(fs);
  const ohne = await post(fs, n());
  assert.deepEqual([ohne.status, ohne.j.fehler[0].code, ohne.j.feld, ohne.j.grund], [400, 'FORM', 'z', 'KORREKTUR_NICHT_GEFUNDEN']);
  assert.equal(abbild(fs), vorher2);
  fs.docs.set(P.beleg('beleg_webhook_TEST_0001'), orig);
  assert.equal((await post(fs, n())).j.ergebnis, 'gebucht');
  const zweit = await post(fs, n());
  assert.deepEqual([zweit.status, zweit.j.ergebnis], [200, 'nichts_zu_buchen']);
  assert.equal(alle(fs, 'dokumente').filter((p) => p.includes('beleg_pb_')).length, 2, 'kein zweiter Korrekturbeleg');
});

// ── zurueckziehen ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('zurueckziehen (nur mit Test-Tür; im Betrieb gesperrt) (DE_UST_AUSGEWIESEN): Storno-Gegenbeleg beleg_pbs_ mit Datum und Nummer des Originaltags, Tagesbewegung gegengebucht, Index bereinigt, Pakete unverändert, Kern hebt die Vorsteuer auf', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  const { z } = await gebuehrTag(fs);
  const orig = alle(fs, 'dokumente').find((p) => p.includes('beleg_pb_')).split('/').pop();
  const origDok = fs.lies(P.beleg(orig));
  const paketId = `pp_stripe_20261014_${IMP.slice(0, 12)}_1_1`;
  const paketVorher = JSON.stringify(fs.lies(P.paket(paketId)));
  const settingsVorher = fs.lies(P.settings)[`ausgabe_${TAG}`];
  assert.equal(settingsVorher, 11.9);
  fs.log.commits = 0;
  const r = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG }), TUER);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.log.commits, 1, 'ein Commit je Tag');
  const sid = await stornoBelegId({ uid: UID, beleg_id: orig });
  assert.deepEqual([r.j.ergebnis, r.j.storno_belege, r.j.protokoll], ['zurueckgezogen', [sid], { status: 'zurueckgezogen', tage_zurueckgezogen: 1 }]);
  assert.match(sid, /^beleg_pbs_[0-9a-f]{32}$/);
  const s = fs.lies(P.beleg(sid));
  assert.deepEqual([s.storno_von, s.gesperrt, s.gesperrt_durch, s.schema_version, s.quelle], [orig, true, ['plattformbericht'], 2, 'plattformbericht_stripe']);
  assert.equal(s.rechnungsnr, stornoRechnungsnr({ storno_beleg_id: sid, datum: TAG }), 'PBS-<Tag des Originalbelegs>-<ID>');
  assert.equal(s.rechnungsnr, `PBS-20261014-${sid.slice(10, 22)}`);
  assert.equal(s.datum, TAG, 'Datum des Gegenbelegs = Tag des Originalbelegs');
  assert.equal(typeof s.storno_am, 'string');
  assert.equal(s.steuer.beleg_art, 'storno');
  assert.equal(s.steuer.summe.brutto_cent, -1190);
  assert.equal(s.steuer.bezug.storniert_beleg_id, orig);
  assert.equal(s.steuer.wirkdatum, TAG);
  assert.equal(await belegSigPruefen(ENV, UID, { id: sid, daten: s }), true);
  assert.deepEqual(await stornoBelegPruefen({ id: sid, daten: s, uid: UID, protokollBelegIds: fs.lies(P.protokoll(IMP)).beleg_ids, sigPruefen }), { echt: true, grund: null });
  // Kern-Nachbau (O9): Original und Storno heben sich in der Umsatzsteuer auf
  const opt = kernOptionenFuer(CONFIG_AN);
  const w = [...Steuerkern.belegWirkungen({ schema_version: 2, id: orig, ...origDok }, PROFIL_REGEL, opt), ...Steuerkern.belegWirkungen({ schema_version: 2, id: sid, ...s }, PROFIL_REGEL, opt)].filter((x) => x.welt === 'ust' && x.kz === 66);
  assert.equal(w.length, 2);
  assert.equal(w.reduce((a, x) => a + x.netto_cent, 0) + w.reduce((a, x) => a + x.ust_cent, 0), 0, 'Vorsteuer heben sich auf');
  // Tagesbewegung gegengebucht
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], 0);
  assert.equal(fs.lies(P.tb(sid)).betrag, -11.9);
  assert.equal(fs.lies(P.tb(orig)).betrag, 11.9, 'das Original bleibt');
  // Index und Pakete
  const idx = fs.lies(P.index('stripe'));
  assert.deepEqual(idx.zeilen, {});
  assert.deepEqual(idx.zurueckgezogen_pakete, [paketId]);
  assert.equal(idx.pakete.length, 1);
  assert.equal(JSON.stringify(fs.lies(P.paket(paketId))), paketVorher, 'Pakete bleiben unverändert');
  const p = fs.lies(P.protokoll(IMP));
  assert.deepEqual([p.status, p.tage_zurueckgezogen], ['zurueckgezogen', [TAG]]);
  assert.equal(fs.lies(`users/${UID}/audit_v2/e0000000002`).aktion, 'bericht_zurueckziehen');
  void z;
  // zweiter Aufruf: nichts zu tun
  const vorher = abbild(fs);
  const r2 = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG }), TUER);
  assert.deepEqual([r2.status, r2.j.ergebnis], [200, 'nichts_zu_tun']);
  assert.equal(abbild(fs), vorher);
  // erneuter Import derselben Zeilen: die Belege existieren schon (deterministische IDs): BELEG_VORHANDEN, nichts geschrieben
  const r3 = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }));
  assert.deepEqual([r3.status, r3.j.fehler[0].code, r3.j.beleg_id], [409, 'BELEG_VORHANDEN', orig]);
  assert.equal(abbild(fs), vorher);
});

test('zurueckziehen: Belege, die der Kern nicht spiegeln kann (RC_13B_EU, STEUERFREI_LAUT_ANBIETER, Korrekturbelege), werden nicht still "zurückgezogen": 409 NICHT_ZURUECKZIEHBAR, nichts geschrieben', async () => {
  for (const art of ['RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER']) {
    const fs = welt({ steuerart: art });
    await gebuehrTag(fs, art);
    const vorher = abbild(fs);
    const r = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG }), TUER);
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'kern_kann_nicht_spiegeln'], art);
    assert.equal(abbild(fs), vorher, art);
  }
});

test('zurueckziehen: Einnahme-Sammelbeleg und UNKLAR-Gebühr (Steuerfall UNBEKANNT, ohne Summenwirkung) werden gegengebucht, Einnahmen sinken wieder', async () => {
  const fs = welt({ steuerart: 'UNKLAR' });
  const z = verkauf({ gebuehr: -114 });
  const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: { ...best('UNKLAR', 114), einnahme_fehlt: true } }));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 119);
  const z1 = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: TAG }), TUER);
  assert.equal(z1.status, 200, JSON.stringify(z1.j));
  assert.equal(z1.j.storno_belege.length, 2);
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 0);
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], 0);
  for (const sid of z1.j.storno_belege) assert.equal(fs.lies(P.beleg(sid)).steuer.steuerfall, 'UNBEKANNT');
});

test('zurueckziehen: nur nicht festgeschrieben (NICHT_ZURUECKZIEHBAR mit grund festgeschrieben), nur gebuchte Tage, unbekannter Import 404, gefälschter Beleg stoppt', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  const b = () => basis('zurueckziehen', { import_id: IMP, tag: TAG });
  assert.deepEqual([(await post(fs, b(), TUER)).status, (await post(fs, b(), TUER)).j.fehler[0].code], [404, 'IMPORT_UNBEKANNT']);
  await gebuehrTag(fs);
  const andererTag = await post(fs, basis('zurueckziehen', { import_id: IMP, tag: '2026-10-15' }), TUER);
  assert.deepEqual([andererTag.status, andererTag.j.fehler[0].code, andererTag.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'nicht_gebucht']);
  fs.setze(P.festschreibung('euer-2026-10'), { status: 'festgeschrieben' });
  const vorher = abbild(fs);
  const fest = await post(fs, b(), TUER);
  assert.deepEqual([fest.status, fest.j.fehler[0].code, fest.j.grund, fest.j.zeitraum], [409, 'NICHT_ZURUECKZIEHBAR', 'festgeschrieben', 'euer-2026-10']);
  assert.equal(abbild(fs), vorher);
  fs.docs.delete(P.festschreibung('euer-2026-10'));
  // Beleg verändert (bericht_sig ungültig): nicht zurückziehen
  const id = alle(fs, 'dokumente').find((p) => p.includes('beleg_pb_')).split('/').pop();
  const alt = fs.lies(P.beleg(id)); fs.setze(P.beleg(id), { ...alt, bericht: { ...alt.bericht, zeilen_anzahl: 99 } });
  const v2 = abbild(fs);
  const unecht = await post(fs, b(), TUER);
  assert.deepEqual([unecht.status, unecht.j.fehler[0].code, unecht.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'beleg_unecht']);
  assert.equal(abbild(fs), v2);
});

// ── auszahlung_bank ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('auszahlung_bank: Sperrdokument je Bankzeile, Zuordnung mit Bestätigung, Status bank_zugeordnet bzw. differenz, Wiederholung idempotent, zweite Zuordnung BANK_BEREITS_ZUGEORDNET', async () => {
  const fs = welt(); mitOriginal(fs);
  const z = verkauf({ gebuehr: -114 });
  await post(fs, anfrage('buchen', [z], { bestaetigungen: best('RC_13B_EU', 114), auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 11786, waehrung: 'EUR' }] }));
  const b = (o = {}) => basis('auszahlung_bank', { auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 11786, fingerabdruck: '7a3k9x2m4q' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true, ...o });
  fs.log.commits = 0;
  const r = await post(fs, b());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.status, r.j.differenz_cent, r.j.auszahlung_ref], ['bank_zugeordnet', 0, 'po_TEST_0001']);
  assert.equal(fs.log.commits, 1);
  const lock = fs.lies(P.bank('stripe', '7a3k9x2m4q'));
  assert.equal(lock.auszahlung_ref, 'po_TEST_0001');
  assert.equal(typeof lock.zugeordnet_am, 'string');
  const a = fs.lies(P.auszahlung('stripe', 'po_TEST_0001'));
  assert.deepEqual([a.status, a.bank.betrag_cent, a.bank.fingerabdruck, a.zugeordnet_durch, typeof a.zugeordnet_am], ['bank_zugeordnet', 11786, '7a3k9x2m4q', 'nutzer', 'string']);
  assert.equal(fs.lies(`users/${UID}/audit_v2/e0000000002`).aktion, 'bericht_auszahlung_bank');
  // Wiederholung derselben Zuordnung: idempotent, kein Commit
  fs.log.commits = 0;
  const w = await post(fs, b());
  assert.deepEqual([w.status, w.j.status], [200, 'bank_zugeordnet']);
  assert.equal(fs.log.commits, 0);
  // andere Auszahlung mit derselben Bankzeile; dieselbe Auszahlung mit anderer Bankzeile
  fs.setze(P.auszahlung('stripe', 'po_TEST_0002'), { plattform: 'stripe', konto_ref: 'standard', ref: 'po_TEST_0002', betrag_cent: 500, summe_netto_bericht_cent: 500, differenz_cent: 0, status: 'bank_offen', import_ids: [IMP] });
  const zwei = await post(fs, b({ auszahlung_ref: 'po_TEST_0002' }));
  assert.deepEqual([zwei.status, zwei.j.fehler[0].code, zwei.j.seite], [409, 'BANK_BEREITS_ZUGEORDNET', 'bankzeile']);
  const drei = await post(fs, b({ bank: { datum: '2026-10-16', betrag_cent: 11786, fingerabdruck: 'zzzz1111' } }));
  assert.deepEqual([drei.status, drei.j.fehler[0].code, drei.j.seite], [409, 'BANK_BEREITS_ZUGEORDNET', 'auszahlung']);
  assert.equal(fs.lies(P.bank('stripe', 'zzzz1111')), null, 'kein Sperrdokument bei Ablehnung');
  // Differenz: der Betrag der Bankzeile weicht ab, gebucht wird nichts
  const dz = await post(fs, b({ auszahlung_ref: 'po_TEST_0002', bank: { datum: '2026-10-16', betrag_cent: 480, fingerabdruck: 'abcd2222' } }));
  assert.deepEqual([dz.status, dz.j.status, dz.j.differenz_cent], [200, 'differenz', -20]);
  assert.equal(fs.lies(P.auszahlung('stripe', 'po_TEST_0002')).status, 'differenz');
  const unbekannt = await post(fs, b({ auszahlung_ref: 'po_TEST_9999', bank: { datum: '2026-10-16', betrag_cent: 1, fingerabdruck: 'abcd3333' } }));
  assert.deepEqual([unbekannt.status, unbekannt.j.fehler[0].code], [404, 'AUSZAHLUNG_UNBEKANNT']);
  assert.equal(alle(fs, 'dokumente').filter((p) => p.includes('beleg_pb_')).length, 1, 'die Zuordnung bucht nichts');
});

// ── monat_vollstaendig ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('monat_vollstaendig: Markierung im Statusdokument, nur wenn die Berichte den Monat abdecken, nicht bei offener WIEDERGUTSCHRIFT (außer bestätigt), Aufheben mit false', async () => {
  const fs = welt(); mitOriginal(fs);
  const z = verkauf({ gebuehr: -114 });
  await post(fs, anfrage('buchen', [z], { bestaetigungen: best('RC_13B_EU', 114), zeitraum: { von: '2026-10-01', bis: '2026-10-31' }, tage_erwartet: [TAG] }));
  const m = (o = {}) => basis('monat_vollstaendig', { monat: '2026-10', vollstaendig: true, import_ids: [IMP], ...o });
  const r = await post(fs, m());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.monat, r.j.vollstaendig, r.j.markiert_am], [true, '2026-10', true, JETZT]);
  const st = fs.lies(P.status('stripe'));
  assert.deepEqual(st.monate['2026-10'], { vollstaendig: true, markiert_am: JETZT, import_ids: [IMP] });
  assert.equal(st.original_archiv, 'kontolux', 'übrige Felder bleiben');
  assert.equal(fs.lies(`users/${UID}/audit_v2/e0000000002`).aktion, 'bericht_monat');
  // unbekannter Import, Zeitraum nicht abgedeckt
  assert.deepEqual([(await post(fs, m({ import_ids: ['f'.repeat(32)] }))).status, (await post(fs, m({ import_ids: ['f'.repeat(32)] }))).j.fehler[0].code], [404, 'IMPORT_UNBEKANNT']);
  const nov = await post(fs, m({ monat: '2026-11' }));
  assert.deepEqual([nov.status, nov.j.fehler[0].code, nov.j.punkte], [409, 'OFFENE_PUNKTE', ['ZEITRAUM_NICHT_ABGEDECKT']]);
  // offene Wiedergutschrift im Monat
  const wg = zeile({ ref: 'txn_TEST_0777', brutto: 3000, art: 'rueckbuchung_zurueck', art_roh: 'dispute_reversal', zeit: '2026-10-20T10:00:00Z', tag: '2026-10-20', bezug_ref: 'pi_TEST_0001' });
  const rw = await post(fs, anfrage('buchen', [wg], { tag: '2026-10-20', tage_erwartet: [TAG, '2026-10-20'], zeitraum: { von: '2026-10-01', bis: '2026-10-31' }, bestaetigungen: best('RC_13B_EU', 0) }));
  assert.equal(rw.status, 200, JSON.stringify(rw.j));
  const offen = await post(fs, m());
  assert.deepEqual([offen.status, offen.j.fehler[0].code, offen.j.punkte], [409, 'OFFENE_PUNKTE', ['WIEDERGUTSCHRIFT']]);
  const bestaetigt = await post(fs, m({ offene_punkte_bestaetigt: true }));
  assert.equal(bestaetigt.status, 200, JSON.stringify(bestaetigt.j));
  assert.equal(fs.lies(`users/${UID}/audit_v2/e0000000004`).details.offene_punkte_bestaetigt, true, 'die ausdrückliche Bestätigung steht im Audit');
  // Markierung aufheben
  const auf = await post(fs, m({ vollstaendig: false }));
  assert.equal(auf.status, 200, JSON.stringify(auf.j));
  assert.equal(fs.lies(P.status('stripe')).monate['2026-10'].vollstaendig, false);
  assert.equal(alle(fs, 'plattformimporte').length, 1);
});
