// Klärungsweg P2: Worker-Aktion POST /migration { aktion: 'beleg_klaeren' } (Speicherweg des Klärungsdialogs), Schalter 'klaerungsdialog' (Standard aus).
// Echter Kern (Kz 81/86, EÜR, DATEV-Gruppen, Drift-Wächter), In-Memory-Firestore. Keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, versandVorschlag, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { plattformDatenSignieren } from '../regel/plattform-signatur.js';
import { steuerGueltig } from '../regel/drift.js';
import { datevMischsatzGruppen } from '../regel/datev-mischsatz.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerKlaeren00000000001';
const FREMD = 'nutzerKlaeren00000000099';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU_PROFIL = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const P = (id, uid = UID) => `users/${uid}/dokumente/${id}`;
const HINWEIS_A = 'Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.';
// Mischbestellung Variante A, wie der Webhook sie schreibt (Kern-Modus aus: nur Altfelder)
const BELEG_A = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 34.5, betrag_netto: 34.5, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99001',
  buchungstext: `Shopify-Bestellung #4001 · ${HINWEIS_A}`, createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }], ...extra });
let n = 0;
const ENV = { PLATTFORM_DATEN_HMAC_KEY: 'k'.repeat(40) };
function umgebung(belege, { features = { klaerungsdialog: 'an' }, kern = 'schatten', profil = PROFIL, fremd = {}, fest = [], altfest = [] } = {}) {
  const fs = fakeFirestore();
  if (features) fs.setze('config/features', { kern_max: kern, features });
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const [id, d] of Object.entries(fremd)) fs.setze(P(id, FREMD), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  for (const m of altfest) fs.setze(`users/${UID}/monatsabschluesse/${m}`, { festgeschrieben: true });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (beleg_id, angaben, extra = {}) => {
    const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `kl-${String(++n).padStart(6, '0')}`, beleg_id, angaben, bestaetigt: true, ...extra }, ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  const zurueck = async (beleg_id, extra = {}) => {
    const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `zu-${String(++n).padStart(6, '0')}`, beleg_id, bestaetigt: true, ...extra }, ENV, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe, zurueck, deps };
}
const grund = (r) => r.json.grund;
const wirkung = (steuer, kz) => K.belegWirkungen({ schema_version: 2, steuer }, PROFIL).filter((w) => w.welt === 'ust' && w.kz === kz && w.status === 'berechnet');

test('Schalter fehlt, aus oder config nicht lesbar: 503, nichts geschrieben (fail-closed)', async () => {
  for (const features of [{}, { klaerungsdialog: 'aus' }, null, { klaerungsdialog: 'vielleicht' }]) {
    const { fs, rufe } = umgebung({ b1: BELEG_A() }, { features });
    const vorher = JSON.stringify(fs.lies(P('b1')));
    const r = await rufe('b1', ANG());
    assert.equal(r.status, 503, JSON.stringify(features));
    assert.equal(r.json.fehler[0].grund, 'FEATURE_AUS');
    assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
    assert.equal(fs.pfade(`users/${UID}/audit_v2/`).length, 0);
  }
});

test('Erfolg A-Fall: 19 % und 7 %, Kern-Positionen je Satz, Altfelder (gemischt, Netto, datum), Vermerk, Drift gültig, Kz 81/86, EÜR, DATEV-Gruppen', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const r = await rufe('b1', ANG());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'geklaert');
  const d = fs.lies(P('b1'));
  assert.equal(d.schema_version, 2);
  const s = d.steuer;
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.deepEqual(s.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.deepEqual(s.summe, { netto_cent: 3000, ust_cent: 450, brutto_cent: 3450 });
  assert.equal(s.rechnungsdatum, '2026-10-26');
  assert.equal(s.steuerfall_herkunft, 'nutzer');
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.betrag, 34.5);
  assert.equal(d.betrag_netto, 30);
  assert.equal(d.datum, '2026-10-26');
  assert.equal(d.ust_unklar, undefined);
  assert.equal(d.plattform_ref, 'shopify:99001');
  assert.equal(d.bezahlt_am, '2026-10-26');
  assert.ok(!d.buchungstext.includes('bleibt offen'), d.buchungstext);
  assert.match(d.buchungstext, /Von dir bestätigt am 30\.11\.2026/);
  assert.match(d.buchungstext, /Shopify-Bestellung #4001/);
  for (const w of ['Steuerberater', 'korrekt', 'geprüft']) assert.ok(!d.buchungstext.includes(w), w);
  assert.equal(steuerGueltig(d, 'b1', PROFIL).gueltig, true);
  assert.equal(s.migration.legacy_hash, K.legacyHash(d));
  const [k81] = wirkung(s, 81); const [k86] = wirkung(s, 86);
  assert.deepEqual([k81.netto_cent, k81.ust_cent, k86.netto_cent, k86.ust_cent], [2000, 380, 1000, 70]);
  assert.equal(k81.periode, '2026-Q4');
  const euer = K.belegWirkungen({ schema_version: 2, steuer: s }, PROFIL).filter((w) => w.welt === 'euer' && w.status === 'berechnet');
  assert.deepEqual(euer.map((w) => [w.kz, w.betrag_cent]).sort(), [[112, 3000], [140, 450]]);
  const ms = datevMischsatzGruppen(s, 3450);
  assert.ok(ms && !ms.offen);
  assert.equal(ms.gruppen.length, 2);
});

test('Daten für die Rücknahme: vorherige Altfelder, vorheriger Steuerteil und Klärungsangaben stehen am Beleg; Audit-Eintrag ohne Beträge', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  await rufe('b1', ANG());
  const k = fs.lies(P('b1')).steuer.migration.klaerung;
  assert.equal(k.art, 'klaerungsdialog');
  assert.equal(k.am, '2026-11-30T10:00:00.000Z');
  assert.deepEqual(k.legacy_vorher, { mwst_satz: 'gemischt', betrag_netto: 34.5, datum: null, ust_unklar: null, buchungstext: BELEG_A().buchungstext });
  assert.equal(k.vorher_schema_version, 1);
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p)).find((x) => x.aktion === 'beleg_klaeren');
  assert.ok(audit, 'Audit-Eintrag');
  assert.equal(audit.details.beleg_id, 'b1');
  assert.equal(/3450|34[.,]5|2380|1070/.test(JSON.stringify(audit.details) + JSON.stringify(audit.nachher_hash)), false);
});

