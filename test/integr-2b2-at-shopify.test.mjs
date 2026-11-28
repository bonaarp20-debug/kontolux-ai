// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung AT (Opus, 28.11.2026): AT-M3 (Shopify ohne Weg) und AT-N5 (V5 nur mit Feature plattform). Echter Kern, In-Memory-Firestore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen, config, post, S, shopifySigniert, docs, USER, featureSetzen, env } from './integr-s1-helfer.mjs';

const SH = 'shopify_secret_test';
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle)).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const TABELLE = () => ({
  jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'],
  monate: Object.fromEntries(['2026-09', '2026-10'].map((m) => [m, { kurse: { USD: m === '2026-09' ? '1.1513' : '1.1202', PLN: '4.25' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])),
});
function bereit({ features = ['fremdwaehrung'], freigabe = false } = {}) {
  zuruecksetzen();
  plattformCacheLeeren();
  delete env.SHOPIFY_FREMD_FREIGABE;
  if (freigabe) env.SHOPIFY_FREMD_FREIGABE = 'an';
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  setze('config/ust_kurse_2026', TABELLE());
  config('shopify', { webhook_secret: S(SH) }, '19');
}

// ── AT-M3 und AT-N5: Shopify ───────────────────────────────────────────────────────────────────────────────
const bestellung = (id, extra = {}) => ({ id, name: `#${id}`, total_price: '50.00', currency: 'EUR', presentment_currency: 'USD', total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: '58.00', currency_code: 'USD' } }, email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], payment_gateway_names: ['shopify_payments'], ...extra });
const kunde = (land) => ({ shipping_address: { country_code: land }, billing_address: { country_code: land } });
async function shopify(obj) {
  const o = shopifySigniert('orders/paid', obj, SH);
  const r = await post('shopify', o.body, o.headers);
  assert.equal(r.status, 200, r.text);
  const l = alleDok('shopify_webhook');
  assert.equal(l.length, 1);
  return l[0].d;
}
const PF = ['plattform', 'fremdwaehrung_sperre', 'fremdwaehrung'];
const FREMDTEXT = 'nicht in Euro umgerechnet';
const CL = { tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: true }] };

test('AT-M3 channel_liable und unbekannte Gateways im V5-Zweig (Shop in EUR, Kunde in USD): kein Fremdwährungstext ohne fremd, der Beleg bleibt wie bei ausgeschaltetem Schalter (heutiges Verhalten, Euro-Betrag des Shops)', async () => {
  const faelle = [CL, { payment_gateway_names: ['klarna'] }, { payment_gateway_names: ['gift_card'] }, { payment_gateway_names: ['shopify_payments', 'klarna'] }, { payment_gateway_names: [] }];
  for (const extra of faelle) {
    bereit({ features: PF, freigabe: true });
    const o = bestellung(7100, { ...kunde('DE'), ...extra });
    if (Array.isArray(extra.payment_gateway_names) && !extra.payment_gateway_names.length) delete o.payment_gateway_names;
    const mit = await shopify(o);
    assert.equal(mit.fremd, undefined, `kein fremd: ${JSON.stringify(extra)}`);
    assert.ok(!String(mit.buchungstext).includes(FREMDTEXT), `kein Fremdwährungstext ohne fremd: ${JSON.stringify(extra)}`);
    assert.equal(mit.betrag, 50, 'Euro-Betrag des Shops');
    bereit({ features: ['plattform', 'fremdwaehrung_sperre'], freigabe: true });
    const o2 = bestellung(7100, { ...kunde('DE'), ...extra });
    if (Array.isArray(extra.payment_gateway_names) && !extra.payment_gateway_names.length) delete o2.payment_gateway_names;
    const ohne = await shopify(o2);
    for (const k of ['betrag', 'mwst_satz', 'ust_unklar', 'buchungstext', 'kategorie']) assert.deepEqual(mit[k], ohne[k], `${k} wie bei Schalter aus: ${JSON.stringify(extra)}`);
  }
});

test('AT-M3 Shop in Fremdwährung (nicht V5): unbekanntes Gateway und channel_liable bekommen kein fremd (Stufe-1-Weg), nur ein erkannter Managed-Markets-Beleg (Global-e) bekommt klaerung_managed_markets; normale Gateways werden gerechnet', async () => {
  const usd = (id, extra) => ({ ...bestellung(id, { ...kunde('DE'), ...extra }), currency: 'USD', total_price: '58.00', total_price_set: { shop_money: { amount: '58.00', currency_code: 'USD' }, presentment_money: { amount: '58.00', currency_code: 'USD' } } });
  for (const extra of [{ payment_gateway_names: ['klarna'] }, CL]) {
    bereit({ features: PF, freigabe: true });
    const d = await shopify(usd(7110, extra));
    assert.equal(d.fremd, undefined, JSON.stringify(extra));
    assert.equal(d.ust_unklar, true, 'bleibt in der Klärung wie in Stufe 1');
  }
  bereit({ features: PF, freigabe: true });
  const mm = await shopify(usd(7111, { payment_gateway_names: ['Global-e'] }));
  assert.equal(mm.fremd.status, 'klaerung_managed_markets');
  bereit({ features: PF, freigabe: true });
  const ok = await shopify(usd(7112, { payment_gateway_names: ['shopify_payments'] }));
  assert.equal(ok.fremd.status, 'endgueltig');
});

test('AT-M3 V5 mit erkanntem Global-e (Managed Markets): Klärung mit dem richtigen Status (klaerung_managed_markets), nicht gerechnet', async () => {
  bereit({ features: PF, freigabe: true });
  const d = await shopify(bestellung(7101, { ...kunde('DE'), payment_gateway_names: ['Global-e'] }));
  assert.equal(d.fremd.status, 'klaerung_managed_markets');
  assert.equal(d.ust_unklar, true);
  assert.equal(d.betrag, 50, 'nicht umgerechnet');
});

test('AT-N5 V5 braucht das Feature plattform: ohne plattform_daten (Feature aus) wird bei Freigabe und Option fremdwaehrung nicht gerechnet, auch nicht für Inlandskunden', async () => {
  bereit({ features: ['fremdwaehrung', 'fremdwaehrung_sperre'], freigabe: true });
  const d = await shopify(bestellung(7120, kunde('DE')));
  assert.equal(d.fremd, undefined);
  assert.equal(d.betrag, 50);
  assert.ok(!String(d.buchungstext).includes('Fremdwährung'));
  bereit({ features: PF, freigabe: true });
  const mit = await shopify(bestellung(7121, kunde('DE')));
  assert.equal(mit.fremd.status, 'endgueltig', 'mit plattform: wie gebaut');
});

