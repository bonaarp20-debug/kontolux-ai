// Phase 2, Paket W1 (CI-phase2-ausfuehrungsplan.md 3.1; Recht: CK-rechtsklaerung-phase2.md 1.1, 1.3): E7 im Worker.
// Kleinunternehmer, dem Shopify bei einem erkennbaren Firmenkunden Umsatzsteuer ausweist: mit Schalter ku_firmenkunde (fehlt = aus, Kontenliste) wird die Einnahme
// als Kleinunternehmer-Einnahme gebucht (Kern A_KU) statt offen (ust_unklar), dazu eine rote Warnung mit Betrag, Datum, Fundstelle (§ 14c Abs. 1) und dem Ausweg
// „berichtigte Rechnung“. Die ausgewiesene Steuer steht am Dokument (ausgewiesene_steuer_cent, Schnittstelle -30), nie in steuer. Ohne Schalter byte-gleich.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as MB from '../regel/mischsatz-b.js';
import { einrichten, sendeShopify, bestellungB, ersterBeleg, dekodiert, ohneZeit, docs, USER, kodiereFelder, PROFIL, S } from './mischsatz-b-helfer.mjs';

const KU = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const FIRMA = { billing_address: { country_code: 'DE', company: 'Muster GmbH' } };
const ANDERES_KONTO = 'anderesKonto000000000000000';

// config/features wie einrichten(), dazu ku_firmenkunde mit Wert und optionaler Kontenliste
function schalter(wert, konten) {
  const f = ['plattform', 'mischsatz', 'mischsatz_b', ...(wert ? ['ku_firmenkunde'] : [])];
  const felder = Object.fromEntries(f.map((n) => [n, S(n === 'ku_firmenkunde' ? wert : 'an')]));
  docs.set('config/features', {
    kern_max: S('an'), features: { mapValue: { fields: felder } }, version: { integerValue: '1' }, schema: { integerValue: '1' },
    ...(konten ? { features_konten: { mapValue: { fields: { ku_firmenkunde: { arrayValue: { values: konten.map((u) => S(u)) } } } } } } : {}),
  });
}
async function lauf({ ku = 'an', konten, profil = KU, bestellung = bestellungB({ id: 99121, ...FIRMA }), schalterB = true } = {}) {
  einrichten({ setting: 'keine', schalterB });
  if (schalterB) schalter(ku, konten);
  docs.set(`users/${USER}/steuerprofil/aktuell`, kodiereFelder(profil));
  const r = await sendeShopify(bestellung, 'w1-' + Math.random());
  assert.equal(r.status, 200, r.text);
  return ersterBeleg();
}

test('W1 Schalter an: Firmenkunde wird Kleinunternehmer-Einnahme (A_KU), rote Warnung mit Betrag, Datum, Fundstelle und Ausweg; ausgewiesene Steuer am Dokument', async () => {
  const d = dekodiert(await lauf());
  assert.equal(d.mwst_satz, 'keine');
  assert.equal(d.kategorie, 'Einnahmen steuerfrei');
  assert.equal(d.ust_unklar, undefined);
  assert.equal(d.steuer.steuerfall, 'A_KU');
  assert.equal(d.ausgewiesene_steuer_cent, 450);
  assert.equal(d.steuer.ausgewiesene_steuer_cent, undefined, 'nie ein neuer Schlüssel in steuer');
  assert.ok(d.buchungstext.includes(MB.KU_STEUER_HINWEIS));
  assert.ok(!d.buchungstext.includes(MB.KU_FIRMA_HINWEIS), 'nicht mehr „offen“');
  const w = MB.kuFirma14cHinweis(450, '2026-10-26');
  assert.ok(d.buchungstext.includes(w), d.buchungstext);
  assert.ok(d.buchungstext.length <= 2000, 'Regelgrenze für buchungstext (firestore.rules stringKurzWennGesetzt)');
});

