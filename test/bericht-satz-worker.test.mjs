// Vereinfachter Berichtsimport (Jona 05.12.2026, Vertrag v8 docs/plattformbericht-vertrag-v8.md): EINE Frage beim Buchen („Wie hast du diese Verkäufe versteuert?“) statt einer Klärung je
// Tagesbeleg. Die Antwort (bestaetigungen.einnahme_satz) wirkt nach dem Tages-Commit über GENAU den Klärungsweg P5a (regelBelegKlaeren, gleiche Kern-Felder, gleiche Schutzprüfungen).
// Echter Endpunkt, echter Kern, In-Memory-Firestore. ERFUNDENE Daten. Diese Tests sind vor dem Code geschrieben (zuerst rot).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, KU_WARNUNG_BERICHT } from '../regel/beleg-klaeren.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { stornoBelegId } from '../regel/plattformbericht-plan.js';
import { EINNAHME_SATZ_FASSUNGEN, EINNAHME_SATZ_WERTE } from '../regel/plattformbericht-satz.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, PROFIL_KU, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const MIT = (extra = {}) => ({ ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an', ...extra } });
const IMP = importIdOrakel({});
const FASSUNG = EINNAHME_SATZ_FASSUNGEN[0];
const DE = { code: 'DE', quelle: 'karte' };
const FR = { code: 'FR', quelle: 'karte' };
const z1 = (o = {}) => zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', auszahlung_ref: 'po_TEST_0101', land: DE, zeit: `${TAG}T09:12:44Z`, ...o });
const z2 = (o = {}) => zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', auszahlung_ref: 'po_TEST_0101', land: DE, zeit: `${TAG}T10:12:44Z`, ...o });
const satz = (wert, extra = {}) => ({ wert, text_version: FASSUNG, ...extra });
const best = (zs, extra = {}) => ({ gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: zs.reduce((a, x) => a + Math.abs(x.gebuehr_cent), 0) }, einnahme_fehlt: true, ...extra });
const ruf = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), o.env ?? ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const OPT = kernOptionenFuer(MIT());
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const wirkungen = (fs, profil = PROFIL_REGEL) => K.alleWirkungen(K.belegeFuerKern(belegDocs(fs), profil, OPT).belege, profil, OPT);
const kz = (ws, nr) => ws.filter((w) => w.welt === 'ust' && w.kz === nr && w.status === 'berechnet');
const cents = (ws) => ws.reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);

async function buchen({ config = MIT(), profil = PROFIL_REGEL, zeilen = [z1(), z2()], einnahmeSatz, vorher } = {}) {
  const fs = welt({ config, profil, steuerart: 'UNKLAR' });
  if (vorher) vorher(fs);
  const body = anfrage('buchen', zeilen, { bestaetigungen: best(zeilen, einnahmeSatz ? { einnahme_satz: einnahmeSatz } : {}) });
  const r = await ruf(fs, body);
  return { fs, r, body, einnahmen: (r.j.belege || []).filter((b) => b.bericht_art === 'einnahme') };
}

