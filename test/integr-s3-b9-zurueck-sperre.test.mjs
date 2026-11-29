// Stufe 3, B9 Abschluss: Die Aktion zurueckziehen ist für ALLE Steuerfälle gesperrt, bis der Kern-Zweig "Bericht-Storno" gebaut ist (Opus-Gegenlesung BI, H1: ein Gegenbeleg
// verändert die Gesamtauswertung nicht, auch nicht bei DE_UST_AUSGEWIESEN und UNBEKANNT). Dazu BI M2: Korrekturbelege aus nachtrag gehören zu den Belegen des Tages. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, P, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const rueckbuchung = (o = {}) => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z', ...o });
const best = (wert, summe, extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_sp'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const TUER = { deps: { berichtStornoVorhanden: true } };
const zieh = () => basis('zurueckziehen', { import_id: IMP, tag: '2026-10-14' });

async function gebucht(steuerart) {
  const fs = welt({ steuerart });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const unklar = steuerart === 'UNKLAR';
  const r = await post(fs, anfrage('buchen', [verkauf(unklar ? { gebuehr: -114 } : {})], { bestaetigungen: { ...best(steuerart, unklar ? 114 : 1190), ...(unklar ? { einnahme_fehlt: true } : {}) } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  return fs;
}

for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) {
  test(`zurueckziehen ist gesperrt (${art}): 409 NICHT_ZURUECKZIEHBAR, grund bericht_storno_fehlt, deutsche Meldung mit Hinweis auf den Bericht-Storno, nichts geschrieben, kein Commit`, async () => {
    const fs = await gebucht(art);
    const vorher = abbild(fs);
    fs.log.commits = 0;
    const r = await post(fs, zieh());
    assert.deepEqual([r.status, r.j.ok, r.j.fehler[0].code, r.j.grund], [409, false, 'NICHT_ZURUECKZIEHBAR', 'bericht_storno_fehlt']);
    assert.match(r.j.meldung, /Rückzug/);
    assert.match(r.j.meldung, /Bericht-Storno/);
    assert.match(r.j.meldung, /noch nicht/);
    assert.equal(abbild(fs), vorher, 'kein Dokument geändert, angelegt oder gelöscht');
    assert.equal(fs.log.commits, 0);
    assert.deepEqual(fs.lies(P.protokoll(IMP)).tage_zurueckgezogen || [], [], 'Protokoll ohne Rückzugsvermerk');
    assert.deepEqual([...fs.docs.keys()].filter((p) => p.includes('beleg_pbs_')), [], 'kein Storno-Gegenbeleg');
  });
}

test('zurueckziehen ist auch gesperrt, wenn der Import unbekannt ist, der Tag nicht gebucht oder festgeschrieben ist (die Sperre kommt zuerst, es wird nichts gelesen, was Anlass für anderes wäre)', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  const leer = abbild(fs);
  for (const b of [zieh(), basis('zurueckziehen', { import_id: 'f'.repeat(32), tag: '2026-10-14' })]) {
    const r = await post(fs, b);
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'bericht_storno_fehlt']);
  }
  assert.equal(abbild(fs), leer);
  const g = await gebucht('DE_UST_AUSGEWIESEN');
  g.setze(P.festschreibung('euer-2026-10'), { status: 'festgeschrieben' });
  const v = abbild(g);
  const f = await post(g, zieh());
  assert.deepEqual([f.status, f.j.fehler[0].code, f.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'bericht_storno_fehlt']);
  assert.equal(abbild(g), v);
});

test('die Sperre gilt nur für zurueckziehen und nur als echtes true der Test-Tür: andere Werte (Text, 1, Objekt) öffnen sie nicht; mit der Test-Tür läuft die innere Logik weiter', async () => {
  for (const wert of ['true', 1, {}, 'an']) {
    const fs = await gebucht('DE_UST_AUSGEWIESEN');
    const vorher = abbild(fs);
    const r = await post(fs, zieh(), { deps: { berichtStornoVorhanden: wert } });
    assert.deepEqual([r.status, r.j.grund], [409, 'bericht_storno_fehlt'], String(wert));
    assert.equal(abbild(fs), vorher);
  }
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  const r = await post(fs, zieh(), TUER);
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test('die Sperre ändert die anderen Wege nicht: buchen, nachtrag, auszahlung_bank, monat_vollstaendig und einstellungen laufen wie vorher', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const rb = rueckbuchung();
  const buchenBody = anfrage('buchen', [rb], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1500), auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 500, waehrung: 'EUR' }], zeitraum: { von: '2026-10-01', bis: '2026-10-31' }, tage_erwartet: ['2026-10-14'] });
  const r1 = await post(fs, buchenBody);
  assert.equal(r1.status, 200, JSON.stringify(r1.j));
  assert.equal(r1.j.ergebnis, 'teilweise');
  const sperre = await post(fs, zieh());
  assert.equal(sperre.status, 409);
  const nt = await post(fs, basis('nachtrag', { import_id: IMP, tag: '2026-10-14', z: rb.z, bestritten: false }));
  assert.deepEqual([nt.status, nt.j.ergebnis], [200, 'gebucht']);
  const bank = await post(fs, basis('auszahlung_bank', { auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 500, fingerabdruck: '7a3k9x2m4q' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true }));
  assert.equal(bank.status, 200, JSON.stringify(bank.j));
  const mv = await post(fs, basis('monat_vollstaendig', { monat: '2026-10', vollstaendig: true, import_ids: [IMP] }));
  assert.equal(mv.status, 200, JSON.stringify(mv.j));
  const ein = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_sp'), userId: UID, token: 'TESTTOKEN', erinnerung_hinweis_gesehen: true });
  assert.equal(ein.status, 200, JSON.stringify(ein.j));
});

