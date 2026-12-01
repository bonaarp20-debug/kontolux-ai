// Klärungsweg P5a: Der Bericht-Sammelbeleg „fehlt im Webhook“ (beleg_pb_, bericht_art einnahme, immer UNBEKANNT und gesperrt) bekommt über die Worker-Aktion beleg_klaeren einen Weg zur fertigen Buchung.
// Echter Bericht-Import (regelPlattformbericht buchen/zurueckziehen), echter Kern (Kz 81/86, EÜR, Paar-Neutralisierung), In-Memory-Firestore. Keine Netzzugriffe, keine echten Daten.
// Ausgangslage vor dem Bau: Der Worker lehnt jeden gesperrten Beleg ab (beleg_gesperrt); diese Tests sind zuerst rot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen } from '../regel/beleg-klaeren.js';
import { regelKlaerungBeleg } from '../regel/klaerung-beleg.js';
import { berichtBelegPruefen } from '../regel/beleg-echtheit.js';
import { belegSigPruefen, paketSignieren } from '../regel/plattformbericht-signatur.js';
import { sha256Hex } from '../regel/gemeinsam.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { stornoBelegId } from '../regel/plattformbericht-plan.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, PROFIL_KU, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an' } };
const IMP = importIdOrakel({});
const OPT = kernOptionenFuer(CONFIG);
const best = (summe, extra = {}) => ({ gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const DE = { code: 'DE', quelle: 'karte' };
const z19 = (o = {}) => zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', auszahlung_ref: 'po_TEST_0101', land: DE, ...o });
const z7 = (o = {}) => zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', auszahlung_ref: 'po_TEST_0101', zeit: '2026-10-14T10:12:44Z', land: DE, ...o });
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z' };
const PROFIL_2019 = { ...PROFIL_REGEL, status_verlauf: [{ gueltig_ab: '2019-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2019-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2019-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const stornoVon = (id) => stornoBelegId({ uid: UID, beleg_id: id });
const rufPlattform = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };

// Bericht mit zwei Verkäufen, die der Webhook nicht kennt: ein Einnahme-Sammelbeleg (34,50 €, UNBEKANNT, gesperrt), dazu ein Gebührenbeleg
async function gebucht({ tag = TAG, zeilen, profil = PROFIL_REGEL, config = CONFIG, mitOriginal = true } = {}) {
  const fs = welt({ config, profil, steuerart: 'UNKLAR' });
  if (mitOriginal) fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const z = zeilen ?? [z19({ tag, zeit: `${tag}T09:12:44Z` }), z7({ tag, zeit: `${tag}T10:12:44Z` })];
  const fee = z.reduce((a, x) => a + Math.abs(x.gebuehr_cent), 0);
  const r = await rufPlattform(fs, anfrage('buchen', z, { tag, tage_erwartet: [tag], zeitraum: { von: tag, bis: tag }, bestaetigungen: { ...best(fee), einnahme_fehlt: true } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  const einnahme = r.j.belege.find((b) => b.bericht_art === 'einnahme');
  assert.ok(einnahme, 'ein Einnahme-Sammelbeleg wurde gebucht');
  const gebuehr = r.j.belege.find((b) => b.bericht_art === 'gebuehr');
  return { fs, id: einnahme.beleg_id, gebuehrId: gebuehr && gebuehr.beleg_id, tag };
}
const ANG = (extra = {}) => ({ rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], ...extra });
async function klaere(fs, id, angaben, extra = {}, o = {}) {
  const r = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_kl'), beleg_id: id, angaben, bestaetigt: true, ...extra }, o.env ?? ENV, {}, deps(fs, o.deps || {}));
  return { status: r.status, j: await r.json() };
}
async function zurueck(fs, id, extra = {}, o = {}) {
  const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id: anfrageId('TEST_zu'), beleg_id: id, bestaetigt: true, ...extra }, o.env ?? ENV, {}, deps(fs));
  return { status: r.status, j: await r.json() };
}
const zieh = async (fs, o = {}) => rufPlattform(fs, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_zi'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
function auswertung(fs, profil = PROFIL_REGEL) {
  const bs = K.belegeFuerKern(belegDocs(fs), profil, OPT);
  assert.equal(bs.ungueltig, 0, 'alle Dokumente lesbar');
  const a = K.auswertungFuerJahr(bs.belege, profil, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen });
}
const wirkungen = (fs, profil = PROFIL_REGEL) => K.alleWirkungen(K.belegeFuerKern(belegDocs(fs), profil, OPT).belege, profil, OPT);
const kz = (ws, nr) => ws.filter((w) => w.welt === 'ust' && w.kz === nr && w.status === 'berechnet');
const cents = (ws) => ws.reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);

// ── Ausgangslage und Weg ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Ausgangslage: der Sammelbeleg ist UNBEKANNT, gesperrt, Typ einnahme (Voraussetzung der Tests)', async () => {
  const { fs, id } = await gebucht();
  const d = fs.lies(P.beleg(id));
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.steuer.unbekannt_grund, 'steuerfall_nicht_gewaehlt');
  assert.equal(d.gesperrt, true);
  assert.deepEqual(d.gesperrt_durch, ['plattformbericht']);
  assert.equal(d.bericht_art, 'einnahme');
  assert.equal(d.betrag, 34.5);
});

