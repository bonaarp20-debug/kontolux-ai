// Endspurt 06.12.2026, A4 (Digistore24-Schutzregeln) und A6a (Baustein M „Plattform-Meldung ohne Buchung“).
// Digistore24: nie ersatzweise den Kundenpreis buchen; fehlt der Verkäuferanteil (auch bei gesetztem amount_affiliate), wird nichts gebucht, sondern eine Meldung angelegt.
// Kleinunternehmer (Status am Zahltag) mit Integrationssatz 19/7: kein USt-Aufschlag auf den Verkäuferanteil (Fund KU-3).
// PayPal-Rückbuchung ohne Betrag: Meldung statt nur Fehlerprotokoll. In-Memory-Firestore wie integr-s1-*.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { meldungBauen, MELDUNG_SAMMLUNG } from '../regel/plattform-meldung.js';
import { zuruecksetzen, config, post, belege, w, S, docs, USER, settings } from './integr-s1-helfer.mjs';

const PASS = 'digistore_passphrase_test';
const zahlung = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-09-21', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR', ...extra });
function sende(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cfg = (satz, ust) => config('digistore24', { passphrase: S(PASS), ...(ust ? { gutschrift_mit_ust: S(ust) } : {}) }, satz);
const meldungen = () => [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/${MELDUNG_SAMMLUNG}/`)).map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const PROFIL = (status) => ({ version: 1, bestaetigt_am: '2026-01-02T10:00:00.000Z', status_verlauf: Array.isArray(status) ? status : [{ gueltig_ab: '2024-01-01', status, grund: 'beginn' }] });

test('A6a meldungBauen: Datenvertrag v1 (Felder, Weg je Art und Richtung, keine Kundendaten, ungültige Eingaben = null)', () => {
  const m = meldungBauen({ art: 'anteil_fehlt', plattform: 'digistore24', ref: 't1', tag: '2026-09-21', betragCent: 9700, waehrung: 'EUR', jetzt: '2026-09-21T10:00:00.000Z' });
  assert.deepEqual(m, { version: 1, art: 'anteil_fehlt', plattform: 'digistore24', ref: 't1', bezug_ref: null, richtung: 'einnahme', weg: 'einnahme_von_hand', tag: '2026-09-21', betrag_cent: 9700, waehrung: 'EUR', affiliate_angabe: false, status: 'offen', erstellt_am: '2026-09-21T10:00:00.000Z' });
  assert.equal(meldungBauen({ art: 'anteil_fehlt', plattform: 'digistore24', ref: 't1', richtung: 'erstattung' }).weg, 'erstattung_von_hand');
  const p = meldungBauen({ art: 'rueckbuchung_ohne_betrag', plattform: 'paypal', ref: 'R8' });
  assert.deepEqual([p.richtung, p.weg, p.betrag_cent, p.tag], ['erstattung', 'erstattung_von_hand', null, null]);
  assert.equal(meldungBauen({ art: 'unbekannt', plattform: 'paypal', ref: 'x' }), null);
  assert.equal(meldungBauen({ art: 'anteil_fehlt', plattform: 'stripe', ref: 'x' }), null);
  assert.equal(meldungBauen({ art: 'anteil_fehlt', plattform: 'digistore24', ref: '' }), null);
});

test('A4 Digistore24 ohne amount_vendor: kein Beleg mit dem Kundenpreis, sondern eine Meldung (Einnahme von Hand); Antwort OK; Wiederholung legt keine zweite Meldung an', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  const r = await sende(zahlung({ amount_vendor: undefined }));
  assert.equal(r.status, 200); assert.equal(r.text, 'OK');
  assert.equal(belege('digistore24_webhook').length, 0, 'nie der Kundenpreis als Einnahme');
  let m = meldungen();
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].d.art, m[0].d.plattform, m[0].d.ref, m[0].d.richtung, m[0].d.weg, m[0].d.tag, m[0].d.betrag_cent, m[0].d.status, m[0].d.affiliate_angabe], ['anteil_fehlt', 'digistore24', 't1', 'einnahme', 'einnahme_von_hand', '2026-09-21', 9700, 'offen', false]);
  assert.ok(!JSON.stringify(m[0].d).includes('k@example.com'), 'keine Kundendaten');
  await sende(zahlung({ amount_vendor: undefined }));
  m = meldungen();
  assert.equal(m.length, 1);
  assert.equal(belege('digistore24_webhook').length, 0);
});

test('A4 Digistore24 Affiliate-Schutz: amount_vendor 0 und amount_affiliate gesetzt: nichts gebucht, Meldung mit affiliate_angabe', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  await sende(zahlung({ transaction_id: 'ta', amount_vendor: '0', amount_affiliate: '30.00' }));
  await sende(zahlung({ transaction_id: 'tb', amount_vendor: undefined, amount_affiliate: '30.00' }));
  assert.equal(belege('digistore24_webhook').length, 0);
  const m = meldungen();
  assert.equal(m.length, 2);
  assert.ok(m.every((x) => x.d.affiliate_angabe === true && x.d.art === 'anteil_fehlt'));
});

test('A4 Digistore24-Erstattung ohne Verkäuferanteil: keine Buchung, Meldung (Erstattung von Hand); mit Anteil unverändert', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  await sende(zahlung());
  await sende(zahlung({ event: 'on_refund', transaction_id: 't1r', amount_vendor: undefined }));
  const l = belege('digistore24_webhook');
  assert.equal(l.length, 1, 'nur die Zahlung');
  const m = meldungen();
  assert.deepEqual([m.length, m[0].d.richtung, m[0].d.weg], [1, 'erstattung', 'erstattung_von_hand']);
  await sende(zahlung({ event: 'on_refund', transaction_id: 't1s', amount_vendor: '-51.00' }));
  assert.equal(belege('digistore24_webhook').length, 2);
});

test('A4 Digistore24 mit Anteil: unverändert (51 × 1,19 = 60,69), keine Meldung', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  await sende(zahlung());
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 60.69);
  assert.equal(meldungen().length, 0);
});

for (const [name, vorbereiten] of [
  ['Steuerprofil KU am Zahltag', () => setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'))],
  ['ohne bestätigtes Profil, Profilfeld kleinunternehmer Ja', () => setze(`users/${USER}/profil/settings`, { datev_skr: 'SKR03', kleinunternehmer: 'Ja — ich zahle keine Umsatzsteuer' })],
]) {
  test(`A4 (KU-3) Digistore24, Kleinunternehmer (${name}) mit Integrationssatz 19 und Gutschrift-USt unbekannt: kein Aufschlag (51,00), ohne USt mit Hinweis`, async () => {
    zuruecksetzen(); cfg('19'); vorbereiten();
    await sende(zahlung());
    const b = belege('digistore24_webhook')[0];
    assert.equal(w(b, 'betrag'), 51);
    assert.equal(w(b, 'mwst_satz'), 'keine');
    assert.equal(w(b, 'kategorie'), 'Einnahmen steuerfrei');
    assert.match(w(b, 'buchungstext'), /passt nicht zu deinem Status/);
  });
}
test('A4 Digistore24: Kleinunternehmer mit Gutschrift-USt ausdrücklich ja: bisheriger Weg (Aufschlag, Satz 19; der Kern sperrt mit § 14c-Hinweis)', async () => {
  zuruecksetzen(); cfg('19', 'ja'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'));
  await sende(zahlung());
  const b = belege('digistore24_webhook')[0];
  assert.deepEqual([w(b, 'betrag'), w(b, 'mwst_satz')], [60.69, '19']);
});
test('A4 Digistore24: Regelbesteuert laut Profil (Profilfeld sagt noch Ja) mit Satz 19: Aufschlag wie bisher; Wechsel zum Zahltag zählt', async () => {
  zuruecksetzen(); cfg('19');
  setze(`users/${USER}/profil/settings`, { datev_skr: 'SKR03', kleinunternehmer: 'Ja' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'ku' }, { gueltig_ab: '2026-07-01', status: 'regel' }]));
  await sende(zahlung());
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 60.69, 'Zahlung am 21.09.: Regel');
  zuruecksetzen(); cfg('19');
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'ku' }, { gueltig_ab: '2026-10-01', status: 'regel' }]));
  await sende(zahlung());
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 51, 'Zahlung am 21.09.: noch KU');
});

// Gegenlesung 06.12. (Muss 1): die Erstattung folgt dem Original. Ohne die Regel bekam die Erstattung beim Kleinunternehmer den Aufschlag (60,69), die Zahlung nicht (51,00):
// Betriebseinnahme 51, Erstattung 60,69, also 9,69 € zu wenig Gewinn je Erstattung. Status am Bestelltag (order_date) des Originals, sonst am Tag der Erstattung.
test('Gegenlesung A4: Digistore24-Erstattung beim Kleinunternehmer mit Satz 19: ohne Aufschlag wie die Zahlung (51,00); mit Gutschrift-USt ja bleibt der Aufschlag', async () => {
  zuruecksetzen(); cfg('19'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'));
  await sende(zahlung());
  await sende(zahlung({ event: 'on_refund', transaction_id: 't1r', amount_vendor: '-51.00', transaction_date: '2026-10-02', order_date: '2026-09-21' }));
  const l = belege('digistore24_webhook');
  assert.equal(l.length, 2);
  assert.deepEqual(l.map((b) => w(b, 'betrag')).sort(), [51, 51], 'Zahlung und Erstattung gleich hoch');
  const e = l.find((b) => w(b, 'typ') === 'rechnung_eingehend');
  assert.match(w(e, 'buchungstext'), /passt nicht zu deinem Status/);
  // Wechsel KU -> Regel zwischen Bestellung und Erstattung: es zählt der Status des Originals (Bestelltag)
  zuruecksetzen(); cfg('19'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'ku' }, { gueltig_ab: '2026-10-01', status: 'regel' }]));
  await sende(zahlung({ event: 'on_refund', transaction_id: 't2r', amount_vendor: '-51.00', transaction_date: '2026-10-02', order_date: '2026-09-21' }));
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 51);
  zuruecksetzen(); cfg('19', 'ja'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'));
  await sende(zahlung({ event: 'on_refund', transaction_id: 't3r', amount_vendor: '-51.00' }));
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 60.69, 'Gutschrift mit USt ja: wie das Original');
});

// Gegenlesung 06.12. (Muss 2): 0-€-Bestellung (Gratisprodukt, Lead-Magnet) war vorher still „nichts zu buchen“; sie darf keine Meldung „Verkauf ohne deinen Anteil“ erzeugen.
test('Gegenlesung A4: Digistore24 0-€-Bestellung ohne Anteil: Antwort OK, kein Beleg, keine Meldung', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  const r = await sende(zahlung({ transaction_id: 't0', transaction_amount: '0.00', amount_vendor: '0' }));
  assert.equal(r.status, 200); assert.equal(r.text, 'OK');
  assert.equal(belege('digistore24_webhook').length, 0);
  assert.equal(meldungen().length, 0);
});

// ── PayPal ───────────────────────────────────────────────────────────────────────────────────────────
const H = () => ({ 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const cfgPP = () => config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
test('A6a PayPal-Rückbuchung ohne Betrag: Meldung (Erstattung von Hand, Tag, Bezug auf die Capture), kein Beleg; Wiederholung = eine Meldung', async () => {
  zuruecksetzen(); cfgPP();
  await post('paypal', JSON.stringify({ id: 'E1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: '2026-03-10T09:00:00Z', resource: { id: 'CAP1', amount: { value: '119.00', currency_code: 'EUR' } } }), H());
  const ev = (id) => post('paypal', JSON.stringify({ id, event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: '2026-05-12T09:00:00Z', resource: { id: 'R8', status: 'COMPLETED', links: [{ rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/CAP1' }] } }), H());
  const r = await ev('E8');
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.text).ignored, 'rueckbuchung_ohne_betrag_zu_pruefen');
  await ev('E8');
  const m = meldungen();
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].d.art, m[0].d.plattform, m[0].d.ref, m[0].d.bezug_ref, m[0].d.tag, m[0].d.weg, m[0].d.betrag_cent], ['rueckbuchung_ohne_betrag', 'paypal', 'R8', 'CAP1', '2026-05-12', 'erstattung_von_hand', null]);
  assert.equal(belege('paypal_webhook').filter((f) => w(f, 'typ') === 'rechnung_eingehend').length, 0);
});

// ── App-Zugriff über /webhook-settings (Firestore-Regeln bleiben unverändert) ─────────────────────────────────────
test('A6a App: get (Digistore24/PayPal) liefert offene Meldungen der Plattform; meldungen liefert alle offenen; meldung_erledigt setzt erledigt (idempotent), danach nicht mehr offen', async () => {
  zuruecksetzen(); cfg('19', 'ja'); cfgPP();
  await sende(zahlung({ amount_vendor: undefined }));
  await post('paypal', JSON.stringify({ id: 'E8', event_type: 'PAYMENT.CAPTURE.REVERSED', create_time: '2026-05-12T09:00:00Z', resource: { id: 'R8', status: 'COMPLETED' } }), H());
  let r = await settings({ action: 'get', plattform: 'digistore24' });
  assert.equal(r.status, 200);
  assert.equal(r.body.meldungen.length, 1);
  const m = r.body.meldungen[0];
  assert.deepEqual(Object.keys(m).sort(), ['affiliate_angabe', 'art', 'betrag_cent', 'bezug_ref', 'erledigt_am', 'erstellt_am', 'id', 'plattform', 'ref', 'richtung', 'status', 'tag', 'waehrung', 'weg']);
  assert.deepEqual([m.art, m.plattform, m.ref, m.bezug_ref, m.weg, m.betrag_cent, m.status], ['anteil_fehlt', 'digistore24', 't1', 'O1', 'einnahme_von_hand', 9700, 'offen']);
  assert.match(m.id, /^m_[0-9a-f]{32}$/);
  assert.equal((await settings({ action: 'get', plattform: 'stripe' })).body.meldungen, undefined, 'andere Plattformen: Feld fehlt');
  r = await settings({ action: 'meldungen' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.offen, r.body.meldungen.map((x) => x.plattform).sort()], [2, ['digistore24', 'paypal']]);
  r = await settings({ action: 'meldung_erledigt', id: m.id });
  assert.deepEqual([r.status, r.body.status], [200, 'erledigt']);
  r = await settings({ action: 'meldung_erledigt', id: m.id });
  assert.equal(r.status, 200, 'idempotent');
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.meldungen.length, 0);
  assert.equal((await settings({ action: 'meldungen' })).body.offen, 1);
  // Wiederholung derselben Nachricht macht eine erledigte Meldung nicht wieder offen
  await sende(zahlung({ amount_vendor: undefined }));
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.meldungen.length, 0);
  assert.equal((await settings({ action: 'meldung_erledigt', id: 'x' })).status, 400);
  assert.equal((await settings({ action: 'meldung_erledigt', id: 'm_' + '0'.repeat(32) })).status, 404);
});
