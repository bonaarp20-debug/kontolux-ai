// A6b (Endspurt 06.12.2026, docs/roadmap-endspurt/05-A6b-entwurf.md im App-Repo): zwei Erstattungen eines Verkaufs mit 19 und 7 % gemeinsam neu aufteilen.
// erstattung_zuordnen mit aufteilung_aendern und gemeinsam { erstattung_id, aufteilung }. Rest je Satz ohne beide, zuerst die frühere Rückzahlung, die spätere schließt auf den Cent;
// Summenprobe über den Kern; beide Belege in EINEM commit oder gar nicht; Audit mit zwei Einträgen. Echter Kern, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { steuerGueltig } from '../regel/drift.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerA6bGemeinsam000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const OPT = { regeln: { plattform_erstattung: true } };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % 119,00 und 7 % 53,50 = 172,50
function ORIG(extra = {}) {
  const r = K.normalisiereEingabe({ weg: 'rechnung_v2', richtung: 'ausgang', beleg_art: 'rechnung', positionen: [{ bez: 'Ware 19', netto_cent: 10000, satz_bp: 1900 }, { bez: 'Ware 7', netto_cent: 5000, satz_bp: 700 }],
    steuerwahl: 'inland_19', rechnungsdatum: '2026-03-10', leistung: { von: '2026-03-10', bis: '2026-03-10' }, gegenpartei: { name: 'Kunde' }, zahlungen: [{ datum: '2026-03-10', betrag_cent: 17250, art: 'zahlung', kanal: 'bank' }] }, { profil: PROFIL, stichtag: '2026-11-15' });
  assert.ok(r.beleg, JSON.stringify(r.fehler));
  const legacy = { typ: 'rechnung_ausgehend', betrag: 172.5, betrag_netto: 150, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-03-10', datum: '2026-03-10', quelle: 'shopify_webhook', rechnungsnr: '#1001', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'shopify:1001', ...extra };
  return { ...legacy, schema_version: 2, steuer: { ...r.beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: K.legacyHash(legacy) } } };
}
const ERST = (betrag, nr, tag, extra = {}) => ({ typ: 'rechnung_eingehend', betrag, mwst_satz: 'keine', bezahlt: true, bezahlt_am: tag, datum: tag, quelle: 'shopify_webhook', absender: 'Kunde', createdAt: `${tag}T09:00:00.000Z`,
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: `shopify:refund_${nr}`, erstattung_status: 'ohne_bezug', erstattung_grund: 'original_satz_unklar', buchungstext: `Shopify-Erstattung ${nr}`, ...extra });
let n = 0;
function umgebung(belege, { anteilig = true, fest = [] } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an', ...(anteilig ? { erstattung_anteilig: 'an' } : {}) } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `a6b-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const pos = (st) => st.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]);
const kernAlle = (fs, ids) => K.alleWirkungen(ids.map((id) => K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL, OPT).beleg), PROFIL, OPT);
const minderung = (ws, satz) => ws.filter((w) => w.welt === 'ust' && w.rolle === 'minderung' && w.status === 'berechnet' && w.satz_bp === satz).reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);
const A = (p19, p7) => ({ verteilung: 'positionen', positionen: [...(p19 ? [{ satz_bp: 1900, brutto_cent: p19 }] : []), ...(p7 ? [{ satz_bp: 700, brutto_cent: p7 }] : [])] });
const audits = (fs) => fs.pfade(`users/${UID}/audit_v2/e`).map((p) => fs.lies(p));

// Ausgangslage: e1 50,00 (Mai, nach Bruttoanteil), e2 122,50 (Juli, schließt mit dem Rest). Beide zugeordnet, Verteilung je Satz steht fest.
async function voll({ tag2 = '2026-07-20', fest = [] } = {}) {
  const u = umgebung({ o1: ORIG(), e1: ERST(50, 1, '2026-05-12'), e2: ERST(122.5, 2, tag2) });
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  assert.equal((await u.rufe('e2', 'o1')).status, 200);
  for (const f of fest) u.fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  return u;
}

test('A6b Vorbedingung: einzeln lässt sich die Verteilung einer voll erstatteten Bestellung nicht ändern (aufteilung_ungueltig)', async () => {
  const u = await voll();
  const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500) });
  assert.deepEqual([r.status, r.json.grund], [409, 'aufteilung_ungueltig']);
});

