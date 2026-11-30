// Klärungsweg P1 (Integrationen Phase 1): Datum der Webhook-Einnahmen im Kern-Modus 'an' (K6: Bestelltag, sonst Zahltag; BN3 E2).
// Vorher: jede Webhook-Einnahme ohne Altfeld datum und ohne Leistungsdatum -> Kern UNBEKANNT / datum_fehlt (PF_LEISTUNG, PF_RECHNUNGSDATUM), Sammelklärung nicht_aufloesbar.
// Ende zu Ende über den echten Router (In-Memory-Firestore, echter Kern). Keine Netzzugriffe, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as WK from '../worker.js';
import * as Steuerkern from '../steuerkern/index.js';
import { steuerGueltig } from '../regel/drift.js';
import { klaerungEinheit } from '../regel/klaerung.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen as zuruecksetzenRoh, config, post, belege, S, stripeSigniert, shopifySigniert, featureSetzen, docs, USER, env, api } from './integr-s1-helfer.mjs';

const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
const SS = 'whsec_p1_datum_123456';
const SH = 'shopify_secret_p1';
const PASS = 'digistore_passphrase_p1';
const COPE = 'copecart_secret_p1';
const J = { 'Content-Type': 'application/json' };
const H = () => ({ ...J, 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
const dek = (f) => dekodiereFelder(f);

// Kern 'an' oder 'aus'; Profil bestätigt oder nicht
function aufbau({ kern = 'an', profil = true } = {}) {
  zuruecksetzenRoh(); plattformCacheLeeren(); delete env.STEUERKERN_MODUS;
  featureSetzen([], 'an', kern === 'an' ? 'an' : 'aus');
  if (kern === 'an') env.STEUERKERN_MODUS = 'an';
  if (profil) docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(PROFIL));
}
function digistore(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { ...J, 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };

// Alle Handler mit einer normalen Einnahme (Satz laut Einstellung). Zeitstempel kurz nach Mitternacht Berlin, der Tag im UTC wäre ein anderer:
// 30.09.2026 22:30 UTC = 01.10.2026 00:30 in Berlin (Quartalswechsel).
const NACHT_UTC = '2026-09-30T22:30:00Z';
async function alleHandler(setting) {
  config('stripe', { stripe_signing_secret: S(SS) }, setting);
  const body = JSON.stringify({ id: 'evt_p1', type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_p1', amount_received: 11900, currency: 'eur', created: Math.floor(Date.parse(NACHT_UTC) / 1000), description: 'Coaching' } } });
  await post('stripe', body, stripeSigniert(body, SS));
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, setting);
  await post('paypal', JSON.stringify({ id: 'PP1', event_type: 'PAYMENT.CAPTURE.COMPLETED', create_time: NACHT_UTC, resource: { id: 'CAP-1', amount: { value: '119.00', currency_code: 'EUR' } } }), H());
  config('mollie', { api_key: S('live_mollie_integrationstest') }, setting);
  api.mollie.set('tr_p1', { id: 'tr_p1', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: NACHT_UTC, metadata: {}, _links: {} });
  await post('mollie', new URLSearchParams({ id: 'tr_p1' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  config('digistore24', { passphrase: S(PASS) }, setting);
  await digistore({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-10-20', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '119.00', amount_vendor: '100.00', currency: 'EUR' });
  config('copecart', { webhook_secret: S(COPE) }, setting);
  await cope({ event_type: 'payment.made', transaction_id: 'c1', order_id: 'CO1', transaction_earned_amount: 100, transaction_currency: 'EUR', transaction_date: '2026-10-21T10:00:00Z', product_name: 'Kurs', payment_status: 'paid' });
  config('shopify', { webhook_secret: S(SH) }, setting);
  const o = shopifySigniert('orders/paid', { id: 4711, name: '#1', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: NACHT_UTC, line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  config('ablefy', { verkaufsmodell: S('eigener_name') }, setting);
  await post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'AB1', id: 'p1', success_date: '2026-10-22T10:00:00Z', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' } }), J);
}
const QUELLEN = ['stripe_webhook', 'paypal_webhook', 'mollie_webhook', 'digistore24_webhook', 'copecart_webhook', 'shopify_webhook', 'ablefy_webhook'];
const ZEITZONE = { stripe_webhook: '2026-10-01', paypal_webhook: '2026-10-01', mollie_webhook: '2026-10-01', shopify_webhook: '2026-10-01', digistore24_webhook: '2026-10-20', copecart_webhook: '2026-10-21', ablefy_webhook: '2026-10-22' };
const wirkung = (steuer, kz) => Steuerkern.belegWirkungen({ schema_version: 2, steuer }, PROFIL).filter((w) => w.welt === 'ust' && w.kz === kz && w.status === 'berechnet');

// ── Reine Funktion ──────────────────────────────────────────────────────────────────────────────────────────
const f = (b, heute = '2026-11-30') => WK.webhookDatumFuerKern(b, heute);
const E = (x = {}) => ({ typ: 'rechnung_ausgehend', bezahlt: true, bezahlt_am: '2026-10-26', ...x });

test('webhookDatumFuerKern: ohne Bestelltag gilt der Zahltag; ein Bestelltag der Plattform geht vor (K6)', () => {
  assert.equal(f(E()), '2026-10-26');
  assert.equal(f(E({ bestelltag: '2026-10-24' })), '2026-10-24');
  assert.equal(f(E({ plattform_daten: { leistung: { datum: '2026-10-25', herkunft: 'bestelldatum' } } })), '2026-10-25');
  // ein Datum aus plattform_daten, das nur der Zahltag ist, bleibt der Zahltag
  assert.equal(f(E({ plattform_daten: { leistung: { datum: '2026-10-20', herkunft: 'zahlungsdatum' } } })), '2026-10-26');
});

test('webhookDatumFuerKern: Zeitstempel fehlt -> Zahltag; Zahltag fehlt bei bezahlt -> heute; unbezahlt ohne Datum -> null', () => {
  assert.equal(f(E({ bestelltag: undefined })), '2026-10-26');
  assert.equal(f(E({ bezahlt_am: undefined })), '2026-11-30');
  assert.equal(f(E({ bestelltag: 'kaputt' })), '2026-10-26');
  assert.equal(f(E({ bezahlt: false, bezahlt_am: undefined })), null);
});

test('webhookDatumFuerKern: Schutz gegen Zukunft, vor 2021 und ungültige Kalendertage (dann Zahltag, sonst kein Datum)', () => {
  assert.equal(f(E({ bestelltag: '2026-12-01' })), '2026-10-26', 'Bestelltag in der Zukunft');
  assert.equal(f(E({ bestelltag: '2020-12-31' })), '2026-10-26', 'Bestelltag vor 2021');
  assert.equal(f(E({ bestelltag: '2026-02-30' })), '2026-10-26', 'kein Kalendertag');
  assert.equal(f(E({ bezahlt_am: '2026-12-01' })), null, 'Zahltag in der Zukunft und kein Bestelltag');
  assert.equal(f(E({ bezahlt_am: '2020-12-31' })), null, 'Zahltag vor 2021');
  assert.equal(f(E({ bezahlt_am: '2026-12-01', bestelltag: '2026-10-24' })), '2026-10-24', 'Zahltag unbrauchbar, Bestelltag gut');
  assert.equal(f(E({ bezahlt_am: '2026-11-30' })), '2026-11-30', 'heute ist erlaubt');
  assert.equal(f(E({ bezahlt_am: '2021-01-01' })), '2021-01-01', '1.1.2021 ist erlaubt');
});

test('webhookDatumFuerKern: Ausnahmen bleiben wie bisher (kein Datum): Mischbestellung Variante A (gemischt) und Belege mit Sperre ust_unklar', () => {
  assert.equal(f(E({ mwst_satz: 'gemischt' })), null);
  assert.equal(f(E({ ust_unklar: true })), null);
  assert.equal(f(E({ ust_unklar: false, mwst_satz: '19' })), '2026-10-26');
});

test('webhookDatumFuerKern: nur Einnahmen (Erstattungen und Ausgaben bekommen hier kein Datum), kein Objekt -> null', () => {
  assert.equal(f(E({ typ: 'rechnung_eingehend' })), null);
  assert.equal(f(null), null);
  assert.equal(f(undefined), null);
});

// ── Ende zu Ende: alle Handler, Kern an ─────────────────────────────────────────────────────────────────────
for (const setting of ['19', '7']) {
  test(`Kern an, Einstellung ${setting} %: jede Webhook-Einnahme hat das Altfeld datum (Berliner Tag), der Kern rechnet sauber (nicht UNBEKANNT, kein PF_LEISTUNG)`, async () => {
    aufbau();
    await alleHandler(setting);
    const satz = setting === '19' ? 'A_INLAND_19' : 'A_INLAND_7';
    for (const q of QUELLEN) {
      const alle = belege(q);
      assert.equal(alle.length, 1, q);
      const d = dek(alle[0]);
      assert.equal(d.datum, ZEITZONE[q], `${q}: datum`);
      assert.equal(d.datum, d.bezahlt_am, `${q}: ohne eigenen Bestelltag gleich Zahltag`);
      assert.equal(d.steuer.entwurf_blocker, undefined, `${q}: ${JSON.stringify(d.steuer.entwurf_blocker)}`);
      assert.equal(d.steuer.steuerfall, satz, q);
      assert.equal(d.steuer.rechnungsdatum, d.datum, q);
      assert.deepEqual([d.steuer.leistung.von, d.steuer.leistung.bis], [d.datum, d.datum], q);
    }
  });
}

test('Kern an: Kz 81 (19 %) und EÜR aus dem echten Kern, Quartal nach dem Berliner Tag (Quartalswechsel um Mitternacht)', async () => {
  aufbau();
  await alleHandler('19');
  for (const q of ['stripe_webhook', 'paypal_webhook', 'mollie_webhook', 'shopify_webhook']) {
    const s = dek(belege(q)[0]).steuer;
    const [k81] = wirkung(s, 81);
    assert.ok(k81, q);
    assert.equal(k81.periode, '2026-Q4', `${q}: 01.10. Berlin gehört ins vierte Quartal, nicht ins dritte`);
    assert.deepEqual([k81.netto_cent, k81.ust_cent], [10000, 1900], q);
    const euer = Steuerkern.belegWirkungen({ schema_version: 2, steuer: s }, PROFIL).filter((w) => w.welt === 'euer' && w.status === 'berechnet');
    assert.deepEqual(euer.map((w) => [w.kz, w.betrag_cent]).sort(), [[112, 10000], [140, 1900]], q);
  }
});

test('Kern an, Einstellung 7 %: Kz 86', async () => {
  aufbau();
  await alleHandler('7');
  const [k86] = wirkung(dek(belege('stripe_webhook')[0]).steuer, 86);
  assert.deepEqual([k86.netto_cent, k86.ust_cent, k86.periode], [11121, 779, '2026-Q4']);
});

test('Drift-Wächter: das gespeicherte steuer bleibt gültig, auch bei verspäteter Zustellung (Zahltag nicht der Tag des Schreibens); Gegenprobe: ohne Altfeld datum wäre es veraltet', async () => {
  aufbau();
  await alleHandler('19');
  for (const q of QUELLEN) {
    const d = dek(belege(q)[0]);
    const r = steuerGueltig({ ...d }, 'beleg_x', PROFIL);
    assert.equal(r.gueltig, true, `${q}: ${r.quelle}`);
    assert.equal(d.steuer.migration.legacy_hash, Steuerkern.legacyHash(d), q);
    const ohneDatum = { ...d }; delete ohneDatum.datum;
    assert.notEqual(steuerGueltig(ohneDatum, 'beleg_x', PROFIL).gueltig, true, `${q}: Mutation ohne datum muss auffallen`);
  }
});

test('Sammelklärung: ein Normalverkauf (Shopify, Satz offen) ist danach nicht mehr nicht_aufloesbar; Satzwahl inland_19 wird geklaert', async () => {
  aufbau();
  config('shopify', { webhook_secret: S(SH) }, 'offen');
  const o = shopifySigniert('orders/paid', { id: 5001, name: '#5', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-26T10:00:00+01:00', line_items: [{ title: 'Tasse' }] }, SH);
  await post('shopify', o.body, o.headers);
  const d = dek(belege('shopify_webhook')[0]);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT', 'Satz offen: der Nutzer wählt');
  assert.ok(!(d.steuer.entwurf_blocker || []).includes('PF_LEISTUNG'));
  assert.ok(!(d.steuer.entwurf_blocker || []).includes('PF_RECHNUNGSDATUM'));
  const r = klaerungEinheit(USER, 'x', { daten: d, updateTime: 't' }, { profil: PROFIL, steuerwahl: 'inland_19', zeit: 'z', stichtag: '2026-11-30', anfrage_id: 'a' });
  assert.equal(r.code, 'geklaert', JSON.stringify(r).slice(0, 300));
});

// ── Rückfall: nichts ändert sich ohne Kern-Eingabe ──────────────────────────────────────────────────────────
test('Rückfall Kern aus: kein datum, kein steuer (Dokument wie vorher)', async () => {
  aufbau({ kern: 'aus' });
  await alleHandler('19');
  for (const q of QUELLEN) {
    const d = dek(belege(q)[0]);
    assert.equal(d.datum, undefined, q);
    assert.equal(d.steuer, undefined, q);
    assert.equal(d.schema_version, undefined, q);
  }
});

test('Rückfall Kern an, aber Steuerprofil nicht bestätigt (kein v2-Steuerteil): kein datum', async () => {
  aufbau({ profil: false });
  await alleHandler('19');
  for (const q of QUELLEN) {
    const d = dek(belege(q)[0]);
    assert.equal(d.steuer, undefined, q);
    assert.equal(d.datum, undefined, q);
  }
});

test('Rückfall env an, Konfiguration kern_max aus: kein datum', async () => {
  aufbau({ kern: 'aus' });
  env.STEUERKERN_MODUS = 'an';
  await alleHandler('19');
  for (const q of QUELLEN) assert.equal(dek(belege(q)[0]).datum, undefined, q);
});

test('Ohne brauchbares Datum geht nichts verloren: Zahltag vor 2021 -> kein Altfeld datum, der Beleg bleibt wie bisher offen (UNBEKANNT), kein Fehler', async () => {
  aufbau();
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const body = JSON.stringify({ id: 'evt_alt', type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_alt', amount_received: 11900, currency: 'eur', created: Math.floor(Date.UTC(2019, 5, 1) / 1000) } } });
  const r = await post('stripe', body, stripeSigniert(body, SS));
  assert.equal(r.status, 200, r.text);
  const d = dek(belege('stripe_webhook')[0]);
  assert.equal(d.datum, undefined);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
});

// ── Ausnahmen, SumUp, Shopify mit Plattform-Daten ───────────────────────────────────────────────────────────
test('Ausnahme Variante A (Mischbestellung ohne B): kein datum, Kern wie bisher UNBEKANNT / datum_fehlt, Sammelklärung löst sie NICHT als einen Satz auf', async () => {
  aufbau();
  featureSetzen(['plattform', 'mischsatz'], 'an', 'an');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  config('shopify', { webhook_secret: S(SH) }, '19');
  const zeile = (id, p, st, rate) => ({ id, sku: 'S' + id, title: 'T' + id, price: p, quantity: 1, tax_lines: [{ title: 'MwSt', price: st, rate }] });
  const o = shopifySigniert('orders/paid', { id: 7001, name: '#7', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-26T10:15:00+02:00', shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' }, total_price: '34.50', total_tax: '4.50', taxes_included: true, line_items: [zeile(1, '10.70', '0.70', 0.07), zeile(2, '23.80', '3.80', 0.19)], shipping_lines: [], tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }, { title: 'MwSt', price: '0.70', rate: 0.07 }] }, SH);
  await post('shopify', o.body, o.headers);
  const d = dek(belege('shopify_webhook')[0]);
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.datum, undefined);
  assert.equal(d.steuer.unbekannt_grund, 'datum_fehlt');
  for (const w of ['inland_19', 'inland_7']) assert.notEqual(klaerungEinheit(USER, 'x', { daten: d, updateTime: 't' }, { profil: PROFIL, steuerwahl: w, zeit: 'z', stichtag: '2026-11-30', anfrage_id: 'a' }).code, 'geklaert', w);
});

test('Shopify mit Feature plattform: Bestelltag aus plattform_daten.leistung (bestelldatum) = datum; Berliner Tag aus processed_at', async () => {
  aufbau();
  featureSetzen(['plattform'], 'an', 'an');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  config('shopify', { webhook_secret: S(SH) }, '19');
  const o = shopifySigniert('orders/paid', { id: 7002, name: '#8', total_price: '119.00', total_tax: '19.00', currency: 'EUR', email: 'k@example.com', processed_at: NACHT_UTC, shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' }, line_items: [{ title: 'Tasse', price: '119.00', quantity: 1, tax_lines: [{ price: '19.00', rate: 0.19 }] }], tax_lines: [{ price: '19.00', rate: 0.19 }] }, SH);
  await post('shopify', o.body, o.headers);
  const d = dek(belege('shopify_webhook')[0]);
  assert.deepEqual([d.plattform_daten.leistung.datum, d.plattform_daten.leistung.herkunft], ['2026-10-01', 'bestelldatum']);
  assert.equal(d.datum, '2026-10-01');
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(steuerGueltig({ ...d }, 'beleg_x', PROFIL).gueltig, true);
});

test('SumUp (Abruf, quelle sumup_webhook): Berliner Tag der Transaktion als datum, Kern sauber', async () => {
  aufbau();
  const { kvMap, worker, ctx } = await import('./integr-s1-helfer.mjs');
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');
  kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
  api.sumupTransaktionen.push({ transaction_id: 'tx-1', transaction_code: 'C1', type: 'PAYMENT', status: 'SUCCESSFUL', amount: 119, timestamp: NACHT_UTC, payment_type: 'POS' });
  await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
  const alle = belege('sumup_webhook');
  assert.equal(alle.length, 1);
  const d = dek(alle[0]);
  assert.equal(d.datum, '2026-10-01');
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(d.steuer.entwurf_blocker, undefined);
});

test('Erstattung (Stripe refund.created, rechnung_eingehend): bleibt wie bisher, kein datum durch P1', async () => {
  aufbau();
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const body = JSON.stringify({ id: 'evt_re', type: 'refund.created', livemode: true, data: { object: { id: 're_p1', object: 'refund', amount: 5950, currency: 'eur', status: 'succeeded', payment_intent: 'pi_x', charge: 'ch_x', created: Math.floor(Date.parse('2026-10-20T10:00:00Z') / 1000) } } });
  const r = await post('stripe', body, stripeSigniert(body, SS));
  assert.equal(r.status, 200, r.text);
  const e = belege('stripe_webhook').find((b) => b.typ.stringValue === 'rechnung_eingehend');
  assert.ok(e);
  assert.equal(dek(e).datum, undefined);
});
