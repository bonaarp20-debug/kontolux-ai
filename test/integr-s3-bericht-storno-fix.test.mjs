// Stufe 3, Paket 3, Fixrunde nach der Opus-Gegenlesung: M1 (Gegenprobe über den Gesamtbestand: hängende Korrektur auf Original oder Storno), M3 (Hinweis auf die berichtigte Voranmeldung),
// S1 (Tagesbewegung nie unter 0), S2 (optionaler Grund am Storno), S3 (Festschreibung bei Korrekturbeleg als Original und beim Webhook-Original), steuerfaelle nur für nicht auflösbare Fälle. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { legacyHash } from '../regel/drift.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { snapshotFuer } from '../regel/festschreibung-kern.js';
import { tagesbewegungSchreiben } from '../regel/plattformbericht-daten.js';
import { appKorrektur } from './integr-s3-bericht-storno-helfer.mjs';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const rueckbuchung = (o = {}) => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z', ...o });
const best = (wert, summe, extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_fx'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const zieh = (o = {}) => basis('zurueckziehen', { import_id: IMP, tag: TAG, ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const OPT = kernOptionenFuer(CONFIG_AN);
const alleDok = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const gesamt = (fs) => { const bs = Steuerkern.belegeFuerKern(alleDok(fs), PROFIL_REGEL, OPT); return JSON.stringify(Steuerkern.auswertungFuerJahr(bs.belege, PROFIL_REGEL, 2026, OPT).dashboard); };

async function gebucht(art, tag = TAG, o = {}) {
  const fs = welt({ steuerart: art }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const unklar = art === 'UNKLAR';
  const r = await post(fs, anfrage('buchen', [verkauf({ tag, zeit: `${tag}T09:12:44Z`, ...(unklar ? { gebuehr: -114 } : {}) })], { tag, tage_erwartet: [tag], zeitraum: { von: tag, bis: tag }, bestaetigungen: { ...best(art, unklar ? 114 : 1190), ...(unklar ? { einnahme_fehlt: true } : {}) }, ...o }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return fs;
}
const origId = (fs) => [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_')).split('/').pop();

// ── M1: Gesamtbestand ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) {
  for (const bezug of ['storniert_beleg_id', 'korrigiert_beleg_id']) {
    test(`M1 Szenario A (${art}, ${bezug}): hat die App den Berichtbeleg schon korrigiert, lehnt der Rückzug ab (409 korrektur_vorhanden), nichts geschrieben, kein Commit`, async () => {
      const fs = await gebucht(art);
      const id = origId(fs);
      const k = appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X1', { bezug, art: bezug === 'storniert_beleg_id' ? 'storno' : 'korrektur' });
      fs.setze(P.beleg('beleg_app_X1'), k);
      assert.equal(Steuerkern.belegeFuerKern([{ id: 'beleg_app_X1', ...fs.lies(P.beleg('beleg_app_X1')) }], PROFIL_REGEL, OPT).v2, 1, 'Probe: die App-Korrektur ist ein gültiger v2-Beleg');
      const vorher = abbild(fs);
      fs.log.commits = 0;
      const r = await post(fs, zieh());
      assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'korrektur_vorhanden']);
      assert.match(r.j.meldung, /nichts geändert/);
      assert.match(r.j.meldung, /Korrektur zuerst löschen/);
      assert.match(r.j.meldung, /festgeschriebenen Monat/);
      assert.deepEqual(r.j.korrekturen, ['beleg_app_X1'], 'die IDs der Korrekturen');
      assert.equal(r.j.belege, 1);
      assert.equal(abbild(fs), vorher);
      assert.equal(fs.log.commits, 0);
    });
  }
}
test('M1: eine gelöschte App-Korrektur zählt nicht (Kern: wirkungslos), der Rückzug läuft; ein Beleg ohne Bezug auf den Import stört nicht', async () => {
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  const id = origId(fs);
  fs.setze(P.beleg('beleg_app_X2'), appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X2', { geloescht: true }));
  const fremd = appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_FREMD'); fremd.steuer.bezug = { storniert_beleg_id: 'beleg_webhook_TEST_0001' };
  fs.setze(P.beleg('beleg_app_FREMD'), fremd);
  const r = await post(fs, zieh());
  assert.equal(r.status, 200, JSON.stringify(r.j));
});
test('M1: die Korrektur gehört zum Gesamtbestand, nicht zum Tag: ein Beleg eines anderen Tages mit Bezug auf das Original blockiert ebenfalls (Abfrage über alle Dokumente)', async () => {
  const fs = await gebucht('STEUERFREI_LAUT_ANBIETER');
  const id = origId(fs);
  const k = appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X3');
  k.steuer.wirkdatum = '2026-12-20';
  fs.setze(P.beleg('beleg_app_X3'), k);
  const r = await post(fs, zieh());
  assert.deepEqual([r.status, r.j.grund], [409, 'korrektur_vorhanden']);
});

// ── M3: Hinweis auf die berichtigte Voranmeldung ───────────────────────────────────────────────────────────────────────────────────────────────

test('M3: Rückzug eines vergangenen, nicht festgeschriebenen Voranmeldungszeitraums liefert hinweis voranmeldung_berichtigen und die Zeiträume; ein laufender Zeitraum nicht', async () => {
  const alt = await gebucht('DE_UST_AUSGEWIESEN', '2026-09-14');
  const r = await post(alt, zieh({ tag: '2026-09-14' }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.hinweis, 'voranmeldung_berichtigen');
  assert.deepEqual(r.j.zeitraeume, ['ust-2026-Q3']);
  const neu = await gebucht('DE_UST_AUSGEWIESEN');
  const r2 = await post(neu, zieh());
  assert.equal(r2.status, 200);
  assert.equal(r2.j.hinweis, undefined);
  assert.equal(r2.j.zeitraeume, undefined);
});
test('M3: ohne Umsatzsteuer-Wirkung (STEUERFREI nur EÜR, UNKLAR) kein Hinweis auf die Voranmeldung', async () => {
  for (const art of ['STEUERFREI_LAUT_ANBIETER']) {
    const fs = await gebucht(art, '2026-09-14');
    const r = await post(fs, zieh({ tag: '2026-09-14' }));
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(r.j.hinweis, undefined, art);
  }
});

// ── S1: Tagesbewegung nie unter 0 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S1 (Einheit): eine negative Tagesbewegung wird bei 0 gekappt (Einnahmen und Ausgaben), die tb_-Belege tragen den echten Betrag', () => {
  const td = { daten: { einnahmen: 50, beschreibung: 'x' }, updateTime: 't' };
  const st = { daten: { [`ausgabe_${TAG}`]: 5, [`ausgabe_beschreibung_${TAG}`]: 'y' }, updateTime: 't' };
  const w = tagesbewegungSchreiben({ uid: UID, tag: TAG, eintraege: [{ beleg_id: 'b1', richtung: 'einnahme', cent: -11900, beschreibung: 'a' }, { beleg_id: 'b2', richtung: 'ausgabe', cent: -1190, beschreibung: 'b' }], tagesdatenDok: td, settingsDok: st, beschreibung: 'z' });
  const inkr = w.filter((x) => x.updateTransforms).map((x) => x.updateTransforms[0]);
  assert.deepEqual(inkr.map((t) => [t.fieldPath, t.increment.doubleValue]), [['einnahmen', -50], [`\`ausgabe_${TAG}\``, -5]]); // Feldpfad mit Datum in Backticks (Schlussfixrunde: sonst 400 INVALID_ARGUMENT)
  assert.deepEqual(w.filter((x) => x.update && x.update.name.includes('tagesbuchungen')).length, 2);
  // positive Bewegungen und ausreichender Bestand unverändert
  const w2 = tagesbewegungSchreiben({ uid: UID, tag: TAG, eintraege: [{ beleg_id: 'b1', richtung: 'einnahme', cent: -1000, beschreibung: 'a' }], tagesdatenDok: td, settingsDok: st, beschreibung: 'z' });
  assert.equal(w2.find((x) => x.updateTransforms).updateTransforms[0].increment.doubleValue, -10);
  const w3 = tagesbewegungSchreiben({ uid: UID, tag: TAG, eintraege: [{ beleg_id: 'b1', richtung: 'einnahme', cent: 700, beschreibung: 'a' }], tagesdatenDok: null, settingsDok: null, beschreibung: 'z' });
  assert.equal(w3.find((x) => x.updateTransforms).updateTransforms[0].increment.doubleValue, 7);
});
test('S1: Rückzug, nachdem die Tagessumme anderweitig gesunken ist: einnahmen und ausgabe bleiben bei 0, nicht negativ', async () => {
  const fs = welt({ steuerart: 'UNKLAR' }); // ohne Webhook-Original: der Einnahme-Sammelbeleg wird mitgebucht
  assert.equal((await post(fs, anfrage('buchen', [verkauf({ gebuehr: -114 })], { bestaetigungen: { ...best('UNKLAR', 114), einnahme_fehlt: true } }))).status, 200);
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 119);
  fs.setze(P.tagesdaten(), { ...fs.lies(P.tagesdaten()), einnahmen: 50 });
  fs.setze(P.settings, { ...fs.lies(P.settings), [`ausgabe_${TAG}`]: 0.5 });
  const r = await post(fs, zieh());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.lies(P.tagesdaten()).einnahmen, 0);
  assert.equal(fs.lies(P.settings)[`ausgabe_${TAG}`], 0);
});

