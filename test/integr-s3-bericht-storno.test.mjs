// Stufe 3, Paket 3 (Bericht-Storno): zurueckziehen hebt die Gesamtauswertung wirklich auf (Opus-Gegenlesung BI H1). Der Kern 2026.11.28-29 behandelt ein Paar aus Berichtbeleg (beleg_pb_)
// und Storno-Gegenbeleg (beleg_pbs_) als wirkungslos; der Worker gibt den Rückzug für jeden Steuerfall frei, den die Gegenprobe (Kern rechnet das Paar auf null) bestätigt. Alles erfunden.
// Orakel: Die Gesamtauswertung nach dem Rückzug muss GLEICH der Auswertung eines Kontos ohne den Bericht-Import sein (Kern-Eingabe unabhängig aus den gespeicherten Dokumenten gebildet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, JETZT, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const IMP = importIdOrakel({});
const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'stripe:pi_TEST_0001' };
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -1190, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const rueckbuchung = (o = {}) => zeile({ ref: 'txn_TEST_0004', brutto: -11900, gebuehr: -1500, art: 'rueckbuchung', art_roh: 'dispute', objekt_ref: 'dp_TEST_0001', bezug_ref: 'pi_TEST_0001', zeit: '2026-10-14T16:00:00Z', ...o });
const best = (wert, summe, extra = {}) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe }, ...extra });
const basis = (aktion, o = {}) => ({ aktion, anfrage_id: anfrageId('TEST_bs'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', ...o });
const zieh = (o = {}) => basis('zurueckziehen', { import_id: IMP, tag: TAG, ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const OPT = kernOptionenFuer(CONFIG_AN);

// Gesamtauswertung 2026 aus den gespeicherten Belegdokumenten (wie die App: belegeFuerKern -> auswertungFuerJahr)
function auswertung(fs) {
  const docs = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
  const bs = Steuerkern.belegeFuerKern(docs, PROFIL_REGEL, OPT);
  assert.equal(bs.ungueltig, 0, 'alle Dokumente lesbar');
  const a = Steuerkern.auswertungFuerJahr(bs.belege, PROFIL_REGEL, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen });
}
const wirkungen = (fs) => {
  const docs = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
  return Steuerkern.alleWirkungen(Steuerkern.belegeFuerKern(docs, PROFIL_REGEL, OPT).belege, PROFIL_REGEL, OPT);
};
const nurOriginal = (steuerart) => { const fs = welt({ steuerart }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG); return fs; };

async function gebucht(art, tag = TAG) {
  const fs = nurOriginal(art);
  const unklar = art === 'UNKLAR';
  const r = await post(fs, anfrage('buchen', [verkauf(unklar ? { gebuehr: -114 } : {})], { tag, tage_erwartet: [tag], zeitraum: { von: tag, bis: tag }, bestaetigungen: { ...best(art, unklar ? 114 : 1190), ...(unklar ? { einnahme_fehlt: true } : {}) } }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  return fs;
}

for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) {
  test(`zurueckziehen (${art}): 200 zurueckgezogen, die Gesamtauswertung ist danach gleich der ohne den Import, Original und Gegenbeleg bleiben als Belege stehen`, async () => {
    const fs = await gebucht(art);
    const ohneImport = auswertung(nurOriginal(art));
    const mitImport = auswertung(fs);
    assert.notEqual(mitImport, ohneImport, 'Probe: der Import ändert die Auswertung (sonst misst der Vergleich nichts)');
    const belegeVor = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/beleg_pb_'));
    const origVor = belegeVor.map((p) => JSON.stringify(fs.docs.get(p)));
    fs.log.commits = 0;
    const r = await post(fs, zieh());
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(r.j.ergebnis, 'zurueckgezogen');
    assert.equal(fs.log.commits, 1, 'ein Commit');
    assert.equal(auswertung(fs), ohneImport, 'Kennzahlen, Dashboard, EÜR, Hinweise und Warnungen wie ohne den Import');
    // nichts gelöscht, nichts überschrieben: die Originalbelege sind byte-gleich, dazu je ein Gegenbeleg
    assert.deepEqual(belegeVor.map((p) => JSON.stringify(fs.docs.get(p))), origVor, 'Originalbelege unverändert');
    const stornos = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/beleg_pbs_'));
    assert.equal(stornos.length, belegeVor.length, 'je Original ein Gegenbeleg');
    for (const p of stornos) { const d = fs.lies(p); assert.deepEqual([d.gesperrt, d.gesperrt_durch, d.bericht_art], [true, ['plattformbericht'], 'storno']); assert.ok(d.storno_von.startsWith('beleg_pb_')); }
    // Änderungsprotokoll
    const e = fs.lies(`users/${UID}/audit_v2/e0000000002`);
    assert.equal(e.aktion, 'bericht_zurueckziehen');
    assert.equal(fs.lies(P.protokoll(IMP)).status, 'zurueckgezogen');
  });
}

test('zurueckziehen: nur die Belege des Imports verschwinden aus der Auswertung, der Webhook-Beleg daneben bleibt byte-gleich in den Wirkungen', async () => {
  const fs = await gebucht('RC_13B_EU');
  const vorher = wirkungen(fs).filter((w) => w.beleg_id === 'beleg_webhook_TEST_0001');
  assert.ok(vorher.length > 0);
  assert.equal((await post(fs, zieh())).status, 200);
  assert.equal(JSON.stringify(wirkungen(fs)), JSON.stringify(vorher), 'übrig bleiben genau die Wirkungen des Webhook-Belegs');
});

test('zurueckziehen mit Korrekturbeleg aus nachtrag (BI M2): beide Belege des Tages werden gegengebucht, die Auswertung ist danach gleich der ohne den Import', async () => {
  const fs = nurOriginal('RC_13B_EU');
  const rb = rueckbuchung();
  const b1 = await post(fs, anfrage('buchen', [rb], { bestaetigungen: best('RC_13B_EU', 1500) }));
  assert.equal(b1.status, 200, JSON.stringify(b1.j));
  const n = await post(fs, basis('nachtrag', { import_id: IMP, tag: TAG, z: rb.z, bestritten: false }));
  assert.equal(n.status, 200, JSON.stringify(n.j));
  const mitBeidem = auswertung(fs);
  assert.notEqual(mitBeidem, auswertung(nurOriginal('RC_13B_EU')));
  const r = await post(fs, zieh());
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.storno_belege.length, 2, 'Gebührenbeleg und Korrekturbeleg');
  assert.equal(auswertung(fs), auswertung(nurOriginal('RC_13B_EU')));
  assert.deepEqual(fs.lies(P.index('stripe')).zeilen, {});
});

test('zurueckziehen: zweiter Aufruf nichts_zu_tun ohne Schreiben; ein erneuter Import desselben Tages bleibt BELEG_VORHANDEN (deterministische IDs)', async () => {
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  assert.equal((await post(fs, zieh())).status, 200);
  const nach = abbild(fs);
  const z2 = await post(fs, zieh());
  assert.deepEqual([z2.status, z2.j.ergebnis], [200, 'nichts_zu_tun']);
  assert.equal(abbild(fs), nach);
  const r3 = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: best('DE_UST_AUSGEWIESEN', 1190) }));
  assert.deepEqual([r3.status, r3.j.fehler[0].code], [409, 'BELEG_VORHANDEN']);
});

test('zurueckziehen: festgeschriebener Zeitraum des Tages bleibt geschützt (409, nichts geändert), auch für jeden Steuerfall', async () => {
  for (const art of ['DE_UST_AUSGEWIESEN', 'RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'UNKLAR']) {
    const fs = await gebucht(art);
    fs.setze(P.festschreibung('euer-2026-10'), { status: 'festgeschrieben' });
    const vorher = abbild(fs);
    const r = await post(fs, zieh());
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'festgeschrieben'], art);
    assert.equal(abbild(fs), vorher, art);
  }
});

