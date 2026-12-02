// Klärungsweg P5a Teil 2 (Worker): (1) keine Doppelzählung zwischen geklärtem Sammelbeleg und Webhook-Einzelbelegen (beide Reihenfolgen), (2) frei wählbarer Leistungstag mit Rückzug über das Wirkdatum
// des Originals, (7) Gebührenbeleg mit Steuerart UNKLAR klärbar, (8) § 14c-Warntext für Berichtszahlungen. Echter Bericht-Import, echter Kern, In-Memory-Firestore. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, KU_WARNUNG_BERICHT } from '../regel/beleg-klaeren.js';
import { stornoBelegId } from '../regel/plattformbericht-plan.js';
import { konfigCacheLeeren } from '../regel/klaerung-bericht.js';
import { kernOptionenFuer } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, PROFIL_KU, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';
import { zuruecksetzen } from './integr-s1-helfer.mjs';
import { config, post, belege, S, stripeSigniert, featureSetzen, docs, USER, env, PROFIL, SS, kodiereFelder as kodiere1 } from './klaerung-p1-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an' } };
const IMP = importIdOrakel({});
const OPT = kernOptionenFuer(CONFIG);
const DE = { code: 'DE', quelle: 'karte' };
const z19 = (o = {}) => zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', auszahlung_ref: 'po_TEST_0101', land: DE, ...o });
const z7 = (o = {}) => zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', auszahlung_ref: 'po_TEST_0101', zeit: '2026-10-14T10:12:44Z', land: DE, ...o });
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z' };
const rufPlattform = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; };
async function gebucht({ zeilen, profil = PROFIL_REGEL, steuerart = 'UNKLAR' } = {}) {
  const fs = welt({ config: CONFIG, profil, steuerart }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const z = zeilen ?? [z19(), z7()];
  const fee = z.reduce((a, x) => a + Math.abs(x.gebuehr_cent), 0);
  const best = { gebuehr_steuerart: { wert: steuerart, hinweis_version: '2026-11-1', gebuehr_summe_cent: fee }, einnahme_fehlt: true };
  const r = await rufPlattform(fs, anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: best }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return { fs, id: r.j.belege.find((b) => b.bericht_art === 'einnahme').beleg_id, gebuehrId: (r.j.belege.find((b) => b.bericht_art === 'gebuehr') || {}).beleg_id };
}
const ANG = (extra = {}) => ({ rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], ...extra });
async function klaere(fs, id, angaben, extra = {}) { const ex = angaben.gebuehr_steuerart === 'DE_UST_AUSGEWIESEN' && !('anbieter_ausland_bestaetigt' in extra) ? { anbieter_ausland_bestaetigt: true, ...extra } : extra; const r = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_k2'), beleg_id: id, angaben, bestaetigt: true, ...ex }, ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; }
async function zurueck(fs, id) { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id: anfrageId('TEST_z2'), beleg_id: id, bestaetigt: true }, ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; }
const zieh = (fs) => rufPlattform(fs, { aktion: 'zurueckziehen', anfrage_id: anfrageId('TEST_zi2'), userId: UID, token: 'TESTTOKEN', plattform: 'stripe', konto_ref: 'standard', import_id: IMP, tag: TAG });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const belegDocs = (fs) => [...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) }));
const wirkungen = (fs, profil = PROFIL_REGEL) => K.alleWirkungen(K.belegeFuerKern(belegDocs(fs), profil, OPT).belege, profil, OPT);
function auswertung(fs, profil = PROFIL_REGEL) {
  const a = K.auswertungFuerJahr(K.belegeFuerKern(belegDocs(fs), profil, OPT).belege, profil, 2026, OPT);
  return JSON.stringify({ dashboard: a.dashboard, ustva: a.ustva.map((u) => [u.periode, u.kennzahlen]), euer: a.euer, hinweise: a.hinweise, warnungen: a.warnungen });
}
const kz = (ws, nr) => ws.filter((w) => w.welt === 'ust' && w.kz === nr && w.status === 'berechnet');
const cents = (ws) => ws.reduce((a, w) => [a[0] + w.netto_cent, a[1] + w.ust_cent], [0, 0]);

