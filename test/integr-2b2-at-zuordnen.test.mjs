// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung AT: Worker-Aufträge aus dem App-Bericht (Korrektur AQ): erstattung_zuordnen nimmt bei Drift die neue Zuordnung an (1), GESPERRT liefert periode_id (2),
// Altfälle OHNE Kennzeichen erstattung:true nur auf ausdrückliche Bestätigung je Beleg (3, S6). Echter Kern, In-Memory-Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { steuerGueltig, driftStatus } from '../regel/drift.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerZuordnen0000000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1', ...extra });
const ERST = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung', ...extra });
// Altfall: von Hand oder aus einem früheren Stand, ohne die Felder erstattung, korrektur_art, erstattung_status
const ALTFALL = (extra = {}) => { const { erstattung, korrektur_art, erstattung_status, erstattung_grund, datum, ...rest } = ERST(); return { ...rest, buchungstext: 'Stripe Rückerstattung re_1 zu pi_1', ...extra }; }; // eslint-disable-line no-unused-vars
let n = 0;
const P = (id) => `users/${UID}/dokumente/${id}`;
function umgebung(belege, { fest = [] } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an', erstattung_altfall: 'an' } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `zu-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const fehlerCode = (r) => r.json.fehler && r.json.fehler[0].code;
const audits = (fs, aktion) => fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).filter((x) => x.aktion === aktion);

// ── 1: Drift ──────────────────────────────────────────────────────────────────────────────────────────────
test('Drift (App-Auftrag 1): ein zugeordneter Beleg, dessen Altfelder sich geändert haben (driftStatus veraltet), nimmt die neue Zuordnung an statt BEREITS_ZUGEORDNET (updateTime-Vorbedingung, Audit, Wächter wieder gültig); ohne Drift bleibt es bei BEREITS_ZUGEORDNET', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST() });
  assert.equal((await rufe('e1', 'o1')).status, 200);
  // ohne Drift: andere Zuordnung abgelehnt (wie bisher)
  const r0 = await rufe('e1', 'o2');
  assert.equal(r0.status, 409);
  assert.equal(fehlerCode(r0), 'BEREITS_ZUGEORDNET');
  // Altfeld geändert (z. B. im Belegarchiv): der Wächter passt nicht mehr
  fs.setze(P('e1'), { ...fs.lies(P('e1')), ust_unklar: true });
  assert.equal(driftStatus(fs.lies(P('e1'))), 'veraltet');
  const r = await rufe('e1', 'o2');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zugeordnet');
  const e = fs.lies(P('e1'));
  assert.equal(e.ursprung_id, 'o2');
  assert.equal(e.steuer.bezug.korrigiert_beleg_id, 'o2');
  assert.equal(e.erstattung_status, 'zugeordnet');
  assert.equal(steuerGueltig(e, 'e1', PROFIL).gueltig, true, 'Wächter wieder gültig');
  assert.equal(audits(fs, 'erstattung_zuordnen').length, 2, 'jede Zuordnung ist protokolliert');
});

test('Drift: dieselbe Zuordnung bei Drift wird neu gebaut (nicht bereits_zugeordnet), die alte Einstufung steht im Protokoll; ein Zeitraum, in dem die alte Zuordnung wirkt, bleibt gesperrt', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST() });
  await rufe('e1', 'o1');
  fs.setze(P('e1'), { ...fs.lies(P('e1')), ust_unklar: true });
  const r = await rufe('e1', 'o1');
  assert.equal(r.json.code, 'zugeordnet');
  assert.equal(driftStatus(fs.lies(P('e1'))), 'ok');
  // Festschreibung des Zeitraums, in dem die bisherige Zuordnung wirkt: nichts still ändern
  const u = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST() });
  await u.rufe('e1', 'o1');
  u.fs.setze(P('e1'), { ...u.fs.lies(P('e1')), ust_unklar: true });
  u.fs.setze(`users/${UID}/festschreibung/ust-2026-Q2`, { status: 'festgeschrieben' });
  const g = await u.rufe('e1', 'o2');
  assert.equal(g.status, 409);
  assert.equal(fehlerCode(g), 'GESPERRT');
});