// ── Abwärtskompatibel ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('alte App ohne einnahme_satz: Sammelbeleg UNBEKANNT wie heute, kein neues Antwort- oder Protokollfeld (mit und ohne klaerungsdialog)', async () => {
  for (const config of [MIT(), MIT({ klaerungsdialog: 'aus' })]) {
    const { fs, r, einnahmen } = await buchen({ config });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(einnahmen.length, 1);
    assert.equal(fs.lies(P.beleg(einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
    assert.equal(Object.hasOwn(r.j, 'einnahme_satz'), false);
    assert.equal(Object.hasOwn(fs.lies(P.protokoll(IMP)).bestaetigungen, 'einnahme_satz'), false);
  }
});

test('Beleg-ID bleibt gleich mit und ohne Antwort (Idempotenz, Zurückziehen und Rückzug-Generation unverändert)', async () => {
  const a = await buchen({});
  const b = await buchen({ einnahmeSatz: satz('DE_19') });
  assert.deepEqual(a.einnahmen.map((x) => x.beleg_id), b.einnahmen.map((x) => x.beleg_id));
});

// ── 19 und 7 Prozent ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('DE_19: der Tagesbeleg ist sofort geklärt (A_INLAND_19, Kz 81, EÜR), Antwort mit Fassung und Zeitpunkt am Beleg, im Protokoll und in der Antwort', async () => {
  const { fs, r, einnahmen } = await buchen({ einnahmeSatz: satz('DE_19') });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const id = einnahmen[0].beleg_id;
  const d = fs.lies(P.beleg(id));
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(d.gesperrt, true, 'die Sperre des Berichts bleibt');
  const kl = d.steuer.migration.klaerung;
  assert.equal(kl.art, 'klaerungsdialog');
  assert.equal(kl.bericht_sammelbeleg, true);
  assert.deepEqual(kl.bericht_satzfrage, { wert: 'DE_19', text_version: FASSUNG, am: '2026-11-28T10:00:00.000Z' });
  assert.deepEqual(fs.lies(P.protokoll(IMP)).bestaetigungen.einnahme_satz, { wert: 'DE_19', text_version: FASSUNG, am: '2026-11-28T10:00:00.000Z' });
  assert.deepEqual(r.j.einnahme_satz, { wert: 'DE_19', belege: [{ beleg_id: id, land: 'DE', ergebnis: 'geklaert', steuerfall: 'A_INLAND_19' }] });
  const ws = wirkungen(fs);
  assert.deepEqual(cents(kz(ws, 81)), [2899, 551]);
  assert.ok(ws.some((w) => w.welt === 'euer' && w.status === 'berechnet' && w.netto_cent + (w.ust_cent || 0) > 0), 'zählt in der EÜR');
  assert.ok(belegDocs(fs).some((x) => x.id === id && Array.isArray(x.bericht_zahlungsrefs) && x.bericht_zahlungsrefs.includes('stripe:pi_TEST_0101') && Array.isArray(x.bericht_zahlungsnetz)), 'Verweise für die Doppelt-Erkennung späterer Webhooks wie bei der Klärung');
});

test('DE_19 ist fachlich gleich der Klärung von Hand (gleicher Steuerteil, gleiche Altfelder, gleiche Wirkung)', async () => {
  const auto = await buchen({ einnahmeSatz: satz('DE_19') });
  const hand = await buchen({});
  const id = hand.einnahmen[0].beleg_id;
  const k = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_kl'), beleg_id: id, angaben: { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 3450 }] }, bestaetigt: true }, ENV, {}, deps(hand.fs));
  assert.equal(k.status, 200, JSON.stringify(await k.clone().json()));
  const ohne = (d) => { const s = structuredClone(d.steuer); const kl = s.migration.klaerung; for (const f of ['am', 'anfrage_id', 'bericht_satzfrage']) delete kl[f]; delete s.migration.legacy_hash; const { steuer: _s, buchungstext: _b, ...rest } = d; return { steuer: s, rest }; }; // eslint-disable-line no-unused-vars
  assert.deepEqual(ohne(auto.fs.lies(P.beleg(id))), ohne(hand.fs.lies(P.beleg(id))));
  assert.deepEqual(wirkungen(auto.fs), wirkungen(hand.fs));
});

test('DE_7: A_INLAND_7, Kz 86', async () => {
  const { fs, einnahmen } = await buchen({ einnahmeSatz: satz('DE_7') });
  assert.equal(fs.lies(P.beleg(einnahmen[0].beleg_id)).steuer.steuerfall, 'A_INLAND_7');
  assert.deepEqual(cents(kz(wirkungen(fs), 86)), [3224, 226]);
});

test('Zeilen ohne Landangabe deckt „an Kunden in Deutschland“ ab (Landbestätigung am Beleg vermerkt)', async () => {
  const { fs, r, einnahmen } = await buchen({ zeilen: [z1({ land: undefined }), z2({ land: undefined })], einnahmeSatz: satz('DE_19') });
  const id = einnahmen[0].beleg_id;
  const d = fs.lies(P.beleg(id));
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(d.steuer.migration.klaerung.land_unbekannt_bestaetigt, true);
  assert.equal(r.j.einnahme_satz.belege[0].land, '-');
});