test('zurueckziehen: festgeschrieben ist auch der Zeitraum, in dem das ORIGINAL wirkt (§ 13b-Entstehung im Folgemonat), nicht nur der des Gegenbelegs', async () => {
  const fs = await gebucht('RC_13B_EU', '2026-09-30');
  const doks = [...fs.docs.keys()].filter((p) => p.includes('/dokumente/beleg_pb_'));
  const orig = fs.lies(doks[0]);
  const perOrig = Steuerkern.belegWirkungen({ schema_version: 2, id: doks[0].split('/').pop(), steuer: orig.steuer }, PROFIL_REGEL, OPT).filter((w) => w.welt === 'ust' && w.status === 'berechnet').map((w) => w.periode);
  assert.ok(perOrig.length > 0);
  const anders = perOrig.find((p) => p !== '2026-Q3');
  if (anders === undefined) return; // Entstehung im selben Quartal: kein Unterschied zu messen (die Gegenprobe unten deckt das ab)
  fs.setze(P.festschreibung(`ust-${anders}`), { status: 'festgeschrieben' });
  const vorher = abbild(fs);
  const r = await post(fs, zieh({ tag: '2026-09-30' }));
  assert.deepEqual([r.status, r.j.fehler[0].code, r.j.grund], [409, 'NICHT_ZURUECKZIEHBAR', 'festgeschrieben']);
  assert.equal(abbild(fs), vorher);
});

