// Phase 2, Paket W: Gerüst (rot) für die Teile, die auf den Kern warten. Ohne Endung .test.mjs, damit npm test nicht rot wird.
// Aufruf: node --import ./test/firestore-feldpfad-wache.mjs --test test/geruest-p2-w.mjs
// Wartet auf: W6 null_teil auf Z1/K2.1 (Gutschein-Freigabe mit Bestätigung im Kern), W7 auf K2.1 (Kanal gutschein_einloesung), W8 Buchung je Satz auf Z2 (korrekturVorschlag/korrekturRest),
// W9 auf K1.4 (A_IG_LIEFERUNG/A_AUSFUHR, Lieferung 2). Wer seinen Abschnitt grün macht, zieht ihn in eine eigene test/p2-w*.test.mjs um (Muster P0 geruest-kern30.mjs).
// Grundlage: BP-k3-null-prozent-konzept.md 3.2 bis 4.4, BO 2.8/2.9, BR (4), (5), (7). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerGeruestW0000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % Ware 23,80 plus Mehrzweck-Gutschein 50,00 (Satz offen, Variante A)
const BELEG = () => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99002',
  rechnungsnr: '#4002', buchungstext: 'Shopify-Bestellung #4002 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z' });
const ANG = (art = 'gutschein_mehrzweck') => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_teil: { art, brutto_cent: 5000 } });
let n = 0;
function welt(features = { klaerungsdialog: 'an', k3_null_teil: 'an' }, fest = []) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('b1'), BELEG());
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `gw-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `gz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck };
}

// ── W6 K3-W (wartet auf Z1/K2.1) ───────────────────────────────────────────────────────────────────────────────────
test('W6 Rückfall: ohne Schalter k3_null_teil wie heute (null_teil: 400 ANGABEN_UNGUELTIG, mit Bestätigungsfeld: 400 SCHLUESSEL_UNBEKANNT)', async () => {
  const { klaeren } = welt({ klaerungsdialog: 'an' });
  assert.deepEqual([(await klaeren(ANG())).json.fehler[0].code, (await klaeren(ANG(), { mehrzweck_bestaetigt: true })).json.fehler[0].code], ['ANGABEN_UNGUELTIG', 'SCHLUESSEL_UNBEKANNT']);
});
test('W6: Pflichtbestätigung fehlt → 409 mehrzweck_bestaetigung_fehlt / paragraf_12_3_bestaetigung_fehlt, nichts geschrieben', async () => {
  const { klaeren, fs } = welt();
  assert.equal((await klaeren(ANG())).json.grund, 'mehrzweck_bestaetigung_fehlt');
  assert.equal((await klaeren(ANG('paragraf_12_3'))).json.grund, 'paragraf_12_3_bestaetigung_fehlt');
  assert.equal(fs.lies(P('b1_n0')), undefined);
});
test('W6: Erfolg: zwei Dokumente in EINEM Commit (Original gekürzt auf 23,80 mit A_INLAND_19, Geschwister b1_n0 50,00 mit A_GUTSCHEIN_MEHRZWECK), klaerung_gruppe an beiden, Σ = gesamt_cent', async () => {
  const { klaeren, fs } = welt();
  fs.log.commits = 0;
  const r = await klaeren(ANG(), { mehrzweck_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.log.commits, 1);
  const o = fs.lies(P('b1')); const g = fs.lies(P('b1_n0'));
  assert.deepEqual([o.betrag, o.steuer.steuerfall, o.klaerung_gruppe.rolle, o.klaerung_gruppe.gesamt_cent], [23.8, 'A_INLAND_19', 'rest', 7380]);
  assert.deepEqual([g.betrag, g.steuer.steuerfall, g.klaerung_gruppe.rolle, g.klaerung_gruppe.id, g.plattform_ref], [50, 'A_GUTSCHEIN_MEHRZWECK', 'null', 'b1', undefined]);
  assert.equal(r.json.geschwister_id, 'b1_n0');
  for (const d of [o, g]) assert.equal(K.driftStatus({ ...d, id: 'x' }), 'ok');
});
test('W6: Festschreibung eines der Zeiträume (USt Q4 oder EÜR 10) → GESPERRT für beide, nichts geschrieben', async () => {
  for (const f of ['ust-2026-Q4', 'euer-2026-10']) {
    const { klaeren, fs } = welt(undefined, [f]);
    const r = await klaeren(ANG(), { mehrzweck_bestaetigt: true });
    assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'GESPERRT'], f);
    assert.equal(fs.lies(P('b1_n0')), undefined);
  }
});
test('W6 Rücknahme: stellt das Original (betrag 73,80) her und löscht das Geschwister in einem Commit; Geschwister verändert → gruppe_veraendert; fehlt → Original trotzdem her (Audit geschwister_fehlt)', async () => {
  let w = welt(); await w.klaeren(ANG(), { mehrzweck_bestaetigt: true });
  assert.equal((await w.zurueck()).status, 200);
  assert.equal(w.fs.lies(P('b1')).betrag, 73.8); assert.equal(w.fs.lies(P('b1_n0')), undefined);
  w = welt(); await w.klaeren(ANG(), { mehrzweck_bestaetigt: true });
  w.fs.setze(P('b1_n0'), { ...w.fs.lies(P('b1_n0')), betrag: 49 });
  assert.equal((await w.zurueck()).json.grund, 'gruppe_veraendert');
  w = welt(); await w.klaeren(ANG(), { mehrzweck_bestaetigt: true });
  w.fs.loesche(P('b1_n0'));
  assert.equal((await w.zurueck()).status, 200);
  const a = w.fs.pfade(`users/${UID}/audit_v2/`).map((p) => w.fs.lies(p)).find((x) => x.aktion === 'beleg_klaerung_zuruecknehmen');
  assert.equal(a.details.geschwister_fehlt, true);
});

// ── W7 K3-E (wartet auf K2.1: Kanal gutschein_einloesung) ──────────────────────────────────────────────────────────
test('W7: Shopify-Bestellung, teils mit vorher gebuchtem Mehrzweck-Gutschein bezahlt: Zahlung des Gutschein-Teils mit Kanal gutschein_einloesung, EÜR zählt nur den Rest', async () => {
  assert.ok(K.KANAELE.includes('gutschein_einloesung'), 'wartet auf K2.1');
});

// ── W8 P4 Buchung (wartet auf Z2) ───────────────────────────────────────────────────────────────────────────────────
test('W8: korrekturBauen mit Schalter erstattung_anteilig nimmt ein Original mit 19 und 7 % an (Vorschlag bestätigt), letzte Teilerstattung schließt auf den Cent, nie über das Original', async () => {
  assert.equal(typeof K.korrekturVorschlag, 'function');
  assert.notEqual(K.korrekturVorschlag({ positionen: [{ satz_bp: 1900, netto_cent: 2000, ust_cent: 380 }, { satz_bp: 700, netto_cent: 1000, ust_cent: 70 }] }, 1000, { verteilung: 'brutto_anteil' }), null, 'wartet auf Z2');
});

// ── W9 K7 (wartet auf K1.4, Lieferung 2) ────────────────────────────────────────────────────────────────────────────
test('W9: beleg_klaeren mit steuerwahl ig_lieferung verlangt USt-IdNr., eigene USt-IdNr. und Gelangensnachweis (Pflichtbestätigungen); Kleinunternehmer nie', async () => {
  assert.ok(K.STEUERFAELLE && Object.hasOwn(K.STEUERFAELLE, 'A_IG_LIEFERUNG'), 'wartet auf K1.4');
});