test('Erfolg 19 % und 7 %: Positionen je Satz, Altfelder, Vermerk, Drift gültig, Kz 81/86, EÜR; Sperre, bericht und bericht_sig unverändert, der Beleg bleibt echt', async () => {
  const { fs, id } = await gebucht();
  const vorher = fs.lies(P.beleg(id));
  const r = await klaere(fs, id, ANG());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.code, 'geklaert');
  assert.equal(r.j.steuerfall, 'A_INLAND_19');
  const d = fs.lies(P.beleg(id));
  const s = d.steuer;
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.equal(s.steuerfall_herkunft, 'nutzer');
  assert.deepEqual(s.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, 2000, 380], [700, 1000, 70]]);
  assert.deepEqual(s.summe, { netto_cent: 3000, ust_cent: 450, brutto_cent: 3450 });
  assert.equal(s.herkunft.weg, 'plattformbericht', 'der Kern erkennt Berichtbelege am Weg (Paarbildung)');
  assert.equal(s.leistung.bis, TAG);
  assert.equal(s.rechnungsdatum, TAG);
  assert.equal(s.migration.klaerung.art, 'klaerungsdialog');
  assert.equal(s.migration.klaerung.bestaetigt_von_nutzer, true);
  // Altfelder wie bei der Mischbestellung
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.betrag, 34.5);
  assert.equal(d.betrag_netto, 30);
  assert.equal(d.datum, TAG);
  assert.equal(d.ust_unklar, undefined);
  assert.match(d.buchungstext, /Von dir bestätigt am 28\.11\.2026: 19 % \(23,80 € brutto\) und 7 % \(10,70 € brutto\)/);
  assert.match(d.buchungstext, /Einnahmen laut Bericht 14\.10\.2026/, 'der Text des Berichts bleibt');
  for (const w of ['Steuerberater', 'korrekt', 'geprüft']) assert.ok(!d.buchungstext.includes(w), w);
  assert.equal(K.driftStatus({ ...d, id }), 'ok');
  // Sperre und Echtheit: nichts davon angefasst
  assert.equal(d.gesperrt, true);
  assert.deepEqual(d.gesperrt_durch, ['plattformbericht']);
  assert.deepEqual(d.bericht, vorher.bericht);
  assert.equal(d.bericht_sig, vorher.bericht_sig);
  assert.equal(d.bericht_art, 'einnahme');
  assert.equal(d.schema_version, 2);
  const echt = await berichtBelegPruefen({ id, daten: d, protokollBelegIds: fs.lies(P.protokoll(IMP)).beleg_ids, sigPruefen: ({ id: i, daten }) => belegSigPruefen(ENV, UID, { id: i, daten }) });
  assert.equal(echt.echt, true, JSON.stringify(echt));
  // Kennzahlen: Kz 81 (19 %) und Kz 86 (7 %) im vierten Quartal, EÜR-Netto und -Steuer
  const ws = wirkungen(fs).filter((w) => w.beleg_id === id);
  assert.deepEqual(cents(kz(ws, 81)), [2000, 380]);
  assert.deepEqual(cents(kz(ws, 86)), [1000, 70]);
  assert.equal(kz(ws, 81)[0].periode, '2026-Q4');
  const euer = ws.filter((w) => w.welt === 'euer' && w.status === 'berechnet');
  assert.deepEqual(euer.map((w) => [w.kz, w.betrag_cent]).sort(), [[112, 3000], [140, 450]]);
  // Audit nur mit IDs und Zählern
  const audit = fs.pfade(`users/${UID}/audit_v2/`).map((p) => JSON.stringify(fs.lies(p))).join('\n');
  assert.ok(audit.includes('beleg_klaeren'));
  assert.ok(!/3450|34[.,]5|2380|23[.,]8/.test(audit.replace(/"zeit[^,]*,/g, '')), 'keine Beträge im Audit');
});

test('Nur 19 % (Einzelposition): A_INLAND_19, Altfeld 19; nur 7 %: A_INLAND_7, Altfeld 7', async () => {
  const a = await gebucht({ zeilen: [z19({ brutto: 11900, gebuehr: -100 })] });
  const ra = await klaere(a.fs, a.id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(ra.status, 200, JSON.stringify(ra.j));
  const da = a.fs.lies(P.beleg(a.id));
  assert.equal(da.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(da.mwst_satz, '19');
  assert.equal(da.betrag_netto, 100);
  const b = await gebucht({ zeilen: [z7({ brutto: 10700, gebuehr: -100 })] });
  const rb = await klaere(b.fs, b.id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 700, brutto_cent: 10700 }] });
  assert.equal(rb.status, 200, JSON.stringify(rb.j));
  const db = b.fs.lies(P.beleg(b.id));
  assert.equal(db.steuer.steuerfall, 'A_INLAND_7');
  assert.equal(db.mwst_satz, '7');
});

test('Vorschau schreibt nichts, meldet Zahltag, Land und Zahl der Zahlungen und liefert update_time', async () => {
  const { fs, id } = await gebucht();
  const vorher = abbild(fs);
  fs.log.commits = 0;
  const r = await klaere(fs, id, ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.code, 'vorschau');
  assert.equal(typeof r.j.update_time, 'string');
  assert.deepEqual(r.j.vorschau.bericht, { tag: TAG, land: 'DE', zahlungen: 2, land_bestaetigung_noetig: false });
  assert.deepEqual(r.j.vorschau.positionen.map((p) => [p.satz_bp, p.brutto_cent]), [[1900, 2380], [700, 1070]]);
  assert.equal(fs.log.commits, 0);
  assert.equal(abbild(fs), vorher);
});

