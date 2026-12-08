// Schritt 2 „Steuersatz je Buchung“: Rückfall ohne Schalter satz_plattform BYTE-GLEICH zum Stand vor dem Einbau (Worker main c0a941e).
// Die Golden-Datei test/satz-einbau-golden.json wurde mit genau diesem Test gegen c0a941e erzeugt (SATZ_GOLDEN_SCHREIBEN=1, Szenarien aus satz-einbau-helfer.mjs):
// alle Dokumente des Kontos nach Zahlung und Erstattung je Plattform (Stripe, PayPal, Shopify Einzelsatz/abweichend/gemischt/Kleinunternehmer, Mollie mit und ohne lines
// und gemischt, Digistore24, CopeCart, Ablefy eigener Name und Wiederverkäufer, SumUp), je mit Kern 'an' und 'aus'. Zeiten neutralisiert.
// Geprüft wird: Schalter fehlt UND Schalter 'aus' ergeben jeweils dieselben Dokumente wie vorher.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { laufen, aufraeumen, uhrFestsetzen } from './satz-einbau-helfer.mjs';

const DATEI = new URL('./satz-einbau-golden.json', import.meta.url);
const FAELLE = [
  ['stripe', {}], ['paypal', {}], ['shopify_19', {}], ['shopify_7_bei_19', {}], ['shopify_gemischt', {}], ['shopify_ku', { status: 'ku' }],
  ['mollie_19', {}], ['mollie_ohne_lines', {}], ['mollie_gemischt', {}], ['digistore24', {}], ['copecart', {}],
  ['ablefy_eigener_name', {}], ['ablefy_reseller', {}], ['sumup', {}],
];
const KERNE = ['an', 'aus'];
after(aufraeumen);
uhrFestsetzen(mock, after); // feste Uhr 06.12.2026: die Golden-Datei enthält das Tagesdatum (erfasst_am)

if (process.env.SATZ_GOLDEN_SCHREIBEN === '1') {
  test('Golden schreiben (nur gegen den alten Stand)', async () => {
    const g = {};
    for (const kern of KERNE) for (const [name, opt] of FAELLE) g[`${kern}:${name}`] = await laufen(name, { kern, ...opt });
    fs.writeFileSync(DATEI, JSON.stringify(g, null, 1) + '\n');
  });
} else {
  const golden = JSON.parse(fs.readFileSync(DATEI, 'utf8'));
  for (const kern of KERNE) {
    for (const [name, opt] of FAELLE) {
      test(`Rückfall byte-gleich (Kern ${kern}): ${name}, Schalter fehlt und Schalter aus`, async () => {
        const erwartet = golden[`${kern}:${name}`];
        assert.ok(erwartet && Object.keys(erwartet).length > 0, 'Golden vorhanden');
        assert.deepEqual(await laufen(name, { kern, ...opt }), erwartet, 'Schalter fehlt');
        assert.deepEqual(await laufen(name, { kern, satz: 'aus', ...opt }), erwartet, 'Schalter aus');
      });
    }
  }
}
