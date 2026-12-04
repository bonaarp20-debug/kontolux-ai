// Phase 2, Paket W10 (Tageskurs, CK L1 3.1–3.4, Kern -30 K1.5): Schalter tageskurs_antrag (fehlt = aus). Aktion tageskurs_gestattung speichert den Stand des Antrags je Währung
// (wartet_auf_zustimmung, gestattet, abgelehnt, zurueckgezogen; lesen für die App). Klärung mit Tageskurs (beleg_fremd_klaeren, angaben.tageskurs) nur mit Antrag und Pflichtbestätigung des
// Nachweises (Bankmitteilung oder Kurszettel, § 16 Abs. 6 S. 3 UStG, UStAE 16.4 Abs. 2 S. 1): wartet der Antrag, rechnet der Kern den Beleg nicht (tageskurs_ohne_gestattung, markiert);
// mit Gestattung trägt der Worker sie an den wartenden Belegen nach (Kursnachtrag mit Tageskurs). Abgelehnt: Ausweg Rücknahme der Klärung. Kein Schreiben ans Finanzamt. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegFremdKlaeren, regelBelegFremdKlaerungZuruecknehmen, FREMD_KLAEREN_AKTION, FREMD_ZURUECK_AKTION } from '../regel/fremd-klaeren.js';
import { regelTageskursGestattung, TAGESKURS_AKTION, TAGESKURS_GRENZEN } from '../regel/tageskurs.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { signiert, TEST_ENV } from './plattform-signatur-hilfe.mjs';

const UID = 'nutzerTageskurs000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const G = (w) => `users/${UID}/tageskurs_gestattung/${w}`;
const HINWEIS = 'Fremdwährung: 59,50 AED, nicht in Euro umgerechnet, bitte prüfen.';
const BELEG = (ref = 'tr_1') => ({ typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook',
  plattform_ref: `mollie:${ref}`, buchungstext: `${ref} · ${HINWEIS}`, createdAt: '2026-10-15T09:00:00.000Z',
  fremd: { version: 1, waehrung: 'AED', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'nicht_unterstuetzt' } });
const ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-15', kurs: '4.1', tageskurs: { nachweis_beleg_id: 'bank1' }, ...extra });
const BEST = { kurs_bestaetigt: true, tageskurs_nachweis_bestaetigt: true };
let n = 0;
function welt({ features = { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an', tageskurs_antrag: 'an' }, fest = [], belege = { b1: BELEG() } } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(P('bank1'), { typ: 'sonstiges', name: 'Bankmitteilung Kurs AED', createdAt: '2026-10-16T09:00:00.000Z' });
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), signiert(UID, id, d));
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}, id = 'b1') => { const r = await regelBelegFremdKlaeren({ userId: UID, aktion: FREMD_KLAEREN_AKTION, anfrage_id: `tk-${String(++n).padStart(6, '0')}`, beleg_id: id, angaben, bestaetigt: true, ...extra }, TEST_ENV, {}, deps); return { status: r.status, json: await r.json() }; };
  const antrag = async (extra) => { const r = await regelTageskursGestattung({ userId: UID, aktion: TAGESKURS_AKTION, anfrage_id: `ta-${String(++n).padStart(6, '0')}`, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async (id = 'b1') => { const r = await regelBelegFremdKlaerungZuruecknehmen({ userId: UID, aktion: FREMD_ZURUECK_AKTION, anfrage_id: `tz-${String(++n).padStart(6, '0')}`, beleg_id: id, bestaetigt: true }, TEST_ENV, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, antrag, zurueck };
}
const OPT = { regeln: { fremdwaehrung: true } };
const wirk = (fs, id = 'b1') => K.alleWirkungen([K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL, OPT).beleg], PROFIL, OPT);
const BEANTRAGT = { schritt: 'beantragt', waehrung: 'AED', ab_monat: '2026-10', beantragt_am: '2026-11-20' };

test('W10 Rückfall: ohne Schalter tageskurs_antrag wie heute (tageskurs: 400, Aktion 503, AED bleibt waehrung_nicht_unterstuetzt)', async () => {
  const w = welt({ features: { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' } });
  assert.equal((await w.klaeren(ANG(), BEST)).status, 400);
  assert.equal((await w.antrag(BEANTRAGT)).status, 503);
  assert.equal((await w.klaeren({ rechnungsdatum: '2026-10-15', kurs: '4.1' }, { kurs_bestaetigt: true })).json.grund, 'waehrung_nicht_unterstuetzt');
});

test('W10 Antrag speichern: Status wartet_auf_zustimmung, lesen zeigt ihn; ungültige Angaben 400; gestattet ohne Antrag 409; kein Schreiben ans Finanzamt in der Antwort', async () => {
  const w = welt();
  assert.deepEqual((await w.antrag({ schritt: 'lesen' })).json.gestattungen, []);
  assert.equal((await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' })).json.grund, 'nicht_beantragt');
  for (const x of [{ ...BEANTRAGT, waehrung: 'EUR' }, { ...BEANTRAGT, ab_monat: '2026-13' }, { ...BEANTRAGT, beantragt_am: '2026-12-01' }, { ...BEANTRAGT, text: 'x' }, { schritt: 'vielleicht', waehrung: 'AED' }]) assert.equal((await w.antrag(x)).status, 400, JSON.stringify(x));
  const r = await w.antrag(BEANTRAGT);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([w.fs.lies(G('AED')).status, w.fs.lies(G('AED')).ab_monat, w.fs.lies(G('AED')).beantragt_am], ['wartet_auf_zustimmung', '2026-10', '2026-11-20']);
  assert.deepEqual((await w.antrag({ schritt: 'lesen' })).json.gestattungen.map((g) => [g.waehrung, g.status]), [['AED', 'wartet_auf_zustimmung']]);
  assert.equal((await w.antrag(BEANTRAGT)).json.grund, 'schon_beantragt');
  assert.doesNotMatch(JSON.stringify(r.json), /Sehr geehrte|hiermit beantrage/i);
});

test('W10 Klärung mit Tageskurs: ohne Antrag 409, ohne Nachweis-Bestätigung 409; wartet: gespeichert, markiert, Kern rechnet nicht (tageskurs_ohne_gestattung)', async () => {
  const w = welt();
  assert.equal((await w.klaeren(ANG(), BEST)).json.grund, 'tageskurs_nicht_beantragt');
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), { kurs_bestaetigt: true })).json.grund, 'tageskurs_nachweis_bestaetigung_fehlt');
  assert.equal((await w.klaeren(ANG(), { tageskurs_nachweis_bestaetigt: true })).json.grund, 'kurs_bestaetigung_fehlt');
  assert.equal((await w.klaeren(ANG({ tageskurs: { nachweis_beleg_id: 'gibtsnicht' } }), BEST)).json.grund, 'nachweis_beleg_fehlt');
  assert.equal((await w.klaeren(ANG({ kurs: undefined }), BEST)).json.grund, 'kurs_eingabe_noetig');
  const r = await w.klaeren(ANG(), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.wartet_auf_zustimmung, true);
  const d = w.fs.lies(P('b1'));
  assert.deepEqual([d.fremd.kurs_quelle, d.fremd.gestattung, d.fremd.kurs_beleg.nachweis_beleg_id, d.fremd.status, d.fremd.kurs_monat], ['tageskurs_gestattet', undefined, 'bank1', 'endgueltig', '2026-10']);
  assert.match(d.buchungstext, /Tageskurs/);
  assert.match(d.buchungstext, /wartet auf Zustimmung des Finanzamts \(beantragt am 20\.11\.2026\)/);
  const ws = wirk(w.fs);
  assert.ok(ws.some((x) => x.status === 'ausgeschlossen'), JSON.stringify(ws));
  assert.ok(!ws.some((x) => x.welt === 'ust' && x.status === 'berechnet'));
});

test('W10 Gestattung: Kursnachtrag trägt sie an wartenden Belegen nach (Kern rechnet Kz 81), neue Klärung bekommt sie sofort; Monat vor Beginn abgelehnt', async () => {
  const w = welt({ belege: { b1: BELEG('tr_1'), b2: BELEG('tr_2') } });
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  assert.equal((await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-10' })).json.grund, 'datum_vor_antrag');
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
  assert.equal(g.status, 200, JSON.stringify(g.json));
  assert.deepEqual([g.json.nachgetragen, g.json.gesperrt], [['b1'], []]);
  const d = w.fs.lies(P('b1'));
  assert.deepEqual(d.fremd.gestattung, { datum: '2026-11-25', nachweis_beleg_id: 'bank1', gilt_ab: '2026-10' });
  assert.match(d.buchungstext, /Gestattung des Finanzamts vom 25\.11\.2026/);
  assert.doesNotMatch(d.buchungstext, /wartet auf Zustimmung/);
  assert.ok(wirk(w.fs).some((x) => x.welt === 'ust' && x.kz === 81 && x.status === 'berechnet'));
  assert.equal(K.driftStatus({ ...d, id: 'b1' }), 'ok');
  const r2 = await w.klaeren(ANG(), BEST, 'b2');
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.deepEqual(w.fs.lies(P('b2')).fremd.gestattung, { datum: '2026-11-25', nachweis_beleg_id: 'bank1', gilt_ab: '2026-10' });
  // Rücknahme bleibt möglich (Kurs unverändert)
  assert.equal((await w.zurueck('b1')).status, 200);
  const v = welt();
  await v.antrag({ ...BEANTRAGT, ab_monat: '2026-11' });
  assert.equal((await v.klaeren(ANG(), BEST)).json.grund, 'tageskurs_monat_vor_beginn');
});

test('W10 Abgelehnt: Status abgelehnt, Antwort nennt die wartenden Belege, Ausweg Rücknahme; danach keine neue Tageskurs-Klärung; neuer Antrag möglich', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual([w.fs.lies(G('AED')).status, a.json.wartende_belege], ['abgelehnt', ['b1']]);
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).fremd.status, 'nicht_unterstuetzt');
  assert.equal((await w.klaeren(ANG(), BEST)).json.grund, 'tageskurs_nicht_beantragt');
  assert.equal((await w.antrag({ ...BEANTRAGT, beantragt_am: '2026-11-29' })).status, 200);
});

test('W10 Festschreibung: Nachtrag in festgeschriebenem Zeitraum ändert nichts, Beleg in gesperrt; erneutes „gestattet“ nach dem Entsperren trägt nach', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  w.fs.setze(`users/${UID}/festschreibung/ust-2026-Q4`, { status: 'festgeschrieben' });
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
  assert.deepEqual([g.status, g.json.nachgetragen, g.json.gesperrt], [200, [], ['b1']]);
  assert.equal(w.fs.lies(P('b1')).fremd.gestattung, undefined);
  w.fs.setze(`users/${UID}/festschreibung/ust-2026-Q4`, { status: 'entsperrt' });
  const g2 = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
  assert.deepEqual(g2.json.nachgetragen, ['b1']);
});

test('CU M-2: Nachtrag beachtet alte festgeschriebene Monatsabschlüsse (monatsabschluesse): Beleg in gesperrt, nichts geschrieben', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  w.fs.setze(`users/${UID}/monatsabschluesse/Oktober-2026`, { monat: 'Oktober', jahr: 2026, festgeschrieben: true });
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
  assert.deepEqual([g.status, g.json.nachgetragen, g.json.gesperrt], [200, [], ['b1']]);
  assert.equal(w.fs.lies(P('b1')).fremd.gestattung, undefined);
});