test('Idempotenz: dieselbe anfrage_id noch einmal = bereits_geklaert ohne Schreiben; eine andere Anfrage auf den geklärten Beleg = nicht_offen', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const id = 'kl-wiederholung-1';
  const r1 = await rufe('b1', ANG(), { anfrage_id: id });
  assert.equal(r1.json.code, 'geklaert');
  const stand = JSON.stringify(fs.lies(P('b1')));
  const audits = fs.pfade(`users/${UID}/audit_v2/`).length;
  const r2 = await rufe('b1', ANG(), { anfrage_id: id });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.code, 'bereits_geklaert');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), stand);
  assert.equal(fs.pfade(`users/${UID}/audit_v2/`).length, audits);
  const r3 = await rufe('b1', ANG());
  assert.equal(r3.status, 409);
  assert.equal(grund(r3), 'nicht_offen');
});

test('Summe: ein Cent zu viel oder zu wenig = abgelehnt; Rundung der Steuer mehr als 1 Cent neben dem Kern = abgelehnt; ohne ust_cent rechnet der Kern', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  let r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2381, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }] }));
  assert.equal(r.status, 409); assert.equal(grund(r), 'summe_passt_nicht');
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2379, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }] }));
  assert.equal(grund(r), 'summe_passt_nicht');
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 383 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }] }));
  assert.equal(grund(r), 'rundung');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] }));
  assert.equal(r.json.code, 'geklaert');
  assert.equal(fs.lies(P('b1')).steuer.summe.ust_cent, 450);
});

test('Rundungstoleranz: ein Cent Abweichung der Plattform-Steuer wird angenommen', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 381 }, { satz_bp: 700, brutto_cent: 1070, ust_cent: 70 }] }));
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(fs.lies(P('b1')).steuer.positionen[0].ust_cent, 381);
});

test('Satzliste nach Datum: 16 % und 5 % (2. Halbjahr 2020), vor 2007, 0 %, unbekannter Satz, doppelter Satz = abgelehnt', async () => {
  const { rufe, fs } = umgebung({ b1: BELEG_A() });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  let r = await rufe('b1', ANG({ rechnungsdatum: '2020-10-26', positionen: [{ satz_bp: 1600, brutto_cent: 2380 }, { satz_bp: 500, brutto_cent: 1070 }] }));
  assert.equal(r.status, 409); assert.ok(['satzliste_datum', 'datum_ungueltig'].includes(grund(r)), grund(r));
  r = await rufe('b1', ANG({ rechnungsdatum: '2020-10-26' }));
  assert.equal(grund(r), 'satzliste_datum', 'auch 19/7 am Tag mit der Liste 16/5 wird nicht geraten');
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 0, brutto_cent: 1070 }] }));
  assert.equal(grund(r), 'null_prozent_nicht_unterstuetzt');
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1600, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] }));
  assert.equal(grund(r), 'satz_unzulaessig');
  r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 1900, brutto_cent: 1070 }] }));
  assert.equal(grund(r), 'satz_doppelt');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});

test('Datum: ungültig, in der Zukunft (Berlin), Leistung nach Rechnung in der Zukunft = abgelehnt; Kleinunternehmer am Tag = abgelehnt', async () => {
  const { rufe } = umgebung({ b1: BELEG_A() });
  assert.equal(grund(await rufe('b1', ANG({ rechnungsdatum: '2026-02-30' }))), 'datum_ungueltig');
  assert.equal(grund(await rufe('b1', ANG({ rechnungsdatum: '2026-12-01' }))), 'datum_ungueltig');
  assert.equal(grund(await rufe('b1', ANG({ leistungsdatum: '2026-12-24' }))), 'datum_ungueltig');
  const ku = umgebung({ b1: BELEG_A() }, { profil: KU_PROFIL });
  assert.equal(grund(await ku.rufe('b1', ANG())), 'status_kleinunternehmer');
});

test('Festschreibung: Wirkmonat festgeschrieben (neu) oder alter Monatsabschluss = gesperrt, nichts geschrieben', async () => {
  const a = umgebung({ b1: BELEG_A() }, { fest: ['ust-2026-Q4', 'euer-2026-10', 'ust-2026-10', 'euer-2026'] });
  const vorher = JSON.stringify(a.fs.lies(P('b1')));
  const r = await a.rufe('b1', ANG());
  assert.equal(r.status, 409);
  assert.equal(r.json.fehler[0].code, 'GESPERRT', JSON.stringify(r.json));
  assert.equal(JSON.stringify(a.fs.lies(P('b1'))), vorher);
  const b = umgebung({ b1: BELEG_A() }, { altfest: ['Oktober-2026'] });
  const r2 = await b.rufe('b1', ANG());
  assert.equal(r2.json.fehler[0].code, 'GESPERRT', JSON.stringify(r2.json));
});

test('Fremder Beleg (anderes Konto) und fehlender Beleg: 404, nichts geschrieben', async () => {
  const { fs, rufe } = umgebung({}, { fremd: { f1: BELEG_A() } });
  const r = await rufe('f1', ANG());
  assert.equal(r.status, 404);
  assert.deepEqual(fs.lies(P('f1', FREMD)), BELEG_A());
  assert.equal((await rufe('gibt-es-nicht', ANG())).status, 404);
});

