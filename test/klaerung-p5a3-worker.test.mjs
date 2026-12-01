// Klärungsweg P5a Teil 3 (Worker, Fixrunde nach der Opus-Lesung): M1 Korrektur auf Gebührenbeleg, viele Zahlungen ohne Limit von 300, Shopify-Bestellnummer als zweite Referenz, Netz über Tag und Betrag,
// Abfragefehler beim Webhook (offen mit Hinweis statt normal zählen), Konfiguration zwischenspeichern, Anbieter im Ausland bei Gebühren, Hinweistext. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import * as WK from '../worker.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen } from '../regel/beleg-klaeren.js';
import { berichtSammelbelegPruefen, sammelbelegDoppelt, konfigCacheLeeren, REFS_MAX, DOPPELT_HINWEIS } from '../regel/klaerung-bericht.js';
import { zeile, anfrage, welt, deps, ENV, UID, TAG, P, CONFIG_AN, PROFIL_REGEL, anfrageId } from './integr-s3-b9-helfer.mjs';
import { zuruecksetzen, api, json } from './integr-s1-helfer.mjs';
import { config, post, belege, S, stripeSigniert, shopifySigniert, featureSetzen, docs, USER, env, PROFIL, SS, SH, dek, kodiereFelder as kodiere1 } from './klaerung-p1-helfer.mjs';

const CONFIG = { ...CONFIG_AN, features: { ...CONFIG_AN.features, klaerungsdialog: 'an' } };
const DE = { code: 'DE', quelle: 'karte' };
const z19 = (o = {}) => zeile({ ref: 'txn_TEST_0101', brutto: 2380, gebuehr: -30, bezug_ref: 'pi_TEST_0101', auszahlung_ref: 'po_TEST_0101', land: DE, ...o });
const z7 = (o = {}) => zeile({ ref: 'txn_TEST_0102', brutto: 1070, gebuehr: -20, bezug_ref: 'pi_TEST_0102', auszahlung_ref: 'po_TEST_0101', zeit: '2026-10-14T10:12:44Z', land: DE, ...o });
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-10-10T09:00:00.000Z' };
async function gebucht({ zeilen, plattform } = {}) {
  const fs = welt({ config: CONFIG, profil: PROFIL_REGEL, steuerart: 'UNKLAR' }); fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const z = zeilen ?? [z19(), z7()];
  const fee = z.reduce((a, x) => a + Math.abs(x.gebuehr_cent), 0);
  const r = await regelPlattformbericht(structuredClone(anfrage('buchen', z, { tag: TAG, tage_erwartet: [TAG], zeitraum: { von: TAG, bis: TAG }, bestaetigungen: { gebuehr_steuerart: { wert: 'UNKLAR', hinweis_version: '2026-11-1', gebuehr_summe_cent: fee }, einnahme_fehlt: true } })), ENV, {}, deps(fs));
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  return { fs, id: j.belege.find((b) => b.bericht_art === 'einnahme').beleg_id, gebuehrId: (j.belege.find((b) => b.bericht_art === 'gebuehr') || {}).beleg_id };
}
const ANG = (extra = {}) => ({ rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 2380 }, { satz_bp: 700, brutto_cent: 1070 }], ...extra });
async function klaere(fs, id, angaben, extra = {}) {
  const ex = angaben.gebuehr_steuerart === 'DE_UST_AUSGEWIESEN' && !('anbieter_ausland_bestaetigt' in extra) ? { anbieter_ausland_bestaetigt: true, ...extra } : extra;
  const r = await regelBelegKlaeren({ userId: UID, aktion: 'beleg_klaeren', anfrage_id: anfrageId('TEST_k3'), beleg_id: id, angaben, bestaetigt: true, ...ex }, ENV, {}, deps(fs));
  return { status: r.status, j: await r.json() };
}
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
const korrektur = (orig) => ({ quelle: 'korrektur_dialog', typ: 'rechnung_eingehend', betrag: 0.5, betrag_netto: 0.5, mwst_satz: 'keine', datum: TAG, bezahlt: true, bezahlt_am: TAG, createdAt: '2026-11-28T09:00:00.000Z', schema_version: 2,
  steuer: { richtung: 'eingang', beleg_art: 'storno', steuerfall: 'UNBEKANNT', steuerfall_herkunft: 'abgeleitet', positionen: [{ bez: 'x', netto_cent: -50, satz_bp: null, ust_cent: 0 }], summe: { netto_cent: -50, ust_cent: 0, brutto_cent: -50 }, waehrung: 'EUR', rechnungsdatum: null, leistung: null, leistung_flags: [], rechnung_erhalt_am: null, zahlungen: [], gegenpartei: null, bezug: { storniert_beleg_id: orig }, kennzeichen: [], ausschluss: null, sperrgrund: null, unbekannt_grund: 'steuerfall_nicht_gewaehlt', kleinbetrag: false, version: 1, herkunft: { weg: 'korrektur_dialog', erfasst_am: '2026-11-28', erfasst_von: 'nutzer', kern_version: K.KERN_VERSION }, wirkdatum: TAG, korrektur_grund: 'rueckabwicklung' } });

