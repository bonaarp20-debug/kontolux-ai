// Klärungsweg P1b: Kleinunternehmer-Webhook-Einnahmen (Integrationssatz 'keine') im Kern-Modus 'an' als A_KU (Steuerwahl ohne_ust_ausgewiesen), nur mit bestätigtem Profil
// und Status 'ku' am Leistungstag. Regelbesteuerte, unklarer Status, Fremdwährung, Auslandskunde bleiben offen wie bisher.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { steuerGueltig } from '../regel/drift.js';
import { klaerungEinheit } from '../regel/klaerung.js';
import { config, post, belege, S, stripeSigniert, shopifySigniert, featureSetzen, docs, USER, kodiereFelder, dek, PROFIL, PROFIL_KU, SS, SH, aufbau, alleHandler, QUELLEN } from './klaerung-p1-helfer.mjs';

const stripeEin = async (cur = 'eur', id = 'x') => {
  config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  const body = JSON.stringify({ id: 'evt_' + id, type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_' + id, amount_received: 11900, currency: cur, created: Math.floor(Date.parse('2026-10-20T10:00:00Z') / 1000) } } });
  const r = await post('stripe', body, stripeSigniert(body, SS));
  assert.equal(r.status, 200, r.text);
  return dek(belege('stripe_webhook')[0]);
};

test('Kleinunternehmer, Satz keine, alle sieben Handler: A_KU, kein Blocker, keine Kz 81/86, EÜR ohne Umsatzsteuer', async () => {
  aufbau({ profil: PROFIL_KU });
  await alleHandler('keine');
  const ws = [];
  QUELLEN.forEach((q, i) => {
    const d = dek(belege(q)[0]);
    assert.equal(d.steuer.steuerfall, 'A_KU', q);
    assert.equal(d.steuer.entwurf_blocker, undefined, q);
    assert.equal(d.mwst_satz, 'keine', q);
    assert.equal(steuerGueltig({ ...d }, 'x', PROFIL_KU).gueltig, true, q);
    ws.push(...Steuerkern.belegWirkungen({ schema_version: 2, id: `b${i}`, steuer: d.steuer }, PROFIL_KU));
  });
  assert.equal(ws.filter((w) => w.welt === 'ust' && [81, 86].includes(w.kz) && w.status === 'berechnet').length, 0, 'keine Kz 81/86');
  const euer = Steuerkern.euerFuer(ws, PROFIL_KU, 2026);
  assert.equal(euer.zeilen.some((z) => z.kz === 140 && z.betrag_cent > 0), false, 'keine vereinnahmte Umsatzsteuer');
  assert.equal(euer.zeilen.filter((z) => z.spalte === 'einnahme').reduce((a, z) => a + z.betrag_cent, 0), 5 * 11900 + 2 * 10000, 'volle Einnahmen (brutto = netto; Digistore24 und CopeCart: Verkäuferanteil 100,00)');
});

test('Regelbesteuerter mit Satz keine: NICHT A_KU, bleibt offen (steuerfall_nicht_gewaehlt), klärbar mit 19/7', async () => {
  aufbau({ profil: PROFIL });
  const d = await stripeEin();
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.steuer.unbekannt_grund, 'steuerfall_nicht_gewaehlt');
});

test('Status am Leistungstag unklar (Profil beginnt erst nach dem Tag) oder Wechsel: bleibt offen, nie geraten', async () => {
  aufbau({ profil: { ...PROFIL_KU, status_verlauf: [{ gueltig_ab: '2026-11-01', status: 'ku', grund: 'beginn' }] } });
  assert.equal((await stripeEin()).steuer.steuerfall, 'UNBEKANNT');
  aufbau({ profil: { ...PROFIL_KU, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }, { gueltig_ab: '2026-10-21', status: 'regel', grund: 'wechsel' }] } });
  assert.equal((await stripeEin()).steuer.steuerfall, 'A_KU', 'am 20.10. galt noch ku');
});

test('Profil nicht bestätigt: kein Steuerteil, kein datum (wie vorher)', async () => {
  aufbau({ profil: false });
  const d = await stripeEin();
  assert.equal(d.steuer, undefined);
  assert.equal(d.datum, undefined);
});

test('Fremdwährung (USD) bei Kleinunternehmer: bleibt offen, nicht als Euro-Einnahme A_KU', async () => {
  aufbau({ profil: PROFIL_KU });
  assert.equal((await stripeEin('usd')).steuer.steuerfall, 'UNBEKANNT');
});

test('Auslandskunde (Feature plattform an) bei Kleinunternehmer: bleibt offen (auslandskunde)', async () => {
  aufbau({ profil: PROFIL_KU });
  featureSetzen(['plattform'], 'an', 'an');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  config('shopify', { webhook_secret: S(SH) }, 'keine');
  const o = shopifySigniert('orders/paid', { id: 8001, name: '#9', total_price: '119.00', total_tax: '0.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-20T10:00:00Z', shipping_address: { country_code: 'FR' }, billing_address: { country_code: 'FR' }, line_items: [{ title: 'Tasse', price: '119.00', quantity: 1, tax_lines: [] }], tax_lines: [] }, SH);
  await post('shopify', o.body, o.headers);
  const d = dek(belege('shopify_webhook')[0]);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.steuer.unbekannt_grund, 'auslandskunde');
});

test('Kern aus: Dokument wie vorher (kein datum, kein steuer)', async () => {
  aufbau({ kern: 'aus', profil: PROFIL_KU });
  const d = await stripeEin();
  assert.deepEqual([d.steuer, d.datum, d.schema_version], [undefined, undefined, undefined]);
});

test('Klärung: Wahl ohne_ust_ausgewiesen für Einnahmen: Kleinunternehmer -> geklaert (A_KU), Regelbesteuerter -> nicht aufloesbar (nie A_KU)', async () => {
  aufbau({ profil: PROFIL });
  const d = await stripeEin();
  const k = (profil) => klaerungEinheit(USER, 'x', { daten: d, updateTime: 't' }, { profil, steuerwahl: 'ohne_ust_ausgewiesen', zeit: 'z', stichtag: '2026-11-30', anfrage_id: 'a' });
  assert.equal(k(PROFIL).code, 'nicht_aufloesbar');
  const r = k(PROFIL_KU);
  assert.equal(r.code, 'geklaert');
});

test('Kleinunternehmer mit Integrationssatz 19: wird nicht still zu A_KU (Steuerausweis eines Kleinunternehmers bleibt SPERRE_STUFE4, wie im Kern vorgesehen)', async () => {
  aufbau({ profil: PROFIL_KU });
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const body = JSON.stringify({ id: 'evt_k19', type: 'payment_intent.succeeded', livemode: true, data: { object: { id: 'pi_k19', amount_received: 11900, currency: 'eur', created: Math.floor(Date.parse('2026-10-20T10:00:00Z') / 1000) } } });
  await post('stripe', body, stripeSigniert(body, SS));
  assert.notEqual(dek(belege('stripe_webhook')[0]).steuer.steuerfall, 'A_KU');
});