test('Beleg nicht klärbar: Ausgabe, Erstattung, gelöscht, Reseller-Quelle, Fremdwährung, bereits eindeutig (Satz 19) = abgelehnt', async () => {
  const { rufe } = umgebung({
    aus: BELEG_A({ typ: 'rechnung_eingehend' }), erst: BELEG_A({ erstattung: true }), weg: BELEG_A({ deleted: true }), reseller: BELEG_A({ quelle: 'digistore24_webhook' }),
    fremd: BELEG_A({ buchungstext: 'Shopify-Bestellung #5 · Fremdwährung: USD, nicht in Euro umgerechnet' }), eindeutig: BELEG_A({ mwst_satz: '19', betrag_netto: 29, datum: '2026-10-26' }),
  });
  for (const id of ['aus', 'erst', 'weg', 'reseller', 'fremd']) { const r = await rufe(id, ANG()); assert.equal(r.status, 409, id); assert.ok(grund(r), id); }
  assert.equal(grund(await rufe('eindeutig', ANG())), 'nicht_offen');
});

test('S3-Abweichungsfall (Satz keine, Plattform meldet anderen Satz): ein Satz 7 % wird geklärt, Altfeld 7, Kern A_INLAND_7', async () => {
  const b = BELEG_A({ mwst_satz: 'keine', betrag: 10.7, betrag_netto: 10.7, buchungstext: 'Shopify-Bestellung #4002 · Steuersatz offen: Die Plattform meldet für diese Bestellung einen anderen Satz als in der Integration gewählt. Bitte im Beleg den Satz wählen.' });
  const { fs, rufe } = umgebung({ s3: b });
  const r = await rufe('s3', { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 700, brutto_cent: 1070 }] });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  const d = fs.lies(P('s3'));
  assert.equal(d.steuer.steuerfall, 'A_INLAND_7');
  assert.equal(d.mwst_satz, '7');
  assert.equal(d.betrag_netto, 10);
  assert.ok(!d.buchungstext.includes('Steuersatz offen'));
  assert.equal(steuerGueltig(d, 's3', PROFIL).gueltig, true);
});

test('Kern-Modus an: dieselbe Klärung (Beleg ohne datum, UNBEKANNT/datum_fehlt) funktioniert', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() }, { kern: 'an' });
  const r = await rufe('b1', ANG());
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(fs.lies(P('b1')).steuer.steuerfall, 'A_INLAND_19');
});

test('Vorbedingung updateTime: Beleg zwischenzeitlich geändert = 409 PARALLELER_AUFRUF bzw. konflikt, nichts geschrieben; falsche updateTime des Aufrufers = abgelehnt', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const r = await rufe('b1', ANG(), { update_time: '2020-01-01T00:00:00.000000Z' });
  assert.equal(r.status, 409);
  assert.equal(grund(r), 'beleg_geaendert');
  assert.equal(fs.lies(P('b1')).steuer, undefined);
  let geaendert = false;
  fs.haken.vorCommit = (writes) => { if (!geaendert) { geaendert = true; fs.setze(P('b1'), { ...BELEG_A(), buchungstext: 'anders' }); } };
  const r2 = await rufe('b1', ANG());
  assert.equal(r2.status, 409);
  assert.equal(fs.lies(P('b1')).steuer, undefined);
});

test('Eingabe: unbekannte Schlüssel, bestaetigt fehlt, zu viele Positionen, Brutto 0 oder Kommazahl, leere Angaben = 400', async () => {
  const { rufe } = umgebung({ b1: BELEG_A() });
  assert.equal((await rufe('b1', ANG(), { bestaetigt: false })).status, 400);
  assert.equal((await rufe('b1', ANG(), { zusatz: 1 })).status, 400);
  assert.equal((await rufe('b1', { ...ANG(), extra: 1 })).status, 400);
  assert.equal((await rufe('b1', ANG({ positionen: [] }))).status, 400);
  assert.equal((await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 0 }] }))).status, 400);
  assert.equal((await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 23.8 }] }))).status, 400);
  assert.equal((await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 1 }, { satz_bp: 700, brutto_cent: 1 }, { satz_bp: 0, brutto_cent: 1 }, { satz_bp: 1900, brutto_cent: 1 }] }))).status, 400);
  assert.equal((await rufe('b1', undefined)).status, 400);
});

test('Vorschau (modus vorschau): keine Schreibvorgänge, Steuer je Satz im Ergebnis; mit Versand-Vorschlag nur als Vorschlag zurückgegeben', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  const r = await rufe('b1', ANG(), { modus: 'vorschau', bestaetigt: undefined, versand: { brutto_cent: 500, ware: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'vorschau');
  assert.deepEqual(r.json.vorschau.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.equal(r.json.versand_vorschlag.positionen.reduce((a, p) => a + p.brutto_cent, 0), 500);
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
  assert.equal(fs.pfade(`users/${UID}/audit_v2/`).length, 0);
});

test('Versand-Vorschlag (K1): anteilig nach Warenwert, Cent-Rundung nach größtem Rest, Summe genau, deterministisch', () => {
  let v = versandVorschlag({ versand_brutto_cent: 500, ware: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] });
  assert.deepEqual(v.positionen.map((p) => [p.satz_bp, p.brutto_cent]), [[1900, 345], [700, 155]]);
  v = versandVorschlag({ versand_brutto_cent: 100, ware: [{ satz_bp: 1900, brutto_cent: 100 }, { satz_bp: 700, brutto_cent: 100 }, { satz_bp: 0, brutto_cent: 100 }] });
  assert.equal(v.positionen.reduce((a, p) => a + p.brutto_cent, 0), 100);
  assert.deepEqual(v.positionen.map((p) => p.brutto_cent), [34, 33, 33]); // Rest 1 Cent an den größten Satz (Gleichstand: höherer Satz zuerst)
  assert.equal(v.vorschlag, true);
  assert.equal(versandVorschlag({ versand_brutto_cent: 0, ware: [{ satz_bp: 1900, brutto_cent: 100 }] }).positionen.length, 0);
  assert.equal(versandVorschlag({ versand_brutto_cent: 100, ware: [] }), null);
  assert.equal(versandVorschlag({ versand_brutto_cent: -1, ware: [{ satz_bp: 1900, brutto_cent: 100 }] }), null);
  assert.equal(versandVorschlag({ versand_brutto_cent: 100, ware: [{ satz_bp: 1900, brutto_cent: 0 }] }), null);
  for (const [vers, a, b] of [[1, 3, 3], [7, 1, 2], [999, 333, 667], [333, 1, 1]]) {
    const x = versandVorschlag({ versand_brutto_cent: vers, ware: [{ satz_bp: 700, brutto_cent: a }, { satz_bp: 1900, brutto_cent: b }] });
    assert.equal(x.positionen.reduce((s, p) => s + p.brutto_cent, 0), vers);
  }
});


const auditListe = (fs) => fs.pfade(`users/${UID}/audit_v2/`).map((p) => fs.lies(p));
const kanon = (x) => (Array.isArray(x) ? x.map(kanon) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, kanon(x[k])])) : x);
const ohneAudit = (fs, id) => JSON.stringify(kanon(fs.lies(P(id))));