// ── Prüfungen wie bei jedem Beleg ────────────────────────────────────────────────────────────────────────────────────────────────────

test('Summe: ein Cent zu wenig oder zu viel, fehlende Position, 0 %, doppelter Satz, fremder Satz: abgelehnt, nichts geschrieben', async () => {
  const { fs, id } = await gebucht();
  const vorher = abbild(fs);
  const f = (positionen) => ANG({ positionen });
  const faelle = [
    [f([{ satz_bp: 1900, brutto_cent: 2379 }, { satz_bp: 700, brutto_cent: 1070 }]), 'summe_passt_nicht'],
    [f([{ satz_bp: 1900, brutto_cent: 2381 }, { satz_bp: 700, brutto_cent: 1070 }]), 'summe_passt_nicht'],
    [f([{ satz_bp: 1900, brutto_cent: 2380 }]), 'summe_passt_nicht'],
    [f([{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 0, brutto_cent: 1070 }]), 'null_prozent_nicht_unterstuetzt'],
    [f([{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 1900, brutto_cent: 1070 }]), 'satz_doppelt'],
    [f([{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 1600, brutto_cent: 1070 }]), 'satz_unzulaessig'],
    [f([{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 390 }, { satz_bp: 700, brutto_cent: 1070 }]), 'rundung'],
  ];
  for (const [angaben, grund] of faelle) {
    const r = await klaere(fs, id, angaben);
    assert.equal(r.status, 409, JSON.stringify(r.j));
    assert.equal(r.j.grund, grund, JSON.stringify(r.j));
  }
  assert.equal(abbild(fs), vorher);
});

test('Datum: Rechnungsdatum frei bis heute; ein Leistungstag in einem anderen Voranmeldungszeitraum verlangt die Bestätigung; Zukunft ungültig (Teil 2 löst den festen Zahltag, Details in klaerung-p5a2-worker)', async () => {
  const { fs, id } = await gebucht();
  const vorher = abbild(fs);
  const r1 = await klaere(fs, id, ANG({ rechnungsdatum: '2026-10-15' }), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(r1.status, 200, JSON.stringify(r1.j));
  const r2 = await klaere(fs, id, ANG({ leistungsdatum: '2026-09-30' }));
  assert.equal(r2.status, 409); assert.equal(r2.j.grund, 'datum_abweichung_bestaetigung_fehlt');
  const r3 = await klaere(fs, id, ANG({ rechnungsdatum: '2026-12-31' }));
  assert.equal(r3.status, 409); assert.equal(r3.j.grund, 'datum_ungueltig');
  assert.equal(abbild(fs), vorher);
  const ok = await klaere(fs, id, ANG({ leistungsdatum: TAG }));
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
});

test('Satzliste am Tag: im zweiten Halbjahr 2020 galten 16 und 5 Prozent: abgelehnt', async () => {
  const tag = '2020-10-14';
  const { fs, id } = await gebucht({ tag, profil: PROFIL_2019, zeilen: [z19({ tag, zeit: `${tag}T09:12:44Z` }), z7({ tag, zeit: `${tag}T10:12:44Z` })] });
  const vorher = abbild(fs);
  const r = await klaere(fs, id, { rechnungsdatum: tag, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }] });
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'satzliste_datum');
  assert.equal(abbild(fs), vorher);
});

test('Status am Tag: Regelbesteuerung braucht Sätze, Kleinunternehmer nur ku_einnahme mit Warnbestätigung (A_KU, keine Umsatzsteuer, Kz 81/86 leer)', async () => {
  const reg = await gebucht();
  const rr = await klaere(reg.fs, reg.id, { rechnungsdatum: TAG, ku_einnahme: true }, { ku_warnung_bestaetigt: true });
  assert.equal(rr.status, 409); assert.equal(rr.j.grund, 'status_nicht_kleinunternehmer');
  const { fs, id } = await gebucht({ profil: PROFIL_KU });
  const r1 = await klaere(fs, id, ANG());
  assert.equal(r1.status, 409); assert.equal(r1.j.grund, 'status_kleinunternehmer');
  const r2 = await klaere(fs, id, { rechnungsdatum: TAG, ku_einnahme: true });
  assert.equal(r2.status, 409); assert.equal(r2.j.grund, 'ku_warnung_bestaetigung_fehlt');
  const r3 = await klaere(fs, id, { rechnungsdatum: TAG, ku_einnahme: true }, { ku_warnung_bestaetigt: true });
  assert.equal(r3.status, 200, JSON.stringify(r3.j));
  assert.match(r3.j.warnung_14c, /§ 14c/);
  const d = fs.lies(P.beleg(id));
  assert.equal(d.steuer.steuerfall, 'A_KU');
  assert.equal(d.mwst_satz, 'keine');
  assert.equal(d.gesperrt, true);
  const ws = wirkungen(fs, PROFIL_KU).filter((w) => w.beleg_id === id && w.welt === 'ust' && w.status === 'berechnet');
  assert.deepEqual(ws.filter((w) => w.kz === 81 || w.kz === 86), []);
  assert.match(d.buchungstext, /§ 14c/);
});