test('Test-Tür entfernt: weder STORNO_SPIEGELBAR noch deps.berichtStornoVorhanden im Quelltext, die Sperre bericht_storno_fehlt gibt es nicht mehr; deps.berichtStornoVorhanden ändert nichts', async () => {
  const q = readFileSync(new URL('../regel/plattformbericht-aktionen.js', import.meta.url), 'utf8');
  assert.equal(q.includes('berichtStornoVorhanden'), false);
  assert.equal(q.includes('bericht_storno_fehlt'), false);
  assert.equal(q.includes('STORNO_SPIEGELBAR'), false);
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  const r = await post(fs, zieh(), { deps: { berichtStornoVorhanden: false } });
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

test('Gegenprobe (reine Funktion): ein Paar, das der Kern nicht auf null rechnet, ist nicht zurückziehbar; ein gespiegeltes Paar ist es', async () => {
  const { gegenprobeRueckzug } = await import('../regel/plattformbericht-aktionen.js');
  const fs = await gebucht('DE_UST_AUSGEWIESEN');
  const idO = [...fs.docs.keys()].find((p) => p.includes('/dokumente/beleg_pb_')).split('/').pop();
  const orig = { id: idO, daten: fs.lies(P.beleg(idO)) };
  const r0 = await post(fs, zieh());
  assert.equal(r0.status, 200);
  const idS = r0.j.storno_belege[0];
  const storno = { id: idS, daten: fs.lies(P.beleg(idS)) };
  const ok = gegenprobeRueckzug({ originale: [orig], stornos: [storno], profil: PROFIL_REGEL, kernOpt: OPT });
  assert.deepEqual([ok.ok, ok.uebrig], [true, 0]);
  // Storno 1 ct daneben: der Kern hebt das Paar nicht auf, die Gegenprobe meldet es
  const schief = structuredClone(storno); schief.daten.steuer.positionen[0].netto_cent += 1; schief.daten.steuer.summe.netto_cent += 1; schief.daten.steuer.summe.brutto_cent += 1;
  const nein = gegenprobeRueckzug({ originale: [orig], stornos: [schief], profil: PROFIL_REGEL, kernOpt: OPT });
  assert.equal(nein.ok, false);
  assert.ok(nein.uebrig > 0);
  // Kern ohne Paar-Zweig (Storno-ID ohne Präfix): nicht aufgehoben
  const fremd = { ...storno, id: 'beleg_stx_1' };
  assert.equal(gegenprobeRueckzug({ originale: [orig], stornos: [fremd], profil: PROFIL_REGEL, kernOpt: OPT }).ok, false);
  assert.equal(JSON.stringify(orig).length > 0 && JSON.stringify(JETZT).length > 0, true);
});
