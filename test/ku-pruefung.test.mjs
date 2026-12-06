// KU-Prüfung (05.12.2026, Auftrag Jona): Kleinunternehmer-Gegenstücke zu den live geprüften Regelbesteuerten-Wegen.
// Sechs Plattformen (Stripe, SumUp-Abruf, Shopify, Mollie, Digistore24, PayPal), je Zahlung 119,00, Teilerstattung 30,00 und (wo die Plattform sie meldet)
// Rückbuchung 10,00, durch die echten Handler (worker.fetch / worker.scheduled), In-Memory-Firestore, echter Kern, echter DATEV-Export (/datev-export).
// Kern-Modus 'an' (Testkonten) und 'warnung' (alle anderen Konten). Gegenprobe Regelbesteuerte mit Satz 19 im selben Lauf.
// Tests mit { todo: 'FUND KU-n' } zeigen gemeldete Funde: sie laufen, schlagen aber den Lauf nicht fehl, solange der Fund besteht.
// Start: node --import ./test/firestore-feldpfad-wache.mjs --test test/ku-pruefung.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aufbau, PLATTFORMEN, alleDok, einnahmen, ausgaben, kernSicht, PROFIL, datevExport, K, docs, USER } from './ku-pruefung-helfer.mjs';

const FEATURES = ['erstattung_korrektur', 'plattform'];
async function lauf(name, { status, satz, kern, features = FEATURES }) {
  const P = PLATTFORMEN[name];
  aufbau({ status, kern, features });
  P.einrichten(satz);
  for (const r of [await P.zahlen('1'), await P.erstatten('1'), P.rueckbuchung ? await P.rueckbuchung('1') : null]) if (r) assert.equal(r.status, 200, `${name}: ${r.text || ''}`);
  return { P, l: alleDok(P.quelle) };
}
// Digistore24 bucht den Verkäuferanteil (100,00 / 25,21 / 8,40), die anderen den Kundenbetrag
const ERWARTET = (name) => (name === 'digistore24' ? { ein: 10000, erst: 2521, rb: 840 } : { ein: 11900, erst: 3000, rb: 1000 });

for (const kern of ['an', 'warnung']) {
  for (const name of Object.keys(PLATTFORMEN)) {
    test(`KU ${kern} ${name}: Satz keine -> Einnahme A_KU, Erstattung/Rückbuchung mindern (Kz 183), keine Umsatzsteuer, DATEV nur 8192 ohne Schlüssel`, async () => {
      const { P, l } = await lauf(name, { status: 'ku', satz: 'keine', kern });
      const e = ERWARTET(name);
      const ein = einnahmen(P.quelle);
      const aus = ausgaben(P.quelle);
      assert.equal(ein.length, 1);
      assert.equal(aus.length, P.rueckbuchung ? 2 : 1, 'Erstattung und Rückbuchung je ein Beleg');
      assert.equal(Math.round(ein[0].d.betrag * 100), e.ein, 'Einnahme = Zufluss ohne USt-Aufschlag');
      assert.equal(ein[0].d.mwst_satz, 'keine');
      assert.equal(ein[0].d.ust_unklar, undefined);
      if (kern === 'an') assert.equal(ein[0].d.steuer.steuerfall, 'A_KU');
      else assert.equal(ein[0].d.steuer, undefined, 'warnung: Einnahme ohne Steuerteil (Altfelder)');
      for (const a of aus) {
        assert.equal(a.d.mwst_satz, 'keine');
        if (name === 'sumup') { assert.equal(a.d.erstattung_status, 'ohne_bezug', 'SumUp nennt die Ursprungszahlung nicht (wie bei Regelbesteuerten)'); continue; }
        assert.equal(a.d.erstattung_status, 'zugeordnet', `${name}: Erstattung dem Verkauf zugeordnet`);
        assert.equal(a.d.steuer.steuerfall, 'A_KU');
      }
      const k = kernSicht(l, PROFIL('ku'));
      assert.deepEqual(k.ustBerechnet, [], 'keine Umsatzsteuer-Wirkung (Kz 81/86/Minderung)');
      assert.equal(k.kz(111), e.ein, 'EÜR Kz 111 = Einnahme brutto');
      assert.equal(k.kz(140), 0, 'keine vereinnahmte USt');
      assert.equal(k.kz(183), e.erst + (P.rueckbuchung ? e.rb : 0), 'Erstattungen als Kz 183');
      const d = await datevExport();
      assert.equal(d.status, 200, d.text);
      assert.equal(d.zeilen.length, aus.length + 1);
      for (const z of d.zeilen) {
        assert.equal(z[3], '8192', `${name}: Kleinunternehmer-Erlöskonto (SKR03 ab 2026), Zeile ${JSON.stringify(z)}`);
        assert.equal(z[4], '', 'kein Steuerschlüssel');
      }
      const cent = (s) => Math.round(Number(s.replace(',', '.')) * 100);
      assert.equal(cent(d.zeilen.find((z) => z[1] === 'S')[0]), e.ein, 'DATEV: Betrag wie Einnahme');
      assert.doesNotMatch(d.warnung, /ohne Bezug/, 'keine Erstattung ohne Bezug im Stapel');
    });
  }
}

