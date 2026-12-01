// B15 Reste (Opus-Lesung Neu-Buchen): M-A (Tag mit mehreren Teilen hängt nie), M-B (nach teilweisem Neu-Buchen zeigt das Protokoll "zurückgezogen" trotz lebender Belege), S-1 (zurückgezogene Bericht-Erstattung zählt nicht als Duplikat). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { doppelteErstattungMitRef } from '../regel/erstattung-korrektur.js';
import { schichtFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00Z', plattform_ref: 'stripe:pi_TEST_0001' };
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_nr'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const zieh = () => basis('zurueckziehen', { import_id: IMP, tag: TAG, grund: 'Falsche Datei gewählt' });
const welt0 = () => { const fs = welt({ steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG); return fs; };
const best = { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: 1190 }, einnahme_fehlt: true };
const best0 = { ...best, gebuehr_steuerart: { ...best.gebuehr_steuerart, gebuehr_summe_cent: 0 } };
const mk = (zl, teil, teile, o = {}) => anfrage('buchen', zl, { bestaetigungen: best, extra: { teil, teile }, ...o });
const proto = (fs) => fs.lies(P.protokoll(IMP));
const lebend = (fs) => fs.pfade(`users/${UID}/dokumente/beleg_pb_`).map((p) => p.split('/').pop());

test('M-A (Probe C): Teil 2 enthält nur Zeilen, die ein anderer Import schon gebucht hat: der Tag wird trotzdem fertig und ist zurückziehbar', async () => {
  const fs = welt0();
  const fremd = await post(fs, anfrage('buchen', [verkauf({ ref: 'txn_TEST_0012' })], { bestaetigungen: best, datei_sha256: 'b'.repeat(64) })); assert.equal(fremd.j.ergebnis, 'gebucht');
  assert.equal((await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2))).status, 200);
  const r2 = await post(fs, anfrage('buchen', [verkauf({ ref: 'txn_TEST_0012' })], { bestaetigungen: best0, extra: { teil: 2, teile: 2 } })); assert.equal(r2.j.ergebnis, 'nichts_zu_buchen');
  const p = proto(fs); assert.deepEqual(p.tage_gebucht, [TAG], 'Tag fertig'); assert.deepEqual(p.teile_gebucht[TAG], [1, 2]); assert.equal(p.status, 'gebucht');
  const z = await post(fs, zieh()); assert.equal(z.status, 200, JSON.stringify(z.j)); assert.equal(z.j.ergebnis, 'zurueckgezogen'); assert.equal(proto(fs).status, 'zurueckgezogen');
});
test('M-A: Teil 2 wiederholt nichts_zu_buchen schreibt nichts mehr (Protokoll unverändert)', async () => {
  const fs = welt0();
  await post(fs, anfrage('buchen', [verkauf({ ref: 'txn_TEST_0012' })], { bestaetigungen: best, datei_sha256: 'b'.repeat(64) })); await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2));
  const b2 = () => anfrage('buchen', [verkauf({ ref: 'txn_TEST_0012' })], { bestaetigungen: best0, extra: { teil: 2, teile: 2 } });
  await post(fs, b2()); const vorher = JSON.stringify(proto(fs)); const r = await post(fs, b2()); assert.equal(r.j.ergebnis, 'nichts_zu_buchen'); assert.equal(JSON.stringify(proto(fs)), vorher);
});
test('M-A (Probe A): Erstimport, nur Teil 1 von 2 gebucht: Rückzug geht (Belege nicht für immer gefangen)', async () => {
  const fs = welt0();
  assert.equal((await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2))).status, 200); assert.deepEqual(proto(fs).tage_gebucht, []); assert.ok(lebend(fs).length > 0);
  const z = await post(fs, zieh()); assert.equal(z.status, 200, JSON.stringify(z.j)); assert.equal(z.j.ergebnis, 'zurueckgezogen'); assert.ok(z.j.storno_belege.length > 0);
});
test('M-B (Probe B): gebucht, zurückgezogen, dann nur Teil 1 von 2 neu gebucht: Tag gilt nicht mehr als zurückgezogen, Rückzug zieht die neuen Belege wirklich zurück', async () => {
  const fs = welt0();
  await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2)); await post(fs, mk([verkauf({ ref: 'txn_TEST_0012' })], 2, 2));
  assert.equal((await post(fs, zieh())).j.ergebnis, 'zurueckgezogen'); assert.deepEqual(proto(fs).tage_zurueckgezogen, [TAG]); assert.deepEqual(proto(fs).tage_gebucht, [], 'Rückzug nimmt den Tag aus tage_gebucht');
  const r = await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2)); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.ok(r.j.belege.length > 0);
  const p = proto(fs); assert.deepEqual(p.tage_zurueckgezogen, [], 'neue Pakete: Tag verlässt tage_zurueckgezogen'); assert.notEqual(p.status, 'zurueckgezogen');
  const z = await post(fs, zieh()); assert.equal(z.status, 200, JSON.stringify(z.j)); assert.equal(z.j.ergebnis, 'zurueckgezogen', 'kein falsches nichts_zu_tun'); assert.ok(z.j.storno_belege.length > 0);
  assert.equal((await post(fs, zieh())).j.ergebnis, 'nichts_zu_tun', 'danach wirklich nichts mehr');
});
test('M-B: Neu-Zyklus mit zwei Teilen: nach Teil 2 ist der Tag wieder gebucht und zurückziehbar', async () => {
  const fs = welt0();
  await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2)); await post(fs, mk([verkauf({ ref: 'txn_TEST_0012' })], 2, 2)); await post(fs, zieh());
  await post(fs, mk([verkauf({ ref: 'txn_TEST_0011' })], 1, 2)); const r = await post(fs, mk([verkauf({ ref: 'txn_TEST_0012' })], 2, 2)); assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(proto(fs).tage_gebucht, [TAG]); assert.equal(proto(fs).status, 'gebucht'); assert.equal((await post(fs, zieh())).j.ergebnis, 'zurueckgezogen');
});
test('S-1: Erstattung re_X per Bericht gebucht und zurückgezogen: die manuelle Zuordnung derselben Erstattung ist kein Duplikat mehr', async () => {
  const fs = welt({ steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const er = zeile({ ref: 'txn_TEST_0002', brutto: -2000, art: 'erstattung', art_roh: 'refund', objekt_ref: 're_TEST_0001', bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', zeit: '2026-10-14T15:40:02Z' });
  const b = anfrage('buchen', [verkauf(), er], { bestaetigungen: { gebuehr_steuerart: best.gebuehr_steuerart, erstattung_tag: true } });
  const r = await post(fs, b); assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  assert.ok(lebend(fs).some((id) => fs.lies(`users/${UID}/dokumente/${id}`).bericht_art === 'korrektur'), 'Korrekturbeleg vorhanden');
  const ein = async () => doppelteErstattungMitRef(await schichtFuer(deps(fs, {})), UID, { ref: 'stripe:re_TEST_0001', quelle: 'stripe_webhook', art: 'erstattung', betragCent: 2000, tag: TAG }, 'webhook_x');
  assert.notEqual(await ein(), null, 'vor dem Rückzug ein Duplikat');
  assert.equal((await post(fs, zieh())).j.ergebnis, 'zurueckgezogen'); assert.equal(await ein(), null, 'nach dem Rückzug kein Duplikat');
  for (const pf of fs.pfade(`users/${UID}/dokumente/beleg_pbs_`)) fs.setze(pf, { ...fs.lies(pf), deleted: true }); assert.notEqual(await ein(), null, 'ein als gelöscht markierter Gegenbeleg hebt den Rückzug nicht auf: Original gilt wieder');
});

// ---- S-2: zwei Imports am selben Tag, einer wird zurückgezogen (Generationswechsel durch fremden Import) ----
const SHA_B = 'b'.repeat(64);
const rb = () => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z' });
const IMP_B = importIdOrakel({ datei_sha256: SHA_B });
test('S-2: zwei Imports am selben Tag; A wird zurückgezogen und neu gebucht: B bleibt unberührt und ist weiter zurückziehbar; der Nachtrag von B nach dem Generationswechsel geht', async () => {
  const fs = welt0();
  const a = await post(fs, mk([verkauf({ ref: 'txn_TEST_0011', bezug_ref: 'pi_TEST_0011' })], 1, 1)); assert.equal(a.j.ergebnis, 'gebucht', JSON.stringify(a.j));
  const zl = [verkauf(), rb()];
  const erw = (await post(welt0(), anfrage('vorschau', zl, { datei_sha256: SHA_B }))).j.gebuehr_erwartet.summe_cent;
  const bB = anfrage('buchen', zl, { datei_sha256: SHA_B, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: erw }, einnahme_fehlt: true, rueckbuchungen: [{ z: rb().z, bestritten: null }] } });
  const b = await post(fs, bB); assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.equal((await post(fs, zieh())).j.ergebnis, 'zurueckgezogen', 'A zurückgezogen');
  const a2 = await post(fs, mk([verkauf({ ref: 'txn_TEST_0011', bezug_ref: 'pi_TEST_0011' })], 1, 1)); assert.equal(a2.status, 200, 'A neu gebucht: ' + JSON.stringify(a2.j));
  const n = await post(fs, basis('nachtrag', { import_id: IMP_B, tag: TAG, z: rb().z, bestritten: false })); assert.equal(n.status, 200, JSON.stringify(n.j));
  const zb = await post(fs, { ...zieh(), import_id: IMP_B }); assert.equal(zb.status, 200, JSON.stringify(zb.j)); assert.equal(zb.j.ergebnis, 'zurueckgezogen');
  assert.equal(proto(fs).tage_zurueckgezogen.length, 0, 'A bleibt gebucht');
});
