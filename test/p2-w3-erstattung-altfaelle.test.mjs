// Phase 2, Paket W3 (CI-phase2-ausfuehrungsplan.md 3.1; CF R2): Plattform-Erstattungen, Worker-Teil. Schalter erstattung_altfaelle (Phase 2, fehlt = aus, Kontenliste).
// (1) Neue Stripe-Erstattungen tragen „Stripe-Rückerstattung“ im buchungstext (hinten, die Kennung re_… bleibt vorn: Anker der App, cj-s2-gegenbuchung), damit die Textregel des Kerns sie erkennt.
// (2) altfallPruefen nimmt Stripe-Altfälle an (Quelle stripe_webhook UND Name „Stripe-Rückerstattung“ oder Kennung re_… am Anfang des buchungstext), nie ohne beides.
// (3) Rückbuchungen von Mollie und SumUp (Texte „Mollie-Rückbuchung“, „SumUp-Rückbuchung“) werden als korrektur_art 'rueckbuchung' zuordenbar. Andere Rückbuchungen bleiben abgelehnt.
// Der Altfall-Weg selbst braucht weiter den Schalter erstattung_altfall und die Bestätigung je Beleg. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { zuruecksetzen, config, post, belege, S, stripeSigniert, featureSetzen, docs, USER } from './integr-s1-helfer.mjs';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';

const UID = 'nutzerZuordnen0000000009';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (quelle = 'stripe_webhook') => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle, rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z' });
// Altfall wie heute live geschrieben (kein Kennzeichen erstattung, keine Markierung)
const ALT = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z', name: 'Stripe-Rückerstattung', buchungstext: 're_1 / pi_1', ...extra });
let n = 0;
const P = (id) => `users/${UID}/dokumente/${id}`;
const AN = { erstattung_korrektur: 'an', erstattung_altfall: 'an', erstattung_altfaelle: 'an' };
const OHNE_P2 = { erstattung_korrektur: 'an', erstattung_altfall: 'an' };
async function rufe(features, alt, { orig = ORIG(), konten } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features, ...(konten ? { features_konten: { erstattung_altfaelle: konten } } : {}) });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('o1'), orig); fs.setze(P('a1'), alt);
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-04T10:00:00.000Z' };
  const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `w3-${String(++n).padStart(6, '0')}`, erstattung_id: 'a1', ursprung_id: 'o1', altfall_bestaetigt: true }, {}, {}, d);
  return { status: r.status, json: await r.json(), fs, beleg: fs.lies(P('a1')) };
}

test('W3 (2): Stripe-Altfall (Name Stripe-Rückerstattung, Kennung re_) ist heute nicht zuordenbar, mit Schalter erstattung_altfaelle schon', async () => {
  const ohne = await rufe(OHNE_P2, ALT());
  assert.deepEqual([ohne.status, ohne.json.fehler && ohne.json.fehler[0].code], [409, 'KEINE_ERSTATTUNG'], 'Rückfall: heutiges Verhalten');
  const mit = await rufe(AN, ALT());
  assert.equal(mit.status, 200, JSON.stringify(mit.json));
  assert.equal(mit.json.code, 'zugeordnet');
  assert.equal(mit.beleg.erstattung, true);
  assert.equal(mit.beleg.korrektur_art, 'erstattung');
  assert.equal(mit.beleg.steuer.beleg_art, 'gutschrift_erteilt');
});

test('W3 (2): Stripe-Altfall nur über die Kennung re_ (anderer Name) oder nur über den Namen (Text ohne re_) wird erkannt', async () => {
  assert.equal((await rufe(AN, ALT({ name: 'Beleg von Stripe-Kunde' }))).status, 200);
  assert.equal((await rufe(AN, ALT({ buchungstext: 'Zahlung zurück' }))).status, 200);
});