for (const name of Object.keys(PLATTFORMEN)) {
  test(`Gegenprobe Regelbesteuert an ${name}: Satz 19 -> A_INLAND_19 mit USt, Erstattung mindert USt (Kz 81)`, async () => {
    const { P, l } = await lauf(name, { status: 'regel', satz: '19', kern: 'an' });
    assert.equal(einnahmen(P.quelle)[0].d.steuer.steuerfall, 'A_INLAND_19');
    const k = kernSicht(l, PROFIL('regel'));
    assert.ok(k.ustBerechnet.some((w) => w.kz === 81 && w.rolle === 'umsatz' && w.ust_cent === 1900));
    if (name !== 'sumup') assert.ok(k.ustBerechnet.some((w) => w.kz === 81 && w.rolle === 'minderung'), 'Erstattung mindert USt');
  });
}

// ── Kleinunternehmer wählt in der Integration 19 % (Fehleinstellung, die App lässt sie ohne Warnung zu) ──────────────────────────────
for (const name of Object.keys(PLATTFORMEN)) {
  if (name === 'digistore24') continue; // A4 (06.12.): Digistore24 bucht beim Kleinunternehmer ohne Aufschlag und ohne USt (eigener Test unten)
  test(`KU an ${name}: Integrationssatz 19 -> nie still A_KU und nie USt; Einnahme gesperrt (§ 14c-Hinweis), Erstattung offen (original_satz_unklar)`, async () => {
    const { P, l } = await lauf(name, { status: 'ku', satz: '19', kern: 'an' });
    const ein = einnahmen(P.quelle)[0];
    assert.equal(ein.d.steuer.steuerfall, 'SPERRE_STUFE4');
    assert.equal(ein.d.steuer.sperrgrund, 'ust_ausgewiesen_ku_14c');
    const k = kernSicht(l, PROFIL('ku'));
    assert.deepEqual(k.ustBerechnet, [], 'keine Umsatzsteuer gerechnet');
    assert.ok(k.ws.some((w) => (w.hinweise || []).includes('W_14C_STEUERAUSWEIS_KU')), 'Warnung § 14c');
    for (const a of ausgaben(P.quelle)) assert.equal(a.d.erstattung_status, 'ohne_bezug');
    // DATEV bleibt beim Kleinunternehmer-Konto ohne Steuerschlüssel (kein Satz aus der Fehleinstellung)
    const d = await datevExport();
    for (const z of d.zeilen) { assert.equal(z[3], '8192'); assert.equal(z[4], ''); }
  });
}

test('KU warnung: Integrationssatz 19 -> Altfelder 19 % und Netto, Steuerteil fehlt; DATEV trotzdem 8192 ohne Schlüssel', async () => {
  const { P } = await lauf('stripe', { status: 'ku', satz: '19', kern: 'warnung' });
  const ein = einnahmen(P.quelle)[0];
  assert.equal(ein.d.mwst_satz, '19');
  assert.equal(ein.d.betrag_netto, 100);
  assert.equal(ein.d.steuer, undefined);
  const d = await datevExport();
  assert.deepEqual(d.zeilen.map((z) => [z[0], z[3], z[4]]), [['119,00', '8192', ''], ['30,00', '8192', '']]);
});

