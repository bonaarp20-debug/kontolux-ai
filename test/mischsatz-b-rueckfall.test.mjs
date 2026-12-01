// Mischsatz B: RÜCKFALL. Ohne eine der Voraussetzungen von Variante B (Schalter mischsatz_b, Freigabe der Integration, Feature plattform, Kern-Modus an)
// ist das Ergebnis dasselbe wie im Stand mischsatz-a (Variante A): 'gemischt', keine Kategorie, Hinweis, Kern UNBEKANNT. Diese Datei benutzt nichts
// Neues aus Variante B und läuft deshalb auch gegen den Stand mischsatz-a (Gegenprobe im Bericht): die wörtlichen Erwartungen unten sind die von A.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as WK from '../worker.js';
import { einrichten, sendeShopify, bestellungB, ersterBeleg, dekodiert, ohneZeit, belege, S, config, docs, USER, Steuerkern, PROFIL } from './mischsatz-b-helfer.mjs';

const A_BUCHUNGSTEXT = `Shopify-Bestellung #4001 · ${WK.MISCHSATZ_HINWEIS}`;
async function lauf(opt, bestellung = bestellungB()) {
  einrichten(opt);
  const r = await sendeShopify(bestellung, 'rf-' + Math.random());
  assert.equal(r.status, 200, r.text);
  return ersterBeleg();
}
function pruefeStandA(b) {
  const d = dekodiert(b);
  assert.equal(d.mwst_satz, 'gemischt');
  assert.equal(d.betrag, 34.5);
  assert.equal(d.betrag_netto, 34.5, 'Netto-Altfeld wie bei jedem offenen Beleg gleich Brutto');
  assert.equal(d.kategorie, undefined);
  assert.ok(!d.sachkonto);
  assert.equal(d.datum, undefined, 'kein Rechnungsdatum im Altfeld');
  assert.equal(d.buchungstext, A_BUCHUNGSTEXT);
  return d;
}

test('Basis (Variante A): Schalter mischsatz an, nichts von B: wörtlich der Stand von mischsatz-a, Kern UNBEKANNT mit einer Position ohne Satz', async () => {
  const d = pruefeStandA(await lauf({ schalterB: false, freigabe: false }));
  assert.equal(d.schema_version, 2);
  assert.equal(d.steuer.steuerfall, 'UNBEKANNT');
  assert.equal(d.steuer.positionen.length, 1);
  assert.equal(d.steuer.positionen[0].satz_bp, null);
  assert.equal(d.steuer.rechnungsdatum, null);
  assert.deepEqual(d.steuer.entwurf_blocker, ['PF_LEISTUNG', 'PF_RECHNUNGSDATUM']);
});

const VARIANTEN = [
  ['Schalter mischsatz_b fehlt (Freigabe der Integration da)', { schalterB: false, freigabe: true }],
  ['Freigabe der Integration fehlt (Schalter mischsatz_b an)', { schalterB: true, freigabe: false }],
  ['Freigabe mit anderer Fassung des Hinweises', { schalterB: true, freigabe: true, freigabeVersion: '2020-01-01-1' }],
  ['Feature plattform aus (keine Positionen)', { schalterB: true, freigabe: true, plattform: false }],
  ['Kern-Modus aus (env), alles andere an', { schalterB: true, freigabe: true, kern: 'aus' }],
  ['Kern-Modus env an, aber config kern_max aus', { schalterB: true, freigabe: true, kern: 'aus', kernEnv: true }],
  ['Steuerprofil nicht bestätigt', { schalterB: true, freigabe: true, profil: false }],
];
for (const [name, opt] of VARIANTEN) {
  test(`Rückfall auf Variante A: ${name}`, async () => {
    const basis = ohneZeit(await lauf({ schalterB: false, freigabe: false, ...(opt.plattform === false ? { plattform: false } : {}), ...(opt.kern === 'aus' ? { kern: 'aus', ...(opt.kernEnv ? { kernEnv: true } : {}) } : {}), ...(opt.profil === false ? { profil: false } : {}) }));
    const d = pruefeStandA(await lauf(opt));
    // gleiches Dokument wie ohne jede B-Einstellung (bis auf die Zeit)
    assert.deepEqual(ohneZeit(ersterBeleg()), basis);
    assert.equal(d.steuer === undefined || d.steuer.steuerfall === 'UNBEKANNT', true);
  });
}

test('Rückfall: B-Schalter und Freigabe an, aber Mischung nicht erkannt (Schalter mischsatz aus): Satz der Einstellung wie vor Variante A', async () => {
  const d = dekodiert(await lauf({ schalterA: false, schalterB: true, freigabe: true }));
  assert.equal(d.mwst_satz, '19');
  assert.equal(d.kategorie, 'Einnahmen 19%');
  assert.ok(!String(d.buchungstext).includes('Sätze laut'));
});

test('Rückfall: einheitlicher Satz (19 %) bei allen B-Schaltern an: wie bisher, keine Positionen; seit P1 mit Bestelltag als datum und sauberem Kern', async () => {
  const einheitlich = bestellungB({ id: 99002, total_price: '119.00', total_tax: '19.00', line_items: [{ id: 5, sku: 'A', title: 'A', price: '119.00', quantity: 1, tax_lines: [{ price: '19.00', rate: 0.19 }] }], tax_lines: [{ price: '19.00', rate: 0.19 }] });
  const d = dekodiert(await lauf({}, einheitlich));
  // Klärungsweg P1 (K6): ein Normalverkauf trägt jetzt das Altfeld datum (Bestelltag 26.10.) und ist im Kern sauber (vorher UNBEKANNT / datum_fehlt)
  assert.deepEqual([d.mwst_satz, d.kategorie, d.betrag_netto, d.datum], ['19', 'Einnahmen 19%', 100, '2026-10-26']);
  assert.equal(d.steuer.steuerfall, 'A_INLAND_19');
  assert.equal(d.steuer.positionen.length, 1, 'keine Positionen je Satz (kein Variante-B-Beleg)');
});

test('Rückfall: Kern-Eingabe aus einem Webhook-Beleg ist unverändert (keine Positionen, keine Daten, Steuerwahl weiss_nicht bei gemischt)', () => {
  const e = WK.steuerkernEingabeAusBeleg('shopify_webhook', { typ: 'rechnung_ausgehend', betrag: 34.5, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26' }, '2026-11-30');
  assert.deepEqual(e, { weg: 'shopify_webhook', richtung: 'ausgang', steuerwahl: 'weiss_nicht', betrag: { cent: 3450, art: 'brutto' }, herkunft: 'nutzer', erfasst_am: '2026-11-30', zahlung: { datum: '2026-10-26', betrag_cent: 3450 } });
});

test('Rückfall: Kern durch Variante B unverändert (Version und alle Kern-Dateien gleich dem Manifest, ohne feste Versionsnummer)', async () => {
  const { createHash } = await import('node:crypto');
  const { readFileSync } = await import('node:fs');
  const manifest = JSON.parse(readFileSync(new URL('../steuerkern/MANIFEST.json', import.meta.url), 'utf8'));
  assert.equal(manifest.kern_version, Steuerkern.KERN_VERSION);
  const namen = Object.keys(manifest.dateien);
  assert.ok(namen.length >= 20);
  for (const n of namen) assert.equal(createHash('sha256').update(readFileSync(new URL(`../steuerkern/${n}`, import.meta.url))).digest('hex'), manifest.dateien[n], n);
});