test('Land laut Bericht nicht Deutschland: eigener Sammelbeleg, bleibt offen (nie mit deutschem Satz), Grund ausland', async () => {
  const { fs, r, einnahmen } = await buchen({ zeilen: [z1(), z2({ land: FR })], einnahmeSatz: satz('DE_19') });
  assert.equal(einnahmen.length, 2);
  const nachLand = Object.fromEntries(r.j.einnahme_satz.belege.map((b) => [b.land, b]));
  assert.equal(nachLand.DE.ergebnis, 'geklaert');
  assert.deepEqual(nachLand.FR, { beleg_id: nachLand.FR.beleg_id, land: 'FR', ergebnis: 'offen', grund: 'ausland' });
  const fr = fs.lies(P.beleg(nachLand.FR.beleg_id));
  assert.equal(fr.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(Object.hasOwn(fr.steuer.migration || {}, 'klaerung'), false);
});

// ── Offen, Schalter, Status ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('„Gemischt oder weiß ich nicht“ (OFFEN): Tagesbeleg bleibt offen wie heute, die Antwort ist protokolliert', async () => {
  const { fs, r, einnahmen } = await buchen({ einnahmeSatz: satz('OFFEN') });
  assert.equal(fs.lies(P.beleg(einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(r.j.einnahme_satz.belege[0].grund, 'spaeter');
  assert.equal(fs.lies(P.protokoll(IMP)).bestaetigungen.einnahme_satz.wert, 'OFFEN');
});

test('Schalter klaerungsdialog aus (oder Konto nicht auf seiner Kontenliste): nichts wird geklärt (fail-closed), der Import selbst bucht wie heute', async () => {
  const aus = await buchen({ config: MIT({ klaerungsdialog: 'aus' }), einnahmeSatz: satz('DE_19') });
  assert.equal(aus.r.status, 200);
  assert.equal(aus.fs.lies(P.beleg(aus.einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(aus.r.j.einnahme_satz.belege[0].grund, 'aus');
  const liste = await buchen({ config: { ...MIT(), features_konten: { ...MIT().features_konten, klaerungsdialog: ['TESTANDERESKONTO'] } }, einnahmeSatz: satz('DE_19') });
  assert.equal(liste.fs.lies(P.beleg(liste.einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(liste.r.j.einnahme_satz.belege[0].grund, 'aus');
});

test('Kleinunternehmer (KU): A_KU mit dem Warnhinweis § 14c im Buchungstext; ein Satz (DE_19) bei Kleinunternehmern wird nie gebucht', async () => {
  const ku = await buchen({ profil: PROFIL_KU, einnahmeSatz: satz('KU') });
  assert.equal(ku.r.status, 200, JSON.stringify(ku.r.j));
  const d = ku.fs.lies(P.beleg(ku.einnahmen[0].beleg_id));
  assert.equal(d.steuer.steuerfall, 'A_KU');
  assert.ok(d.buchungstext.includes(KU_WARNUNG_BERICHT));
  assert.equal(d.steuer.migration.klaerung.ku_einnahme, true);
  const falsch = await buchen({ profil: PROFIL_KU, einnahmeSatz: satz('DE_19') });
  assert.equal(falsch.fs.lies(P.beleg(falsch.einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(falsch.r.j.einnahme_satz.belege[0].grund, 'status_kleinunternehmer');
  const regelKu = await buchen({ einnahmeSatz: satz('KU') });
  assert.equal(regelKu.fs.lies(P.beleg(regelKu.einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(regelKu.r.j.einnahme_satz.belege[0].grund, 'status_nicht_kleinunternehmer');
});

test('Schutzprüfung der Klärung greift: Beleg mit gleichem Betrag am Nachbartag (Netz) bleibt offen, nichts geraten', async () => {
  const { fs, r, einnahmen } = await buchen({ einnahmeSatz: satz('DE_19'), vorher: (w) => w.setze(P.beleg('beleg_webhook_TEST_netz'), { typ: 'rechnung_ausgehend', betrag: 23.8, betrag_netto: 20, mwst_satz: '19', bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'stripe_webhook', plattform_ref: 'stripe:pi_TEST_9999', createdAt: '2026-10-15T09:00:00.000Z' }) });
  assert.equal(fs.lies(P.beleg(einnahmen[0].beleg_id)).steuer.steuerfall, 'UNBEKANNT');
  assert.equal(r.j.einnahme_satz.belege[0].grund, 'bericht_einzelbelege_moeglich');
});

// ── Korrigieren, Wiederholen ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Korrigieren: Klärung zurücknehmen stellt den offenen Beleg her; Tag zurückziehen hebt den geklärten Beleg auf', async () => {
  const a = await buchen({ einnahmeSatz: satz('DE_19') });
  const id = a.einnahmen[0].beleg_id;
  const z = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id: anfrageId('TEST_zu'), beleg_id: id, bestaetigt: true }, ENV, {}, deps(a.fs));
  assert.equal(z.status, 200, JSON.stringify(await z.clone().json()));
  assert.equal(a.fs.lies(P.beleg(id)).steuer.steuerfall, 'UNBEKANNT');
  const b = await buchen({ einnahmeSatz: satz('DE_19') });
  const zi = await ruf(b.fs, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_zi'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG, grund: 'Test Rückzug' });
  assert.equal(zi.status, 200, JSON.stringify(zi.j));
  assert.ok(b.fs.lies(P.beleg(await stornoBelegId({ uid: UID, beleg_id: id }))), 'Gegenbeleg angelegt');
  assert.deepEqual(cents(kz(wirkungen(b.fs), 81)), [0, 0]);
});

test('Wiederholung derselben Anfrage: nichts doppelt, der Beleg bleibt geklärt', async () => {
  const a = await buchen({ einnahmeSatz: satz('DE_19') });
  const nochmal = structuredClone(a.body); nochmal.bestaetigungen.gebuehr_steuerart.gebuehr_summe_cent = 0; // die Gebühren sind schon gebucht (Vorschau der App zeigt 0)
  const r2 = await ruf(a.fs, nochmal);
  assert.equal(r2.status, 200, JSON.stringify(r2.j));
  assert.equal(r2.j.ergebnis, 'nichts_zu_buchen');
  assert.equal(a.fs.lies(P.beleg(a.einnahmen[0].beleg_id)).steuer.steuerfall, 'A_INLAND_19');
  assert.deepEqual(cents(kz(wirkungen(a.fs), 81)), [2899, 551]);
});

// ── Form ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Form: nur bekannte Werte und Fassungen, sonst FORM (nichts geschrieben)', async () => {
  assert.deepEqual([...EINNAHME_SATZ_WERTE], ['DE_19', 'DE_7', 'KU', 'OFFEN']);
  for (const falsch of [{ wert: 'DE_16', text_version: FASSUNG }, { wert: 'DE_19', text_version: 'erfunden-v9' }, { wert: 'DE_19' }, { wert: 'DE_19', text_version: FASSUNG, extra: 1 }, 'DE_19']) {
    const fs = welt({ config: MIT(), steuerart: 'UNKLAR' });
    const r = await ruf(fs, anfrage('buchen', [z1(), z2()], { bestaetigungen: best([z1(), z2()], { einnahme_satz: falsch }) }));
    assert.ok(r.status === 400, `${JSON.stringify(falsch)}: ${r.status}`);
    assert.equal(belegDocs(fs).length, 0);
  }
});

test('Vorschau nennt den Steuerstatus des Tages (für die Frage in der App)', async () => {
  const fs = welt({ config: MIT(), steuerart: 'UNKLAR' });
  assert.equal((await ruf(fs, anfrage('vorschau', [z1(), z2()]))).j.steuerstatus, 'regel');
  const fs2 = welt({ config: MIT(), profil: PROFIL_KU, steuerart: 'UNKLAR' });
  assert.equal((await ruf(fs2, anfrage('vorschau', [z1(), z2()]))).j.steuerstatus, 'ku');
});

test('Gegenlesung: einnahme_satz gilt nur für buchen; zeile_vorschau und zeile_entscheiden lehnen es ab (sonst stünde die Antwort im Protokoll, ohne dass geklärt wird)', async () => {
  const { zeilenAnfragePruefen } = await import('../regel/plattformbericht-zeilen-form.js');
  const h = { HEX32: /^[0-9a-f]{32}$/, istTag: () => true, bestaetigungenPruefen: () => null };
  const a = { import_id: 'a'.repeat(32), tag: TAG, z: 'b'.repeat(32), bestaetigungen: { einnahme_satz: satz('DE_19') } };
  for (const aktion of ['zeile_vorschau', 'zeile_entscheiden']) assert.deepEqual(zeilenAnfragePruefen(aktion, a, h), { code: 'FORM', feld: 'bestaetigungen' }, aktion);
  assert.equal(zeilenAnfragePruefen('zeile_vorschau', { ...a, bestaetigungen: {} }, h), null);
});
