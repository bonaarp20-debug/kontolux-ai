// Paket 4b (Oberfläche der Integrationskarte): Worker-Seite von POST /webhook-settings.
//   - action 'get' trägt für Shopify und Mollie den Block `mischsatz` NUR, wenn ein Schalter (mischsatz, mischsatz_b) an ist (fehlt = aus, Antwort sonst wie bisher).
//   - action 'mischsatz_b_freigabe' setzt und widerruft die einmalige Freigabe je Integration (nur Shopify, Schalter mischsatz_b, feste Fassung, Server-Zeit).
//   - volles Speichern mit neuen Zugangsdaten setzt die Freigabe bewusst zurück (S4, Variante b) und meldet es in der Antwort; Satzwechsel ohne Zugangsdaten bleibt unberührt.
// Läuft gegen den In-Memory-Firestore (integr-s1-helfer.mjs), kein Netz, keine echten Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settings, docs, USER, S, w, config, featureSetzen, zuruecksetzen as zr, geheimnisLesen, URL_SECRET } from './integr-s1-helfer.mjs';
import { einrichten, FREIGABE_VERSION, zuruecksetzen } from './mischsatz-b-helfer.mjs';
import { MISCHSATZ_B_FREIGABE_VERSION } from '../regel/mischsatz-b.js';

const pfad = (p) => `users/${USER}/webhook_secrets/${p}`;
const shopify = () => docs.get(pfad('shopify'));

test('Fassung im Test gleich Fassung im Worker (Wächter gegen stilles Auseinanderlaufen)', () => {
  assert.equal(FREIGABE_VERSION, MISCHSATZ_B_FREIGABE_VERSION);
});

