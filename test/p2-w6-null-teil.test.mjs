// Phase 2, Paket W6 (K3-W; BP-k3 3.2, 3.7, 3.8, 4.1–4.3, CI 3.6): Klärung einer Bestellung mit 0-%-Teil (Mehrzweck-Gutschein oder § 12 Abs. 3) in zwei Belege, Schalter k3_null_teil (fehlt = aus).
// Ein Commit für Original (gekürzt), Geschwister <id>_n0 (exists: false) und Audit. Rücknahme beider in einem Commit (Geschwister gelöscht), legacy_hash beider geprüft,
// gruppe_veraendert, geschwister_fehlt. Festschreibung eines Zeitraums eines der Teile sperrt beide. Echter Kern -30 (K2.1: Bestätigung am Dokument), In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerNullTeil0000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % Ware 23,80 plus Mehrzweck-Gutschein 50,00 (Variante A, Satz offen)
const BELEG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99002',
  rechnungsnr: '#4002', buchungstext: 'Shopify-Bestellung #4002 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const ANG = (art = 'gutschein_mehrzweck', pos = [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_cent = 5000) => ({ rechnungsdatum: '2026-10-26', positionen: pos, null_teil: { art, brutto_cent: null_cent } });
const BEST = { mehrzweck_bestaetigt: true };
let n = 0;
function welt(features = { klaerungsdialog: 'an', k3_null_teil: 'an' }, fest = [], beleg = BELEG()) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('b1'), beleg);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}, anfrage = `gw-${String(++n).padStart(6, '0')}`) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: anfrage, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `gz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck };
}
const audits = (fs, aktion) => fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).filter((x) => x.aktion === aktion);
const kern = (fs, ids) => K.alleWirkungen(ids.map((id) => K.belegFuerKern({ ...fs.lies(P(id)), id }, PROFIL).beleg), PROFIL, {});

test('W6 Rückfall: ohne Schalter k3_null_teil wie heute (null_teil: 400 ANGABEN_UNGUELTIG, mit Bestätigungsfeld: 400 SCHLUESSEL_UNBEKANNT), auch wenn der Klärungsdialog aus ist', async () => {
  const { klaeren } = welt({ klaerungsdialog: 'an' });
  assert.deepEqual([(await klaeren(ANG())).json.fehler[0].code, (await klaeren(ANG(), BEST)).json.fehler[0].code], ['ANGABEN_UNGUELTIG', 'SCHLUESSEL_UNBEKANNT']);
  const w = welt({});
  const r = await w.klaeren(ANG());
  assert.deepEqual([r.status, r.json.fehler[0].code], [400, 'ANGABEN_UNGUELTIG']);
});

test('W6: Pflichtbestätigung fehlt → 409 mehrzweck_bestaetigung_fehlt / paragraf_12_3_bestaetigung_fehlt; Art unbekannt → null_art_unzulaessig; Summe ±1 Cent → summe_passt_nicht; ku_einnahme und null_teil → 400; nichts geschrieben', async () => {
  const { klaeren, fs } = welt();
  assert.equal((await klaeren(ANG())).json.grund, 'mehrzweck_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('paragraf_12_3'))).json.grund, 'paragraf_12_3_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('einzweck'), BEST)).json.grund, 'null_art_unzulaessig');
  assert.equal((await klaeren(ANG(undefined, undefined, 5001), BEST)).json.grund, 'summe_passt_nicht');
  assert.equal((await klaeren(ANG(undefined, undefined, 4999), BEST)).json.grund, 'summe_passt_nicht');
  assert.equal((await klaeren({ ...ANG(), ku_einnahme: true, positionen: undefined }, BEST)).status, 400);
  assert.equal(fs.lies(P('b1_n0')), null);
  assert.equal(fs.lies(P('b1')).steuer, undefined);
});

test('W6: Erfolg: zwei Dokumente in EINEM Commit (Original gekürzt auf 23,80 mit A_INLAND_19, Geschwister b1_n0 50,00 mit A_GUTSCHEIN_MEHRZWECK), klaerung_gruppe an beiden, Σ = gesamt_cent; Kern rechnet beide', async () => {
  const { klaeren, fs } = welt();
  fs.log.commits = 0;
  const r = await klaeren(ANG(), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.log.commits, 1);
  const o = fs.lies(P('b1')); const g = fs.lies(P('b1_n0'));
  assert.deepEqual([o.betrag, o.steuer.steuerfall, o.klaerung_gruppe.rolle, o.klaerung_gruppe.gesamt_cent, o.klaerung_gruppe.teile], [23.8, 'A_INLAND_19', 'rest', 7380, ['b1', 'b1_n0']]);
  assert.deepEqual([g.betrag, g.steuer.steuerfall, g.klaerung_gruppe.rolle, g.klaerung_gruppe.id, g.klaerung_gruppe.art, g.plattform_ref, g.plattform_daten], [50, 'A_GUTSCHEIN_MEHRZWECK', 'null', 'b1', 'gutschein_mehrzweck', undefined, undefined]);
  assert.deepEqual([g.rechnungsnr, g.quelle, g.bezahlt_am, g.mwst_satz], ['#4002', 'shopify_webhook', '2026-10-26', 'keine']);
  assert.deepEqual(g.bestaetigung_mehrzweck, { datum: '2026-11-30', text_version: 'k3-1' });
  assert.deepEqual([r.json.geschwister_id, r.json.geschwister_steuerfall], ['b1_n0', 'A_GUTSCHEIN_MEHRZWECK']);
  for (const [id, d] of [['b1', o], ['b1_n0', g]]) assert.equal(K.driftStatus({ ...d, id }), 'ok', id);
  const a = audits(fs, 'beleg_klaeren');
  assert.equal(a.length, 1);
  assert.equal(a[0].details.geschwister_id, 'b1_n0');
});

test('W6: Idempotenz: gleiche anfrage_id → bereits_geklaert (nichts doppelt); andere → nicht_offen; Geschwister existiert schon fremd → geschwister_vorhanden', async () => {
  const w = welt();
  assert.equal((await w.klaeren(ANG(), BEST, 'gw-fest-0001')).status, 200);
  const r = await w.klaeren(ANG(), BEST, 'gw-fest-0001');
  assert.deepEqual([r.status, r.json.code], [200, 'bereits_geklaert']);
  assert.equal((await w.klaeren(ANG(), BEST)).json.grund, 'nicht_offen');
  const v = welt();
  v.fs.setze(P('b1_n0'), { typ: 'rechnung_ausgehend', betrag: 1 });
  assert.equal((await v.klaeren(ANG(), BEST)).json.grund, 'geschwister_vorhanden');
  assert.deepEqual(v.fs.lies(P('b1_n0')), { typ: 'rechnung_ausgehend', betrag: 1 });
});

test('W6: § 12 Abs. 3 mit Bestätigung: Geschwister A_INLAND_0_PV; nur null_teil (keine Positionen): kein Geschwister, das Original bekommt den Steuerfall', async () => {
  let w = welt();
  let r = await w.klaeren(ANG('paragraf_12_3'), { paragraf_12_3_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.fs.lies(P('b1_n0')).steuer.steuerfall, 'A_INLAND_0_PV');
  w = welt(undefined, [], BELEG({ betrag: 50, betrag_netto: 50 }));
  r = await w.klaeren(ANG(undefined, [], 5000), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.fs.lies(P('b1_n0')), null);
  const o = w.fs.lies(P('b1'));
  assert.deepEqual([o.steuer.steuerfall, o.betrag, o.klaerung_gruppe], ['A_GUTSCHEIN_MEHRZWECK', 50, undefined]);
  assert.deepEqual(o.bestaetigung_mehrzweck, { datum: '2026-11-30', text_version: 'k3-1' });
  assert.equal(K.driftStatus({ ...o, id: 'b1' }), 'ok');
});

test('W6: Festschreibung eines der Zeiträume (USt Q4 des Originals oder EÜR Oktober) → GESPERRT für beide, nichts geschrieben', async () => {
  for (const f of ['ust-2026-Q4', 'euer-2026-10']) {
    const { klaeren, fs } = welt(undefined, [f]);
    const r = await klaeren(ANG(), BEST);
    assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'GESPERRT'], f);
    assert.equal(fs.lies(P('b1_n0')), null);
    assert.equal(fs.lies(P('b1')).steuer, undefined);
  }
});

test('W6 Rücknahme: stellt das Original (betrag 73,80, Altfelder, ohne steuer) her und löscht das Geschwister in EINEM Commit; danach wie vorher', async () => {
  const w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.log.commits = 0;
  const r = await w.zurueck();
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.fs.log.commits, 1);
  const o = w.fs.lies(P('b1'));
  assert.deepEqual([o.betrag, o.mwst_satz, o.steuer, o.klaerung_gruppe, o.schema_version], [73.8, 'gemischt', undefined, undefined, undefined]);
  assert.equal(o.buchungstext, BELEG().buchungstext);
  assert.equal(w.fs.lies(P('b1_n0')), null);
  const a = audits(w.fs, 'beleg_klaerung_zuruecknehmen');
  assert.equal(a[0].details.geschwister_id, 'b1_n0');
});

test('W6 Rücknahme: Geschwister verändert (Betrag oder Gruppe) → gruppe_veraendert; Original verändert (legacy_hash) → beleg_veraendert; Geschwister fehlt → Original trotzdem her (Audit geschwister_fehlt)', async () => {
  let w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(P('b1_n0'), { ...w.fs.lies(P('b1_n0')), betrag: 49 });
  assert.equal((await w.zurueck()).json.grund, 'gruppe_veraendert');
  w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(P('b1_n0'), { ...w.fs.lies(P('b1_n0')), klaerung_gruppe: { id: 'b2', rolle: 'null', art: 'gutschein_mehrzweck', gesamt_cent: 7380 } });
  assert.equal((await w.zurueck()).json.grund, 'gruppe_veraendert');
  w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(P('b1'), { ...w.fs.lies(P('b1')), betrag: 23.9 });
  assert.equal((await w.zurueck()).json.grund, 'beleg_veraendert');
  w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.loesche(P('b1_n0'));
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).betrag, 73.8);
  assert.equal(audits(w.fs, 'beleg_klaerung_zuruecknehmen')[0].details.geschwister_fehlt, true);
});

test('W6 Rücknahme: Zeitraum eines der beiden Teile festgeschrieben → GESPERRT; Erstattung am Geschwister → erstattung_verknuepft; beide unverändert', async () => {
  let w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(`users/${UID}/festschreibung/euer-2026-10`, { status: 'festgeschrieben' });
  let r = await w.zurueck();
  assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'GESPERRT']);
  assert.equal(w.fs.lies(P('b1_n0')).betrag, 50);
  w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(P('e1'), { typ: 'rechnung_eingehend', betrag: 10, ursprung_id: 'b1_n0' });
  r = await w.zurueck();
  assert.equal(r.json.grund, 'erstattung_verknuepft');
  assert.equal(w.fs.lies(P('b1')).betrag, 23.8);
});

// Wartet auf Kern-Wunsch W-4 (K1): belegFuerKern übernimmt bestaetigung_mehrzweck und klaerung_gruppe nicht vom Dokument (beleg.js DOK_FELDER_30). Bis dahin schließt der Kern
// das Geschwister aus (mehrzweck_ohne_bestaetigung) und prüft die Gruppe nicht: Schalter k3_null_teil darf vorher nicht an.
test('W6 Kern: beide Teile gerechnet (Kz 81 nur Ware, Mehrzweck Kz 103, nichts ausgeschlossen); Gruppe unvollständig ohne Geschwister', { todo: 'wartet auf Kern-Wunsch W-4 (DOK_FELDER_30)' }, async () => {
  const { klaeren, fs } = welt();
  assert.equal((await klaeren(ANG(), BEST)).status, 200);
  const ws = kern(fs, ['b1', 'b1_n0']);
  assert.ok(!ws.some((w) => w.status && w.status !== 'berechnet'), JSON.stringify(ws.filter((w) => w.status !== 'berechnet').map((w) => [w.beleg_id, w.status, w.hinweis_detail])));
  assert.equal(ws.filter((w) => w.welt === 'ust' && w.kz === 81).reduce((a, w) => a + w.netto_cent, 0), 2000, 'Kz 81 nur der Warenteil');
  assert.equal(ws.filter((w) => w.welt === 'euer' && w.kz === 103).reduce((a, w) => a + w.betrag_cent, 0), 5000, 'Mehrzweck: Kz 103');
  const nur = kern(fs, ['b1']);
  assert.ok(nur.some((w) => w.beleg_id === 'b1' && w.status !== 'berechnet'), 'ohne Geschwister: Gruppe unvollständig');
});

test('W6: Geschwister entsteht parallel zwischen Lesen und Commit → PARALLELER_AUFRUF, Original unverändert (exists: false); Geschwister-Satz geändert → Rücknahme gruppe_veraendert (legacy_hash)', async () => {
  let w = welt();
  w.fs.haken.vorCommit = async (writes, api) => { if (writes.some((x) => x.update && String(x.update.name).endsWith('/b1_n0'))) api.setze(P('b1_n0'), { typ: 'rechnung_ausgehend', betrag: 2 }); };
  const r = await w.klaeren(ANG(), BEST);
  assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'PARALLELER_AUFRUF']);
  assert.equal(w.fs.lies(P('b1')).steuer, undefined);
  assert.equal(w.fs.lies(P('b1_n0')).betrag, 2);
  w = welt(); await w.klaeren(ANG(), BEST);
  w.fs.setze(P('b1_n0'), { ...w.fs.lies(P('b1_n0')), mwst_satz: '19' });
  assert.equal((await w.zurueck()).json.grund, 'gruppe_veraendert');
});

// Gate 1 Teil 2 (05.12.2026): Das Geschwister trug createdAt als Text (App: .toDate() scheitert, Beleg stand unter „heute“) und keinen Namen (App: „Eingehende Rechnung“).
test('Gate 1: Geschwister mit echtem Zeitstempel (Zeit der Bestellung) und Namen; Drift-Wächter ok', async () => {
  const { klaeren, fs } = welt(undefined, [], BELEG({ name: 'Shopify #4002' }));
  const r = await klaeren(ANG(), BEST);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const roh = fs.roheFelder(P('b1_n0'));
  assert.ok(roh.createdAt && roh.createdAt.timestampValue, JSON.stringify(roh.createdAt));
  assert.equal(new Date(roh.createdAt.timestampValue).toISOString(), '2026-10-26T09:00:00.000Z');
  const g = fs.lies(P('b1_n0'));
  assert.equal(g.name, 'Gutschein-Verkauf (Mehrzweck) · Shopify #4002');
  assert.equal(K.driftStatus({ ...g, id: 'b1_n0' }), 'ok');
  const { klaeren: k2, fs: fs2 } = welt();
  assert.equal((await k2(ANG(), BEST)).status, 200);
  assert.equal(fs2.lies(P('b1_n0')).name, 'Gutschein-Verkauf (Mehrzweck) · Bestellung #4002');
});