test('A4 (KU-3) KU an digistore24: Integrationssatz 19, Gutschrift-USt unbekannt -> Verkäuferanteil ohne Aufschlag, A_KU mit Hinweis (nicht still), keine USt, DATEV 8192 ohne Schlüssel', async () => {
  const { P, l } = await lauf('digistore24', { status: 'ku', satz: '19', kern: 'an' });
  const ein = einnahmen(P.quelle)[0];
  assert.equal(ein.d.betrag, 100);
  assert.equal(ein.d.steuer.steuerfall, 'A_KU');
  assert.match(ein.d.buchungstext, /passt nicht zu deinem Status/);
  const k = kernSicht(l, PROFIL('ku'));
  assert.deepEqual(k.ustBerechnet, [], 'keine Umsatzsteuer gerechnet');
  const d = await datevExport();
  for (const z of d.zeilen) { assert.equal(z[3], '8192'); assert.equal(z[4], ''); }
});
test('A4 (KU-3) Digistore24: Kleinunternehmer mit Integrationssatz 19 und unbestätigter Gutschrift-USt bucht den Verkäuferanteil ohne Aufschlag (100)', async () => {
  const { P } = await lauf('digistore24', { status: 'ku', satz: '19', kern: 'warnung' });
  assert.equal(einnahmen(P.quelle)[0].d.betrag, 100, 'Kleinunternehmer erhält von Digistore24 keine USt auf der Gutschrift');
});

// ── Volle Erstattung in Teilen und Überschreitung ─────────────────────────────────────────────────────────────────────────────────────
test('KU an Stripe: Teilerstattungen 30 + 89 = volle Erstattung, die dritte (über dem Entgelt) wird markiert, nicht gebucht', async () => {
  aufbau({ status: 'ku', kern: 'an', features: FEATURES });
  const P = PLATTFORMEN.stripe;
  P.einrichten('keine');
  await P.zahlen('1');
  await P.erstatten('1', 30, '2026-05-12', 're_a');
  await P.erstatten('1', 89, '2026-05-20', 're_b');
  await P.erstatten('1', 5, '2026-05-22', 're_c');
  const st = Object.fromEntries(ausgaben(P.quelle).map((x) => [x.d.betrag, x.d.erstattung_status]));
  assert.deepEqual(st, { 30: 'zugeordnet', 89: 'zugeordnet', 5: 'ohne_bezug' });
  const k = kernSicht(alleDok(P.quelle), PROFIL('ku'));
  assert.equal(k.kz(111), 11900);
  assert.equal(k.kz(183), 12400, 'zugeordnete Teile = Verkauf (119,00); der markierte Rest zählt als tatsächlicher Abfluss (5,00), wie bei SumUp ohne Bezug');
});

// ── KU-Umsatzgrenzen über Webhook-Einnahmen (Kern grenzenFuerJahr) ───────────────────────────────────────────────────────────────────
test('KU-Grenze 100.000: Webhook-Einnahmen 60.000 (März) + 45.000 (Mai) -> überschritten am Tag der zweiten Zahlung; Erstattung danach ändert das nicht', async () => {
  aufbau({ status: 'ku', kern: 'an', features: FEATURES, profil: PROFIL('ku', { vorjahr_gesamtumsatz_cent: { 2025: 2000000 } }) });
  const P = PLATTFORMEN.paypal;
  P.einrichten('keine');
  await P.zahlen('g1', 60000, '2026-03-10');
  await P.zahlen('g2', 45000, '2026-05-10');
  await P.erstatten('g2', 10000, '2026-06-10');
  const l = alleDok(P.quelle);
  const profil = PROFIL('ku');
  const opt = { regeln: { plattform_erstattung: true } };
  const belege = l.map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, opt).beleg);
  const a = K.auswertungFuerJahr(belege, profil, 2026, opt);
  assert.equal(a.grenzen.gesamtumsatz_cent, 9500000, 'Gesamtumsatz nach Erstattung');
  assert.ok(a.grenzen.ku_laufend.ueberschreitung, 'Überschreitung erkannt');
  assert.equal(a.grenzen.ku_laufend.ueberschreitung.datum, '2026-05-10');
  assert.ok(a.grenzen.warnungen.includes('W_KU_GRENZE_UEBERSCHRITTEN'));
});