test('A6b: gemeinsam neu aufgeteilt; frühere zuerst, spätere schließt auf den Cent; Summe der Minderungen = Original je Satz; Wächter gültig; Audit mit zwei Einträgen', async () => {
  for (const [offen, partner, a1, a2] of [['e1', 'e2', A(1500, 3500), A(10400, 1850)], ['e2', 'e1', A(10400, 1850), A(1500, 3500)]]) {
    const u = await voll();
    const vorAudit = audits(u.fs).length;
    const r = await u.rufe(offen, 'o1', { aufteilung_aendern: true, aufteilung: a1, gemeinsam: { erstattung_id: partner, aufteilung: a2 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.code, 'zugeordnet');
    assert.equal(r.json.gemeinsam_id, partner);
    const e1 = u.fs.lies(P('e1')); const e2 = u.fs.lies(P('e2'));
    const v1 = K.korrekturVorschlag(ORIG().steuer, 5000, { verteilung: 'positionen', positionen: [{ index: 0, brutto_cent: 1500 }, { index: 1, brutto_cent: 3500 }] });
    assert.deepEqual(pos(e1.steuer), v1.teile.map((t) => [t.satz_bp, -t.netto_cent, -t.ust_cent]), 'e1 (früher): Steuer aus Brutto gerundet');
    assert.deepEqual(pos(e2.steuer), v1.rest_danach.map((t) => [t.satz_bp, -t.netto_cent, -t.ust_cent]), 'e2 (später): genau der Rest');
    for (const [id, d] of [['e1', e1], ['e2', e2]]) {
      assert.equal(steuerGueltig(d, id, PROFIL, OPT).gueltig, true, id);
      assert.equal(K.driftStatus({ ...d, id }), 'ok', id);
      assert.deepEqual(d.erstattung_aufteilung, { verteilung: 'positionen', quelle: 'bestaetigt' });
      assert.equal(d.steuer.bezug.korrigiert_beleg_id, 'o1');
    }
    const ws = kernAlle(u.fs, ['o1', 'e1', 'e2']);
    assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'), 'nichts ausgeschlossen');
    assert.deepEqual(minderung(ws, 1900), [-10000, -1900]);
    assert.deepEqual(minderung(ws, 700), [-5000, -350]);
    const neu = audits(u.fs).slice(vorAudit);
    assert.equal(neu.length, 2, 'zwei Audit-Einträge in einer Kette');
    assert.deepEqual(neu.map((x) => [x.aktion, x.details.erstattung_id, x.details.gemeinsam_mit]), [['erstattung_zuordnen', 'e1', 'e2'], ['erstattung_zuordnen', 'e2', 'e1']]);
    assert.equal(neu[1].prev_hash, neu[0].hash);
  }
});

test('A6b: nicht voll erstattet (beide frei): je Satz nie über den Rest; Summe falsch oder über dem Rest → 409, NICHTS geschrieben (auch der erste Beleg nicht)', async () => {
  const u = umgebung({ o1: ORIG(), e1: ERST(30, 1, '2026-05-12'), e2: ERST(40, 2, '2026-05-14') });
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  assert.equal((await u.rufe('e2', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  const vorher = [pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)];
  for (const [a1, a2, grund] of [[A(3000, 0), A(1000, 2900), 'aufteilung_ungueltig'], [A(0, 3000), A(0, 4000), 'aufteilung_ungueltig'], [A(0, 3000), A(1600, 2400), 'aufteilung_ungueltig']]) {
    const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: a1, gemeinsam: { erstattung_id: 'e2', aufteilung: a2 } });
    assert.deepEqual([r.status, r.json.grund], [409, grund], JSON.stringify([a1, a2]));
    assert.deepEqual([pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)], vorher, 'unverändert');
  }
  const ok = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(0, 3000), gemeinsam: { erstattung_id: 'e2', aufteilung: A(1650, 2350) } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.deepEqual(pos(u.fs.lies(P('e1')).steuer).map((p) => p[0]), [700]);
  const ws = kernAlle(u.fs, ['o1', 'e1', 'e2']);
  assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'));
});

test('A6b Eingabe: gemeinsam nur mit aufteilung_aendern, Positionen und Schalter; Partner gleich, fremd, ohne Aufteilung oder anderer Verkauf → abgelehnt, nichts geschrieben', async () => {
  const u = await voll();
  const g = { erstattung_id: 'e2', aufteilung: A(10400, 1850) };
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: A(1500, 3500), gemeinsam: g })).status, 400, 'ohne aufteilung_aendern');
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: { verteilung: 'brutto_anteil' }, gemeinsam: g })).status, 400, 'erste nicht nach Positionen');
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'e2', aufteilung: { verteilung: 'brutto_anteil' } } })).status, 400);
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'e1', aufteilung: A(10400, 1850) } })).status, 400, 'Partner = selbst');
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'o1', aufteilung: A(10400, 1850) } })).status, 400, 'Partner = Verkauf');
  assert.equal((await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { ...g, x: 1 } })).status, 400);
  const fehlt = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'eX', aufteilung: A(10400, 1850) } });
  assert.equal(fehlt.json.fehler[0].code, 'AUFTEILUNG_AENDERN_NICHT_MOEGLICH');
  const vorher = [u.fs.lies(P('e1')), u.fs.lies(P('e2'))];
  for (const aenderung of [{ erstattung_aufteilung: undefined }, { deleted: true }, { fremd: { waehrung: 'USD', betrag_cent: 13000 } }, { ursprung_id: 'o9', steuer: { ...vorher[1].steuer, bezug: { ...vorher[1].steuer.bezug, korrigiert_beleg_id: 'o9' } } }]) {
    const b = { ...vorher[1], ...aenderung };
    for (const k of Object.keys(aenderung)) if (aenderung[k] === undefined) delete b[k];
    u.fs.setze(P('e2'), b);
    const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: g });
    assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'AUFTEILUNG_AENDERN_NICHT_MOEGLICH'], JSON.stringify(Object.keys(aenderung)));
    assert.deepEqual(pos(u.fs.lies(P('e1')).steuer), pos(vorher[0].steuer));
  }
  const ohne = umgebung({ o1: ORIG(), e1: ERST(50, 1, '2026-05-12') }, { anteilig: false });
  assert.equal((await ohne.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: g })).status, 400, 'ohne Schalter unbekannter Schlüssel');
});