// ---------------------------------------------------------------------------------------------
// Runde 2 (1): Gegenaktion
// ---------------------------------------------------------------------------------------------
test('Rücknahme: Rundreise Klären, Zurücknehmen = Dokument genau wie vorher (v1-Beleg, A-Fall); Audit-Eintrag ohne Beträge', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
  const vorher = ohneAudit(fs, 'b1');
  assert.equal((await rufe('b1', ANG())).json.code, 'geklaert');
  assert.notEqual(ohneAudit(fs, 'b1'), vorher);
  const r = await zurueck('b1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zurueckgenommen');
  assert.equal(ohneAudit(fs, 'b1'), vorher, 'byte-gleich bis auf Audit');
  const a = auditListe(fs).find((x) => x.aktion === 'beleg_klaerung_zuruecknehmen');
  assert.ok(a);
  assert.equal(a.details.beleg_id, 'b1');
  assert.equal(/3450|34[.,]5|2380|1070/.test(JSON.stringify(a.details) + JSON.stringify(a.nachher_hash)), false);
  // danach lässt sich der Beleg wieder klären (kein Zustand ohne Ausweg)
  assert.equal((await rufe('b1', ANG())).json.code, 'geklaert');
});

test('Rücknahme: S3-Fall (Einzelsatz) und Beleg mit Kategorie und Datum vorher: Rundreise genau', async () => {
  const b = BELEG_A({ mwst_satz: 'keine', betrag: 10.7, betrag_netto: 10.7, datum: '2026-10-25', kategorie: 'Einnahmen', buchungstext: 'Shopify-Bestellung #4002 · Steuersatz offen: Die Plattform meldet einen anderen Satz.' });
  const { fs, rufe, zurueck } = umgebung({ s3: b });
  const vorher = ohneAudit(fs, 's3');
  assert.equal((await rufe('s3', { rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 700, brutto_cent: 1070 }] })).json.code, 'geklaert');
  assert.equal((await zurueck('s3')).json.code, 'zurueckgenommen');
  assert.equal(ohneAudit(fs, 's3'), vorher);
});

test('Rücknahme: Umstellungsbeleg (v2 mit UNBEKANNT-Steuerteil) und v2 mit altem v1-Hash (neu_pruefen) werden geklärt und genau zurückgenommen (vorher_steuer)', async () => {
  const basis = BELEG_A();
  const v2 = (hash) => ({ ...basis, schema_version: 2, steuer: { ...K.belegFuerKern({ ...basis, id: 'u1' }, PROFIL).beleg.steuer, migration: { flags: [], hinweise: [], legacy_hash: hash } } });
  for (const [name, hash] of [['v2 ok', K.legacyHash(basis)], ['v1-Hash', K.legacyHashV1(basis)]]) {
    const { fs, rufe, zurueck } = umgebung({ u1: v2(hash) });
    const vorher = ohneAudit(fs, 'u1');
    const r = await rufe('u1', ANG());
    assert.equal(r.json.code, 'geklaert', `${name}: ${JSON.stringify(r.json)}`);
    const d = fs.lies(P('u1'));
    assert.equal(d.steuer.migration.klaerung.vorher_schema_version, 2, name);
    assert.equal(steuerGueltig(d, 'u1', PROFIL).gueltig, true, name);
    assert.equal((await zurueck('u1')).json.code, 'zurueckgenommen', name);
    assert.equal(ohneAudit(fs, 'u1'), vorher, name);
  }
});

test('Rücknahme: Schalter aus sperrt den Rückweg nicht (ohne Rücknahmedaten 409 nicht_geklaert, Notaus-Tests in klaerung-p3-worker.test.mjs); nie geklärter Beleg und schon zurückgenommener Beleg = 409 nicht_geklaert (nichts geschrieben); fremder Beleg 404', async () => {
  const aus = umgebung({ b1: BELEG_A() }, { features: { klaerungsdialog: 'aus' } });
  const nichtGeklaert = await aus.zurueck('b1');
  assert.equal(nichtGeklaert.status, 409); assert.equal(grund(nichtGeklaert), 'nicht_geklaert');
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() }, { fremd: { f1: BELEG_A() } });
  const vorher = ohneAudit(fs, 'b1');
  let r = await zurueck('b1');
  assert.equal(r.status, 409); assert.equal(grund(r), 'nicht_geklaert');
  await rufe('b1', ANG());
  await zurueck('b1');
  r = await zurueck('b1');
  assert.equal(r.status, 409); assert.equal(grund(r), 'nicht_geklaert');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  assert.equal((await zurueck('f1')).status, 404);
  assert.equal((await zurueck('b1', { bestaetigt: false })).status, 400);
  assert.equal((await zurueck('b1', { angaben: {} })).status, 400);
});

test('Rücknahme: hat der Nutzer danach Altfelder geändert (Beleg bearbeiten), wird nichts überschrieben: beleg_veraendert', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
  await rufe('b1', ANG());
  fs.setze(P('b1'), { ...fs.lies(P('b1')), kategorie: 'Einnahmen 19%' });
  const stand = ohneAudit(fs, 'b1');
  const r = await zurueck('b1');
  assert.equal(r.status, 409); assert.equal(grund(r), 'beleg_veraendert');
  assert.equal(ohneAudit(fs, 'b1'), stand);
});