test('KU-Grenze Gründungsjahr 25.000: Webhook-Einnahmen 20.000 + 6.000 im Gründungsjahr -> überschritten', async () => {
  const profil = PROFIL('ku', { gruendung: { datum: '2026-02-01' } });
  aufbau({ status: 'ku', kern: 'an', features: FEATURES, profil });
  const P = PLATTFORMEN.mollie;
  P.einrichten('keine');
  await P.zahlen('h1', 20000, '2026-03-10');
  await P.zahlen('h2', 6000, '2026-04-10');
  const opt = { regeln: { plattform_erstattung: true } };
  const belege = alleDok(P.quelle).map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil, opt).beleg);
  const a = K.auswertungFuerJahr(belege, profil, 2026, opt);
  assert.equal(a.grenzen.ku_laufend.gruendungsjahr, true);
  assert.equal(a.grenzen.ku_laufend.ueberschreitung && a.grenzen.ku_laufend.ueberschreitung.datum, '2026-04-10');
});

// ── Wechsel KU -> Regel im Jahr (Grenze überschritten, Status ab 01.07. regel) ────────────────────────────────────────────────────────
const VERLAUF = [{ gueltig_ab: '2025-01-01', status: 'ku', grund: 'beginn' }, { gueltig_ab: '2026-07-01', status: 'regel', grund: 'wechsel' }];
async function wechselLauf(flagKu) {
  aufbau({ kern: 'an', profil: PROFIL(VERLAUF), profilSettingsKu: flagKu, features: ['erstattung_korrektur'] });
  const P = PLATTFORMEN.stripe;
  P.einrichten('keine'); await P.zahlen('1', 119, '2026-03-10');
  P.einrichten('19'); await P.zahlen('2', 119, '2026-08-10');
  return { P, d: await datevExport() };
}
test('Wechsel im Jahr: Kern rechnet je Tag (März A_KU ohne USt, August A_INLAND_19 mit USt)', async () => {
  const { P } = await wechselLauf(false);
  const fall = Object.fromEntries(einnahmen(P.quelle).map((x) => [x.d.bezahlt_am, x.d.steuer.steuerfall]));
  assert.deepEqual(fall, { '2026-03-10': 'A_KU', '2026-08-10': 'A_INLAND_19' });
  const k = kernSicht(alleDok(P.quelle), PROFIL(VERLAUF));
  assert.equal(k.kz(111), 11900);
  assert.equal(k.kz(112), 10000);
  assert.equal(k.kz(140), 1900);
});
test('A2 (KU-1) DATEV nach Wechsel (Altfeld heute "Nein"): der Kleinunternehmer-Verkauf vom März steht auf 8192 (§ 19) ohne Schlüssel, der August auf 8400; Protokoll nennt den Wechsel', async () => {
  const { d } = await wechselLauf(false);
  const m = d.zeilen.find((z) => z[5] === '100326');
  assert.equal(m[3], '8192'); assert.equal(m[4], '');
  assert.equal(d.zeilen.find((z) => z[5] === '100826')[3], '8400');
  assert.match(d.warnung || '', /Statuswechsel im Zeitraum am 01\.07\.2026/);
});
test('A2 (KU-1) DATEV nach Wechsel (Altfeld noch "Ja"): der Verkauf vom August (regelbesteuert, 19 %) steht auf 8400, der März auf 8192', async () => {
  const { d } = await wechselLauf(true);
  assert.equal(d.zeilen.find((z) => z[5] === '100826')[3], '8400');
  assert.equal(d.zeilen.find((z) => z[5] === '100326')[3], '8192');
});
// Jahresexport eines Vorjahres nach einem Wechsel zum 01.01.: 2025 Kleinunternehmer, ab 2026 Regel (Altfeld heute "Nein"), und umgekehrt (Altfeld heute "Ja")
const VERLAUF_JW = [{ gueltig_ab: '2024-01-01', status: 'ku', grund: 'beginn' }, { gueltig_ab: '2026-01-01', status: 'regel', grund: 'wechsel' }];
const VERLAUF_JW2 = [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }, { gueltig_ab: '2026-01-01', status: 'ku', grund: 'wechsel' }];
test('A2 Jahresexport 2025 nach Wechsel KU -> Regel zum 01.01.2026 (Altfeld heute "Nein"): 2025er Verkauf auf dem § 19-Konto (bis 2025: 8195) ohne Schlüssel; Export 2026 auf 8400', async () => {
  aufbau({ kern: 'an', profil: PROFIL(VERLAUF_JW), profilSettingsKu: false, features: ['erstattung_korrektur'] });
  const P = PLATTFORMEN.stripe;
  P.einrichten('keine'); await P.zahlen('1', 119, '2025-11-10');
  P.einrichten('19'); await P.zahlen('2', 119, '2026-02-10');
  const d25 = await datevExport(2025);
  assert.deepEqual(d25.zeilen.map((z) => [z[0], z[3], z[4]]), [['119,00', '8195', '']], 'Kontenrahmen bis 2025: § 19 auf 8195 (E-M9)');
  assert.doesNotMatch(d25.warnung || '', /Statuswechsel/, 'kein Wechsel im Jahr 2025');
  const d26 = await datevExport(2026);
  assert.deepEqual(d26.zeilen.map((z) => [z[0], z[3]]), [['119,00', '8400']]);
});
test('A2 Jahresexport 2025 nach Wechsel Regel -> KU zum 01.01.2026 (Altfeld heute "Ja"): 2025er Verkauf mit 19 % auf 8400, nicht steuerfrei 8192; 2026 auf 8192', async () => {
  aufbau({ kern: 'an', profil: PROFIL(VERLAUF_JW2), profilSettingsKu: true, features: ['erstattung_korrektur'] });
  const P = PLATTFORMEN.stripe;
  P.einrichten('19'); await P.zahlen('1', 119, '2025-11-10');
  P.einrichten('keine'); await P.zahlen('2', 119, '2026-02-10');
  const d25 = await datevExport(2025);
  assert.deepEqual(d25.zeilen.map((z) => [z[0], z[3]]), [['119,00', '8400']]);
  const d26 = await datevExport(2026);
  assert.deepEqual(d26.zeilen.map((z) => [z[0], z[3], z[4]]), [['119,00', '8192', '']]);
});
test('A2 ohne bestätigtes Steuerprofil gilt weiter das Profilfeld für den ganzen Stapel (Rückfall, wie bisher)', async () => {
  const p = PROFIL(VERLAUF); delete p.bestaetigt_am;
  aufbau({ kern: 'warnung', profil: p, profilSettingsKu: true, features: ['erstattung_korrektur'] });
  const P = PLATTFORMEN.stripe;
  P.einrichten('19'); await P.zahlen('2', 119, '2026-08-10');
  const d = await datevExport();
  assert.equal(d.zeilen.find((z) => z[5] === '100826')[3], '8192');
});
test('FUND KU-2 Erstattung eines KU-Verkaufs nach dem Wechsel: bleibt ohne Bezug (status_nicht_regel), fehlt in der EÜR, Zuordnen lehnt ab', { todo: 'FUND KU-2 (Rechts-/Ermessensfrage, nur gemeldet)' }, async () => {
  aufbau({ kern: 'an', profil: PROFIL(VERLAUF), features: ['erstattung_korrektur'] });
  const P = PLATTFORMEN.stripe;
  P.einrichten('keine'); await P.zahlen('1', 119, '2026-03-10');
  await P.erstatten('1', 20, '2026-09-20');
  const a = ausgaben(P.quelle)[0];
  assert.equal(a.d.erstattung_status, 'zugeordnet', `heute: ${a.d.erstattung_status} / ${a.d.erstattung_grund}`);
});