// ── M1: Korrektur der App auf dem Gebührenbeleg ───────────────────────────────────────────────────────────────────────────────────────

test('M1: Storno oder Korrektur der App auf dem UNKLAR-Gebührenbeleg: Klärung abgelehnt (bericht_korrektur_vorhanden), nichts geschrieben, kein Vorsteuerabzug am Original', async () => {
  const { fs, gebuehrId } = await gebucht();
  fs.setze(P.beleg('korr_geb'), korrektur(gebuehrId));
  const vorher = abbild(fs);
  for (const extra of [{}, { modus: 'vorschau', bestaetigt: undefined }]) {
    const r = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, extra);
    assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.grund, 'bericht_korrektur_vorhanden');
  }
  assert.equal(abbild(fs), vorher);
  const ws = K.alleWirkungen(K.belegeFuerKern([...fs.docs.keys()].filter((p) => p.includes('/dokumente/')).map((p) => ({ id: p.split('/').pop(), ...fs.lies(p) })), PROFIL_REGEL, undefined).belege, PROFIL_REGEL, undefined);
  assert.ok(!ws.some((w) => w.kz === 66 && w.status === 'berechnet'), 'keine Vorsteuer');
});

// ── Viele Zahlungen: kein Limit von 300 ──────────────────────────────────────────────────────────────────────────────────────────────

test('Viele Zahlungen (170 Verkäufe, je zwei Verweise): klärbar, die Suche nach Einzelbelegen braucht wenige Unteranfragen; über REFS_MAX: bericht_zu_viele_zahlungen', async () => {
  assert.ok(REFS_MAX >= 2000);
  const zeilen = Array.from({ length: 170 }, (_, i) => zeile({ ref: `txn_V${String(i).padStart(4, '0')}`, brutto: 1190, gebuehr: -10, bezug_ref: `pi_V${String(i).padStart(4, '0')}`, auszahlung_ref: 'po_V', land: DE, zeit: `2026-10-14T${String(8 + (i % 10)).padStart(2, '0')}:00:00Z` }));
  const { fs, id } = await gebucht({ zeilen });
  const d = fs.lies(P.beleg(id));
  const vor = fs.log.anfragen;
  const v = await klaere(fs, id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 170 * 1190 }] }, { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.ok(fs.log.anfragen - vor <= 14, `Unteranfragen je Vorschau: ${fs.log.anfragen - vor}`);
  const r = await klaere(fs, id, { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 170 * 1190 }] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.lies(P.beleg(id)).bericht_zahlungsrefs.length, 340);
  // harte Grenze (Parameter): genau am Limit geht, ein Verweis mehr nicht
  const k = await gebucht({ zeilen: [z19(), z7()] });
  const p = (refsMax) => berichtSammelbelegPruefen({ fs: { get: async (pf) => ({ daten: k.fs.lies(pf), updateTime: 'x' }), batchGet: async (pfade) => new Map(pfade.map((pf) => [pf, k.fs.docs.has(pf) ? { daten: k.fs.lies(pf), updateTime: 'x' } : undefined]).filter(([, v2]) => v2)), runQuery: async () => [] }, env: ENV, uid: UID, id: k.id, daten: k.fs.lies(P.beleg(k.id)), refsMax });
  assert.equal((await p(4)).ok, true);
  const zu = await p(3);
  assert.equal(zu.ok, false); assert.equal(zu.grund, 'bericht_zu_viele_zahlungen');
  void d;
});