test('Rücknahme: Festschreibung (neu oder alt) sperrt; falsche update_time und Parallelzugriff schreiben nichts', async () => {
  for (const opt of [{ fest: ['ust-2026-Q4'] }, { altfest: ['Oktober-2026'] }]) {
    const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
    await rufe('b1', ANG());
    for (const f of opt.fest || []) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
    for (const m of opt.altfest || []) fs.setze(`users/${UID}/monatsabschluesse/${m}`, { festgeschrieben: true });
    const stand = ohneAudit(fs, 'b1');
    const r = await zurueck('b1');
    assert.equal(r.status, 409, JSON.stringify(opt)); assert.equal(r.json.fehler[0].code, 'GESPERRT');
    assert.equal(ohneAudit(fs, 'b1'), stand);
  }
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
  await rufe('b1', ANG());
  const stand = ohneAudit(fs, 'b1');
  const r = await zurueck('b1', { update_time: '2020-01-01T00:00:00.000000Z' });
  assert.equal(r.status, 409); assert.equal(grund(r), 'beleg_geaendert');
  let einmal = false;
  fs.haken.vorCommit = () => { if (!einmal) { einmal = true; fs.setze(P('b1'), { ...fs.lies(P('b1')), name: 'x' }); } };
  const r2 = await zurueck('b1');
  assert.equal(r2.status, 409);
  assert.notEqual(ohneAudit(fs, 'b1'), stand);
  assert.equal(fs.lies(P('b1')).steuer.migration.klaerung.art, 'klaerungsdialog', 'nicht zurückgenommen');
});

// ---------------------------------------------------------------------------------------------
// Runde 2 (2): Plattformdaten ohne gültige Signatur = nur Nutzerwerte, mit ausdrücklicher Bestätigung
// ---------------------------------------------------------------------------------------------
test('Plattformdaten ohne gültige Signatur: ohne nur_nutzerwerte-Bestätigung 409, mit Bestätigung geklärt, Vermerk "Beträge von dir eingegeben", keine Vorbelegung (keine Abweichungen), sonst alle Prüfungen wie sonst', async () => {
  const pd = { version: 1, plattform: 'shopify', fall: 'inland', plattform_steuer: { quelle: 'shopify', positionen: [{ satz_bp: 1900, brutto_cent: 9999, netto_cent: 8403, ust_cent: 1596 }] } };
  for (const sig of [undefined, { v: 1, alg: 'HS256', mac: 'A'.repeat(43) }]) {
    const { fs, rufe } = umgebung({ b1: BELEG_A({ plattform_daten: pd, ...(sig ? { plattform_daten_sig: sig } : {}) }) });
    const vorher = ohneAudit(fs, 'b1');
    let r = await rufe('b1', ANG());
    assert.equal(r.status, 409); assert.equal(grund(r), 'nur_nutzerwerte_bestaetigung_fehlt');
    assert.equal(ohneAudit(fs, 'b1'), vorher);
    r = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2381 }, { satz_bp: 700, brutto_cent: 1070 }] }), { nur_nutzerwerte: true });
    assert.equal(grund(r), 'summe_passt_nicht', 'Summe gilt unverändert');
    r = await rufe('b1', ANG(), { nur_nutzerwerte: true });
    assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
    const d = fs.lies(P('b1'));
    assert.match(d.buchungstext, /Beträge von dir eingegeben/);
    assert.ok(!d.buchungstext.includes('abweichend von den Angaben der Plattform'));
    assert.equal(d.steuer.migration.klaerung.quelle_vorbelegung, null);
    assert.deepEqual(d.steuer.migration.klaerung.abweichungen, []);
    assert.equal(d.steuer.migration.klaerung.nur_nutzerwerte, true);
  }
});

test('Mit gültiger Signatur ist nur_nutzerwerte nicht nötig; der Vorschau-Modus meldet nur_nutzerwerte bei ungültiger Signatur', async () => {
  const { rufe } = umgebung({ b1: BELEG_A({ plattform_daten: { version: 1, plattform: 'shopify', fall: 'inland' } }) });
  const r = await rufe('b1', ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(r.json.code, 'vorschau');
  assert.equal(r.json.vorschau.nur_nutzerwerte, true);
});

// ---------------------------------------------------------------------------------------------
// Runde 2 (4): signierte Plattformdaten
// ---------------------------------------------------------------------------------------------
async function signiert(pd, id = 'b1', extra = {}) {
  const sig = await plattformDatenSignieren(ENV, UID, id, pd);
  assert.ok(sig);
  return BELEG_A({ plattform_daten: pd, plattform_daten_sig: sig, ...extra });
}
const PD = (extra = {}) => ({ version: 1, plattform: 'shopify', fall: 'inland', plattform_steuer: { quelle: 'shopify', positionen: [{ satz_bp: 1900, brutto_cent: 2380, netto_cent: 2000, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1000, netto_cent: 935, ust_cent: 65 }] }, ...extra });

test('Signierte Plattformdaten: Abweichung je Satz zur Plattform steht in klaerung.abweichungen, im Audit (Zähler) und im Vermerk; ohne Abweichung leer', async () => {
  const { fs, rufe } = umgebung({ b1: await signiert(PD()) });
  const r = await rufe('b1', ANG()); // 7 %: Nutzer 10,70 €, Plattform 10,00 €
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  const d = fs.lies(P('b1'));
  assert.deepEqual(d.steuer.migration.klaerung.abweichungen, [{ satz_bp: 700, plattform_brutto_cent: 1000, nutzer_brutto_cent: 1070, plattform_ust_cent: 65, nutzer_ust_cent: 70, ust_niedriger: false }]);
  assert.equal(d.steuer.migration.klaerung.quelle_vorbelegung, 'plattform');
  assert.match(d.buchungstext, /abweichend von den Angaben der Plattform/);
  assert.ok(!d.buchungstext.includes('Beträge von dir eingegeben'));
  assert.equal(auditListe(fs).find((x) => x.aktion === 'beleg_klaeren').details.abweichungen, 1);
  const gleich = umgebung({ b2: await signiert(PD({ plattform_steuer: { quelle: 'shopify', positionen: [{ satz_bp: 1900, brutto_cent: 2380, netto_cent: 2000, ust_cent: 380 }, { satz_bp: 700, brutto_cent: 1070, netto_cent: 1000, ust_cent: 70 }] } }), 'b2') });
  assert.equal((await gleich.rufe('b2', ANG())).json.code, 'geklaert');
  assert.deepEqual(gleich.fs.lies(P('b2')).steuer.migration.klaerung.abweichungen, []);
  const vor = await umgebung({ b3: await signiert(PD(), 'b3') }).rufe('b3', ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(vor.json.vorschau.abweichungen_zur_plattform.length, 1);
});

test('Signierte Plattformdaten sperren: Ausland, Firmenkunde mit USt-IdNr., channel_liable, Fremdwährung', async () => {
  for (const [name, extra, erwartet] of [['ausland', { fall: 'auslandskunde' }, 'ausland'], ['ust_id', { gegenpartei: { ust_id: 'FR123' } }, 'firmenkunde_ust_id'], ['cl', { plattform_steuer: { channel_liable: true } }, 'channel_liable'], ['usd', { waehrung: 'USD' }, 'fremdwaehrung_oder_unklar']]) {
    const { fs, rufe } = umgebung({ b1: await signiert(PD(extra)) });
    const vorher = ohneAudit(fs, 'b1');
    const r = await rufe('b1', ANG());
    assert.equal(r.status, 409, name); assert.equal(grund(r), erwartet, name);
    assert.equal(ohneAudit(fs, 'b1'), vorher);
  }
});

// ---------------------------------------------------------------------------------------------
// Runde 2 (3): K2 E7 Firmenkunde als Kleinunternehmer-Einnahme
// ---------------------------------------------------------------------------------------------
const E7 = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 34.5, betrag_netto: 34.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99002',
  buchungstext: 'Shopify-Bestellung #4003 · Shopify hat deinem Kunden Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. Bitte die Steuer in Shopify ausschalten (Stand 30.11.2026). · Der Kunde ist ein Unternehmen: der Beleg bleibt offen und zählt vorerst nicht in Gewinn und Umsatz.', createdAt: '2026-10-26T09:00:00.000Z', ...extra });