// ── (1) Doppelzählung ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Webhook-Einzelbeleg zu einer Zahlung des Sammelbelegs liegt schon vor: Klärung und Vorschau abgelehnt (bericht_einzelbelege_vorhanden), nichts geschrieben; gelöscht oder storniert zählt nicht', async () => {
  const { fs, id } = await gebucht();
  fs.setze(P.beleg('beleg_webhook_TEST_0777'), { ...ORIG, bezahlt_am: TAG, plattform_ref: 'stripe:pi_TEST_0102', quelle: 'stripe_webhook' });
  const vorher = abbild(fs);
  for (const extra of [{}, { modus: 'vorschau', bestaetigt: undefined }]) {
    const r = await klaere(fs, id, ANG(), extra);
    assert.equal(r.status, 409, JSON.stringify(r.j));
    assert.equal(r.j.grund, 'bericht_einzelbelege_vorhanden');
    assert.equal(r.j.anzahl, 1);
  }
  assert.equal(abbild(fs), vorher);
  fs.setze(P.beleg('beleg_webhook_TEST_0777'), { ...ORIG, bezahlt_am: TAG, plattform_ref: 'stripe:pi_TEST_0102', deleted: true });
  assert.equal((await klaere(fs, id, ANG())).status, 200);
  const g = await gebucht();
  g.fs.setze(P.beleg('beleg_webhook_TEST_0778'), { ...ORIG, bezahlt_am: TAG, plattform_ref: 'stripe:pi_TEST_0101', storniert: true });
  assert.equal((await klaere(g.fs, g.id, ANG())).status, 200);
});

test('Anderer Verkauf (andere plattform_ref, Erstattung, Ausgabe) blockiert nicht', async () => {
  const { fs, id } = await gebucht();
  fs.setze(P.beleg('b_a'), { ...ORIG, bezahlt_am: TAG, plattform_ref: 'stripe:pi_ANDERE' });
  fs.setze(P.beleg('b_b'), { ...ORIG, bezahlt_am: TAG, typ: 'rechnung_eingehend', plattform_ref: 'stripe:pi_TEST_0101' });
  assert.equal((await klaere(fs, id, ANG())).status, 200);
});

test('Nach der Klärung speichert der Sammelbeleg die Zahlungsverweise (nur plattform_ref-Form); Rücknahme entfernt sie wieder', async () => {
  const { fs, id } = await gebucht();
  assert.equal((await klaere(fs, id, ANG())).status, 200);
  const refs = fs.lies(P.beleg(id)).bericht_zahlungsrefs;
  assert.deepEqual([...refs].sort(), ['stripe:pi_TEST_0101', 'stripe:pi_TEST_0102', 'stripe:txn_TEST_0101', 'stripe:txn_TEST_0102']);
  assert.equal((await zurueck(fs, id)).status, 200);
  assert.equal(fs.lies(P.beleg(id)).bericht_zahlungsrefs, undefined);
});

function aufbauWebhook() {
  zuruecksetzen(); konfigCacheLeeren(); featureSetzen(['klaerungsdialog'], 'an', 'an'); env.STEUERKERN_MODUS = 'an';
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiere1(PROFIL));
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  featureSetzen(['klaerungsdialog'], 'an', 'an');
}
const stripeEvent = (pi) => { const body = JSON.stringify({ id: `evt_${pi}`, type: 'payment_intent.succeeded', livemode: true, data: { object: { id: pi, amount_received: 11900, currency: 'eur', created: Math.floor(Date.parse('2026-10-14T09:00:00Z') / 1000), description: 'Coaching' } } }); return post('stripe', body, stripeSigniert(body, SS)); };
const sammel = (x = {}) => ({ typ: 'rechnung_ausgehend', quelle: 'plattformbericht_stripe', bericht_art: 'einnahme', bezahlt_am: '2026-10-14', betrag: 119, schema_version: 2, gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht_zahlungsrefs: ['stripe:pi_p1'],
  steuer: { steuerfall: 'A_INLAND_19', migration: { klaerung: { art: 'klaerungsdialog', bericht_sammelbeleg: true } } }, ...x });