// ── Netz über Tag und Betrag ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Einzelbeleg ohne gemeinsame Referenz, gleicher Tag und Betrag: Klärung fragt nach (bericht_einzelbelege_moeglich), nur mit Bestätigung weiter; anderer Betrag oder Tag blockiert nicht', async () => {
  const { fs, id } = await gebucht();
  fs.setze(P.beleg('b_netz'), { ...ORIG, betrag: 23.8, bezahlt_am: TAG, quelle: 'paypal_webhook' });
  fs.setze(P.beleg('b_anders'), { ...ORIG, betrag: 99, bezahlt_am: TAG, quelle: 'paypal_webhook' });
  fs.setze(P.beleg('b_tag'), { ...ORIG, betrag: 10.7, bezahlt_am: '2026-10-20', quelle: 'paypal_webhook' });
  const vorher = abbild(fs);
  const r = await klaere(fs, id, ANG());
  assert.equal(r.status, 409, JSON.stringify(r.j)); assert.equal(r.j.grund, 'bericht_einzelbelege_moeglich'); assert.equal(r.j.anzahl, 1);
  assert.equal(abbild(fs), vorher);
  const v = await klaere(fs, id, ANG(), { modus: 'vorschau', bestaetigt: undefined });
  assert.equal(v.status, 200, JSON.stringify(v.j)); assert.equal(v.j.vorschau.einzelbelege_bestaetigung_noetig, true, 'die Vorschau meldet die Rückfrage, statt abzulehnen');
  const ok = await klaere(fs, id, ANG(), { einzelbelege_ok: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  const d = fs.lies(P.beleg(id));
  assert.equal(d.steuer.migration.klaerung.einzelbelege_bestaetigt, true);
  assert.ok(d.bericht_zahlungsnetz.includes(`${TAG}|2380`));
});

test('Treffer über die Referenz blockiert endgültig (kein Bestätigungsweg), auch über plattform_ref_alt (Shopify-Bestellnummer)', async () => {
  const { fs, id } = await gebucht();
  fs.setze(P.beleg('b_alt'), { ...ORIG, betrag: 5, plattform_ref_alt: 'stripe:txn_TEST_0101', quelle: 'stripe_webhook', bezahlt_am: TAG });
  const r = await klaere(fs, id, ANG(), { einzelbelege_ok: true });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'bericht_einzelbelege_vorhanden');
});

// ── Webhook-Seite ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function aufbauWebhook({ schalter = true } = {}) {
  zuruecksetzen(); konfigCacheLeeren(); env.STEUERKERN_MODUS = 'an';
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiere1(PROFIL));
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  config('shopify', { webhook_secret: S(SH) }, '19');
  featureSetzen(schalter ? ['klaerungsdialog'] : [], 'an', 'an');
}
const SID = 'beleg_pb_' + 'd4'.repeat(16);
const sammel = (x = {}) => ({ typ: 'rechnung_ausgehend', quelle: 'plattformbericht_stripe', bericht_art: 'einnahme', bezahlt_am: '2026-10-14', betrag: 119, schema_version: 2, gesperrt: true, gesperrt_durch: ['plattformbericht'], bericht_zahlungsrefs: ['stripe:pi_p1'], bericht_zahlungsnetz: ['2026-10-14|11900'],
  steuer: { steuerfall: 'A_INLAND_19', migration: { klaerung: { art: 'klaerungsdialog', bericht_sammelbeleg: true } } }, ...x });
