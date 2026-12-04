// Phase 2, Paket W8 (P4 Worker; BO 2.9, BP 3.6, CI 3.1): Erstattung zu einer Bestellung mit 19 und 7 % je Satz buchen (Schalter erstattung_anteilig, fehlt = aus).
// Kern K2.2: korrekturRest / korrekturVorschlag (Rest je Satz, letzte Erstattung schließt auf den Cent, nie über das Original). Der Worker baut den Korrekturbeleg mit
// Positionen je Satz; die Aufteilung kommt aus der Bestätigung des Nutzers (erstattung_zuordnen, Feld aufteilung) oder ist eindeutig (Erstattung = ganzer Rest).
// Teilerstattung ohne Aufteilung: ohne Bezug mit Grund aufteilung_offen (Ausweg: Zuordnen mit Aufteilung im Dialog A6), Shopify-Vorschlag am Dokument.
// Echter Kern, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { erstattungKorrekturFelder } from '../regel/erstattung-korrektur.js';
import { steuerGueltig } from '../regel/drift.js';
import { dekodiereFelder } from '../regel/firestore.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerAnteilig0000000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % 119,00 und 7 % 53,50 = 172,50 (nach Klärung: steuer mit Positionen je Satz, Altfeld mwst_satz 'gemischt')
function ORIG(extra = {}) {
  const r = K.normalisiereEingabe({ weg: 'rechnung_v2', richtung: 'ausgang', beleg_art: 'rechnung', positionen: [{ bez: 'Ware 19', netto_cent: 10000, satz_bp: 1900 }, { bez: 'Ware 7', netto_cent: 5000, satz_bp: 700 }],
    steuerwahl: 'inland_19', rechnungsdatum: '2026-03-10', leistung: { von: '2026-03-10', bis: '2026-03-10' }, gegenpartei: { name: 'Kunde' }, zahlungen: [{ datum: '2026-03-10', betrag_cent: 17250, art: 'zahlung', kanal: 'bank' }] }, { profil: PROFIL, stichtag: '2026-11-15' });
  assert.ok(r.beleg, JSON.stringify(r.fehler));
  const legacy = { typ: 'rechnung_ausgehend', betrag: 172.5, betrag_netto: 150, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-03-10', datum: '2026-03-10', quelle: 'shopify_webhook', rechnungsnr: '#1001', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'shopify:1001', ...extra };
  return { ...legacy, schema_version: 2, steuer: { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } };
}
const ERST = (betrag, nr = 1, extra = {}) => ({ typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'shopify_webhook', absender: 'Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: `shopify:refund_${nr}`, erstattung_status: 'ohne_bezug', erstattung_grund: 'original_satz_unklar', buchungstext: `Shopify-Erstattung ${nr}`, ...extra });
let n = 0;
function umgebung(belege, { anteilig = true } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an', ...(anteilig ? { erstattung_anteilig: 'an' } : {}) } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `w8-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const pos = (st) => st.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]);
const kernAlle = (fs, ids) => K.alleWirkungen(ids.map((id) => K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL, { regeln: { plattform_erstattung: true } }).beleg), PROFIL, { regeln: { plattform_erstattung: true } });
const minderung = (ws, satz) => ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung' && w.status === 'berechnet' && w.satz_bp === satz).reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);

test('W8 Rückfall: ohne Schalter bleibt eine Erstattung zu 19/7 ohne Bezug (original_satz_unklar), das Feld aufteilung ist unbekannt (400 SCHLUESSEL_UNBEKANNT)', async () => {
  const { rufe, fs } = umgebung({ o1: ORIG(), e1: ERST(50) }, { anteilig: false });
  const r = await rufe('e1', 'o1');
  assert.deepEqual([r.status, r.json.fehler[0].code, r.json.grund], [409, 'ZUORDNUNG_ABGELEHNT', 'original_satz_unklar']);
  const r2 = await rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } });
  assert.deepEqual([r2.status, r2.json.fehler[0].code], [400, 'SCHLUESSEL_UNBEKANNT']);
  assert.equal(fs.lies(P('e1')).steuer, undefined);
});

test('W8: Teilerstattung ohne Aufteilung → 409 ZUORDNUNG_ABGELEHNT aufteilung_offen mit Rest je Satz (Ausweg: Aufteilung bestätigen), nichts geschrieben', async () => {
  const { rufe, fs } = umgebung({ o1: ORIG(), e1: ERST(50) });
  const r = await rufe('e1', 'o1');
  assert.deepEqual([r.status, r.json.fehler[0].code, r.json.grund], [409, 'ZUORDNUNG_ABGELEHNT', 'aufteilung_offen']);
  assert.deepEqual(r.json.rest_je_satz, [{ satz_bp: 1900, brutto_cent: 11900 }, { satz_bp: 700, brutto_cent: 5350 }]);
  assert.equal(fs.lies(P('e1')).steuer, undefined);
});