test('Festschreibung: neue Festschreibung des Zeitraums, alter Monatsabschluss und eine zusätzliche Sperre am Beleg sperren die Klärung (GESPERRT), nichts geschrieben', async () => {
  for (const wie of ['neu', 'alt', 'beleg']) {
    const { fs, id } = await gebucht();
    if (wie === 'neu') fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
    if (wie === 'alt') fs.setze(`users/${UID}/monatsabschluesse/Oktober-2026`, { festgeschrieben: true });
    if (wie === 'beleg') fs.setze(P.beleg(id), { ...fs.lies(P.beleg(id)), gesperrt_durch: ['plattformbericht', 'ust-2026-Q4'] });
    const vorher = abbild(fs);
    const r = await klaere(fs, id, ANG());
    assert.equal(r.status, 409, wie + JSON.stringify(r.j));
    assert.equal(r.j.fehler[0].code, 'GESPERRT', wie);
    assert.equal(r.j.grund === 'zeitraum_festgeschrieben' || r.j.grund === 'beleg_gesperrt', true, wie + JSON.stringify(r.j));
    assert.equal(abbild(fs), vorher, wie);
    const v = await klaere(fs, id, ANG(), { modus: 'vorschau', bestaetigt: undefined });
    assert.equal(v.status, 409, wie + ' Vorschau meldet die Sperre schon');
  }
});

test('Idempotenz und updateTime: dieselbe anfrage_id ergibt bereits_geklaert (ein Commit); falsche update_time: beleg_geaendert; zweite Klärung mit neuer anfrage_id: nicht_offen', async () => {
  const { fs, id } = await gebucht();
  const v = await klaere(fs, id, ANG(), { modus: 'vorschau', bestaetigt: undefined });
  const ut = v.j.update_time;
  const aid = anfrageId('TEST_id');
  const falsch = await klaere(fs, id, ANG(), { update_time: '2020-01-01T00:00:00.000000Z', anfrage_id: aid });
  assert.equal(falsch.status, 409); assert.equal(falsch.j.grund, 'beleg_geaendert');
  fs.log.commits = 0;
  const a = await klaere(fs, id, ANG(), { update_time: ut, anfrage_id: aid });
  assert.equal(a.status, 200, JSON.stringify(a.j));
  assert.equal(fs.log.commits, 1);
  const nach = abbild(fs);
  const b = await klaere(fs, id, ANG(), { update_time: ut, anfrage_id: aid });
  assert.equal(b.status, 200); assert.equal(b.j.code, 'bereits_geklaert');
  assert.equal(abbild(fs), nach, 'Wiederholung schreibt nichts');
  const c = await klaere(fs, id, ANG());
  assert.equal(c.status, 409); assert.equal(c.j.grund, 'nicht_offen');
});