test('W3 (2) Mutationswächter: Stripe-Beleg ohne re_ und ohne den Namen wird NICHT als Altfall erkannt; re_ bei anderer Quelle auch nicht', async () => {
  for (const alt of [ALT({ name: 'Stripe-Zahlung', buchungstext: 'pi_1' }), ALT({ name: 'Stripe-Zahlung', buchungstext: 'xre_1 / pi_1' }), ALT({ name: 'Stripe-Zahlung', buchungstext: '' })]) {
    const r = await rufe(AN, alt);
    assert.deepEqual([r.status, r.json.fehler[0].code], [409, 'KEINE_ERSTATTUNG'], JSON.stringify(alt));
  }
  const m = await rufe(AN, ALT({ quelle: 'mollie_webhook', name: 'Mollie-Beleg' }), { orig: ORIG('mollie_webhook') });
  assert.deepEqual([m.status, m.json.fehler[0].code], [409, 'KEINE_ERSTATTUNG']);
  // Mit Markierung ist es kein Altfall (Normalweg), mit offenem Mischsatz auch nicht. Satz 19/7/0 von Hand: seit dashboard-erstattung zuordenbar (test/dash-erstattung-handsatz.test.mjs), nur mit diesem Schalter
  assert.equal((await rufe(AN, ALT({ mwst_satz: 'gemischt' }))).status, 409);
  assert.equal((await rufe(OHNE_P2, ALT({ mwst_satz: '19' }))).status, 409);
  assert.equal((await rufe(AN, ALT({ erstattung_status: 'ohne_bezug' }))).status, 409);
});

test('W3 (3): Rückbuchungen von Mollie und SumUp werden mit Schalter als rueckbuchung zugeordnet; ohne Schalter wie heute abgelehnt', async () => {
  const mollie = ALT({ quelle: 'mollie_webhook', name: 'Mollie-Rückbuchung 05.2026', buchungstext: 'Mollie-Rückbuchung zu tr_1' });
  const sumup = ALT({ quelle: 'sumup_webhook', name: 'SumUp-Rückerstattung Mai 2026', buchungstext: 'SumUp-Rückbuchung TX1' });
  for (const [alt, q] of [[mollie, 'mollie_webhook'], [sumup, 'sumup_webhook']]) {
    const ohne = await rufe(OHNE_P2, alt, { orig: ORIG(q) });
    assert.equal(ohne.status, 409, q);
    const mit = await rufe(AN, alt, { orig: ORIG(q) });
    assert.equal(mit.status, 200, `${q} ${JSON.stringify(mit.json)}`);
    assert.equal(mit.beleg.korrektur_art, 'rueckbuchung');
  }
});

test('W3 (3): Rückbuchung anderer Quellen (Stripe dispute/chargeback) bleibt auch mit Schalter abgelehnt (altfall_rueckbuchung)', async () => {
  const r = await rufe(AN, ALT({ buchungstext: 'Chargeback dp_1 zu pi_1', name: 'Stripe Rückbuchung' }));
  assert.deepEqual([r.status, r.json.grund || (r.json.fehler && r.json.fehler[0].grund)], [409, 'altfall_rueckbuchung']);
});

test('W3: Kontenliste: Konto nicht auf der Liste = heutiges Verhalten', async () => {
  const r = await rufe(AN, ALT(), { konten: ['anderesKonto000000000000000'] });
  assert.equal(r.status, 409);
  assert.equal((await rufe(AN, ALT(), { konten: [UID] })).status, 200);
});

// ── (1) Neue Stripe-Erstattungen ─────────────────────────────────────────────────────────────────────────────
const SS = 'whsec_integrationstest_123456';
const ev = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, created: 1790100000, data: { object: obj } });
const st = (b) => post('stripe', b, stripeSigniert(b, SS));
async function stripeErstattung(features) {
  zuruecksetzen(); featureSetzen(features, 'an', 'an'); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  const r = await st(ev('evt_r', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_1', created: 1790050000 }, 'refund.created'));
  assert.equal(r.status, 200, r.text);
  return belege('stripe_webhook').map((b) => dekodiereFelder(b.fields || b)).find((d) => d.typ === 'rechnung_eingehend');
}

test('W3 (1): neue Stripe-Erstattung mit Schalter: buchungstext endet auf „Stripe-Rückerstattung“, die Kennung re_ bleibt vorn; ohne Schalter byte-gleich', async () => {
  const ohne = await stripeErstattung([]);
  assert.equal(ohne.buchungstext, 're_1 / pi_1');
  const mit = await stripeErstattung(['erstattung_altfaelle']);
  assert.equal(mit.buchungstext, 're_1 / pi_1 · Stripe-Rückerstattung');
  assert.match(mit.buchungstext, /^re_1( |$)/, 'Anker der App (stripeGescheiterteErstattungen)');
  const a = { ...ohne }; const b = { ...mit };
  for (const x of [a, b]) { delete x.createdAt; delete x.buchungstext; }
  assert.deepEqual(b, a, 'sonst nichts verändert');
});