test('CU M-3: Währung mit BMF-Monatskurs: solange die Gestattung wartet, kein Tageskurs (tageskurs_erst_mit_gestattung, Weg Monatskurs); mit Gestattung geht der Tageskurs', async () => {
  const usd = () => ({ ...BELEG('tr_9'), buchungstext: 'tr_9 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', fremd: { ...BELEG().fremd, waehrung: 'USD', status: 'vorlaeufig_kurs_fehlt' } });
  const w = welt({ belege: { b1: usd() } });
  await w.antrag({ ...BEANTRAGT, waehrung: 'USD' });
  const r = await w.klaeren(ANG({ kurs: '1.1' }), BEST);
  assert.deepEqual([r.status, r.json.grund], [409, 'tageskurs_erst_mit_gestattung']);
  assert.equal(w.fs.lies(P('b1')).steuer, undefined);
  assert.equal((await w.antrag({ schritt: 'gestattet', waehrung: 'USD', gestattet_am: '2026-11-25', gilt_ab: '2026-10' })).status, 200);
  const r2 = await w.klaeren(ANG({ kurs: '1.1' }), BEST);
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.deepEqual(w.fs.lies(P('b1')).fremd.gestattung, { datum: '2026-11-25', nachweis_beleg_id: 'bank1', gilt_ab: '2026-10' });
});

