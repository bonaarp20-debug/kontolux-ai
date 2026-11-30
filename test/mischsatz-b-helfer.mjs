// Gemeinsame Bausteine der Mischsatz-B-Tests (Shopify, Kern-Modus 'an', Feature plattform, Schalter mischsatz und mischsatz_b, Freigabe der Integration).
// Läuft gegen den In-Memory-Firestore von integr-s1-helfer.mjs. Keine Netzzugriffe, keine echten Daten.
import * as Steuerkern from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen as zuruecksetzenRoh, config, post, belege, S, shopifySigniert, featureSetzen, docs, USER, env } from './integr-s1-helfer.mjs';

export { Steuerkern, kodiereFelder, dekodiereFelder, config, post, belege, S, shopifySigniert, featureSetzen, docs, USER, env };

export const SH = 'shopify_geheimnis_misch_b';
export const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
// Freigabe der Integration (Worker-Einstellung, Muster ku_13b_hinweis_bestaetigt): Zeitpunkt plus Fassung des Hinweises
export const FREIGABE_VERSION = '2026-11-30-1';

export const zuruecksetzen = () => { zuruecksetzenRoh(); plattformCacheLeeren(); delete env.STEUERKERN_MODUS; };

// Richtet ein Konto ein. opt: setting ('19' ...), freigabe, schalterA, schalterB, plattform, kern ('an' | 'aus'), profil
export function einrichten({ setting = '19', freigabe = true, schalterA = true, schalterB = true, plattform = true, kern = 'an', profil = true, freigabeVersion = FREIGABE_VERSION, extraConfig = {}, kernEnv = false } = {}) {
  zuruecksetzen();
  config('shopify', {
    webhook_secret: S(SH),
    ...(freigabe ? { mischsatz_b_bestaetigt_am: S('2026-11-30T10:00:00.000Z'), mischsatz_b_hinweis_version: S(freigabeVersion) } : {}),
    ...extraConfig,
  }, setting);
  const namen = [...(plattform ? ['plattform'] : []), ...(schalterA ? ['mischsatz'] : []), ...(schalterB ? ['mischsatz_b'] : [])];
  featureSetzen(namen, 'an', kern === 'an' ? 'an' : 'aus');
  if (plattform) docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  if (kern === 'an' || kernEnv) env.STEUERKERN_MODUS = 'an';
  if (profil) docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(PROFIL));
}

export const sendeShopify = (obj, id) => { const sh = shopifySigniert('orders/paid', obj, SH, id); return post('shopify', sh.body, sh.headers); };

export const DE = { shipping_address: { country_code: 'DE' }, billing_address: { country_code: 'DE' } };
const zeile = (id, sku, titel, preis, steuer, rate, extra = {}) => ({ id, sku, title: titel, price: preis, quantity: 1, tax_lines: [{ title: 'MwSt', price: steuer, rate }], ...extra });
// Buch 10,70 (7 %) und T-Shirt 23,80 (19 %), Preise inklusive Steuer, kein Versand: brutto 34,50, Steuer 4,50
export const bestellungB = (extra = {}) => ({
  id: 99001, name: '#4001', currency: 'EUR', email: 'k@example.com', processed_at: '2026-10-26T10:15:00+02:00', ...DE,
  total_price: '34.50', total_tax: '4.50', taxes_included: true, payment_gateway_names: ['shopify_payments'],
  line_items: [zeile(1, 'BUCH', 'Buch', '10.70', '0.70', 0.07), zeile(2, 'SHIRT', 'T-Shirt', '23.80', '3.80', 0.19)],
  shipping_lines: [],
  tax_lines: [{ title: 'MwSt', price: '3.80', rate: 0.19 }, { title: 'MwSt', price: '0.70', rate: 0.07 }],
  ...extra,
});
export const versandZeile = (preis, steuer, rate, extra = {}) => ({ title: 'DHL', price: preis, discount_allocations: [], tax_lines: steuer === null ? [] : [{ title: 'MwSt', price: steuer, rate }], ...extra });
export { zeile };

export const ersterBeleg = () => belege('shopify_webhook')[0];
export const dekodiert = (fields) => dekodiereFelder(fields);
export const ohneZeit = (fields) => { const d = dekodiereFelder(fields); delete d.createdAt; if (d.steuer && d.steuer.herkunft) delete d.steuer.herkunft.erfasst_am; return d; };
