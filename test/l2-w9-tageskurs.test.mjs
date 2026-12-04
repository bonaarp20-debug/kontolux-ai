// PHASE2-L2 Punkt 7 (W-9): nach Ablehnung (Währung ohne BMF-Kurs, Schalter tageskurs_abgelehnt) markiert der Worker die wartenden Belege (fremd.ohne_gestattung); der Kern rechnet sie
// mit dem belegten Tageskurs (HN_KURS_OHNE_GESTATTUNG). Kopf aus p2-w10-tageskurs.test.mjs. Alt: Phase 2, Paket W10 (Tageskurs, CK L1 3.1–3.4, Kern -30 K1.5): Schalter tageskurs_antrag (fehlt = aus). Aktion tageskurs_gestattung speichert den Stand des Antrags je Währung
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


const AN = { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an', tageskurs_antrag: 'an', tageskurs_abgelehnt: 'an' };
test('L2-7 ohne Schalter: abgelehnt markiert nichts, Kern schließt aus (wie bisher)', async () => {
  const w = welt();
  await w.antrag(BEANTRAGT); assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal(a.json.gemeldet, undefined);
  assert.equal(w.fs.lies(P('b1')).fremd.ohne_gestattung, undefined);
  assert.ok(wirk(w.fs).some((x) => x.hinweis_detail === 'tageskurs_ohne_gestattung'));
});
test('L2-7 mit Schalter: abgelehnt markiert, Kern rechnet Kz 81 mit HN_KURS_OHNE_GESTATTUNG; spätere Gestattung entfernt die Marke', async () => {
  const w = welt({ features: AN });
  await w.antrag(BEANTRAGT); assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual(a.json.gemeldet, ['b1']); assert.match(a.json.weg, /markiert/);
  assert.deepEqual(w.fs.lies(P('b1')).fremd.ohne_gestattung, { datum: '2026-11-30', nachweis_beleg_id: 'bank1' });
  const ws = wirk(w.fs);
  assert.ok(ws.some((x) => x.welt === 'ust' && x.kz === 81 && x.status === 'berechnet'));
  assert.ok(ws.flatMap((x) => x.hinweise).includes('HN_KURS_OHNE_GESTATTUNG'));
  assert.equal((await w.antrag({ ...BEANTRAGT, beantragt_am: '2026-11-29' })).status, 200);
  const g = await w.antrag({ schritt: 'gestattet', waehrung: 'AED', gestattet_am: '2026-11-30', gilt_ab: '2026-10' });
  assert.deepEqual(g.json.nachgetragen, ['b1']);
  assert.equal(w.fs.lies(P('b1')).fremd.ohne_gestattung, undefined);
  assert.ok(wirk(w.fs).flatMap((x) => x.hinweise).includes('HN_KURS_TAGESKURS_GESTATTET'));
});
test('L2-7 Festschreibung: markiert nichts im festgeschriebenen Zeitraum (gesperrt)', async () => {
  const w = welt({ features: AN, fest: ['ust-2026-Q4', 'ust-2026-10', 'euer-2026-10', 'euer-2026'] });
  await w.antrag(BEANTRAGT); const k = await w.klaeren(ANG(), BEST);
  if (k.status !== 200) return; // Klärung selbst schon gesperrt: dann gibt es nichts zu markieren
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal(w.fs.lies(P('b1')).fremd.ohne_gestattung, undefined);
  assert.ok(Array.isArray(a.json.gesperrt));
});

// PHASE2-L2 Fixrunde (CY M-1 bis M-3, H-4)
test('CY M-1: Weg ohne „vorsichtig“, ehrlich: Kurs aus deinem Nachweis, Anerkennung offen, Tageskurs vom Tag der Leistung', async () => {
  const w = welt({ features: AN });
  await w.antrag(BEANTRAGT); await w.klaeren(ANG(), BEST);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.doesNotMatch(a.json.weg, /vorsichtig/);
  assert.match(a.json.weg, /Tageskurs aus deinem Nachweis/); assert.match(a.json.weg, /Ob das Finanzamt diesen Kurs anerkennt, ist offen/); assert.match(a.json.weg, /Tag der Leistung/);
});
test('CY M-2: gemeldete Belege stehen nicht in wartende_belege', async () => {
  const w = welt({ features: AN });
  await w.antrag(BEANTRAGT); await w.klaeren(ANG(), BEST);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.deepEqual(a.json.gemeldet, ['b1']); assert.deepEqual(a.json.wartende_belege, []);
  assert.doesNotMatch(w.fs.lies(P('b1')).buchungstext, /wartet auf Zustimmung/);
});
test('CY M-3: „abgelehnt“ ist wiederholbar und meldet später freigewordene Belege; ohne Schalter bleibt es beim Zustand', async () => {
  const w = welt({ features: AN });
  await w.antrag(BEANTRAGT); assert.equal((await w.klaeren(ANG(), BEST)).status, 200);
  for (const f of ['ust-2026-Q4', 'euer-2026-10']) w.fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const a1 = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.deepEqual([a1.status, a1.json.gesperrt], [200, ['b1']]);
  for (const f of ['ust-2026-Q4', 'euer-2026-10']) w.fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'entsperrt' });
  const a2 = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.deepEqual([a2.status, a2.json.status, a2.json.gemeldet], [200, 'abgelehnt', ['b1']], JSON.stringify(a2.json));
  assert.equal(w.fs.lies(G('AED')).verlauf.filter((v) => v.status === 'abgelehnt').length, 1, 'kein zweiter Verlaufseintrag');
  const w2 = welt();
  await w2.antrag(BEANTRAGT); await w2.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal((await w2.antrag({ schritt: 'abgelehnt', waehrung: 'AED' })).json.grund, 'nicht_beantragt');
});
test('CY M-3: nach der Ablehnung neu (oder erneut) mit Tageskurs geklärter Beleg wird markiert und zählt', async () => {
  const w = welt({ features: AN, belege: { b1: BELEG(), b2: BELEG('tr_2') } });
  await w.antrag(BEANTRAGT); await w.klaeren(ANG(), BEST);
  await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  const k = await w.klaeren(ANG(), BEST, 'b2');
  assert.equal(k.status, 200, JSON.stringify(k.json));
  assert.deepEqual(w.fs.lies(P('b2')).fremd.ohne_gestattung, { datum: '2026-11-30', nachweis_beleg_id: 'bank1' });
  assert.ok(wirk(w.fs, 'b2').some((x) => x.welt === 'ust' && x.kz === 81 && x.status === 'berechnet'));
  assert.doesNotMatch(w.fs.lies(P('b2')).buchungstext, /wartet auf Zustimmung/);
  // ohne Schalter: wie bisher kein Tageskurs nach der Ablehnung
  const w2 = welt({ belege: { b1: BELEG(), b2: BELEG('tr_2') } });
  await w2.antrag(BEANTRAGT); await w2.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.equal((await w2.klaeren(ANG(), BEST, 'b2')).json.grund, 'tageskurs_nicht_beantragt');
});
test('CY H-4: ändern sich schon gemeldete (abgegebene) Zeiträume, nennt die Antwort sie mit Berichtigungsweg', async () => {
  const w = welt({ features: AN });
  w.fs.setze(`users/${UID}/festschreibung/ust-2026-Q4`, { status: 'entsperrt', abgegeben: { datum: '2026-11-10', am: '2026-11-10T10:00:00.000Z' } });
  await w.antrag(BEANTRAGT); await w.klaeren(ANG(), BEST);
  const a = await w.antrag({ schritt: 'abgelehnt', waehrung: 'AED' });
  assert.deepEqual(a.json.gemeldet, ['b1']);
  assert.ok(a.json.perioden_geaendert.includes('ust-2026-Q4'), JSON.stringify(a.json));
  assert.deepEqual(a.json.berichtigung, ['ust-2026-Q4']);
  assert.match(a.json.berichtigung_weg, /4. Quartal 2026 ist eine Abgabe vermerkt: Gib dafür in Mein ELSTER eine berichtigte Voranmeldung ab/);
});