// ── BI M2: Korrekturbelege aus nachtrag gehören zu den Belegen des Tages (innere Logik, Test-Tür) ───────────────────────────────────────────

test('zurueckziehen (Test-Tür): ein Korrekturbeleg aus nachtrag wird erkannt; der Tag wird nicht still "zurückgezogen", 409 kern_kann_nicht_spiegeln mit KORREKTUR, nichts geschrieben (vor der Korrektur: 200 und der Korrekturbeleg blieb aktiv)', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const rb = rueckbuchung();
  assert.equal((await post(fs, anfrage('buchen', [rb], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1500) }))).status, 200);
  const nt = await post(fs, basis('nachtrag', { import_id: IMP, tag: '2026-10-14', z: rb.z, bestritten: false }));
  assert.equal(nt.status, 200, JSON.stringify(nt.j));
  const korrId = nt.j.beleg_id;
  const vorher = abbild(fs);
  fs.log.commits = 0;
  const r = await post(fs, zieh(), TUER);
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'kern_kann_nicht_spiegeln'], JSON.stringify(r.j));
  assert.deepEqual(r.j.steuerfaelle, ['KORREKTUR']);
  assert.equal(abbild(fs), vorher);
  assert.equal(fs.log.commits, 0);
  assert.equal(fs.lies(P.beleg(korrId)).deleted, undefined);
  assert.equal(fs.lies(P.index('stripe')).zurueckgezogen_pakete.length, 0);
});

test('zurueckziehen (Test-Tür): Belege eines anderen Imports oder eines anderen Tages im Protokoll gehören nicht zum Tag (keine Fremdbelege im Rückzug)', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const rb = rueckbuchung();
  assert.equal((await post(fs, anfrage('buchen', [rb], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1500) }))).status, 200);
  // ein weiterer Beleg des Protokolls, aber mit anderem bezahlt_am (anderer Tag): darf den Tag nicht blockieren und nicht zurückgezogen werden
  const p = fs.lies(P.protokoll(IMP));
  const gebuehrId = p.beleg_ids[0];
  const fremdId = `beleg_pb_${'a'.repeat(32)}`;
  fs.setze(P.beleg(fremdId), { ...fs.lies(P.beleg(gebuehrId)), bezahlt_am: '2026-10-20', datum: '2026-10-20' });
  // und ein Beleg gleichen Tages, aber eines anderen Imports (bericht.import_id weicht ab)
  const andererImportId = `beleg_pb_${'b'.repeat(32)}`;
  const g = fs.lies(P.beleg(gebuehrId));
  fs.setze(P.beleg(andererImportId), { ...g, bericht: { ...g.bericht, import_id: 'c'.repeat(32) } });
  fs.setze(P.protokoll(IMP), { ...p, beleg_ids: [...p.beleg_ids, fremdId, andererImportId] });
  const r = await post(fs, zieh(), TUER);
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.storno_belege.length, 1, 'nur der Beleg des Tages 14.10.');
});

test('zurueckziehen (Test-Tür): ein im Protokoll genanntes, aber fehlendes Beleg-Dokument lässt sich keinem Tag zuordnen: 409 beleg_fehlt, nichts geschrieben', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  assert.equal((await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }))).status, 200);
  const p = fs.lies(P.protokoll(IMP));
  fs.setze(P.protokoll(IMP), { ...p, beleg_ids: [...p.beleg_ids, `beleg_pb_${'d'.repeat(32)}`] });
  const vorher = abbild(fs);
  const r = await post(fs, zieh(), TUER);
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'beleg_fehlt']);
  assert.equal(abbild(fs), vorher);
});