// ── Ausland und Fremdwährung beim Kleinunternehmer ───────────────────────────────────────────────────────────────────────────────────
test('KU an Fremdwährung (Stripe/PayPal USD): Beleg offen (ust_unklar), nicht als Euro-Einnahme A_KU, kein "Steuersatz offen"-Text', async () => {
  for (const name of ['stripe', 'paypal']) {
    aufbau({ status: 'ku', kern: 'an', features: ['erstattung_korrektur', 'fremdwaehrung_sperre'] });
    const P = PLATTFORMEN[name];
    P.einrichten('keine');
    await P.zahlen('u1', 119, '2026-03-10', name === 'stripe' ? 'usd' : 'USD');
    const e = einnahmen(P.quelle)[0];
    assert.equal(e.d.ust_unklar, true, name);
    assert.notEqual(e.d.steuer.steuerfall, 'A_KU', name);
    assert.doesNotMatch(e.d.buchungstext, /Steuersatz offen/, `${name}: Kleinunternehmer bekommt nur den Fremdwährungs-Hinweis`);
  }
});

test('KU an Shopify, Kunde im Ausland (US, FR): offen (auslandskunde), USt nicht berechnet', async () => {
  for (const land of ['US', 'FR']) {
    aufbau({ status: 'ku', kern: 'an', features: FEATURES });
    PLATTFORMEN.shopify.einrichten('keine');
    const { shopifySigniert, post } = await import('./integr-s1-helfer.mjs');
    const o = shopifySigniert('orders/paid', { id: 5001, name: '#5001', total_price: '119.00', total_tax: '0.00', currency: 'EUR', email: 'k@example.com', processed_at: '2026-03-10T10:00:00Z', shipping_address: { country_code: land }, billing_address: { country_code: land }, line_items: [{ title: 'Kurs', price: '119.00', quantity: 1, tax_lines: [] }], tax_lines: [] }, 'shopify_secret_kupruefung_123456');
    await post('shopify', o.body, o.headers);
    const e = einnahmen('shopify_webhook')[0];
    assert.equal(e.d.steuer.steuerfall, 'UNBEKANNT', land);
    assert.equal(e.d.steuer.unbekannt_grund, 'auslandskunde', land);
  }
});