const SID = 'beleg_pb_' + 'd4'.repeat(16);

test('Webhook später: ein Webhook-Beleg zu einer Zahlung eines geklärten Sammelbelegs wird als „möglicherweise doppelt“ offen gelassen (ust_unklar, Marke, Text) und zählt nicht; ohne Treffer oder ohne Schalter normal', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  await stripeEvent('pi_p1');
  let b = belege('stripe_webhook');
  assert.equal(b.length, 1);
  const d = b[0];
  assert.equal(d.ust_unklar === true || d.ust_unklar?.booleanValue === true, true, 'offen gelassen');
  const roh = JSON.stringify(d);
  assert.match(roh, /möglicherweise doppelt/i);
  assert.match(roh, new RegExp(SID), 'Marke verweist auf den Sammelbeleg');
  // anderer Verkauf: normal
  await stripeEvent('pi_p2');
  const normal = belege('stripe_webhook').find((x) => /pi_p2/.test(JSON.stringify(x)));
  assert.ok(normal); assert.ok(!/möglicherweise doppelt/i.test(JSON.stringify(normal)));
  // Schalter aus: normal
  aufbauWebhook(); featureSetzen([], 'an', 'an');
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  await stripeEvent('pi_p1');
  assert.ok(!/möglicherweise doppelt/i.test(JSON.stringify(belege('stripe_webhook')[0])));
});

test('Webhook später, aber Sammelbeleg nicht (mehr) aktiv (Klärung zurückgenommen, Tag zurückgezogen, gelöscht, nicht geklärt): normal gezählt', async () => {
  const fall = {
    ohne_klaerung: sammel({ steuer: { steuerfall: 'UNBEKANNT', migration: {} } }),
    geloescht: sammel({ deleted: true }),
  };
  for (const [name, doc] of Object.entries(fall)) {
    aufbauWebhook();
    docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(doc));
    await stripeEvent('pi_p1');
    assert.ok(!/möglicherweise doppelt/i.test(JSON.stringify(belege('stripe_webhook')[0])), name);
  }
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  const sid = await stornoBelegId({ uid: USER, beleg_id: SID });
  docs.set(`users/${USER}/dokumente/${sid}`, kodiere1({ quelle: 'plattformbericht_stripe', storno_von: SID, gesperrt: true }));
  await stripeEvent('pi_p1');
  assert.ok(!/möglicherweise doppelt/i.test(JSON.stringify(belege('stripe_webhook')[0])), 'Rückzug');
});