test('A6b Festschreibung: alter oder neuer Wirkzeitraum der ZWEITEN Erstattung festgeschrieben → 409 GESPERRT mit Zeitraum, beide unverändert', async () => {
  const u = await voll({ fest: ['ust-2026-Q3'] });
  const vorher = [pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)];
  const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'e2', aufteilung: A(10400, 1850) } });
  assert.deepEqual([r.status, r.json.fehler[0].code, r.json.grund], [409, 'GESPERRT', 'zeitraum_festgeschrieben'], JSON.stringify(r.json));
  assert.equal(r.json.periode_id, 'ust-2026-Q3');
  assert.deepEqual([pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)], vorher);
});

test('A6b parallel: ändert sich die ZWEITE Erstattung zwischen Lesen und Schreiben, wird nichts geschrieben (409 PARALLELER_AUFRUF), auch nicht die erste', async () => {
  const u = await voll();
  const vorher = [pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)];
  u.fs.haken.vorCommit = async (writes, api) => { u.fs.haken.vorCommit = null; await new Promise((r) => setTimeout(r, 2)); api.setze(P('e2'), { ...api.lies(P('e2')), buchungstext: 'geändert' }); };
  const r = await u.rufe('e1', 'o1', { aufteilung_aendern: true, aufteilung: A(1500, 3500), gemeinsam: { erstattung_id: 'e2', aufteilung: A(10400, 1850) } });
  assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'PARALLELER_AUFRUF'], JSON.stringify(r.json));
  assert.deepEqual([pos(u.fs.lies(P('e1')).steuer), pos(u.fs.lies(P('e2')).steuer)], vorher);
});

test('A6b drei Erstattungen: die dritte bleibt fest und zählt beim Rest mit; zwei werden gemeinsam neu verteilt, Summe = Original je Satz', async () => {
  const u = umgebung({ o1: ORIG(), e1: ERST(50, 1, '2026-05-12'), e2: ERST(70, 2, '2026-05-14'), e3: ERST(52.5, 3, '2026-06-02') });
  assert.equal((await u.rufe('e1', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  assert.equal((await u.rufe('e2', 'o1', { aufteilung: { verteilung: 'brutto_anteil' } })).status, 200);
  assert.equal((await u.rufe('e3', 'o1')).status, 200);
  const e3 = pos(u.fs.lies(P('e3')).steuer);
  const r19 = 11900 + e3.filter((p) => p[0] === 1900).reduce((a, p) => a + p[1] + p[2], 0);
  const r7 = 5350 + e3.filter((p) => p[0] === 700).reduce((a, p) => a + p[1] + p[2], 0);
  assert.equal(r19 + r7, 12000);
  const a7 = Math.min(r7, 5000);
  const r = await u.rufe('e2', 'o1', { aufteilung_aendern: true, aufteilung: A(7000 - (r7 - a7), r7 - a7), gemeinsam: { erstattung_id: 'e1', aufteilung: A(5000 - a7, a7) } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(pos(u.fs.lies(P('e3')).steuer), e3, 'dritte unverändert');
  const ws = kernAlle(u.fs, ['o1', 'e1', 'e2', 'e3']);
  assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'));
  assert.deepEqual(minderung(ws, 1900), [-10000, -1900]);
  assert.deepEqual(minderung(ws, 700), [-5000, -350]);
});