// ── 2: periode_id ─────────────────────────────────────────────────────────────────────────────────────────
test('GESPERRT (App-Auftrag 2): die Antwort nennt den festgeschriebenen Zeitraum als periode_id (ust vor euer), beim Pfad über korrekturBauen und beim Pfad über den bisherigen Steuerteil', async () => {
  const a = umgebung({ o1: ORIG(), e1: ERST() }, { fest: ['ust-2026-Q2'] });
  const r = await a.rufe('e1', 'o1');
  assert.equal(fehlerCode(r), 'GESPERRT');
  assert.equal(r.json.periode_id, 'ust-2026-Q2');
  assert.equal(r.json.grund, 'zeitraum_festgeschrieben');
  const b = umgebung({ o1: ORIG(), e1: ERST() }, { fest: ['euer-2026-05', 'ust-2026-Q2'] });
  assert.equal((await b.rufe('e1', 'o1')).json.periode_id, 'ust-2026-Q2', 'ust vor euer');
  const c = umgebung({ o1: ORIG(), e1: ERST() }, { fest: ['euer-2026-05'] });
  const rc = await c.rufe('e1', 'o1');
  assert.equal(fehlerCode(rc), 'GESPERRT');
  assert.match(rc.json.periode_id, /^(ust|euer)-\d{4}-(0[1-9]|1[0-2]|Q[1-4])$/);
  // anderer Pfad: bisheriger Steuerteil wirkt in einem festgeschriebenen Zeitraum (Neuzuordnung bei Drift)
  const d = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST() });
  await d.rufe('e1', 'o1');
  d.fs.setze(P('e1'), { ...d.fs.lies(P('e1')), ust_unklar: true });
  d.fs.setze(`users/${UID}/festschreibung/ust-2026-Q2`, { status: 'festgeschrieben' });
  const rd = await d.rufe('e1', 'o2');
  assert.equal(fehlerCode(rd), 'GESPERRT');
  assert.equal(rd.json.periode_id, 'ust-2026-Q2');
  // andere Ablehnungen tragen keine periode_id
  const e = umgebung({ o1: ORIG({ deleted: true }), e1: ERST() });
  assert.equal((await e.rufe('e1', 'o1')).json.periode_id, undefined);
});

// ── 3: Altfälle (S6) ──────────────────────────────────────────────────────────────────────────────────────
test('Altfall (App-Auftrag 3, S6): ohne Kennzeichen erstattung:true bleibt KEINE_ERSTATTUNG, auch wenn der Text nach Erstattung aussieht; nie automatisch, nur mit altfall_bestaetigt: true je Beleg', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), a1: ALTFALL() });
  const r = await rufe('a1', 'o1');
  assert.equal(r.status, 409);
  assert.equal(fehlerCode(r), 'KEINE_ERSTATTUNG');
  assert.equal(fs.lies(P('a1')).steuer, undefined, 'nichts geschrieben');
  const r2 = await rufe('a1', 'o1', { altfall_bestaetigt: false });
  assert.equal(fehlerCode(r2), 'KEINE_ERSTATTUNG');
  const r3 = await rufe('a1', 'o1', { altfall_bestaetigt: 'ja' });
  assert.equal(r3.status, 400, 'nur der Wert true gilt als Bestätigung');
  assert.equal(fs.lies(P('a1')).steuer, undefined);
});

