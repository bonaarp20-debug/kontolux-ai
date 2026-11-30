// Klärungsweg P2: Worker-Aktion POST /migration { aktion: 'beleg_klaeren' } (Speicherweg des Klärungsdialogs), Schalter 'klaerungsdialog' (Standard aus).
// Echter Kern (Kz 81/86, EÜR, DATEV-Gruppen, Drift-Wächter), In-Memory-Firestore. Keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, versandVorschlag, BELEG_KLAEREN_AKTION } from '../regel/beleg-klaeren.js';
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
function umgebung(belege, { features = { klaerungsdialog: 'an' }, kern = 'aus', profil = PROFIL, fremd = {}, fest = [], altfest = [] } = {}) {
  const fs = fakeFirestore();
  if (features) fs.setze('config/features', { kern_max: kern, features });
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  for (const [id, d] of Object.entries(fremd)) fs.setze(P(id, FREMD), d);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  for (const m of altfest) fs.setze(`users/${UID}/monatsabschluesse/${m}`, { festgeschrieben: true });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const rufe = async (beleg_id, angaben, extra = {}) => {
    const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `kl-${String(++n).padStart(6, '0')}`, beleg_id, angaben, bestaetigt: true, ...extra }, {}, {}, deps);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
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
  assert.equal(grund(await ku.rufe('b1', ANG())), 'status_nicht_regel');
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

test('Mutationsprobe: ein Beleg mit Plattformdaten ohne gültige Signatur wird nicht geklärt (plattform_daten_ungeprueft)', async () => {
  const { fs, rufe } = umgebung({ b1: BELEG_A({ plattform_daten: { version: 1, plattform: 'shopify', fall: 'inland' } }) });
  const vorher = JSON.stringify(fs.lies(P('b1')));
  const r = await rufe('b1', ANG());
  assert.equal(r.status, 409);
  assert.equal(grund(r), 'plattform_daten_ungeprueft');
  assert.equal(JSON.stringify(fs.lies(P('b1'))), vorher);
});