const KU_ANG = (extra = {}) => ({ rechnungsdatum: '2026-10-26', ku_einnahme: true, ...extra });

test('K2: E7 Firmenkunde, Kleinunternehmer-Konto: mit Pflichtbestätigung als A_KU gebucht, roter Warnvermerk (§ 14c, Steuer im Shop ausschalten), ust_unklar weg, Rundreise Rücknahme genau', async () => {
  const { fs, rufe, zurueck } = umgebung({ e7: E7() }, { profil: KU_PROFIL });
  const vorher = ohneAudit(fs, 'e7');
  let r = await rufe('e7', KU_ANG());
  assert.equal(r.status, 409); assert.equal(grund(r), 'ku_warnung_bestaetigung_fehlt');
  assert.equal(ohneAudit(fs, 'e7'), vorher);
  r = await rufe('e7', KU_ANG(), { ku_warnung_bestaetigt: true });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(r.json.steuerfall, 'A_KU');
  assert.ok(r.json.warnung_14c, 'Warnung in der Antwort');
  const d = fs.lies(P('e7'));
  assert.equal(d.steuer.steuerfall, 'A_KU');
  assert.equal(d.mwst_satz, 'keine');
  assert.equal(d.datum, '2026-10-26');
  assert.equal(d.ust_unklar, undefined);
  assert.match(d.buchungstext, /Von dir bestätigt am 30\.11\.2026: als Kleinunternehmer-Einnahme gebucht/);
  assert.match(d.buchungstext, /ACHTUNG/);
  assert.match(d.buchungstext, /§ 14c/);
  assert.match(d.buchungstext, /Steuer im Shop ausschalten/);
  assert.ok(!d.buchungstext.includes('bleibt offen'));
  assert.equal(steuerGueltig(d, 'e7', KU_PROFIL).gueltig, true);
  assert.equal(K.belegWirkungen({ schema_version: 2, steuer: d.steuer }, KU_PROFIL).filter((w) => w.welt === 'ust' && w.status === 'berechnet').length, 0, 'keine Umsatzsteuer in der Voranmeldung');
  assert.equal((await zurueck('e7')).json.code, 'zurueckgenommen');
  assert.equal(ohneAudit(fs, 'e7'), vorher);
});

test('K2: nur für Kleinunternehmer am Leistungstag, nur mit ku_einnahme ohne Positionen, nur bei Beleg mit ust_unklar; ohne ku_einnahme bleibt ust_unklar abgelehnt', async () => {
  const reg = umgebung({ e7: E7() });
  assert.equal(grund(await reg.rufe('e7', KU_ANG(), { ku_warnung_bestaetigt: true })), 'status_nicht_kleinunternehmer');
  const ku = umgebung({ e7: E7(), normal: BELEG_A() }, { profil: KU_PROFIL });
  assert.equal(grund(await ku.rufe('e7', ANG())), 'fremdwaehrung_oder_unklar', 'Positionen bei ust_unklar bleiben abgelehnt');
  assert.equal((await ku.rufe('e7', ANG({ ku_einnahme: true }), { ku_warnung_bestaetigt: true })).status, 400);
  assert.equal((await ku.rufe('e7', KU_ANG({ ku_einnahme: false }), { ku_warnung_bestaetigt: true })).status, 400);
  assert.equal((await ku.rufe('e7', KU_ANG(), { ku_warnung_bestaetigt: 'ja' })).status, 400);
  const fw = umgebung({ f: E7({ buchungstext: 'Fremdwährung: USD, nicht in Euro umgerechnet' }) }, { profil: KU_PROFIL });
  assert.equal(grund(await fw.rufe('f', KU_ANG(), { ku_warnung_bestaetigt: true })), 'fremdwaehrung_oder_unklar');
});