test('W8: Aufteilung nach Bruttoanteil bestätigt: Korrekturbeleg mit Positionen je Satz wie korrekturVorschlag, Kern mindert je Satz, Wächter gültig, Aufteilung am Dokument', async () => {
  const { rufe, fs } = umgebung({ o1: ORIG(), e1: ERST(50) });
  const r = await rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const e = fs.lies(P('e1'));
  const v = K.korrekturVorschlag(ORIG().steuer, 5000, { verteilung: 'brutto_anteil' });
  assert.deepEqual(pos(e.steuer), v.teile.map((t) => [t.satz_bp, -t.netto_cent, -t.ust_cent]));
  assert.equal(e.steuer.summe.brutto_cent, -5000);
  assert.equal(e.steuer.rueckzahlung.betrag_cent, 5000);
  assert.deepEqual(e.erstattung_aufteilung, { verteilung: 'brutto_anteil', quelle: 'bestaetigt' });
  assert.equal(steuerGueltig(e, 'e1', PROFIL, { regeln: { plattform_erstattung: true } }).gueltig, true);
  const ws = kernAlle(fs, ['o1', 'e1']);
  assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'), 'nichts ausgeschlossen');
  for (const t of v.teile) assert.deepEqual(minderung(ws, t.satz_bp), [-t.netto_cent, -t.ust_cent]);
});

test('W8: Aufteilung nach Positionen (nur 7 %): nur der gewählte Satz wird gemindert; Summe ≠ Betrag oder über dem Rest des Satzes → aufteilung_ungueltig', async () => {
  let u = umgebung({ o1: ORIG(), e1: ERST(53.5) });
  let r = await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'positionen', positionen: [{ satz_bp: 700, brutto_cent: 5350 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(pos(u.fs.lies(P('e1')).steuer), [[700, -5000, -350]]);
  assert.deepEqual(u.fs.lies(P('e1')).erstattung_aufteilung, { verteilung: 'positionen', quelle: 'bestaetigt' });
  u = umgebung({ o1: ORIG(), e1: ERST(60) });
  r = await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'positionen', positionen: [{ satz_bp: 700, brutto_cent: 6000 }] } });
  assert.deepEqual([r.status, r.json.grund], [409, 'aufteilung_ungueltig'], 'über dem Rest des Satzes 7 %');
  r = await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'positionen', positionen: [{ satz_bp: 1900, brutto_cent: 5000 }] } });
  assert.deepEqual([r.status, r.json.grund], [409, 'aufteilung_ungueltig'], 'Summe ungleich Betrag');
  for (const a of [{ verteilung: 'x' }, { verteilung: 'positionen', positionen: [{ satz_bp: 1600, brutto_cent: 6000 }] }, { verteilung: 'positionen' }, 'x']) {
    r = await u.rufe('e1', 'o1', { aufteilung: a });
    assert.equal(r.status, a === 'x' || (a.verteilung === 'x') ? 400 : 409, JSON.stringify(a));
  }
  assert.equal(u.fs.lies(P('e1')).steuer, undefined);
});

test('W8: letzte Erstattung schließt auf den Cent: 50,00 (Bruttoanteil), dann der Rest 122,50 ohne Aufteilung; Summe der Minderungen = Original je Satz; danach nichts mehr', async () => {
  const { rufe, fs } = umgebung({ o1: ORIG(), e1: ERST(50, 1), e2: ERST(122.5, 2, { bezahlt_am: '2026-05-20', datum: '2026-05-20' }), e3: ERST(0.01, 3, { bezahlt_am: '2026-05-21', datum: '2026-05-21' }) });
  assert.equal((await rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  const r = await rufe('e2', 'o1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(fs.lies(P('e2')).erstattung_aufteilung, { verteilung: 'rest', quelle: 'rest' });
  const ws = kernAlle(fs, ['o1', 'e1', 'e2']);
  assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'));
  assert.deepEqual(minderung(ws, 1900), [-10000, -1900]);
  assert.deepEqual(minderung(ws, 700), [-5000, -350]);
  const r3 = await rufe('e3', 'o1');
  assert.deepEqual([r3.status, r3.json.grund], [409, 'ueber_ursprungsentgelt']);
});

test('W8 Erstattungssperre vor P4: ein Teil einer aufgeteilten Bestellung (klaerung_gruppe) bleibt auch mit Schalter und Aufteilung ohne Bezug', async () => {
  const o = ORIG(); o.klaerung_gruppe = { id: 'o1', gesamt_cent: 17250, rolle: 'rest' };
  const { rufe } = umgebung({ o1: o, e1: ERST(50) });
  const r = await rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } });
  assert.deepEqual([r.status, r.json.grund], [409, 'original_satz_unklar']);
});