test('Besitz, Schalter, Profil: fremde Beleg-ID 404; Schalter fehlt oder aus 503; kein bestätigtes Profil 409', async () => {
  const { fs, id } = await gebucht();
  fs.setze('users/FREMDERNUTZER0000000001/steuerprofil/aktuell', PROFIL_REGEL);
  const fremd = await regelBelegKlaeren({ userId: 'FREMDERNUTZER0000000001', aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_fr'), beleg_id: id, angaben: ANG(), bestaetigt: true }, ENV, {}, deps(fs));
  assert.equal(fremd.status, 404);
  for (const features of [{ ...CONFIG.features, klaerungsdialog: 'aus' }, (({ klaerungsdialog, ...rest }) => rest)(CONFIG.features)]) {
    fs.setze('config/features', { ...CONFIG, features });
    const r = await klaere(fs, id, ANG());
    assert.equal(r.status, 503);
    assert.equal(r.j.fehler[0].grund, 'FEATURE_AUS');
  }
  fs.setze('config/features', CONFIG);
  fs.setze(`users/${UID}/steuerprofil/aktuell`, { ...PROFIL_REGEL, bestaetigt_am: undefined });
  const p = await klaere(fs, id, ANG());
  assert.equal(p.status, 409); assert.equal(p.j.fehler[0].code, 'PROFIL_NICHT_BESTAETIGT');
});

// ── Land ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Land: Zahlungen aus dem Ausland werden nicht mit deutscher Steuer geklärt; ohne Land im Bericht nur mit ausdrücklicher Bestätigung; Land DE ohne Rückfrage', async () => {
  const fr = await gebucht({ zeilen: [z19({ land: { code: 'FR', quelle: 'karte' } }), z7({ land: { code: 'FR', quelle: 'karte' } })] });
  const vfr = abbild(fr.fs);
  const rfr = await klaere(fr.fs, fr.id, ANG());
  assert.equal(rfr.status, 409); assert.equal(rfr.j.grund, 'ausland');
  assert.equal(abbild(fr.fs), vfr);
  const ohne = await gebucht({ zeilen: [z19({ land: undefined }), z7({ land: undefined })] });
  const v = await klaere(ohne.fs, ohne.id, ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.deepEqual(v.j.vorschau.bericht, { tag: TAG, land: '-', zahlungen: 2, land_bestaetigung_noetig: true });
  const vo = abbild(ohne.fs);
  const r1 = await klaere(ohne.fs, ohne.id, ANG());
  assert.equal(r1.status, 409); assert.equal(r1.j.grund, 'land_bestaetigung_fehlt');
  assert.equal(abbild(ohne.fs), vo);
  const r2 = await klaere(ohne.fs, ohne.id, ANG(), { land_unbekannt_bestaetigt: true });
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.equal(ohne.fs.lies(P.beleg(ohne.id)).steuer.migration.klaerung.land_unbekannt_bestaetigt, true);
  const de = await gebucht();
  const r3 = await klaere(de.fs, de.id, ANG(), { land_unbekannt_bestaetigt: true });
  assert.equal(r3.status, 200, 'Land DE: die überflüssige Bestätigung schadet nicht');
  assert.equal(de.fs.lies(P.beleg(de.id)).steuer.migration.klaerung.land_unbekannt_bestaetigt, undefined);
});

// ── Echtheit: nichts Gesperrtes ohne Beweis ─────────────────────────────────────────────────────────────────────────────────────────────

test('Echtheit: ohne gültige Signatur, nicht im Protokoll, mit verändertem Paket oder fehlender Schlüssel bleibt der gesperrte Beleg gesperrt', async () => {
  const f = async (wie) => {
    const { fs, id } = await gebucht();
    const d = fs.lies(P.beleg(id));
    if (wie === 'sig') fs.setze(P.beleg(id), { ...d, bericht_sig: 'v1.' + 'A'.repeat(43) });
    if (wie === 'bericht') fs.setze(P.beleg(id), { ...d, bericht: { ...d.bericht, zeilen_anzahl: 7 } });
    if (wie === 'protokoll') fs.setze(P.protokoll(IMP), { ...fs.lies(P.protokoll(IMP)), beleg_ids: [] });
    if (wie === 'paket') { const pid = d.bericht.paket_ids[0]; const p = fs.lies(P.paket(pid)); fs.setze(P.paket(pid), { ...p, zeilen: p.zeilen.replace('"brutto_cent":2380', '"brutto_cent":2000') }); }
    if (wie === 'paket_ref') { const pid = d.bericht.paket_ids[0]; const p = fs.lies(P.paket(pid)); fs.setze(P.paket(pid), { ...p, zeilen: p.zeilen.replace('txn_TEST_0101', 'txn_TEST_9999') }); } // Summen bleiben gleich: nur die Prüfsumme fällt auf
    if (wie === 'paket_fehlt') fs.docs.delete(P.paket(d.bericht.paket_ids[0]));
    if (wie === 'quelle') fs.setze(P.beleg(id), { ...d, quelle: 'plattformbericht_paypal' });
    const vorher = abbild(fs);
    const r = await klaere(fs, id, ANG());
    assert.equal(r.status, 409, wie + JSON.stringify(r.j));
    assert.equal(abbild(fs), vorher, wie);
    return r.j;
  };
  for (const wie of ['sig', 'bericht', 'protokoll', 'paket', 'paket_ref', 'paket_fehlt']) {
    const j = await f(wie);
    assert.ok(['beleg_gesperrt', 'bericht_nicht_pruefbar'].includes(j.grund) || j.fehler[0].code === 'GESPERRT', wie + JSON.stringify(j));
  }
  const q = await f('quelle');
  assert.ok(['beleg_gesperrt', 'bericht_nicht_pruefbar'].includes(q.grund) || q.fehler[0].code === 'GESPERRT', JSON.stringify(q));
  // Schlüssel fehlt im Worker: fail-closed 503
  const { fs, id } = await gebucht();
  const r = await klaere(fs, id, ANG(), {}, { env: { ...ENV, PLATTFORMBERICHT_HMAC_KEY: undefined } });
  assert.equal(r.status, 503, JSON.stringify(r.j));
  assert.equal(r.j.fehler[0].code, 'PLATTFORM_SCHLUESSEL_FEHLT');
});

test('Echtheit der Pakete: neu berechnete Prüfsumme mit gültiger Signatur, aber andere Beträge oder andere Zahl der Zeilen: abgelehnt; richtige Prüfsumme mit falscher Signatur: abgelehnt', async () => {
  const neuSigniert = async (wie) => {
    const { fs, id } = await gebucht();
    const pid = fs.lies(P.beleg(id)).bericht.paket_ids[0];
    const p = fs.lies(P.paket(pid));
    const erste = p.zeilen.split('\n').filter(Boolean)[0];
    const zeilen = wie === 'zeile_weg' ? p.zeilen.split('\n').filter(Boolean).slice(1).join('\n') + '\n'
      : wie === 'zusatzzeile' ? p.zeilen + erste.replace('"brutto_cent":2380', '"brutto_cent":0').replace('txn_TEST_0101', 'txn_TEST_0103') + '\n'
      : p.zeilen.replace('"brutto_cent":2380', '"brutto_cent":2300');
    const sha = await sha256Hex(zeilen);
    const sig = wie === 'sig' ? p.sig : await paketSignieren(ENV, UID, pid, sha);
    fs.setze(P.paket(pid), { ...p, zeilen: wie === 'sig' ? p.zeilen.replace('"brutto_cent":2380', '"brutto_cent":2380') : zeilen, sha256: wie === 'sig' ? await sha256Hex(p.zeilen) : sha, sig: wie === 'sig' ? { ...p.sig, mac: 'A'.repeat(43) } : sig });
    const vorher = abbild(fs);
    const r = await klaere(fs, id, ANG());
    assert.equal(r.status, 409, wie + JSON.stringify(r.j));
    assert.equal(r.j.grund, 'bericht_nicht_pruefbar', wie);
    assert.equal(abbild(fs), vorher, wie);
  };
  for (const wie of ['betrag', 'zeile_weg', 'zusatzzeile', 'sig']) await neuSigniert(wie);
});

test('Gebührenbeleg ohne Steuerart-Angabe wird nicht geklärt (Teil 2: mit Steuerart schon, siehe klaerung-p5a2-worker)', async () => {
  const { fs, gebuehrId } = await gebucht();
  assert.ok(gebuehrId);
  const vorher = abbild(fs);
  const r = await klaere(fs, gebuehrId, ANG());
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'gebuehr_steuerart_fehlt', 'seit Teil 2: ein Gebührenbeleg mit Steuerart UNKLAR ist klärbar, aber nur mit Steuerart (Sätze und Einnahme-Angaben genügen nicht)');
  assert.equal(abbild(fs), vorher);
});