test('KU an Shopify mit ausgewiesener Steuer im Shop (19 % in tax_lines): mit Schalter mischsatz_b Hinweis im Buchungstext, ohne Schalter kein Hinweis', async () => {
  for (const [feats, mitHinweis] of [[['erstattung_korrektur'], false], [['erstattung_korrektur', 'mischsatz_b', 'plattform'], true]]) {
    aufbau({ status: 'ku', kern: 'an', features: feats });
    PLATTFORMEN.shopify.einrichten('keine');
    await PLATTFORMEN.shopify.zahlen('7', 119, '2026-03-10', 19);
    const e = einnahmen('shopify_webhook')[0];
    assert.equal(e.d.steuer.steuerfall, 'A_KU');
    assert.equal(/obwohl du Kleinunternehmer bist/.test(e.d.buchungstext), mitHinweis, feats.join(','));
  }
});

test('A5 (KU-4) Integrations-Einstellung: Kleinunternehmer-Profil mit 19 % -> Kern an: Rückfrage (409, nichts gespeichert), mit Bestätigung gespeichert; Kern warnung: gespeichert mit satzWarnung', async () => {
  aufbau({ status: 'ku', kern: 'an' });
  PLATTFORMEN.stripe.einrichten('keine');
  const { settings } = await import('./integr-s1-helfer.mjs');
  let r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'SATZ_PASST_NICHT_ZUM_STATUS');
  assert.equal(docs.get(`users/${USER}/webhook_secrets/stripe`).mwst_setting.stringValue, 'keine');
  r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19', satzTrotzdem: true });
  assert.equal(r.status, 200);
  assert.equal(docs.get(`users/${USER}/webhook_secrets/stripe`).mwst_setting.stringValue, '19');
  aufbau({ status: 'ku', kern: 'warnung' });
  PLATTFORMEN.stripe.einrichten('keine');
  r = await settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' });
  assert.equal(r.status, 200);
  assert.equal(r.body.satzWarnung.code, 'KU_MIT_SATZ');
});