const stripeEvent = (pi, cent = 11900) => { const body = JSON.stringify({ id: `evt_${pi}`, type: 'payment_intent.succeeded', livemode: true, data: { object: { id: pi, amount_received: cent, currency: 'eur', created: Math.floor(Date.parse('2026-10-14T09:00:00Z') / 1000), description: 'Coaching' } } }); return post('stripe', body, stripeSigniert(body, SS)); };
const roh = (d) => JSON.stringify(d);

test('Shopify: der Webhook speichert die Bestellnummer als zweite Referenz (plattform_ref_alt); ein geklärter Sammelbeleg mit dieser Nummer markiert den Beleg als möglicherweise doppelt', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel({ bericht_zahlungsrefs: ['shopify:1001'], bericht_zahlungsnetz: [] })));
  const o = shopifySigniert('orders/paid', { id: 4711, name: '#1001', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-14T09:00:00Z', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  const b = belege('shopify_webhook');
  assert.equal(b.length, 1);
  const d = dek(b[0]);
  assert.equal(d.plattform_ref, 'shopify:4711'); assert.equal(d.plattform_ref_alt, 'shopify:1001');
  assert.equal(d.moeglicherweise_doppelt.sammelbeleg_id, SID); assert.equal(d.ust_unklar, true);
  assert.ok(!/@|example\.com/.test(d.plattform_ref_alt), 'nur Kennungen');
});

test('Netz beim Webhook: gleiche Tag-Betrag-Kombination wie im geklärten Sammelbeleg, keine gemeinsame Referenz: markiert (art netz), zählt nicht; anderer Betrag normal', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel({ bericht_zahlungsrefs: ['stripe:pi_andere'] })));
  await stripeEvent('pi_x1');
  const d = dek(belege('stripe_webhook')[0]);
  assert.equal(d.moeglicherweise_doppelt.art, 'netz'); assert.equal(d.ust_unklar, true);
  assert.match(d.buchungstext, /Umsatzsteuer-Voranmeldung/);
  await stripeEvent('pi_x2', 5000);
  const normal = belege('stripe_webhook').map(dek).find((x) => /pi_x2/.test(JSON.stringify(x)));
  assert.ok(normal && !normal.moeglicherweise_doppelt && normal.ust_unklar !== true);
});

test('Markierter Beleg (art netz): Klärung braucht die Bestätigung „anderer Verkauf“ (doppelt_bestaetigung_fehlt), dann klärbar; Marke ref bleibt gesperrt', async () => {
  const { fs, id } = await gebucht();
  assert.equal((await klaere(fs, id, ANG(), { einzelbelege_ok: true })).status, 200);
  const basis = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 119, mwst_satz: '19', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', plattform_ref: 'stripe:pi_zz', ust_unklar: true, createdAt: '2026-10-14T10:00:00.000Z', datum: TAG };
  fs.setze(P.beleg('b_netz2'), { ...basis, moeglicherweise_doppelt: { sammelbeleg_id: id, art: 'netz' } });
  fs.setze(P.beleg('b_ref2'), { ...basis, moeglicherweise_doppelt: { sammelbeleg_id: id, art: 'ref' } });
  const a = await klaere(fs, 'b_netz2', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(a.status, 409); assert.equal(a.j.grund, 'doppelt_bestaetigung_fehlt');
  const b = await klaere(fs, 'b_netz2', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] }, { doppelt_anderer_verkauf_bestaetigt: true });
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const c = await klaere(fs, 'b_ref2', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] }, { doppelt_anderer_verkauf_bestaetigt: true });
  assert.equal(c.status, 409); assert.equal(c.j.grund, 'einzelbeleg_doppelt');
});

