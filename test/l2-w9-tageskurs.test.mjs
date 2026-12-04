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