// ---------------------------------------------------------------------------------------------
// Fixrunde 3 (nach Opus-Gegenlesung)
// ---------------------------------------------------------------------------------------------
const PD_ALLES_19 = () => PD({ plattform_steuer: { quelle: 'shopify', positionen: [{ satz_bp: 1900, brutto_cent: 3450, netto_cent: 2899, ust_cent: 551 }] } });
const NUR_7 = () => ANG({ positionen: [{ satz_bp: 700, brutto_cent: 3450 }] });

test('M1: signierte Plattform meldet alles zu 19 %, der Nutzer schickt alles zu 7 % (zu niedrige Steuer): 409 abweichung_bestaetigung_fehlt mit beiden Werten, nichts geschrieben; mit abweichung_bestaetigt gebucht', async () => {
  const { fs, rufe } = umgebung({ b1: await signiert(PD_ALLES_19()) });
  const vorher = ohneAudit(fs, 'b1');
  let r = await rufe('b1', NUR_7());
  assert.equal(r.status, 409); assert.equal(grund(r), 'abweichung_bestaetigung_fehlt');
  const a19 = r.json.abweichungen.find((x) => x.satz_bp === 1900);
  assert.equal(a19.plattform_ust_cent, 551); assert.equal(a19.nutzer_ust_cent, 0);
  const a7 = r.json.abweichungen.find((x) => x.satz_bp === 700);
  assert.equal(a7.nutzer_ust_cent, 226);
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  r = await rufe('b1', NUR_7(), { abweichung_bestaetigt: true });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.ok(r.json.abweichungen.length >= 1, 'Antwort liefert die Abweichungen mit');
  const k = fs.lies(P('b1')).steuer.migration.klaerung;
  assert.equal(k.abweichung_bestaetigt, true);
  assert.equal(fs.lies(P('b1')).steuer.steuerfall, 'A_INLAND_7');
});

test('M1: Vorschau meldet die Abweichung und dass eine Bestätigung nötig ist; höhere Steuer als die Plattform braucht keine Bestätigung; Typ-Prüfung der Flags', async () => {
  const { rufe } = umgebung({ b1: await signiert(PD_ALLES_19()) });
  const v = await rufe('b1', NUR_7(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.json.code, 'vorschau');
  assert.equal(v.json.vorschau.abweichung_bestaetigung_noetig, true);
  assert.ok(v.json.vorschau.abweichungen_zur_plattform.length >= 1);
  const ok = await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 3450 }] }));
  assert.equal(ok.json.code, 'geklaert', 'gleiche Steuer wie die Plattform: keine Rückfrage');
  assert.equal((await rufe('b1', NUR_7(), { abweichung_bestaetigt: 'ja' })).status, 400);
});

test('M2: Kleinunternehmer E7 mit signierter USt-IdNr. (DE) und Land DE wird als Kleinunternehmer-Einnahme geklärt; ausländische USt-IdNr. und Regelbesteuerte bleiben gesperrt', async () => {
  const pdDe = { version: 1, plattform: 'shopify', fall: 'inland', gegenpartei: { ust_id: 'DE123456789', land: 'DE', land_rechnung: 'DE' } };
  const e = async (pd, id) => E7({ plattform_daten: pd, plattform_daten_sig: await plattformDatenSignieren(ENV, UID, id, pd) });
  const a = umgebung({ e7: await e(pdDe, 'e7') }, { profil: KU_PROFIL });
  const r = await a.rufe('e7', KU_ANG(), { ku_warnung_bestaetigt: true });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  const pdFr = { ...pdDe, gegenpartei: { ust_id: 'FR123', land: 'FR', land_rechnung: 'FR' } };
  const b = umgebung({ e7: await e(pdFr, 'e7') }, { profil: KU_PROFIL });
  assert.equal(grund(await b.rufe('e7', KU_ANG(), { ku_warnung_bestaetigt: true })), 'firmenkunde_ust_id');
  const c = umgebung({ b1: await signiert({ version: 1, plattform: 'shopify', fall: 'inland', gegenpartei: { ust_id: 'DE123456789', land_rechnung: 'DE' } }) });
  assert.equal(grund(await c.rufe('b1', ANG())), 'firmenkunde_ust_id');
});

test('S1: Wiederholung nach Netzabbruch mit update_time des ersten Aufrufs: Klärung = bereits_geklaert, Rücknahme = nicht_geklaert (nicht beleg_geaendert)', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
  const updateTime = (await rufeUpdateTime(fs, 'b1'));
  const id = 'kl-netzabbruch-1';
  assert.equal((await rufe('b1', ANG(), { anfrage_id: id, update_time: updateTime })).json.code, 'geklaert');
  const r = await rufe('b1', ANG(), { anfrage_id: id, update_time: updateTime });
  assert.equal(r.status, 200); assert.equal(r.json.code, 'bereits_geklaert');
  const ut2 = await rufeUpdateTime(fs, 'b1');
  const zid = 'zu-netzabbruch-1';
  assert.equal((await zurueck('b1', { anfrage_id: zid, update_time: ut2 })).json.code, 'zurueckgenommen');
  const r2 = await zurueck('b1', { anfrage_id: zid, update_time: ut2 });
  assert.equal(r2.status, 409); assert.equal(grund(r2), 'nicht_geklaert');
});
async function rufeUpdateTime(fs, id) {
  const r = await fs.fetchFn(`https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents/${P(id)}`, { headers: { Authorization: 'Bearer t' } });
  return (await r.json()).updateTime;
}