test('Jeder andere gesperrte Beleg bleibt gesperrt (Ausnahme gilt nur für den echten Sammelbeleg): Webhook-Beleg, Kassenbeleg, Beleg mit beleg_pb_-Namen ohne Bericht', async () => {
  const web = { typ: 'rechnung_ausgehend', betrag: 34.5, betrag_netto: 34.5, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: TAG, quelle: 'shopify_webhook', plattform_ref: 'shopify:1', buchungstext: 'Shopify 1', createdAt: '2026-10-14T09:00:00.000Z' };
  const { fs } = await gebucht();
  fs.setze(P.beleg('web_gesperrt'), { ...web, gesperrt: true, gesperrt_durch: ['ust-2026-Q4'] });
  fs.setze(P.beleg('kasse_x1'), { ...web, quelle: 'kasse', gesperrt: true, gesperrt_durch: ['kasse'] });
  fs.setze(P.beleg('beleg_pb_' + 'a'.repeat(32)), { ...web, quelle: 'plattformbericht_stripe', bericht_art: 'einnahme', gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht: { import_id: IMP, paket_ids: ['x'], zeilen_anzahl: 1, sha256: 'x' }, bericht_sig: 'v1.' + 'A'.repeat(43) });
  const vorher = abbild(fs);
  for (const id of ['web_gesperrt', 'kasse_x1', 'beleg_pb_' + 'a'.repeat(32)]) {
    const r = await klaere(fs, id, ANG());
    assert.equal(r.status, 409, id + JSON.stringify(r.j));
    assert.equal(r.j.fehler[0].code === 'GESPERRT' || r.j.grund === 'bericht_nicht_pruefbar', true, id + JSON.stringify(r.j));
    assert.equal(abbild(fs), vorher, id);
  }
});

test('Sammelklärung (klaerung_beleg) schreibt Berichtbelege weiterhin nie: Ergebnis gesperrt, nichts geändert', async () => {
  const { fs, id } = await gebucht();
  fs.setze('config/features', { ...CONFIG, features: { ...CONFIG.features, migration: 'an' } });
  const vorher = abbild(fs);
  const r = await regelKlaerungBeleg({ userId: UID, aktion: 'klaerung_beleg', anfrage_id: anfrageId('TEST_sa'), beleg_ids: [id], antwort: { steuerwahl: 'inland_19' } }, ENV, {}, deps(fs));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.je_beleg.map((x) => x.code), ['gesperrt']);
  assert.equal(abbild(fs), vorher);
});

// ── Rücknahme ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Rücknahme: stellt den Sammelbeleg Byte für Byte her (UNBEKANNT, gesperrt, ust_unklar, Altfelder, Text); danach lässt sich erneut klären', async () => {
  const { fs, id } = await gebucht();
  const vorher = fs.lies(P.beleg(id));
  const k = await klaere(fs, id, ANG());
  assert.equal(k.status, 200, JSON.stringify(k.j));
  const z = await zurueck(fs, id);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  assert.equal(z.j.code, 'zurueckgenommen');
  assert.deepEqual(fs.lies(P.beleg(id)), vorher);
  const wieder = await klaere(fs, id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 3450 }] });
  assert.equal(wieder.status, 200, JSON.stringify(wieder.j));
  assert.equal(fs.lies(P.beleg(id)).steuer.steuerfall, 'A_INLAND_19');
});

test('Rücknahme: Festschreibung sperrt sie; ein vom Nutzer geänderter Beleg wird nicht überschrieben (beleg_veraendert)', async () => {
  const { fs, id } = await gebucht();
  await klaere(fs, id, ANG());
  fs.setze(P.festschreibung('ust-2026-Q4'), { status: 'festgeschrieben' });
  const r = await zurueck(fs, id);
  assert.equal(r.status, 409); assert.equal(r.j.fehler[0].code, 'GESPERRT');
  fs.docs.delete(P.festschreibung('ust-2026-Q4'));
  fs.setze(P.beleg(id), { ...fs.lies(P.beleg(id)), betrag_netto: 31 });
  const r2 = await zurueck(fs, id);
  assert.equal(r2.status, 409); assert.equal(r2.j.grund, 'beleg_veraendert');
});

// ── Zusammenspiel Bericht-Rückzug (Paar mit Storno-Gegenbeleg) ───────────────────────────────────────────────────────────────────────────