test('W1 Warntext: Betrag, Datum, § 14c Abs. 1 (nicht Abs. 2), UStAE 14c.1, Ausweg berichtigte Rechnung mit Weg in Kontolux, Stand; kein Verweis ohne Weg', () => {
  const w = MB.kuFirma14cHinweis(450, '2026-10-26');
  assert.match(w, /4,50 €/);
  assert.match(w, /26\.10\.2026/);
  assert.match(w, /§ 14c Abs\. 1 UStG/);
  assert.ok(!/Abs\. 2 UStG/.test(w));
  assert.match(w, /UStAE 14c\.1/);
  assert.match(w, /berichtigte Rechnung/);
  assert.match(w, /Rechnung erstellen/);
  assert.match(w, /zurückgezahlt/, 'Abs. 5 S. 4: bei schon gezahltem Betrag erst nach Rückzahlung');
  assert.match(w, /Stand \d{2}\.\d{2}\.2026/);
  for (const re of [/steuerberat/i, /finanzamt/i, /\bberater\b/i, /rechtssicher/i, /garant/i]) assert.ok(!re.test(w), `${re} in ${w}`);
  assert.ok(w.length < 700, w.length);
  assert.equal(MB.kuFirma14cHinweis(0, '2026-10-26'), null);
  assert.equal(MB.kuFirma14cHinweis(450, 'kaputt'), null);
});

test('W1 Schalter an, Privatkunde: unverändert (Kleinunternehmer-Einnahme mit Hinweis, kein Warntext, kein ausgewiesene_steuer_cent)', async () => {
  const d = dekodiert(await lauf({ bestellung: bestellungB({ id: 99122 }) }));
  assert.deepEqual([d.mwst_satz, d.kategorie, d.ust_unklar, d.ausgewiesene_steuer_cent], ['keine', 'Einnahmen steuerfrei', undefined, undefined]);
  assert.ok(!d.buchungstext.includes('§ 14c'));
});

test('W1 Rückfall: Schalter fehlt, aus oder Konto nicht auf der Kontenliste: Dokument byte-gleich zum heutigen Stand (offen, ust_unklar)', async () => {
  const basis = ohneZeit(await lauf({ ku: null }));
  assert.equal(basis.ust_unklar, true);
  assert.ok(basis.buchungstext.includes(MB.KU_FIRMA_HINWEIS));
  assert.equal(basis.ausgewiesene_steuer_cent, undefined);
  assert.deepEqual(ohneZeit(await lauf({ ku: 'aus' })), basis);
  assert.deepEqual(ohneZeit(await lauf({ ku: 'an', konten: [ANDERES_KONTO] })), basis);
  // Kontenliste mit dem eigenen Konto: wirkt
  assert.equal(dekodiert(await lauf({ ku: 'an', konten: [USER] })).steuer.steuerfall, 'A_KU');
});

test('W1: ohne mischsatz_b wirkt ku_firmenkunde nicht (E7 bleibt hinter mischsatz_b), Dokument wie heute', async () => {
  const d = dekodiert(await lauf({ schalterB: false }));
  assert.equal(d.ust_unklar, undefined);
  assert.ok(!d.buchungstext.includes(MB.KU_STEUER_HINWEIS));
  assert.equal(d.ausgewiesene_steuer_cent, undefined);
});

test('W1: Betrag der ausgewiesenen Steuer aus total_tax, sonst aus den Steuerzeilen; nicht lesbar = Beleg bleibt offen wie heute (fail-closed)', () => {
  assert.equal(MB.kuAusgewiesenCent({ total_tax: '4.50' }), 450);
  assert.equal(MB.kuAusgewiesenCent({ total_tax: '0', tax_lines: [{ price: '1.20' }, { price: '0.30' }] }), 150);
  assert.equal(MB.kuAusgewiesenCent({ line_items: [{ tax_lines: [{ price: '0.70' }] }], shipping_lines: [{ tax_lines: [{ price: '0.19' }] }] }), 89);
  assert.equal(MB.kuAusgewiesenCent({}), null);
  const b = { buchungstext: 'X', kategorie: 'Einnahmen steuerfrei', bezahlt_am: '2026-10-26' };
  const r = MB.mischsatzBKuAnwenden(b, { billing_address: { company: 'A GmbH', country_code: 'DE' }, total_tax: 'kaputt' }, { firmaBuchen: true });
  assert.equal(r.offen, true);
  assert.equal(b.ust_unklar, true);
});