test('CU S-2: mehr wartende Belege als ein Aufruf schafft: seitenweise gelesen, unvollstaendig mit Weg, erneutes „gestattet“ trägt den Rest nach', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const d = w.fs.lies(P('b1'));
  for (const id of ['b2', 'b3', 'b4', 'b5']) w.fs.setze(P(id), d);
  const alt = { ...TAGESKURS_GRENZEN };
  Object.assign(TAGESKURS_GRENZEN, { nachtrag: 2, seite: 2 });
  try {
    const g1 = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
    assert.deepEqual([g1.json.nachgetragen.length, g1.json.unvollstaendig], [2, true]);
    assert.match(g1.json.weg, /erneut/);
    const g2 = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
    const g3 = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
    assert.deepEqual([g2.json.nachgetragen.length, g3.json.nachgetragen.length, g3.json.unvollstaendig], [2, 1, undefined]);
    assert.ok(['b1', 'b2', 'b3', 'b4', 'b5'].every((id) => w.fs.lies(P(id)).fremd.gestattung));
  } finally { Object.assign(TAGESKURS_GRENZEN, alt); }
});

test('CU S-3: Ablehnung bei Währung ohne BMF-Kurs: Antwort nennt den Weg (Belege bleiben markiert, neu beantragen, Nachtrag mit späterer Gestattung) statt nur Rücknahme', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.deepEqual([a.json.bmf_kurs, a.json.wartende_belege], [false, ['b1']]);
  assert.match(a.json.weg, /neu beantragen/);
  assert.equal((await w.antrag({ ...BEANTRAGT, beantragt_am: '2026-11-29' })).status, 200);
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-30', gilt_ab: '2026-10' });
  assert.deepEqual(g.json.nachgetragen, ['b1'], 'der markierte Beleg wird mit der späteren Gestattung nachgetragen');
});

test('CU H-2: „beantragt“ mit derselben anfrage_id ein zweites Mal (Netzfehler) ergibt 200 bereits_gespeichert statt 409', async () => {
  const w = welt();
  assert.equal((await w.antrag({ ...BEANTRAGT, anfrage_id: 'ta-wdh-000001' })).status, 200);
  const r = await w.antrag({ ...BEANTRAGT, anfrage_id: 'ta-wdh-000001' });
  assert.deepEqual([r.status, r.json.code, r.json.status], [200, 'bereits_gespeichert', 'wartet_auf_zustimmung']);
});

test('CU H-9: Gestattung wirkt vorsichtig erst ab dem Monat der Gestattung (gilt_ab fehlt), frühere Belege bleiben markiert (vor_gestattung, Weg gilt_ab laut Schreiben); Nachweis darf keine Einnahme sein', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT);
  assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25' });
  assert.deepEqual([g.status, g.json.nachgetragen, g.json.vor_gestattung], [200, [], ['b1']]);
  assert.match(g.json.weg, /gilt_ab|früher/);
  assert.equal((await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-09' })).status, 400, 'gilt_ab vor dem beantragten Monat');
  const g2 = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-25', gilt_ab: '2026-10' });
  assert.deepEqual(g2.json.nachgetragen, ['b1']);
  const v = welt();
  v.fs.setze(P('bank1'), { typ: 'rechnung_ausgehend', betrag: 10, createdAt: '2026-10-16T09:00:00.000Z' });
  await v.antrag(BEANTRAGT);
  assert.equal((await v.klaeren(ANG(), BEST)).json.grund, 'nachweis_beleg_ungeeignet');
});