test('Klären, dann den Tag zurückziehen: Gegenbeleg spiegelt die Sätze, der Kern rechnet das Paar auf null, Gesamtauswertung gleich der ohne Import', async () => {
  const ohne = welt({ config: CONFIG, steuerart: 'UNKLAR' }); ohne.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const { fs, id } = await gebucht();
  const k = await klaere(fs, id, ANG());
  assert.equal(k.status, 200, JSON.stringify(k.j));
  assert.notEqual(auswertung(fs), auswertung(ohne), 'Probe: der geklärte Import ändert die Auswertung');
  const z = await zieh(fs);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  assert.equal(z.j.ergebnis, 'zurueckgezogen');
  assert.equal(auswertung(fs), auswertung(ohne), 'Kennzahlen, Dashboard, EÜR, Hinweise, Warnungen wie ohne den Import');
  const sid = await stornoVon(id);
  assert.ok(z.j.storno_belege.includes(sid));
  const s = fs.lies(P.beleg(sid)).steuer;
  assert.equal(s.steuerfall, 'A_INLAND_19');
  assert.deepEqual(s.positionen.map((p) => [p.satz_bp, p.netto_cent, p.ust_cent]), [[1900, -2000, -380], [700, -1000, -70]]);
  assert.deepEqual(K.berichtStornoPaarIds(belegDocs(fs).map((b) => ({ id: b.id, schema_version: 2, steuer: b.steuer }))).filter((x) => x === id || x === sid).sort(), [id, sid].sort());
  const ws = wirkungen(fs).filter((w) => w.beleg_id === id || w.beleg_id === sid);
  assert.deepEqual(ws, [], 'das Paar hat keine Wirkung (Kz 81/86, EÜR)');
});

test('Kleinunternehmer: klären, dann den Tag zurückziehen: das Paar hebt sich auf, Auswertung gleich der ohne Import; nach der Rücknahme der Klärung geht der Rückzug wie vor der Klärung', async () => {
  const ohne = welt({ config: CONFIG, profil: PROFIL_KU, steuerart: 'UNKLAR' }); ohne.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const a = await gebucht({ profil: PROFIL_KU });
  assert.equal((await klaere(a.fs, a.id, { rechnungsdatum: TAG, ku_einnahme: true }, { ku_warnung_bestaetigt: true })).status, 200);
  assert.equal((await zieh(a.fs)).status, 200);
  assert.equal(auswertung(a.fs, PROFIL_KU), auswertung(ohne, PROFIL_KU));
  const b = await gebucht();
  assert.equal((await klaere(b.fs, b.id, ANG())).status, 200);
  assert.equal((await zurueck(b.fs, b.id)).status, 200);
  const z = await zieh(b.fs);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const sid = await stornoVon(b.id);
  assert.equal(b.fs.lies(P.beleg(sid)).steuer.steuerfall, 'UNBEKANNT', 'Gegenbeleg spiegelt den Zustand des Originals');
  assert.deepEqual(wirkungen(b.fs).filter((w) => w.beleg_id === b.id || w.beleg_id === sid), []);
});

test('Erst zurückziehen, dann klären: abgelehnt (bericht_zurueckgezogen); der Gegenbeleg stünde sonst mit anderem Steuerfall da und das Paar fiele auseinander', async () => {
  const { fs, id } = await gebucht();
  const z = await zieh(fs);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const vorher = abbild(fs);
  for (const modus of [undefined, 'vorschau']) {
    const r = await klaere(fs, id, ANG(), modus ? { modus, bestaetigt: undefined } : {});
    assert.equal(r.status, 409, JSON.stringify(r.j));
    assert.equal(r.j.grund, 'bericht_zurueckgezogen');
  }
  assert.equal(abbild(fs), vorher);
  // auch ohne das Protokoll-Kennzeichen: allein der vorhandene Gegenbeleg genügt
  const p = fs.lies(P.protokoll(IMP));
  fs.setze(P.protokoll(IMP), { ...p, tage_zurueckgezogen: [] });
  const r2 = await klaere(fs, id, ANG());
  assert.equal(r2.status, 409); assert.equal(r2.j.grund, 'bericht_zurueckgezogen');
});

test('Vermerk „Tag zurückgezogen“ im Protokoll genügt allein: Klärung und Rücknahme abgelehnt', async () => {
  const { fs, id } = await gebucht();
  await klaere(fs, id, ANG());
  const p = fs.lies(P.protokoll(IMP));
  fs.setze(P.protokoll(IMP), { ...p, tage_zurueckgezogen: [TAG] });
  const vorher = abbild(fs);
  const r = await zurueck(fs, id);
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'bericht_zurueckgezogen');
  const g = await gebucht();
  g.fs.setze(P.protokoll(IMP), { ...g.fs.lies(P.protokoll(IMP)), tage_zurueckgezogen: [TAG] });
  const r2 = await klaere(g.fs, g.id, ANG());
  assert.equal(r2.status, 409); assert.equal(r2.j.grund, 'bericht_zurueckgezogen');
  assert.equal(abbild(fs), vorher);
});

test('Rücknahme der Klärung nach dem Rückzug: abgelehnt (bericht_zurueckgezogen), das Paar bleibt gleich', async () => {
  const { fs, id } = await gebucht();
  await klaere(fs, id, ANG());
  const z = await zieh(fs);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const vorher = abbild(fs);
  const r = await zurueck(fs, id);
  assert.equal(r.status, 409, JSON.stringify(r.j));
  assert.equal(r.j.grund, 'bericht_zurueckgezogen');
  assert.equal(abbild(fs), vorher);
  assert.deepEqual(wirkungen(fs).filter((w) => w.beleg_id === id), []);
});