test('Altfall mit Bestätigung: wird wie eine Erstattung zugeordnet (Korrekturbeleg), schreibt zusätzlich erstattung:true, korrektur_art und datum; Audit nennt den Altfall; Altfelder bleiben, Wächter gültig', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), a1: ALTFALL() });
  const r = await rufe('a1', 'o1', { altfall_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zugeordnet');
  const e = fs.lies(P('a1'));
  assert.equal(e.erstattung, true);
  assert.equal(e.korrektur_art, 'erstattung');
  assert.equal(e.datum, '2026-05-12');
  assert.equal(e.erstattung_status, 'zugeordnet');
  assert.equal(e.ursprung_id, 'o1');
  assert.equal(e.steuer.beleg_art, 'gutschrift_erteilt');
  assert.equal(e.steuer.bezug.korrigiert_beleg_id, 'o1');
  assert.deepEqual(e.steuer.rueckzahlung, { datum: '2026-05-12', betrag_cent: 5950 });
  for (const k of ['typ', 'betrag', 'mwst_satz', 'bezahlt', 'bezahlt_am', 'buchungstext', 'name']) assert.equal(e[k], ALTFALL()[k], k);
  assert.equal(steuerGueltig(e, 'a1', PROFIL).gueltig, true);
  const a = audits(fs, 'erstattung_zuordnen')[0];
  assert.equal(a.details.altfall, true);
  // dieselbe Zuordnung noch einmal: bereits_zugeordnet (der Beleg trägt jetzt das Kennzeichen)
  assert.equal((await rufe('a1', 'o1', { altfall_bestaetigt: true })).json.code, 'bereits_zugeordnet');
});

test('Altfall: vorsichtig bei Zweifel. Text ohne Erstattungswort, Rückbuchung (chargeback), Einnahme, andere Quelle als Plattform, Mehrwertsteuer-Satz, bereits Markierung ohne Kennzeichen: nicht geöffnet, nichts geschrieben', async () => {
  const faelle = [
    [ALTFALL({ buchungstext: 'Stripe Gebühr Oktober' }), 'KEINE_ERSTATTUNG'],
    [ALTFALL({ buchungstext: 'Stripe chargeback dp_1 zu pi_1' }), 'ZUORDNUNG_ABGELEHNT'],
    [ALTFALL({ typ: 'rechnung_ausgehend' }), 'KEINE_ERSTATTUNG'],
    [ALTFALL({ quelle: 'manuell' }), 'KEINE_ERSTATTUNG'],
    [ALTFALL({ mwst_satz: '19' }), 'KEINE_ERSTATTUNG'],
    [ALTFALL({ deleted: true }), 'KEINE_ERSTATTUNG'],
    [ALTFALL({ erstattung_status: 'zugeordnet' }), 'KEINE_ERSTATTUNG'],
  ];
  for (const [a, code] of faelle) {
    const { fs, rufe } = umgebung({ o1: ORIG(), a1: a });
    const r = await rufe('a1', 'o1', { altfall_bestaetigt: true });
    assert.equal(r.status, 409, JSON.stringify(a));
    assert.equal(fehlerCode(r), code, JSON.stringify(a));
    assert.equal(fs.lies(P('a1')).steuer, undefined);
    assert.equal(fs.lies(P('a1')).erstattung, undefined, 'Kennzeichen nicht geschrieben');
  }
});

test('Altfall: die Bestätigung öffnet nur Belege ohne Kennzeichen; für Belege mit Kennzeichen ändert sie nichts; festgeschriebener Zeitraum bleibt GESPERRT mit periode_id', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST() });
  assert.equal((await rufe('e1', 'o1', { altfall_bestaetigt: true })).json.code, 'zugeordnet');
  assert.equal(fs.lies(P('e1')).erstattung, true);
  const u = umgebung({ o1: ORIG(), a1: ALTFALL() }, { fest: ['ust-2026-Q2'] });
  const r = await u.rufe('a1', 'o1', { altfall_bestaetigt: true });
  assert.equal(fehlerCode(r), 'GESPERRT');
  assert.equal(r.json.periode_id, 'ust-2026-Q2');
  assert.equal(u.fs.lies(P('a1')).erstattung, undefined);
});