test('Markierter Webhook-Beleg: solange der Sammelbeleg geklärt und aktiv ist, nicht klärbar (einzelbeleg_doppelt); nach Rücknahme klärbar wie ein normaler offener Beleg', async () => {
  const { fs, id } = await gebucht();
  assert.equal((await klaere(fs, id, ANG())).status, 200);
  const dop = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 119, mwst_satz: '19', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', plattform_ref: 'stripe:pi_TEST_0101', ust_unklar: true, buchungstext: 'Stripe · Möglicherweise doppelt: x', moeglicherweise_doppelt: { sammelbeleg_id: id }, createdAt: '2026-10-14T10:00:00.000Z', datum: TAG };
  fs.setze(P.beleg('b_dop'), dop);
  const a = await klaere(fs, 'b_dop', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(a.status, 409, JSON.stringify(a.j)); assert.equal(a.j.grund, 'einzelbeleg_doppelt');
  assert.equal((await zurueck(fs, id)).status, 200);
  const b = await klaere(fs, 'b_dop', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(b.status, 200, JSON.stringify(b.j));
  assert.equal(fs.lies(P.beleg('b_dop')).steuer.steuerfall, 'A_INLAND_19');
  assert.equal(fs.lies(P.beleg('b_dop')).ust_unklar, undefined);
});

test('Ein ust_unklar-Beleg ohne Marke bleibt nicht klärbar (Regelbesteuerung): die Lockerung gilt nur für die Doppelt-Marke', async () => {
  const { fs } = await gebucht();
  fs.setze(P.beleg('b_unklar'), { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 119, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', ust_unklar: true, createdAt: '2026-10-14T10:00:00.000Z', datum: TAG });
  const r = await klaere(fs, 'b_unklar', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'fremdwaehrung_oder_unklar');
});

// ── (2) Frei wählbarer Leistungstag ──────────────────────────────────────────────────────────────────────────────────────────────────

test('Leistungstag in einem anderen Monat und Quartal: Klärung mit Bestätigung des Zeitraums; Kz 81/86 im Quartal des Leistungstags; Rückzug hebt das Paar auf (Wirkdatum des Gegenbelegs folgt dem Leistungstag)', async () => {
  const ohne = welt({ config: CONFIG, steuerart: 'UNKLAR' }); ohne.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const { fs, id } = await gebucht();
  const vorher = abbild(fs);
  const ang = ANG({ rechnungsdatum: '2026-09-30', leistungsdatum: '2026-09-30' });
  const r0 = await klaere(fs, id, ang);
  assert.equal(r0.status, 409, JSON.stringify(r0.j)); assert.equal(r0.j.grund, 'datum_abweichung_bestaetigung_fehlt');
  assert.equal(abbild(fs), vorher);
  const r = await klaere(fs, id, ang, { datum_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const s = fs.lies(P.beleg(id)).steuer;
  assert.equal(s.leistung.bis, '2026-09-30');
  const ws = wirkungen(fs).filter((w) => w.beleg_id === id);
  assert.equal(kz(ws, 81)[0].periode, '2026-Q3');
  const z = await zieh(fs);
  assert.equal(z.status, 200, JSON.stringify(z.j));
  const sid = await stornoBelegId({ uid: UID, beleg_id: id });
  assert.equal(fs.lies(P.beleg(sid)).steuer.wirkdatum, '2026-09-30');
  assert.deepEqual(wirkungen(fs).filter((w) => w.beleg_id === id || w.beleg_id === sid), []);
  assert.equal(auswertung(fs), auswertung(ohne));
});

test('Leistungstag in einem anderen Quartal: Festschreibung dieses Quartals sperrt Klärung; nach der Klärung sperrt sie auch den Rückzug (Zeitraum des Originals), nichts geschrieben', async () => {
  const a = await gebucht();
  a.fs.setze(P.festschreibung('ust-2026-Q3'), { status: 'festgeschrieben' });
  const va = abbild(a.fs);
  const ra = await klaere(a.fs, a.id, ANG({ rechnungsdatum: '2026-09-30', leistungsdatum: '2026-09-30' }), { datum_abweichung_bestaetigt: true });
  assert.equal(ra.status, 409); assert.equal(ra.j.fehler[0].code, 'GESPERRT');
  assert.equal(abbild(a.fs), va);
  const b = await gebucht();
  assert.equal((await klaere(b.fs, b.id, ANG({ rechnungsdatum: '2026-09-30', leistungsdatum: '2026-09-30' }), { datum_abweichung_bestaetigt: true })).status, 200);
  b.fs.setze(P.festschreibung('ust-2026-Q3'), { status: 'festgeschrieben' });
  const vb = abbild(b.fs);
  const rb = await zieh(b.fs);
  assert.equal(rb.status, 409, JSON.stringify(rb.j)); assert.equal(rb.j.grund, 'festgeschrieben');
  assert.equal(abbild(b.fs), vb);
});

test('Datum nach heute bleibt ungültig; Rechnungsdatum nach dem Leistungstag erlaubt; Standard (nur Zahltag) bleibt ohne Rückfrage', async () => {
  const { fs, id } = await gebucht();
  const r1 = await klaere(fs, id, ANG({ leistungsdatum: '2026-12-31' }));
  assert.equal(r1.status, 409); assert.equal(r1.j.grund, 'datum_ungueltig');
  const r2 = await klaere(fs, id, ANG({ rechnungsdatum: TAG, leistungsdatum: TAG }), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(r2.status, 200); assert.equal(r2.j.vorschau.datum_abweichung_bestaetigung_noetig, false);
});

// ── (7) Gebührenbeleg mit Steuerart UNKLAR ───────────────────────────────────────────────────────────────────────────────────────────

test('Gebührenbeleg UNKLAR: Steuerart DE_UST_AUSGEWIESEN klärt zu E_INLAND_VORSTEUER (Vorsteuer Kz 66), STEUERFREI_LAUT_ANBIETER zu E_INLAND_OHNE_VORSTEUER; Sperre und Echtheit bleiben', async () => {
  for (const [art, fall] of [['DE_UST_AUSGEWIESEN', 'E_INLAND_VORSTEUER'], ['STEUERFREI_LAUT_ANBIETER', 'E_INLAND_OHNE_VORSTEUER']]) {
    const { fs, gebuehrId } = await gebucht();
    const vor = fs.lies(P.beleg(gebuehrId));
    assert.equal(vor.steuer.steuerfall, 'UNBEKANNT');
    const r = await klaere(fs, gebuehrId, { gebuehr_steuerart: art });
    assert.equal(r.status, 200, art + JSON.stringify(r.j));
    const d = fs.lies(P.beleg(gebuehrId));
    assert.equal(d.steuer.steuerfall, fall);
    assert.equal(d.steuer.herkunft.weg, 'plattformbericht');
    assert.equal(d.gesperrt, true); assert.deepEqual(d.gesperrt_durch, ['plattformbericht']);
    assert.deepEqual(d.bericht, vor.bericht); assert.equal(d.bericht_sig, vor.bericht_sig);
    assert.equal(d.ust_unklar, undefined);
    assert.match(d.buchungstext, /Von dir bestätigt am 28\.11\.2026/);
    assert.equal(K.driftStatus({ ...d, id: gebuehrId }), 'ok');
    const ws = wirkungen(fs).filter((w) => w.beleg_id === gebuehrId && w.welt === 'ust' && w.status === 'berechnet');
    if (art === 'DE_UST_AUSGEWIESEN') assert.ok(ws.some((w) => w.kz === 66), 'Vorsteuer');
    else assert.ok(!ws.some((w) => w.kz === 66));
    // Rücknahme stellt den Zustand her, danach lässt sich erneut klären
    assert.deepEqual((await zurueck(fs, gebuehrId)).status, 200);
    assert.deepEqual(fs.lies(P.beleg(gebuehrId)), vor);
  }
});

test('Gebührenbeleg: Rückzug des Tages nach der Klärung hebt das Paar auf (Auswertung gleich ohne Import); Rückzug zuerst: Klärung abgelehnt', async () => {
  const ohne = welt({ config: CONFIG, steuerart: 'UNKLAR' }); ohne.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const a = await gebucht();
  assert.equal((await klaere(a.fs, a.gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' })).status, 200);
  assert.equal((await klaere(a.fs, a.id, ANG())).status, 200);
  assert.equal((await zieh(a.fs)).status, 200);
  assert.equal(auswertung(a.fs), auswertung(ohne));
  const b = await gebucht();
  assert.equal((await zieh(b.fs)).status, 200);
  const r = await klaere(b.fs, b.gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'bericht_zurueckgezogen');
});

test('Gebührenbeleg: andere Steuerarten (Reverse Charge, UNKLAR), fehlende Angabe, Sätze statt Steuerart, bestätigte Steuerart am Beleg, Kleinunternehmer: abgelehnt, nichts geschrieben', async () => {
  const { fs, gebuehrId, id } = await gebucht();
  const vorher = abbild(fs);
  const f = async (angaben, grund, extra) => { const r = await klaere(fs, gebuehrId, angaben, extra); assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.grund, grund, JSON.stringify(r.j)); };
  await f({ gebuehr_steuerart: 'RC_13B_EU' }, 'steuerart_nicht_unterstuetzt');
  await f({ gebuehr_steuerart: 'UNKLAR' }, 'steuerart_nicht_unterstuetzt');
  await f({ gebuehr_steuerart: 'XYZ' }, 'steuerart_nicht_unterstuetzt');
  await f({ rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 50 }] }, 'gebuehr_steuerart_fehlt');
  const r = await klaere(fs, id, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'steuerart_nur_bei_gebuehr');
  assert.equal(abbild(fs), vorher);
  const k = await gebucht({ profil: PROFIL_KU });
  const rk = await klaere(k.fs, k.gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(rk.status, 409); assert.equal(rk.j.grund, 'status_nicht_regel');
  // Steuerart schon bestätigt (nicht UNKLAR): der Beleg ist nicht offen
  const b = await gebucht({ steuerart: 'DE_UST_AUSGEWIESEN' });
  const rb = await klaere(b.fs, b.gebuehrId, { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  assert.equal(rb.status, 409); assert.ok(['nicht_offen', 'bericht_nicht_pruefbar'].includes(rb.j.grund), JSON.stringify(rb.j));
});

test('Gebührenbeleg: Echtheit und Summe: geänderter Betrag oder fehlende Paketzeile = nicht prüfbar; Idempotenz und update_time wie überall', async () => {
  const { fs, gebuehrId } = await gebucht();
  const d = fs.lies(P.beleg(gebuehrId));
  fs.setze(P.beleg(gebuehrId), { ...d, betrag: 9.99 });
  const r = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'bericht_nicht_pruefbar');
  fs.setze(P.beleg(gebuehrId), d);
  const aid = anfrageId('TEST_g2');
  assert.equal((await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, { anfrage_id: aid })).status, 200);
  const nach = abbild(fs);
  const w = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, { anfrage_id: aid });
  assert.equal(w.j.code, 'bereits_geklaert'); assert.equal(abbild(fs), nach);
  const f = await gebucht();
  const fa = await klaere(f.fs, f.gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, { update_time: '2020-01-01T00:00:00.000000Z' });
  assert.equal(fa.j.grund, 'beleg_geaendert');
});

// ── (8) Warntext § 14c für Berichtszahlungen ─────────────────────────────────────────────────────────────────────────────────────────

test('§ 14c-Warntext für Berichtszahlungen spricht von Zahlung und Plattform, nicht vom Shop; derselbe Wortlaut in Antwort, Vorschau und Vermerk; Webhook-Belege behalten den alten Text', async () => {
  assert.ok(!/Shop/.test(KU_WARNUNG_BERICHT)); assert.match(KU_WARNUNG_BERICHT, /Plattform/); assert.match(KU_WARNUNG_BERICHT, /§ 14c UStG/); assert.match(KU_WARNUNG_BERICHT, /Stand 02\.12\.2026/); assert.match(KU_WARNUNG_BERICHT, /Rechnung in deinem Namen/); // Nachlesung BW, H2: Anknüpfung an den Steuerausweis
  for (const w of ['Steuerberater', 'korrekt', 'geprüft']) assert.ok(!KU_WARNUNG_BERICHT.includes(w));
  const { fs, id } = await gebucht({ profil: PROFIL_KU });
  const v = await klaere(fs, id, { rechnungsdatum: TAG, ku_einnahme: true }, { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.j.vorschau.warnung_14c, KU_WARNUNG_BERICHT);
  const r = await klaere(fs, id, { rechnungsdatum: TAG, ku_einnahme: true }, { ku_warnung_bestaetigt: true });
  assert.equal(r.j.warnung_14c, KU_WARNUNG_BERICHT);
  assert.ok(fs.lies(P.beleg(id)).buchungstext.includes(KU_WARNUNG_BERICHT));
});