test('Hängende Korrektur der App auf den Sammelbeleg (M1): Klärung abgelehnt (bericht_korrektur_vorhanden); nach der Klärung blockiert eine solche Korrektur den Rückzug wie bisher, ohne dass die Klärung das Paar stört', async () => {
  const korrektur = (orig, bezug = 'storniert_beleg_id') => ({ quelle: 'korrektur_dialog', typ: 'rechnung_ausgehend', betrag: 34.5, betrag_netto: 30, mwst_satz: 'gemischt', datum: TAG, bezahlt: true, bezahlt_am: TAG, createdAt: '2026-11-28T09:00:00.000Z', schema_version: 2,
    steuer: { richtung: 'ausgang', beleg_art: 'storno', steuerfall: 'A_INLAND_19', steuerfall_herkunft: 'abgeleitet', positionen: [{ bez: 'x', netto_cent: -3000, satz_bp: 1900, ust_cent: -450 }], summe: { netto_cent: -3000, ust_cent: -450, brutto_cent: -3450 }, waehrung: 'EUR', rechnungsdatum: null, leistung: null, leistung_flags: [], rechnung_erhalt_am: null, zahlungen: [], gegenpartei: null, bezug: { [bezug]: orig }, kennzeichen: [], ausschluss: null, sperrgrund: null, unbekannt_grund: null, kleinbetrag: false, version: 1, herkunft: { weg: 'korrektur_dialog', erfasst_am: '2026-11-28', erfasst_von: 'nutzer', kern_version: K.KERN_VERSION }, wirkdatum: TAG, korrektur_grund: 'rueckabwicklung' } });
  // a) vor der Klärung
  const a = await gebucht();
  a.fs.setze(P.beleg('korr_app_1'), korrektur(a.id));
  const va = abbild(a.fs);
  const ra = await klaere(a.fs, a.id, ANG());
  assert.equal(ra.status, 409, JSON.stringify(ra.j));
  assert.equal(ra.j.grund, 'bericht_korrektur_vorhanden');
  assert.equal(abbild(a.fs), va);
  // b) nach der Klärung
  const b = await gebucht();
  assert.equal((await klaere(b.fs, b.id, ANG())).status, 200);
  b.fs.setze(P.beleg('korr_app_1'), korrektur(b.id));
  const vb = abbild(b.fs);
  const rb = await zieh(b.fs);
  assert.equal(rb.status, 409, JSON.stringify(rb.j));
  assert.equal(rb.j.grund, 'korrektur_vorhanden');
  assert.equal(abbild(b.fs), vb, 'nichts geschrieben');
  const rz = await zurueck(b.fs, b.id);
  assert.equal(rz.status, 409);
  assert.equal(rz.j.grund, 'bericht_korrektur_vorhanden');
});

test('Gegenprobe gegenprobeRueckzug: ein geklärter Sammelbeleg mit seinem Gegenbeleg ergibt null Wirkungen; mit abweichendem Leistungstag bliebe eine Wirkung (Voraussetzung der Paarbildung)', async () => {
  const { gegenprobeRueckzug } = await import('../regel/plattformbericht-aktionen.js');
  const { fs, id } = await gebucht();
  await klaere(fs, id, ANG());
  const z = await zieh(fs);
  const sid = await stornoVon(id);
  const orig = { id, daten: fs.lies(P.beleg(id)) };
  const st = { id: sid, daten: fs.lies(P.beleg(sid)) };
  const probe = gegenprobeRueckzug({ originale: [orig], stornos: [st], profil: PROFIL_REGEL, kernOpt: OPT });
  assert.equal(probe.ok, true, JSON.stringify(probe));
  const verschoben = { id, daten: { ...orig.daten, steuer: { ...orig.daten.steuer, leistung: { von: '2026-10-20', bis: '2026-10-20' } } } };
  const probe2 = gegenprobeRueckzug({ originale: [verschoben], stornos: [st], profil: PROFIL_REGEL, kernOpt: OPT });
  assert.equal(probe2.ok, false, 'Beweis, dass der erzwungene Zahltag nötig ist');
});

// ── DATEV, Deckung, erneuter Import ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('Erneuter Import derselben Datei nach der Klärung ändert den geklärten Beleg nicht', async () => {
  const { fs, id } = await gebucht();
  await klaere(fs, id, ANG());
  const vorher = JSON.stringify(fs.lies(P.beleg(id)));
  const z = [z19(), z7()];
  const r = await rufPlattform(fs, anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { ...best(50), einnahme_fehlt: true } }));
  assert.ok(r.status === 200 || r.status === 409, JSON.stringify(r.j));
  assert.equal(JSON.stringify(fs.lies(P.beleg(id))), vorher);
});

// ── Eingabeform ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Unbekannte Schlüssel und falsche Typen bleiben 400; land_unbekannt_bestaetigt muss ein Wahrheitswert sein', async () => {
  const { fs, id } = await gebucht();
  const r1 = await klaere(fs, id, ANG(), { land_unbekannt_bestaetigt: 'ja' });
  assert.equal(r1.status, 400);
  const r2 = await klaere(fs, id, ANG(), { gesperrt: false });
  assert.equal(r2.status, 400);
  const r3 = await klaere(fs, id, { ...ANG(), gesperrt: true });
  assert.equal(r3.status, 400);
});