test('W8 Webhook: volle Erstattung einer 19/7-Bestellung wird mit Schalter je Satz gebucht; ohne Schalter ohne Bezug wie bisher; Teilerstattung: aufteilung_offen mit Shopify-Vorschlag am Dokument', async () => {
  const lauf = async (betrag, anteilig, vorbelegung = null) => {
    const { fs } = umgebung({ o1: ORIG() }, { anteilig });
    const belegData = { typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', quelle: 'shopify_webhook', buchungstext: 'Shopify-Erstattung', name: 'Kunde',
      erstattungInfo: { art: 'erstattung', ref: 'shopify:refund_9', bezugRef: 'shopify:1001', abgeleiteteIds: ['o1'], ...(vorbelegung ? { vorbelegung } : {}) } };
    const r = await erstattungKorrekturFelder({ uid: UID, token: 't', fetchFn: fs.fetchFn, belegData, felder: {}, docId: 'e9', zeit: '2026-05-12T09:00:00.000Z' });
    return { r, d: r ? dekodiereFelder(r.fields) : null };
  };
  let { r, d } = await lauf(172.5, false);
  assert.deepEqual([r.status, r.grund], ['ohne_bezug', 'original_satz_unklar']);
  assert.equal(d.erstattung_vorschlag, undefined);
  ({ r, d } = await lauf(172.5, true));
  assert.equal(r.status, 'zugeordnet', JSON.stringify(r));
  assert.deepEqual(pos(d.steuer), [[1900, -10000, -1900], [700, -5000, -350]]);
  const vb = { quelle: 'shopify', verteilung: 'positionen', positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], summe_cent: 3450 };
  ({ r, d } = await lauf(34.5, true, vb));
  assert.deepEqual([r.status, r.grund], ['ohne_bezug', 'aufteilung_offen']);
  assert.deepEqual(d.erstattung_vorschlag, { quelle: 'shopify', verteilung: 'positionen', positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] });
  ({ r, d } = await lauf(34.49, true, vb));
  assert.equal(d.erstattung_vorschlag, undefined, 'Vorschlag nur, wenn die Summe auf den Cent passt');
});

test('Integration CS H-2: Original 19/7 mit Rabattzeile (negative Position): eigener Grund original_rabattzeile statt „kein Steuersatz“, nichts geschrieben', async () => {
  const basis = ORIG();
  const st = structuredClone(basis.steuer); delete st.migration;
  st.positionen.push({ ...st.positionen[0], bez: 'Rabatt', netto_cent: -1000, ust_cent: -190 });
  st.summe = { ...st.summe, netto_cent: st.summe.netto_cent - 1000, ust_cent: st.summe.ust_cent - 190, brutto_cent: st.summe.brutto_cent - 1190 };
  st.zahlungen = st.zahlungen.map((z) => ({ ...z, betrag_cent: 16060 }));
  const { steuer: _s, schema_version: _v, ...alt } = basis; // eslint-disable-line no-unused-vars
  const legacy = { ...alt, betrag: 160.6, betrag_netto: 140 };
  const o1 = { ...legacy, schema_version: 2, steuer: { ...st, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } };
  assert.equal(K.driftStatus({ ...o1, id: 'o1' }), 'ok');
  const { rufe, fs } = umgebung({ o1, e1: ERST(50) });
  const r = await rufe('e1', 'o1');
  assert.deepEqual([r.status, r.json.grund], [409, 'original_rabattzeile']);
  assert.equal(fs.lies(P('e1')).steuer, undefined);
});

test('Integration A6 „Aufteilung ändern“: zugeordnete Erstattung mit neuer Aufteilung zum selben Verkauf (aufteilung_aendern); ohne Schalter, ohne Aufteilung oder anderer Verkauf abgelehnt', async () => {
  const u = umgebung({ o1: ORIG(), o2: ORIG(), e1: ERST(53.5) });
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  const vorher = pos(u.fs.lies(P('e1')).steuer);
  assert.ok(vorher.length === 2, JSON.stringify(vorher));
  // ohne aufteilung_aendern: wie bisher bereits_zugeordnet, nichts geändert
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'positionen', positionen: [{ satz_bp: 700, brutto_cent: 5350 }] } })).json.code, 'bereits_zugeordnet');
  assert.deepEqual(pos(u.fs.lies(P('e1')).steuer), vorher);
  // ohne neue Aufteilung oder zu einem anderen Verkauf: abgelehnt
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true })).status, 400);
  assert.deepEqual((await u.rufe('e1', 'o2', { aufteilung_aendern: true, aufteilung: { verteilung: 'brutto_anteil' } })).json.fehler[0].code, 'AUFTEILUNG_AENDERN_NICHT_MOEGLICH');
  const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: { verteilung: 'positionen', positionen: [{ satz_bp: 700, brutto_cent: 5350 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(pos(u.fs.lies(P('e1')).steuer), [[700, -5000, -350]]);
  assert.equal(K.driftStatus({ ...u.fs.lies(P('e1')), id: 'e1' }), 'ok');
  const ohne = umgebung({ o1: ORIG(), e1: ERST(53.5) }, { anteilig: false });
  assert.equal((await ohne.rufe('e1', 'o1', { aufteilung_aendern: true })).status, 400, 'ohne Schalter unbekannter Schlüssel');
});
