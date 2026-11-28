// Integrationen Stufe 2b-I, Korrekturrunde M2: Worker-Aktion POST /migration { aktion: 'erstattung_zuordnen' } (Worker-Teil von S5). Echter Kern, In-Memory-Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { steuerGueltig } from '../regel/drift.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerZuordnen0000000001';
const FREMD = 'nutzerZuordnen0000000099';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1', ...extra });
const ERST = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung', ...extra });
let n = 0;
const P = (id, uid = UID) => `users/${uid}/dokumente/${id}`;
function umgebung(belege, { features = { erstattung_korrektur: 'an' }, kern = 'an', agb = true, profil = PROFIL, fremd = {}, fest = [] } = {}) {
  const fs = fakeFirestore();
  if (features) fs.setze('config/features', { kern_max: kern, features });
  if (agb) fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const [id, d] of Object.entries(fremd)) fs.setze(P(id, FREMD), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `zu-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const fehlerCode = (r) => r.json.fehler && r.json.fehler[0].code;
const grund = (r) => r.json.grund;

test('Erfolg: Erstattung ohne Bezug wird dem gewählten Verkauf zugeordnet, Korrekturbeleg wie bei S3, Altfelder bleiben, Marker aktualisiert, Audit-Eintrag, Drift-Wächter gültig', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST() });
  const r = await rufe('e1', 'o1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zugeordnet');
  const e = fs.lies(P('e1'));
  assert.equal(e.erstattung_status, 'zugeordnet');
  assert.equal(e.erstattung_grund, undefined, 'Grund gelöscht');
  assert.equal(e.ursprung_id, 'o1');
  assert.equal(e.schema_version, 2);
  assert.equal(e.steuer.beleg_art, 'gutschrift_erteilt');
  assert.equal(e.steuer.bezug.korrigiert_beleg_id, 'o1');
  assert.equal(e.steuer.bezug.plattform_ref, 'stripe:pi_1');
  assert.deepEqual(e.steuer.rueckzahlung, { datum: '2026-05-12', betrag_cent: 5950 });
  for (const k of ['typ', 'betrag', 'mwst_satz', 'bezahlt', 'bezahlt_am', 'buchungstext', 'name']) assert.equal(e[k], ERST()[k], k);
  assert.equal(steuerGueltig(e, 'e1', PROFIL).gueltig, true);
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'erstattung_zuordnen');
  assert.ok(audit, 'Audit-Eintrag');
  assert.equal(audit.details.erstattung_id, 'e1');
  assert.equal(audit.details.ursprung_id, 'o1');
  assert.equal(/59[.,]5|5950/.test(JSON.stringify(audit.details) + JSON.stringify(audit.nachher_hash)), false, 'keine Beträge im Protokoll (Klartext nur IDs, Steuerfall und Belegart)');
});

test('Wiederholung: dieselbe Zuordnung noch einmal = bereits_zugeordnet ohne Schreiben; eine andere Zuordnung zu einer schon zugeordneten Erstattung = 409 BEREITS_ZUGEORDNET', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST() });
  await rufe('e1', 'o1');
  const vorher = JSON.stringify(fs.lies(P('e1')));
  const r2 = await rufe('e1', 'o1');
  assert.equal(r2.status, 200);
  assert.equal(r2.json.code, 'bereits_zugeordnet');
  assert.equal(JSON.stringify(fs.lies(P('e1'))), vorher);
  const r3 = await rufe('e1', 'o2');
  assert.equal(r3.status, 409);
  assert.equal(fehlerCode(r3), 'BEREITS_ZUGEORDNET');
});

test('Falsches Original: andere Plattform, gelöscht, Erstattung als Original, Original später bezahlt, Satz offen, Fremdwährung: 409 ZUORDNUNG_ABGELEHNT mit Grund, nichts geschrieben', async () => {
  const faelle = [
    [{ quelle: 'shopify_webhook' }, 'original_ungueltig'], [{ deleted: true }, 'original_ungueltig'], [{ typ: 'rechnung_eingehend' }, 'original_ungueltig'],
    [{ bezahlt_am: '2026-06-01' }, 'original_nach_erstattung'], [{ mwst_satz: 'keine', kategorie: undefined }, 'original_satz_unklar'], [{ bezahlt: false }, 'original_nicht_bezahlt'],
    [{ buchungstext: 'Fremdwährung: 50,00 USD, nicht in Euro umgerechnet, bitte prüfen.' }, 'fremdwaehrung'],
  ];
  for (const [extra, g] of faelle) {
    const { fs, rufe } = umgebung({ o1: ORIG(extra), e1: ERST() });
    const r = await rufe('e1', 'o1');
    assert.equal(r.status, 409, JSON.stringify(extra));
    assert.equal(fehlerCode(r), 'ZUORDNUNG_ABGELEHNT');
    assert.equal(grund(r), g, JSON.stringify(extra));
    assert.equal(fs.lies(P('e1')).steuer, undefined);
  }
});

test('Summe zu hoch: brutto über dem Ursprungsentgelt wird abgelehnt (ueber_ursprungsentgelt); 50 + 50 auf 100 gehen seit der Restbetragsregel (Stufe 2b-II, K9), ein dritter Teil nicht', async () => {
  let u = umgebung({ o1: ORIG(), e1: ERST({ betrag: 150 }) });
  let r = await u.rufe('e1', 'o1');
  assert.equal(grund(r), 'ueber_ursprungsentgelt');
  // 100 € (19 %): 50 und 50 sind Korrekturbelege (der zweite nimmt den Rest), ein weiterer Cent nicht mehr
  u = umgebung({ o1: ORIG({ betrag: 100, betrag_netto: 84.03 }), e1: ERST({ betrag: 50 }), e2: ERST({ betrag: 50, plattform_ref: 'stripe:re_2' }), e3: ERST({ betrag: 0.01, plattform_ref: 'stripe:re_3' }) });
  r = await u.rufe('e1', 'o1');
  assert.equal(r.json.code, 'zugeordnet', JSON.stringify(r.json));
  r = await u.rufe('e2', 'o1');
  assert.equal(r.json.code, 'zugeordnet', JSON.stringify(r.json));
  r = await u.rufe('e3', 'o1');
  assert.equal(r.status, 409);
  assert.equal(grund(r), 'ueber_ursprungsentgelt');
  assert.equal(u.fs.lies(P('e3')).steuer, undefined);
});

test('Fremdes Konto: ein Beleg, der nur unter einer anderen UID liegt, wird nicht gefunden (404), nichts geschrieben', async () => {
  const { fs, rufe } = umgebung({ e1: ERST() }, { fremd: { o9: ORIG() } });
  const r = await rufe('e1', 'o9');
  assert.equal(r.status, 404);
  assert.equal(fehlerCode(r), 'URSPRUNG_FEHLT');
  const r2 = await rufe('e9', 'o9');
  assert.equal(r2.status, 404);
  assert.equal(fehlerCode(r2), 'ERSTATTUNG_FEHLT');
  assert.equal(fs.lies(P('e1')).steuer, undefined);
});

test('Keine Erstattung (Einnahme, ohne Markierung): 409 KEINE_ERSTATTUNG; Schlüssel unbekannt, IDs gleich oder ungültig: 400', async () => {
  const { rufe } = umgebung({ o1: ORIG(), o2: ORIG(), e1: ERST({ erstattung: undefined }) });
  assert.equal(fehlerCode(await rufe('o2', 'o1')), 'KEINE_ERSTATTUNG');
  assert.equal(fehlerCode(await rufe('e1', 'o1')), 'KEINE_ERSTATTUNG');
  assert.equal((await rufe('e1', 'e1')).status, 400);
  assert.equal((await rufe('e1', 'o1', { extra: 1 })).status, 400);
  assert.equal((await rufe('e1/..', 'o1')).status, 400);
});

test('Schalter aus, ohne AGB oder kern_max aus: 503 VORUEBERGEHEND_ABGESCHALTET, nichts geschrieben', async () => {
  for (const opt of [{ features: {} }, { features: null }, { agb: false }, { kern: 'aus' }]) {
    const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST() }, opt);
    const r = await rufe('e1', 'o1');
    assert.equal(r.status, 503, JSON.stringify(opt));
    assert.equal(fs.lies(P('e1')).steuer, undefined);
  }
});

test('Zeitraum der Rückzahlung festgeschrieben: 409 GESPERRT (grund zeitraum_festgeschrieben), nichts geschrieben; Profil nicht bestätigt: 409', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST() }, { fest: ['ust-2026-Q2'] });
  const r = await rufe('e1', 'o1');
  assert.equal(r.status, 409);
  assert.equal(fehlerCode(r), 'GESPERRT');
  assert.equal(grund(r), 'zeitraum_festgeschrieben');
  assert.equal(fs.lies(P('e1')).steuer, undefined);
  const u2 = umgebung({ o1: ORIG(), e1: ERST() }, { profil: null });
  assert.equal(fehlerCode(await u2.rufe('e1', 'o1')), 'PROFIL_NICHT_BESTAETIGT');
});

test('Kleinunternehmer (Stufe 2b-II, K10): Original und Rückzahlung im Status ku wird ein Korrekturbeleg A_KU (Kz 183, kein USt-Teil); Statuswechsel zwischen Verkauf und Rückzahlung bleibt status_nicht_regel', async () => {
  const ku = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'ku', grund: 'beginn' }] };
  const { fs, rufe } = umgebung({ o1: ORIG({ mwst_satz: 'keine', kategorie: 'Einnahmen steuerfrei', betrag_netto: 119 }), e1: ERST() }, { profil: ku });
  const r = await rufe('e1', 'o1');
  assert.equal(r.json.code, 'zugeordnet', JSON.stringify(r.json));
  const e = fs.lies(P('e1'));
  assert.equal(e.steuer.steuerfall, 'A_KU');
  assert.deepEqual(e.steuer.rueckzahlung, { datum: '2026-05-12', betrag_cent: 5950 });
  assert.equal(steuerGueltig(e, 'e1', ku).gueltig, true);
  // Verkauf als Regelbesteuerter (März), Rückzahlung als Kleinunternehmer (Mai): kein Korrekturbeleg
  const wechsel = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }, { gueltig_ab: '2026-04-01', status: 'ku' }] };
  const u = umgebung({ o1: ORIG(), e1: ERST() }, { profil: wechsel });
  assert.equal(grund(await u.rufe('e1', 'o1')), 'status_nicht_regel');
  // Verkauf als Kleinunternehmer, Rückzahlung als Regelbesteuerter: ebenso
  const w2 = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'ku' }, { gueltig_ab: '2026-04-01', status: 'regel' }] };
  const v = umgebung({ o1: ORIG({ mwst_satz: 'keine', kategorie: 'Einnahmen steuerfrei' }), e1: ERST() }, { profil: w2 });
  assert.equal(grund(await v.rufe('e1', 'o1')), 'status_nicht_regel');
});
