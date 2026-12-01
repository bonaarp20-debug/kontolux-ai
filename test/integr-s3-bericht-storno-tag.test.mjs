// Stufe 3, Paket 3 (Bericht-Storno): Belegmenge des Rückzugs (BI M2: Korrekturbelege aus nachtrag gehören zu den Belegen des Tages; Fremdbelege nicht; fehlender Beleg: nichts geschrieben) und
// die übrigen Wege neben zurueckziehen. Die frühere Sperre (B9 Abschluss, bericht_storno_fehlt) und ihre Test-Tür gibt es nicht mehr; die Hauptprüfung steht in integr-s3-bericht-storno.test.mjs. Alles erfunden.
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

test('die anderen Wege neben zurueckziehen laufen wie vorher: buchen, nachtrag, auszahlung_bank, monat_vollstaendig und einstellungen', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const rb = rueckbuchung();
  const buchenBody = anfrage('buchen', [rb], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1500), auszahlungen: [{ auszahlung_ref: 'po_TEST_0001', datum: '2026-10-16', betrag_cent: 500, waehrung: 'EUR' }], zeitraum: { von: '2026-10-01', bis: '2026-10-31' }, tage_erwartet: ['2026-10-14'] });
  const r1 = await post(fs, buchenBody);
  assert.equal(r1.status, 200, JSON.stringify(r1.j));
  assert.equal(r1.j.ergebnis, 'teilweise');
  const nt = await post(fs, basis('nachtrag', { import_id: IMP, tag: '2026-10-14', z: rb.z, bestritten: false }));
  assert.deepEqual([nt.status, nt.j.ergebnis], [200, 'gebucht']);
  const bank = await post(fs, basis('auszahlung_bank', { auszahlung_ref: 'po_TEST_0001', bank: { datum: '2026-10-16', betrag_cent: 500, fingerabdruck: '7a3k9x2m4q' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true }));
  assert.equal(bank.status, 200, JSON.stringify(bank.j));
  const mv = await post(fs, basis('monat_vollstaendig', { monat: '2026-10', vollstaendig: true, import_ids: [IMP] }));
  assert.equal(mv.status, 200, JSON.stringify(mv.j));
  const ein = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_sp'), userId: UID, token: 'TESTTOKEN', erinnerung_hinweis_gesehen: true });
  assert.equal(ein.status, 200, JSON.stringify(ein.j));
});

// ── BI M2: Belegmenge des Tages ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('zurueckziehen: Belege eines anderen Imports oder eines anderen Tages im Protokoll gehören nicht zum Tag (keine Fremdbelege im Rückzug)', async () => {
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
  const r = await post(fs, zieh());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.storno_belege.length, 1, 'nur der Beleg des Tages 14.10.');
});

test('zurueckziehen: ein im Protokoll genanntes, aber fehlendes Beleg-Dokument lässt sich keinem Tag zuordnen: 409 beleg_fehlt, nichts geschrieben', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  assert.equal((await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }))).status, 200);
  const p = fs.lies(P.protokoll(IMP));
  fs.setze(P.protokoll(IMP), { ...p, beleg_ids: [...p.beleg_ids, `beleg_pb_${'d'.repeat(32)}`] });
  const vorher = abbild(fs);
  const r = await post(fs, zieh());
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'beleg_fehlt']);
  assert.equal(abbild(fs), vorher);
});