// ── S2: Grund am Storno (optional) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('S2: optionaler grund (5 bis 300 Zeichen) steht als storno_grund an den Gegenbelegen; zu kurz, zu lang, kein Text: 400 FORM, nichts geschrieben; ohne grund wie bisher', async () => {
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  for (const g of ['abc', 'x'.repeat(301), 5, 'a\u0000bcdef']) {
    const vorher = abbild(fs);
    const r = await post(fs, zieh({ grund: g }));
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld], [400, 'FORM', 'grund'], String(g).slice(0, 10));
    assert.equal(abbild(fs), vorher);
  }
  const r = await post(fs, zieh({ grund: '  Falsche Datei importiert  ' }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.lies(P.beleg(r.j.storno_belege[0])).storno_grund, 'Falsche Datei importiert');
  const fs2 = await gebucht('DE_UST_AUSGEWIESEN');
  const r2 = await post(fs2, zieh());
  assert.equal(fs2.lies(P.beleg(r2.j.storno_belege[0])).storno_grund, undefined);
});

// ── S3: Festschreibung bei Korrekturbeleg als Original und beim Webhook-Original ──────────────────────────────────────────────────────────────

async function mitNachtrag() {
  const fs = welt({ steuerart: 'RC_13B_EU' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const rb = rueckbuchung();
  assert.equal((await post(fs, anfrage('buchen', [rb], { bestaetigungen: best('RC_13B_EU', 1500) }))).status, 200);
  const n = await post(fs, basis('nachtrag', { import_id: IMP, tag: TAG, z: rb.z, bestritten: false }));
  assert.equal(n.status, 200, JSON.stringify(n.j));
  return fs;
}
for (const fest of ['ust-2026-Q4', 'euer-2026-10']) {
  test(`S3: Korrekturbeleg aus nachtrag als Original: ist ${fest} festgeschrieben, lehnt der Rückzug ab (festgeschrieben), nichts geschrieben`, async () => {
    const fs = await mitNachtrag();
    fs.setze(P.festschreibung(fest), { status: 'festgeschrieben' });
    const vorher = abbild(fs);
    const r = await post(fs, zieh());
    assert.deepEqual([r.status, r.j.grund, r.j.zeitraum], [409, 'festgeschrieben', fest]);
    assert.equal(abbild(fs), vorher);
  });
}
test('S3: das Webhook-Original W (anderes Quartal) ist nicht Teil des Paars: ist nur der Zeitraum von W festgeschrieben, läuft der Rückzug (die Rückbuchung wirkt im Zeitraum ihres Wirkdatums)', async () => {
  const fs = await mitNachtrag();
  fs.setze(P.festschreibung('ust-2026-Q3'), { status: 'festgeschrieben' });
  fs.setze(P.festschreibung('euer-2026-09'), { status: 'festgeschrieben' });
  const r = await post(fs, zieh());
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

// ── steuerfaelle nur für die nicht auflösbaren Fälle ────────────────────────────────────────────────────────────────────────────────────────

test('409 kern_kann_nicht_spiegeln nennt in steuerfaelle nur die nicht auflösbaren Steuerfälle, belege zählt nur diese', async () => {
  const fs = welt({ steuerart: 'DE_UST_AUSGEWIESEN' }); // ohne Webhook-Original: Gebührenbeleg und Einnahme-Sammelbeleg
  const z1 = verkauf({ gebuehr: -1190 });
  assert.equal((await post(fs, anfrage('buchen', [z1], { bestaetigungen: { ...best('DE_UST_AUSGEWIESEN', 1190), einnahme_fehlt: true } }))).status, 200);
  const ids = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/beleg_pb_')).map((p) => p.split('/').pop());
  assert.ok(ids.length >= 2, 'Gebührenbeleg und Einnahme-Sammelbeleg');
  // nur der Gebührenbeleg wird "verschoben": der Kern paart ihn nicht, den Einnahmebeleg schon
  const gebuehr = ids.find((i) => fs.lies(P.beleg(i)).bericht_art === 'gebuehr');
  const d = fs.lies(P.beleg(gebuehr));
  fs.setze(P.beleg(gebuehr), { ...d, steuer: { ...d.steuer, summe: { ...d.steuer.summe, brutto_cent: d.steuer.summe.brutto_cent + 1 } } /* Teil 2: der Rückzug folgt dem Leistungstag; ein nicht spiegelbarer Original-Steuerteil (Summe weicht ab) lässt das Paar stehen */ });
  const r = await post(fs, zieh());
  assert.deepEqual([r.status, r.j.grund], [409, 'kern_kann_nicht_spiegeln']);
  assert.deepEqual(r.j.steuerfaelle, ['E_INLAND_VORSTEUER']);
  assert.equal(r.j.belege, 1);
});

// ── S4: Festschreibungs-Snapshot und Zahlenliste mit Paar ──────────────────────────────────────────────────────────────────────────────────

const zeilenAlle = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), daten: fs.lies(p) }));
for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) {
  test(`S4 Snapshot (${art}): Festschreibungs-Snapshot und Zahlenliste (ust-2026-Q4, euer-2026-10) nach dem Rückzug gleich dem ohne Import, ohne Beleg-IDs des Paars`, async () => {
    const ohne = welt({ steuerart: art }); ohne.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
    const fs = await gebucht(art);
    const vor = snapshotFuer(zeilenAlle(fs), PROFIL_REGEL, 'ust-2026-Q4', { optionen: OPT });
    assert.equal((await post(fs, zieh())).status, 200);
    for (const periode of ['ust-2026-Q4', 'euer-2026-10']) {
      const a = snapshotFuer(zeilenAlle(fs), PROFIL_REGEL, periode, { optionen: OPT });
      const b = snapshotFuer(zeilenAlle(ohne), PROFIL_REGEL, periode, { optionen: OPT });
      const norm = (x) => JSON.stringify({ ...x, gelesen: 0, gerechnet: 0 });
      assert.equal(norm(a), norm(b), periode);
      assert.equal(a.beleg_ids.some((i) => i.startsWith('beleg_pb')), false, periode);
    }
    if (art !== 'STEUERFREI_LAUT_ANBIETER') assert.notEqual(JSON.stringify({ ...vor, gelesen: 0, gerechnet: 0 }), JSON.stringify({ ...snapshotFuer(zeilenAlle(ohne), PROFIL_REGEL, 'ust-2026-Q4', { optionen: OPT }), gelesen: 0, gerechnet: 0 }), 'Probe: der Import stand vorher im Snapshot');
  });
}

test('Grund bleibt kern_kann_nicht_spiegeln, wenn die Gegenprobe auch ohne die Korrektur der App scheitert (nicht fälschlich korrektur_vorhanden)', async () => {
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  const id = origId(fs);
  const d = fs.lies(P.beleg(id));
  fs.setze(P.beleg(id), { ...d, steuer: { ...d.steuer, summe: { ...d.steuer.summe, brutto_cent: d.steuer.summe.brutto_cent + 1 } } /* Teil 2: der Rückzug folgt dem Leistungstag; ein nicht spiegelbarer Original-Steuerteil (Summe weicht ab) lässt das Paar stehen */ });
  fs.setze(P.beleg('beleg_app_X5'), appKorrektur({ id, ...fs.lies(P.beleg(id)) }, 'beleg_app_X5'));
  const r = await post(fs, zieh());
  assert.deepEqual([r.status, r.j.grund], [409, 'kern_kann_nicht_spiegeln']);
  assert.equal(r.j.korrekturen, undefined);
});
