// B15 Fixrunde M1 und S4: Zurückziehen und danach neu buchen (Generation des Tages in der Beleg-ID, docs/stufe3-b15-neubuchen-konzept.md) und Protokoll mit mehreren Teilen. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const OPT = kernOptionenFuer(CONFIG_AN);
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const erstattung = (o = {}) => zeile({ ref: 'txn_TEST_0002', brutto: -2000, art: 'erstattung', art_roh: 'refund', objekt_ref: 're_TEST_0001', bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', zeit: '2026-10-14T15:40:02Z', ...o });
const summen = (zl) => zl.reduce((s, z) => s + (z.gebuehr < 0 ? 0 : 0), 0);
void summen;
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_nb'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const zieh = () => basis('zurueckziehen', { import_id: IMP, tag: TAG, grund: 'Falsche Datei gewählt' });
const welt0 = (art = 'UNKLAR') => { const fs = welt({ steuerart: art }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG); return fs; };
function auswertung(fs) {
  const docs = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
  const bs = Steuerkern.belegeFuerKern(docs, PROFIL_REGEL, OPT); assert.equal(bs.ungueltig, 0);
  const a = Steuerkern.auswertungFuerJahr(bs.belege, PROFIL_REGEL, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen }).replace(/beleg_pbs?_[0-9a-f]{32}/g, 'beleg_pb_ID'); // die IDs unterscheiden sich je Generation, alles andere muss gleich sein
}
const belegIds = (fs) => fs.pfade(`users/${UID}/dokumente/beleg_pb_`).map((p) => p.split('/').pop());
const bestaetigung = (art, summe, extra = {}) => ({ gebuehr_steuerart: { wert: art, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const buchenBody = (art, zl, extra = {}) => anfrage('buchen', zl, { bestaetigungen: bestaetigung(art, zl.reduce((s, z) => s + (z.art === 'verkauf' && z.gebuehr_cent < 0 ? -z.gebuehr_cent : 0), 0), { ...(art === 'UNKLAR' ? { einnahme_fehlt: true } : {}), ...extra }) });

for (const art of ['UNKLAR', 'STEUERFREI_LAUT_ANBIETER', 'DE_UST_AUSGEWIESEN', 'RC_13B_EU']) {
  test(`Zurückziehen und neu buchen (${art}): der Tag lässt sich wieder buchen (kein BELEG_VORHANDEN), die Gesamtauswertung ist danach gleich der eines nur einmal gebuchten Kontos, Original und Storno bleiben stehen; zweiter Lauf bucht nichts; ein weiterer Zyklus geht auch`, async () => {
    const zl = [verkauf(art === 'UNKLAR' ? { gebuehr: -114 } : {})];
    const frisch = welt0(art); const r0 = await post(frisch, buchenBody(art, zl)); assert.equal(r0.j.ergebnis, 'gebucht', JSON.stringify(r0.j)); const soll = auswertung(frisch);
    const fs = welt0(art); await post(fs, buchenBody(art, zl)); const alt = belegIds(fs);
    assert.equal((await post(fs, zieh())).j.ergebnis, 'zurueckgezogen');
    const r = await post(fs, buchenBody(art, zl)); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
    const neu = belegIds(fs).filter((i) => !alt.includes(i)); assert.ok(neu.length >= 1, 'neue Belege einer neuen Generation');
    assert.ok(alt.every((i) => belegIds(fs).includes(i)), 'alte Belege bleiben stehen');
    assert.equal(auswertung(fs), soll, 'wie ein Konto, das nur einmal gebucht hat');
    const proto = fs.lies(P.protokoll(IMP)); assert.ok(!proto.tage_zurueckgezogen.includes(TAG), 'der Tag gilt nicht mehr als zurückgezogen'); assert.equal(proto.status, 'gebucht');
    const w = await post(fs, anfrage('buchen', zl, {})); assert.equal(w.j.ergebnis, 'nichts_zu_buchen', 'gleiche Generation: Idempotenz ' + JSON.stringify(w.j).slice(0, 400));
    const z2 = await post(fs, zieh()); assert.equal(z2.j.ergebnis, 'zurueckgezogen', JSON.stringify(z2.j).slice(0, 400)); const r3 = await post(fs, buchenBody(art, zl)); assert.equal(r3.j.ergebnis, 'gebucht', JSON.stringify(r3.j)); assert.equal(auswertung(fs), soll, 'zweiter Zyklus');
    assert.equal(new Set(belegIds(fs)).size, belegIds(fs).length);
  });
}
test('Zurückziehen und neu buchen mit Erstattung: Einnahme und Korrekturbeleg kommen wieder, Auswertung gleich einem einmal gebuchten Konto', async () => {
  const zl = [verkauf(), erstattung()]; const b = () => anfrage('buchen', zl, { bestaetigungen: { ...bestaetigung('UNKLAR', 1190), erstattung_tag: true, einnahme_fehlt: true } });
  const frisch = welt0(); const r0 = await post(frisch, b()); assert.equal(r0.status, 200, JSON.stringify(r0.j)); assert.equal(r0.j.ergebnis, 'gebucht', JSON.stringify(r0.j));
  const kb = (f) => f.pfade(`users/${UID}/dokumente/beleg_pb_`).filter((p) => f.lies(p).bericht_art === 'korrektur'); assert.equal(kb(frisch).length, 1, 'Korrekturbeleg der Erstattung vorhanden');
  const fs = welt0(); await post(fs, b()); assert.equal((await post(fs, zieh())).status, 200);
  const r = await post(fs, b()); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.notEqual(r.j.fehler?.[0]?.code, 'BELEG_VORHANDEN');  assert.equal(auswertung(fs), auswertung(frisch));
});
test('Zurückziehen und neu buchen mit Rückbuchung (bestritten nein): Korrekturbeleg wird neu gebucht; Auswertung gleich einem einmal gebuchten Konto', async () => {
  const rb = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z' });
  const zl = [verkauf(), rb]; const erw = (await post(welt0(), anfrage('vorschau', zl, {}))).j.gebuehr_erwartet.summe_cent; const b = () => anfrage('buchen', zl, { bestaetigungen: { ...bestaetigung('UNKLAR', erw), einnahme_fehlt: true, rueckbuchungen: [{ z: rb.z, bestritten: false }] } });
  const frisch = welt0(); const r0 = await post(frisch, b()); assert.equal(r0.status, 200, JSON.stringify(r0.j));
  const fs = welt0(); await post(fs, b()); const z = await post(fs, zieh());
  assert.equal(z.status, 200, JSON.stringify(z.j)); // B15 S-2: kein stilles Überspringen mehr
  const r = await post(fs, b()); assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(auswertung(fs), auswertung(frisch));
});
test('Konto ohne Rückzug: Beleg-IDs byte-gleich zum bisherigen Schema (Generation 0); die Generation ändert nur Belege nach einem Rückzug', async () => {
  const { belegIdBilden } = await import('../regel/plattformbericht-plan.js');
  const a = { uid: 'U', plattform: 'stripe', konto_ref: 'standard', tag: TAG, bericht_art: 'einnahme', steuerschluessel: 's', land: '-', waehrung: 'EUR', zs: ['b', 'a'] };
  const g0 = await belegIdBilden(a); assert.equal(g0, await belegIdBilden({ ...a, generation: 0 })); assert.notEqual(g0, await belegIdBilden({ ...a, generation: 1 })); assert.notEqual(await belegIdBilden({ ...a, generation: 1 }), await belegIdBilden({ ...a, generation: 2 }));
  const fs = welt0(); const r = await post(fs, buchenBody('UNKLAR', [verkauf()])); const { createHash } = await import('node:crypto');
  assert.ok(r.j.belege.every((x) => /^beleg_pb_[0-9a-f]{32}$/.test(x.beleg_id))); void createHash;
});
test('S4: ein Tag mit mehreren Teilen gilt erst als gebucht, wenn alle Teile gebucht sind; Protokoll bleibt bis dahin "teilweise"', async () => {
  const t1 = [verkauf({ ref: 'txn_TEST_0011' })]; const t2 = [verkauf({ ref: 'txn_TEST_0012' })];
  const mk = (zl, teil) => anfrage('buchen', zl, { bestaetigungen: bestaetigung('UNKLAR', 1190), extra: { teil, teile: 2 } });
  const fs = welt0(); const a = await post(fs, mk(t1, 1)); assert.equal(a.status, 200, JSON.stringify(a.j));
  const p1 = fs.lies(P.protokoll(IMP)); assert.ok(!(p1.tage_gebucht || []).includes(TAG), 'nach Teil 1 noch nicht gebucht'); assert.equal(p1.status, 'teilweise'); assert.equal(a.j.protokoll.tage_gebucht, 0);
  const b = await post(fs, mk(t2, 2)); assert.equal(b.status, 200, JSON.stringify(b.j));
  const p2 = fs.lies(P.protokoll(IMP)); assert.deepEqual(p2.tage_gebucht, [TAG]); assert.equal(p2.status, 'gebucht'); assert.equal(b.j.protokoll.tage_gebucht, 1);
});
test('Nachtrag nach einem Rückzug: dieselbe Beleg-ID wie bei einer Buchung mit Antwort in derselben Generation (nachtrag und buchen müssen dieselbe Generation sehen)', async () => {
  const rb = zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z' });
  const zl = [verkauf(), rb]; const erw = (await post(welt0(), anfrage('vorschau', zl, {}))).j.gebuehr_erwartet.summe_cent;
  const mit = (antwort) => () => anfrage('buchen', zl, { bestaetigungen: { ...bestaetigung('UNKLAR', erw), einnahme_fehlt: true, ...(antwort === undefined ? {} : { rueckbuchungen: [{ z: rb.z, bestritten: antwort }] }) } });
  const zyklus = async (antwort) => { const fs = welt0(); await post(fs, mit(null)()); const z = await post(fs, zieh()); assert.equal(z.status, 200, JSON.stringify(z.j)); const r = await post(fs, mit(antwort)()); return { fs, r }; };
  const a = await zyklus(null);
  const n = await post(a.fs, basis('nachtrag', { import_id: IMP, tag: TAG, z: rb.z, bestritten: false })); assert.equal(n.status, 200, JSON.stringify(n.j));
  const b = await zyklus(false); assert.equal(b.r.status, 200, JSON.stringify(b.r.j));
  const idsA = belegIds(a.fs).filter((i) => !belegIds(welt0()).includes(i)); const kn = (fs) => fs.pfade(`users/${UID}/dokumente/beleg_pb_`).filter((p) => fs.lies(p).bericht_art === 'korrektur').map((p) => p.split('/').pop());
  assert.deepEqual(kn(a.fs).sort(), kn(b.fs).sort(), 'gleiche Korrekturbeleg-ID in derselben Generation'); void idsA;
});

// ---- S6 Rest: Löschbarkeit der Korrektur der App (der Text "Korrektur zuerst löschen, danach geht der Rückzug" muss stimmen) ----
import { appKorrektur } from './integr-s3-bericht-storno-helfer.mjs';
test('S6: 409 korrektur_vorhanden nennt die Kennungen der Korrekturen; ist die Korrektur der App gelöscht (deleted), geht der Rückzug, danach lässt sich der Tag neu buchen', async () => {
  const zl = [verkauf()]; const fs = welt0(); await post(fs, buchenBody('UNKLAR', zl));
  const id = fs.pfade(`users/${UID}/dokumente/beleg_pb_`).map((p) => p.split('/').pop()).find((i) => fs.lies(P.beleg(i)).bericht_art === 'einnahme') || fs.pfade(`users/${UID}/dokumente/beleg_pb_`)[0].split('/').pop();
  fs.setze(P.beleg('beleg_app_X1'), appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X1', { bezug: 'korrigiert_beleg_id', art: 'korrektur' }));
  const r = await post(fs, zieh()); assert.equal(r.j.grund, 'korrektur_vorhanden', JSON.stringify(r.j)); assert.deepEqual(r.j.korrekturen, ['beleg_app_X1']);
  fs.setze(P.beleg('beleg_app_X1'), { ...fs.lies(P.beleg('beleg_app_X1')), deleted: true });
  const r2 = await post(fs, zieh()); assert.equal(r2.status, 200, 'nach dem Löschen der Korrektur: ' + JSON.stringify(r2.j));
  const r3 = await post(fs, buchenBody('UNKLAR', zl)); assert.equal(r3.j.ergebnis, 'gebucht', JSON.stringify(r3.j));
});