// ── get ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('get Shopify ohne jeden Schalter: kein Block mischsatz (Antwort wie bisher)', async () => {
  einrichten({ schalterA: false, schalterB: false, freigabe: true });
  const r = await settings({ action: 'get', plattform: 'shopify' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal('mischsatz' in r.body, false);
  assert.equal(r.body.mwstSetting, '19');
});
test('get Shopify ohne config/features: kein Block (fehlender Name = aus)', async () => {
  zuruecksetzen(); config('shopify', { webhook_secret: S('geheim_geheim') }, '19');
  const r = await settings({ action: 'get', plattform: 'shopify' });
  assert.equal(r.status, 200);
  assert.equal('mischsatz' in r.body, false);
});
test('get Shopify mit A und B, gültige Freigabe, Kern an: satzModus plattform', async () => {
  einrichten({});
  const r = await settings({ action: 'get', plattform: 'shopify' });
  assert.deepEqual(r.body.mischsatz, { aSchalterAn: true, bSchalterAn: true, freigabe: 'gueltig', freigabeVersion: FREIGABE_VERSION, satzModus: 'plattform' });
});
test('get Shopify, B an, Freigabe fehlt: freigabe keine, satzModus integration', async () => {
  einrichten({ freigabe: false });
  const m = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
  assert.equal(m.freigabe, 'keine'); assert.equal(m.satzModus, 'integration'); assert.equal(m.bSchalterAn, true);
});
test('get Shopify, B an, Freigabe in alter Fassung: veraltet, satzModus integration', async () => {
  einrichten({ freigabeVersion: '2026-01-01-0' });
  const m = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
  assert.equal(m.freigabe, 'veraltet'); assert.equal(m.satzModus, 'integration');
});
test('get Shopify, B an, Freigabe gültig, aber Kern aus oder Feature plattform aus: satzModus integration (ehrlich: Variante B würde nicht greifen)', async () => {
  einrichten({ kern: 'aus' });
  assert.equal((await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz.satzModus, 'integration');
  einrichten({ plattform: false });
  assert.equal((await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz.satzModus, 'integration');
  einrichten({ profil: false });
  assert.equal((await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz.satzModus, 'integration');
});
test('get Shopify nur mit Schalter A: Block ohne Freigabefelder, bSchalterAn false', async () => {
  einrichten({ schalterB: false });
  const m = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
  assert.deepEqual(m, { aSchalterAn: true, bSchalterAn: false });
});
test('get Shopify nur mit Schalter B (A aus): kein Block (gebucht wird B nur bei A an, M1 der Gegenlesung); auch satzModus plattform nie', async () => {
  einrichten({ schalterA: false });
  const r = await settings({ action: 'get', plattform: 'shopify' });
  assert.equal('mischsatz' in r.body, false);
});
test('get Shopify mit Integrationssatz keine (Kleinunternehmer): kein Block, weder A noch B wirken dort (M1)', async () => {
  einrichten({ setting: 'keine' });
  assert.equal('mischsatz' in (await settings({ action: 'get', plattform: 'shopify' })).body, false);
});
test('get Shopify mit Integrationssatz 7 oder offen: Block wie bei 19', async () => {
  for (const setting of ['7', 'offen']) {
    einrichten({ setting });
    const m = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
    assert.equal(m.satzModus, 'plattform', setting);
  }
});

test('get Mollie: nur Schalter A zählt (kein B, keine Freigabefelder); Stripe und andere: nie ein Block', async () => {
  einrichten({});
  config('mollie', { api_key: S('live_mollie_key_123') }, '19');
  config('stripe', { stripe_signing_secret: S('whsec_integrationstest_123456') }, '19');
  const m = (await settings({ action: 'get', plattform: 'mollie' })).body;
  assert.deepEqual(m.mischsatz, { aSchalterAn: true, bSchalterAn: false });
  assert.equal('mischsatz' in (await settings({ action: 'get', plattform: 'stripe' })).body, false);
  einrichten({ schalterA: false });
  config('mollie', { api_key: S('live_mollie_key_123') }, '19');
  assert.equal('mischsatz' in (await settings({ action: 'get', plattform: 'mollie' })).body, false, 'Mollie ohne Schalter A: kein Block (B gilt nur für Shopify)');
});

// ── Freigabe setzen und widerrufen ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('Freigabe setzen: Zeit vom Server, feste Fassung, alle anderen Felder bleiben', async () => {
  einrichten({ freigabe: false });
  const d0 = { ...shopify() }; shopify().letzter_empfang = { timestampValue: '2026-11-20T10:00:00.000Z' };
  const vor = Date.now();
  const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.success, true); assert.equal(r.body.freigabe, 'gueltig');
  const d = shopify();
  assert.equal(w(d, 'mischsatz_b_hinweis_version'), FREIGABE_VERSION);
  const t = Date.parse(w(d, 'mischsatz_b_bestaetigt_am'));
  assert.ok(t >= vor - 1000 && t <= Date.now() + 1000, 'Server-Zeit');
  for (const k of ['webhook_secret_ct', 'webhook_secret_iv', 'url_secret_ct', 'url_secret_iv', 'mwst_setting', 'enabled']) assert.deepEqual(d[k], d0[k], k);
  assert.equal(d.letzter_empfang.timestampValue, '2026-11-20T10:00:00.000Z');
  const g = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
  assert.equal(g.freigabe, 'gueltig');
});
test('Freigabe: Zeit und Fassung aus dem Body werden nicht übernommen (Server-Zeit, feste Fassung)', async () => {
  einrichten({ freigabe: false });
  await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION, bestaetigt_am: '2020-01-01T00:00:00.000Z' });
  assert.notEqual(w(shopify(), 'mischsatz_b_bestaetigt_am'), '2020-01-01T00:00:00.000Z');
});
test('Freigabe mit anderer Fassung: 409 FASSUNG_VERALTET, nichts geschrieben', async () => {
  einrichten({ freigabe: false });
  const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: '2026-01-01-0' });
  assert.equal(r.status, 409); assert.equal(r.body.code, 'FASSUNG_VERALTET');
  assert.equal(shopify().mischsatz_b_bestaetigt_am, undefined);
  const r2 = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true });
  assert.equal(r2.status, 409, 'ohne Fassung');
});
test('Freigabe ohne Schalter mischsatz_b: 503 FEATURE_AUS (fehlender Name = aus), nichts geschrieben', async () => {
  einrichten({ freigabe: false, schalterB: false });
  const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION });
  assert.equal(r.status, 503);
  assert.equal(shopify().mischsatz_b_bestaetigt_am, undefined);
  zr(); config('shopify', { webhook_secret: S('geheim_geheim') }, '19'); // gar keine config/features
  assert.equal((await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION })).status, 503);
});
test('Freigabe nur für Shopify (andere Plattformen 400) und nur für eine eingerichtete, aktive Integration (404 NICHT_EINGERICHTET)', async () => {
  einrichten({ freigabe: false });
  config('mollie', { api_key: S('live_mollie_key_123') }, '19');
  assert.equal((await settings({ action: 'mischsatz_b_freigabe', plattform: 'mollie', aktiv: true, version: FREIGABE_VERSION })).status, 400);
  assert.equal(docs.get(pfad('mollie')).mischsatz_b_bestaetigt_am, undefined);
  docs.delete(pfad('shopify'));
  const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION });
  assert.equal(r.status, 404); assert.equal(r.body.code, 'NICHT_EINGERICHTET');
  assert.equal(docs.has(pfad('shopify')), false, 'kein Dokument neu angelegt');
  config('shopify', { webhook_secret: S('geheim_geheim') }, '19'); docs.get(pfad('shopify')).enabled = { booleanValue: false };
  assert.equal((await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: true, version: FREIGABE_VERSION })).status, 404, 'nur Webhook-URL, nicht aktiv');
});
test('Freigabe: aktiv muss ein Boolean sein', async () => {
  einrichten({ freigabe: false });
  for (const aktiv of ['true', 1, null, undefined]) assert.equal((await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv, version: FREIGABE_VERSION })).status, 400, String(aktiv));
});
test('Widerruf: löscht beide Felder, lässt alles andere; geht auch bei ausgeschaltetem Schalter (Notaus sperrt den Widerruf nie)', async () => {
  einrichten({ schalterA: false, schalterB: false, freigabe: true });
  const d0 = { ...shopify() };
  const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: false });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.freigabe, 'keine');
  assert.equal(shopify().mischsatz_b_bestaetigt_am, undefined); assert.equal(shopify().mischsatz_b_hinweis_version, undefined);
  for (const k of ['webhook_secret_ct', 'url_secret_ct', 'mwst_setting', 'enabled']) assert.deepEqual(shopify()[k], d0[k], k);
  const nochmal = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: false });
  assert.equal(nochmal.status, 200, 'idempotent');
});
test('Widerruf ohne Anmeldung: 401', async () => {
  const res = await (await import('./integr-s1-helfer.mjs')).worker.fetch(new Request('https://worker.test/webhook-settings', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://app.kontolux-ai.de' }, body: JSON.stringify({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: false }) }), (await import('./integr-s1-helfer.mjs')).env, (await import('./integr-s1-helfer.mjs')).ctx);
  assert.ok([401, 403].includes(res.status), String(res.status));
});

// ── volles Speichern (S4) und Rückfall Satzwechsel ─────────────────────────────────────────────────────────────────────────────────────────
test('S4: volles Speichern mit neuen Zugangsdaten setzt die Freigabe zurück und meldet es; Zugangsdaten und URL sind die neuen bzw. bleiben', async () => {
  einrichten({});
  const r = await settings({ action: 'save', plattform: 'shopify', webhookSecret: 'neuer_signaturschluessel_1', mwstSetting: '7' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.mischsatzBFreigabeZurueckgesetzt, true);
  assert.equal(shopify().mischsatz_b_bestaetigt_am, undefined); assert.equal(shopify().mischsatz_b_hinweis_version, undefined);
  assert.equal(w(shopify(), 'mwst_setting'), '7');
  assert.equal(geheimnisLesen(shopify(), 'url_secret'), URL_SECRET, 'URL bleibt');
  assert.equal(geheimnisLesen(shopify(), 'webhook_secret'), 'neuer_signaturschluessel_1', 'neue Zugangsdaten');
  const g = (await settings({ action: 'get', plattform: 'shopify' })).body.mischsatz;
  assert.equal(g.freigabe, 'keine'); assert.equal(g.satzModus, 'integration');
});
test('S4: auch eine veraltete Freigabe zählt als vorhanden und wird zurückgesetzt gemeldet; ohne vorherige Freigabe kein Signal', async () => {
  einrichten({ freigabeVersion: '2026-01-01-0' });
  assert.equal((await settings({ action: 'save', plattform: 'shopify', webhookSecret: 'neuer_signaturschluessel_1', mwstSetting: '19' })).body.mischsatzBFreigabeZurueckgesetzt, true);
  const r = await settings({ action: 'save', plattform: 'shopify', webhookSecret: 'neuer_signaturschluessel_2', mwstSetting: '19' });
  assert.equal('mischsatzBFreigabeZurueckgesetzt' in r.body, false, 'nichts mehr zurückzusetzen');
});
test('S4: andere Plattformen melden nie ein Signal (Mollie voll speichern)', async () => {
  einrichten({});
  config('mollie', { api_key: S('live_mollie_key_123') }, '19');
  const r = await settings({ action: 'save', plattform: 'mollie', apiKey: 'live_mollie_key_neu_456', mwstSetting: '19' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal('mischsatzBFreigabeZurueckgesetzt' in r.body, false);
});
test('Rückfall: Satzwechsel über den Maskenpfad (keine neuen Zugangsdaten) lässt die Freigabe unberührt und meldet nichts', async () => {
  einrichten({});
  const vorher = { a: w(shopify(), 'mischsatz_b_bestaetigt_am'), v: w(shopify(), 'mischsatz_b_hinweis_version') };
  const r = await settings({ action: 'save', plattform: 'shopify', mwstSetting: '7' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal('mischsatzBFreigabeZurueckgesetzt' in r.body, false);
  assert.equal(w(shopify(), 'mwst_setting'), '7');
  assert.equal(w(shopify(), 'mischsatz_b_bestaetigt_am'), vorher.a); assert.equal(w(shopify(), 'mischsatz_b_hinweis_version'), vorher.v);
});
test('Rückfall: URL erneuern und Trennen: Trennen löscht das Dokument samt Freigabe, URL erneuern lässt sie stehen', async () => {
  einrichten({});
  featureSetzen(['mischsatz', 'mischsatz_b', 'plattform', 'integrationen_verwalten'], 'an', 'an');
  const a = w(shopify(), 'mischsatz_b_bestaetigt_am');
  assert.equal((await settings({ action: 'url_erneuern', plattform: 'shopify' })).status, 200);
  assert.equal(w(shopify(), 'mischsatz_b_bestaetigt_am'), a);
  assert.equal((await settings({ action: 'trennen_jetzt', plattform: 'shopify' })).status, 200);
  assert.equal(docs.has(pfad('shopify')), false);
});

test('Widerruf ohne bestehende Freigabe (Schalter aus oder an): nichts geschrieben (auch updated_at bleibt), Antwort keine; mit Freigabe wird geschrieben und gelöscht', async () => {
  for (const [schalterB, name] of [[false, 'Schalter aus'], [true, 'Schalter an']]) {
    einrichten({ schalterA: schalterB, schalterB, freigabe: false });
    shopify().updated_at = { timestampValue: '2026-11-01T10:00:00.000Z' };
    const vorher = JSON.stringify(shopify());
    const r = await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: false });
    assert.equal(r.status, 200, name); assert.equal(r.body.freigabe, 'keine', name);
    assert.equal(JSON.stringify(shopify()), vorher, `${name}: Dokument unverändert`);
  }
  einrichten({ schalterA: false, schalterB: false, freigabe: true });
  shopify().updated_at = { timestampValue: '2026-11-01T10:00:00.000Z' };
  assert.equal((await settings({ action: 'mischsatz_b_freigabe', plattform: 'shopify', aktiv: false })).status, 200);
  assert.equal(shopify().mischsatz_b_bestaetigt_am, undefined);
  assert.notEqual(shopify().updated_at.timestampValue, '2026-11-01T10:00:00.000Z', 'mit Freigabe: updated_at wird gesetzt');
});