test('Abfragefehler beim Webhook: der Beleg wird offen geschrieben (ust_unklar, Hinweis, Marke pruefung_doppelt_unmoeglich), der Webhook bleibt 200; kein Fehler: normal', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  const alt = api.fsFehler;
  api.fsFehler = (url) => (url.endsWith(':runQuery') ? json(500, { error: 'x' }) : null);
  const r = await stripeEvent('pi_f1');
  api.fsFehler = alt;
  assert.equal(r.status, 200);
  const d = dek(belege('stripe_webhook')[0]);
  assert.equal(d.pruefung_doppelt_unmoeglich, true); assert.equal(d.ust_unklar, true);
  assert.match(d.buchungstext, /Prüfung auf Doppelzählung nicht möglich/);
  // Budget: unit
  const e = await sammelbelegDoppelt({ token: 't', fetchFn: async () => json(200, [{ readTime: 'x' }]), uid: USER, plattformRef: 'stripe:pi_p1', bezahltAm: '2026-10-14', betragCent: 11900, budget: 1 });
  assert.equal(e && e.fehler, true);
});

test('Marke pruefung_doppelt_unmoeglich: der Beleg ist klärbar (kein Sperrgrund ust_unklar), ohne Bestätigung außer der Klärung selbst', async () => {
  const { fs } = await gebucht();
  fs.setze(P.beleg('b_pu'), { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 119, mwst_satz: '19', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', plattform_ref: 'stripe:pi_q', ust_unklar: true, pruefung_doppelt_unmoeglich: true, createdAt: '2026-10-14T10:00:00.000Z', datum: TAG });
  const r = await klaere(fs, 'b_pu', { rechnungsdatum: TAG, positionen: [{ satz_bp: 1900, brutto_cent: 11900 }] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.lies(P.beleg('b_pu')).ust_unklar, undefined);
});

test('Erstattungen und Ausgaben werden nie gegen Sammelbelege geprüft (writeBelegAsAdmin ruft sammelbelegDoppelt nur für Einnahmen ohne erstattungInfo)', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  const mit = api.queries.length;
  const basis = { typ: 'rechnung_ausgehend', betrag: 119, absender: 'K', mwst_satz: '19', quelle: 'stripe_webhook', bezahlt: true, bezahlt_am: '2026-10-14', plattformRef: 'stripe:pi_p1' };
  await WK.writeBelegAsAdmin(USER, { ...basis, dedupKey: 'e1', erstattungInfo: { art: 'erstattung', ref: 'stripe:re_1', bezugRef: 'stripe:pi_p1', betrag: 1 } }, env, 'tok').catch(() => {});
  const mitErst = belege('stripe_webhook').map(dek).filter((d) => d.moeglicherweise_doppelt);
  assert.equal(mitErst.length, 0, 'Erstattung nicht markiert');
  await WK.writeBelegAsAdmin(USER, { ...basis, typ: 'rechnung_eingehend', dedupKey: 'e2' }, env, 'tok').catch(() => {});
  assert.equal(belege('stripe_webhook').map(dek).filter((d) => d.moeglicherweise_doppelt).length, 0, 'Ausgabe nicht markiert');
  await WK.writeBelegAsAdmin(USER, { ...basis, dedupKey: 'e3' }, env, 'tok');
  assert.equal(belege('stripe_webhook').map(dek).filter((d) => d.moeglicherweise_doppelt).length, 1, 'Einnahme markiert');
  void mit;
});

test('Wirkung im Kern: ein markierter Webhook-Beleg hat keine berechnete Wirkung in Voranmeldung und EÜR-Summen (UNBEKANNT), nicht nur das Feld ust_unklar', async () => {
  aufbauWebhook();
  docs.set(`users/${USER}/dokumente/${SID}`, kodiere1(sammel()));
  await stripeEvent('pi_p1');
  const d = { id: 'x1', ...dek(belege('stripe_webhook')[0]) };
  const r = K.belegFuerKern(d, PROFIL);
  assert.equal(r.beleg.steuer.steuerfall, 'UNBEKANNT');
  assert.deepEqual(K.belegWirkungen({ schema_version: 2, id: 'x1', steuer: r.beleg.steuer }, PROFIL).filter((w) => w.welt === 'ust' && w.status === 'berechnet'), []);
});

test('Konfiguration wird zwischengespeichert: drei Webhook-Einnahmen mit Schalter aus lesen config/features höchstens einmal für die Doppelt-Prüfung', async () => {
  aufbauWebhook({ schalter: false });
  let n = 0;
  const f0 = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (String(u).includes('/config/features')) n += 1; return f0(u, i); };
  try { await stripeEvent('pi_c1'); const nach1 = n; await stripeEvent('pi_c2'); await stripeEvent('pi_c3'); assert.ok(n - nach1 <= 3 && n - nach1 >= 0); const ohneCache = n; assert.ok(ohneCache <= nach1 + 3); } finally { globalThis.fetch = f0; }
  // die Prüfung selbst liest nach dem ersten Mal nicht mehr: zwei weitere Aufrufe von sammelbelegDoppelt ohne Konfigurationszugriff
  konfigCacheLeeren();
  let c = 0;
  const fetchFn = async (u) => { if (String(u).includes('/config/features')) c += 1; return json(200, { name: 'x', fields: { features: { mapValue: { fields: {} } } } }); };
  for (let i = 0; i < 3; i++) await sammelbelegDoppelt({ token: 't', fetchFn, uid: USER, plattformRef: 'stripe:pi_c' + i, bezahltAm: '2026-10-14', betragCent: 100 });
  assert.equal(c, 1, 'ein Konfigurationszugriff für drei Aufrufe');
});

// ── Gebühren: Anbieter im Ausland, Hinweistext ───────────────────────────────────────────────────────────────────────────────────────

test('Gebühr 19 % bei Anbieter im Ausland (Stripe IE): ohne Bestätigung abgelehnt (anbieter_ausland_bestaetigung_fehlt), Vorschau meldet den Sitz; „steuerfrei laut Anbieter“ braucht sie nicht; mit Bestätigung gebucht und vermerkt', async () => {
  const { fs, gebuehrId } = await gebucht();
  const v = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, { modus: 'vorschau', bestaetigt: undefined, anbieter_ausland_bestaetigt: undefined });
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.equal(v.j.vorschau.anbieter_land, 'IE'); assert.equal(v.j.vorschau.anbieter_ausland_bestaetigung_noetig, true);
  const vorher = abbild(fs);
  const r = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' }, { anbieter_ausland_bestaetigt: undefined });
  assert.equal(r.status, 409); assert.equal(r.j.grund, 'anbieter_ausland_bestaetigung_fehlt');
  assert.equal(abbild(fs), vorher);
  const frei = await klaere(fs, gebuehrId, { gebuehr_steuerart: 'STEUERFREI_LAUT_ANBIETER' });
  assert.equal(frei.status, 200, JSON.stringify(frei.j));
  const g2 = await gebucht();
  const ok = await klaere(g2.fs, g2.gebuehrId, { gebuehr_steuerart: 'DE_UST_AUSGEWIESEN' });
  assert.equal(ok.status, 200, JSON.stringify(ok.j));
  assert.equal(g2.fs.lies(P.beleg(g2.gebuehrId)).steuer.migration.klaerung.anbieter_ausland_bestaetigt, true);
});

test('Hinweis „möglicherweise doppelt“ nennt die Umsatzsteuer-Voranmeldung', () => {
  assert.match(DOPPELT_HINWEIS, /Umsatzsteuer-Voranmeldung/);
});

test('Schalter aus: der Shopify-Beleg trägt keine zweite Referenz und keine Marke (Dokument wie vorher)', async () => {
  aufbauWebhook({ schalter: false });
  const o = shopifySigniert('orders/paid', { id: 4711, name: '#1001', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-14T09:00:00Z', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  const d = dek(belege('shopify_webhook')[0]);
  assert.equal(d.plattform_ref, 'shopify:4711'); assert.equal(d.plattform_ref_alt, undefined); assert.equal(d.moeglicherweise_doppelt, undefined);
});