test('S2: Rechnungsdatum in einem anderen Voranmeldungszeitraum als Zahltag/Bestelltag: Pflichtbestätigung datum_abweichung_bestaetigt, sonst 409; gleicher Zeitraum braucht keine', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A() });
  const vorher = ohneAudit(fs, 'b1');
  let r = await rufe('b1', ANG({ rechnungsdatum: '2026-01-05' }));
  assert.equal(r.status, 409); assert.equal(grund(r), 'datum_abweichung_bestaetigung_fehlt');
  assert.equal(r.json.referenz_datum, '2026-10-26');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  const v = await rufe('b1', ANG({ rechnungsdatum: '2026-01-05' }), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.json.vorschau.datum_abweichung_bestaetigung_noetig, true);
  r = await rufe('b1', ANG({ rechnungsdatum: '2026-01-05' }), { datum_abweichung_bestaetigt: true });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(fs.lies(P('b1')).steuer.migration.klaerung.datum_abweichung_bestaetigt, true);
  const ok = umgebung({ b2: BELEG_A() });
  assert.equal((await ok.rufe('b2', ANG({ rechnungsdatum: '2026-10-02', leistungsdatum: '2026-10-26' }))).json.code, 'geklaert', 'gleiches Quartal');
});

test('S3: Signatur vorhanden, aber Schlüssel fehlt im Worker: 503 fail-closed, kein "nur Nutzerwerte", nichts geschrieben', async () => {
  const pd = { version: 1, plattform: 'shopify', fall: 'inland' };
  const sig = await plattformDatenSignieren(ENV, UID, 'b1', pd);
  const { fs, deps } = umgebung({ b1: BELEG_A({ plattform_daten: pd, plattform_daten_sig: sig }) });
  const vorher = ohneAudit(fs, 'b1');
  const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: 'kl-schluessel-001', beleg_id: 'b1', angaben: ANG(), bestaetigt: true, nur_nutzerwerte: true }, {}, {}, deps);
  assert.equal(r.status, 503);
  assert.equal((await r.json()).fehler[0].code, 'PLATTFORM_SCHLUESSEL_FEHLT');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
});

test('S4: ungeprüfte Plattformdaten mit Auslandshinweis: Klärung bleibt zulässig (Entscheidung Jona), aber Warnung hinweis_ausland_ungeprueft in Vorschau und Antwort und am Beleg', async () => {
  const pd = { version: 1, plattform: 'shopify', fall: 'auslandskunde', gegenpartei: { land: 'FR' } };
  const { fs, rufe } = umgebung({ b1: BELEG_A({ plattform_daten: pd }) });
  const v = await rufe('b1', ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.json.vorschau.hinweis_ausland_ungeprueft, true);
  const r = await rufe('b1', ANG(), { nur_nutzerwerte: true });
  assert.equal(r.json.code, 'geklaert');
  assert.equal(r.json.hinweis_ausland_ungeprueft, true);
  assert.equal(fs.lies(P('b1')).steuer.migration.klaerung.hinweis_ausland_ungeprueft, true);
  const ohne = umgebung({ b2: BELEG_A({ plattform_daten: { version: 1, plattform: 'shopify', fall: 'inland' } }) });
  assert.equal((await ohne.rufe('b2', ANG(), { nur_nutzerwerte: true })).json.hinweis_ausland_ungeprueft, undefined);
});

test('S5: ku_einnahme auch für Mischbestellung (gemischt) und Satz offen im Kleinunternehmer-Konto; Warntext nennt, dass Kontolux die Steuer nicht ausrechnet und nicht meldet (Kz 69)', async () => {
  const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A(), b2: BELEG_A({ mwst_satz: 'keine', buchungstext: 'Shopify · Steuersatz offen: bitte wählen.' }) }, { profil: KU_PROFIL });
  const vorher = ohneAudit(fs, 'b1');
  const r = await rufe('b1', KU_ANG(), { ku_warnung_bestaetigt: true });
  assert.equal(r.json.code, 'geklaert', JSON.stringify(r.json));
  assert.equal(fs.lies(P('b1')).steuer.steuerfall, 'A_KU');
  assert.match(fs.lies(P('b1')).buchungstext, /rechnet diese Steuer nicht aus und meldet sie nicht/);
  assert.match(fs.lies(P('b1')).buchungstext, /Kz 69/);
  assert.match(r.json.warnung_14c, /Kz 69/);
  assert.equal((await zurueck('b1')).json.code, 'zurueckgenommen');
  assert.equal(ohneAudit(fs, 'b1'), vorher);
  // Satz offen ('keine') ist im Kleinunternehmer-Konto seit P1b schon A_KU: nichts zu klären
  assert.equal(grund(await rufe('b2', KU_ANG(), { ku_warnung_bestaetigt: true })), 'nicht_offen');
});

test('S7: Rücknahme abgelehnt, wenn eine Erstattung auf den geklärten Beleg verweist (ursprung_id oder steuer.bezug): erstattung_verknuepft', async () => {
  for (const erst of [{ erstattung: true, ursprung_id: 'b1', typ: 'rechnung_eingehend' }, { typ: 'rechnung_eingehend', schema_version: 2, steuer: { bezug: { korrigiert_beleg_id: 'b1' } } }]) {
    const { fs, rufe, zurueck } = umgebung({ b1: BELEG_A() });
    await rufe('b1', ANG());
    fs.setze(P('e1'), erst);
    const stand = ohneAudit(fs, 'b1');
    const r = await zurueck('b1');
    assert.equal(r.status, 409); assert.equal(grund(r), 'erstattung_verknuepft');
    assert.equal(ohneAudit(fs, 'b1'), stand);
  }
});

test('Nits: netto_passt_nicht abgelehnt; Vorschau meldet Festschreibung (GESPERRT); Idempotenz mit update_time', async () => {
  const { rufe } = umgebung({ b1: BELEG_A() });
  assert.equal(grund(await rufe('b1', ANG({ positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380, netto_cent: 1999 }, { satz_bp: 700, brutto_cent: 1070 }] }))), 'netto_passt_nicht');
  const f = umgebung({ b1: BELEG_A() }, { fest: ['ust-2026-Q4', 'euer-2026-10'] });
  const v = await f.rufe('b1', ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.status, 409); assert.equal(v.json.fehler[0].code, 'GESPERRT');
  const a = umgebung({ b1: BELEG_A() }, { altfest: ['Oktober-2026'] });
  assert.equal((await a.rufe('b1', ANG(), { modus: 'vorschau', bestaetigt: undefined })).json.fehler[0].code, 'GESPERRT');
});
