// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung BB/BA (BA-M3 Punkt 2): serverseitiger Notaus NUR für den Altfall-Weg von erstattung_zuordnen
// (altfall_bestaetigt: true bei einem Beleg ohne Kennzeichen erstattung: true). Schalter erstattung_altfall; fehlender Name = aus. Der Weg für Fälle mit Kennzeichen bleibt unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { FEATURE_ERSTATTUNG_ALTFALL } from '../regel/gemeinsam.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerZuordnen0000000003';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1' };
const ERST = { typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung' };
const ALT = (() => { const { erstattung, korrektur_art, erstattung_status, erstattung_grund, datum, ...rest } = ERST; return { ...rest, buchungstext: 'Stripe Rückerstattung re_1 zu pi_1' }; })(); // eslint-disable-line no-unused-vars
let n = 0;
const P = (id) => `users/${UID}/dokumente/${id}`;
function umgebung(features, { config = undefined } = {}) {
  const fs = fakeFirestore();
  if (config !== null) fs.setze('config/features', config || { kern_max: 'an', features });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('o1'), ORIG); fs.setze(P('e1'), ERST); fs.setze(P('a1'), ALT);
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `bc-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id: 'o1', ...extra }, {}, {}, d);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const AN = { erstattung_korrektur: 'an', erstattung_altfall: 'an' };
const OHNE = { erstattung_korrektur: 'an' };

test('Name des Schalters', () => { assert.equal(FEATURE_ERSTATTUNG_ALTFALL, 'erstattung_altfall'); });

test('Schalter aus (Name fehlt): Altfall mit altfall_bestaetigt wird mit 503 FEATURE_AUS abgelehnt, nichts geschrieben', async () => {
  const { fs, rufe } = umgebung(OHNE);
  const vor = JSON.stringify(fs.lies(P('a1')));
  const r = await rufe('a1', { altfall_bestaetigt: true });
  assert.equal(r.status, 503, JSON.stringify(r.json));
  assert.equal(r.json.fehler[0].code, 'VORUEBERGEHEND_ABGESCHALTET');
  assert.equal(r.json.fehler[0].grund, 'FEATURE_AUS');
  assert.equal(JSON.stringify(fs.lies(P('a1'))), vor, 'Beleg unberührt');
  assert.equal(fs.pfade(`users/${UID}/audit_v2/`).length, 0, 'kein Audit');
});

test('Schalter ausdrücklich aus ("aus"), Konfig nicht lesbar oder fehlend: Altfall abgelehnt (fehlender Name = aus)', async () => {
  for (const features of [{ erstattung_korrektur: 'an', erstattung_altfall: 'aus' }, { erstattung_korrektur: 'an', erstattung_altfall: 'vielleicht' }]) {
    const { rufe } = umgebung(features);
    assert.equal((await rufe('a1', { altfall_bestaetigt: true })).status, 503, JSON.stringify(features));
  }
  // Schalter an, aber Hauptschalter erstattung_korrektur fehlt: weiterhin 503 (wie bisher)
  const { rufe } = umgebung({ erstattung_altfall: 'an' });
  assert.equal((await rufe('a1', { altfall_bestaetigt: true })).status, 503);
  // kein Konfig-Dokument: alles aus
  const k = umgebung(null, { config: null });
  assert.equal((await k.rufe('a1', { altfall_bestaetigt: true })).status, 503);
});

test('Schalter an: Altfall wird angenommen (200 zugeordnet, Audit nennt altfall)', async () => {
  const { fs, rufe } = umgebung(AN);
  const r = await rufe('a1', { altfall_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zugeordnet');
  assert.equal(fs.lies(P('a1')).erstattung, true);
  const a = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'erstattung_zuordnen');
  assert.equal(a.details.altfall, true);
});

test('Normalfall (Beleg mit Kennzeichen) bleibt vom Schalter unberührt: mit und ohne altfall_bestaetigt, Schalter aus', async () => {
  const { rufe } = umgebung(OHNE);
  assert.equal((await rufe('e1')).status, 200);
  const z = umgebung(OHNE);
  assert.equal((await z.rufe('e1', { altfall_bestaetigt: true })).status, 200, 'Kennzeichen vorhanden: kein Altfall, Weg unverändert');
  const b = umgebung(OHNE);
  assert.equal((await b.rufe('e1', { altfall_bestaetigt: false })).status, 200);
});

test('Altfall ohne Bestätigung (Feld fehlt oder false) bleibt KEINE_ERSTATTUNG, auch bei ausgeschaltetem Schalter (Antwort unverändert, kein 503)', async () => {
  for (const extra of [{}, { altfall_bestaetigt: false }]) {
    const { rufe } = umgebung(OHNE);
    const r = await rufe('a1', extra);
    assert.equal(r.status, 409);
    assert.equal(r.json.fehler[0].code, 'KEINE_ERSTATTUNG');
  }
});

test('Idempotenz: ein schon zugeordneter Altfall (trägt jetzt das Kennzeichen) antwortet auch nach Ausschalten des Schalters bereits_zugeordnet', async () => {
  const { fs, rufe } = umgebung(AN);
  assert.equal((await rufe('a1', { altfall_bestaetigt: true })).status, 200);
  fs.setze('config/features', { kern_max: 'an', features: OHNE });
  const r = await rufe('a1', { altfall_bestaetigt: true });
  assert.equal(r.status, 200);
  assert.equal(r.json.code, 'bereits_zugeordnet');
});

test('Schalter wirkt je Aufruf (frisch gelesen): Ausschalten zwischen zwei Altfällen sperrt den zweiten', async () => {
  const { fs, rufe } = umgebung(AN);
  fs.setze(P('a2'), { ...ALT, plattform_ref: undefined, betrag: 10 });
  assert.equal((await rufe('a1', { altfall_bestaetigt: true })).status, 200);
  fs.setze('config/features', { kern_max: 'an', features: OHNE });
  assert.equal((await rufe('a2', { altfall_bestaetigt: true })).status, 503);
  assert.equal(fs.lies(P('a2')).steuer, undefined);
});
