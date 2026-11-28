// Integrationen Stufe 2a: Überwachung (Zustand in der get-Antwort, Zähler für abgelehnte Signaturen) und atomarer Belegzähler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { featureSetzen, zuruecksetzen, config, post, settings, belege, w, S, docs, api, stripeSigniert, shopifySigniert, USER } from './integr-s1-helfer.mjs';
import { ueberwachungZustand, konfigAusEnv, tageZurueck, sigfehlerFeld, STILL_TAGE_WEBHOOK, STILL_TAGE_ABRUF } from '../regel/integr-fundament.js';

const pfad = (p) => `users/${USER}/webhook_secrets/${p}`;
const tagBerlin = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const vorTagen = (n) => new Date(Date.now() - n * 86400000).toISOString();
const SS = 'whsec_integrationstest_123456';
const stripeEvt = (id, obj) => JSON.stringify({ id, type: 'payment_intent.succeeded', livemode: true, data: { object: obj } });
const stripeGut = (nr) => { const b = stripeEvt('evt_' + nr, { id: 'pi_' + nr, amount_received: 1000, currency: 'eur', created: 1790000000 }); return post('stripe', b, stripeSigniert(b, SS)); };
const stripeSchlecht = () => { const b = stripeEvt('evt_x' + Math.random(), { id: 'pi_x', amount_received: 1000, currency: 'eur', created: 1790000000 }); return post('stripe', b, stripeSigniert(b, 'whsec_falsches_geheimnis_999')); };
const jetzt = Date.parse('2026-11-28T10:00:00Z');
const heute = '2026-11-28';
const z = (plattform, werte, konfig) => ueberwachungZustand({ plattform, werte: { enabled: true, ...werte }, jetztMs: jetzt, heute, konfig });
const vor = (tage) => new Date(jetzt - tage * 86400000).toISOString();

// ── reine Zustandsberechnung ──────────────────────────────────────────────────────────────────────────────
test('Zustand: aktiv, still nach 7 Tagen (Webhook), noch nie empfangen: wartet, dann still ab Einrichtung', () => {
  assert.equal(z('stripe', { letzter_empfang: vor(1) }).zustand, 'aktiv');
  assert.equal(z('stripe', { letzter_empfang: vor(6) }).zustand, 'aktiv');
  const s7 = z('stripe', { letzter_empfang: vor(7.2) });
  assert.equal(s7.zustand, 'still'); assert.equal(s7.stillTage, 7); assert.equal(s7.schwelleTage, STILL_TAGE_WEBHOOK); assert.match(s7.hinweis, /Seit 7 Tagen/);
  assert.equal(z('ablefy', { created_at: vor(2) }).zustand, 'wartet');
  const nie = z('ablefy', { created_at: vor(9) });
  assert.equal(nie.zustand, 'still'); assert.match(nie.hinweis, /noch keine Nachricht/);
});

test('Zustand SumUp: Schwelle 1 Tag, zählt der letzte ERFOLGREICHE Abruf (sync_letzter_lauf), ein Abruffehler ist kein Lebenszeichen', () => {
  assert.equal(z('sumup', { sync_letzter_lauf: vor(0.2), letzter_empfang: vor(0.2), letzter_empfang_art: 'abruf' }).zustand, 'aktiv');
  const s = z('sumup', { sync_letzter_lauf: vor(1.5), letzter_empfang: vor(0.1), letzter_empfang_art: 'abruf_fehler' });
  assert.equal(s.zustand, 'still'); assert.equal(s.schwelleTage, STILL_TAGE_ABRUF); assert.equal(s.abrufFehler, true); assert.equal(s.quelle, 'abruf');
});

test('Zustand: Schwelle konfigurierbar (Umgebung und Dokumentfeld), ungültige Werte fallen auf den Standard', () => {
  assert.equal(z('stripe', { letzter_empfang: vor(3.2) }, { stillTageWebhook: 3 }).zustand, 'still');
  assert.equal(z('stripe', { letzter_empfang: vor(3.2), still_schwelle_tage: 14 }).zustand, 'aktiv');
  assert.equal(z('stripe', { letzter_empfang: vor(8), still_schwelle_tage: 14 }).zustand, 'aktiv', 'Dokumentfeld hat Vorrang');
  assert.deepEqual(konfigAusEnv({ INTEGRATION_STILL_TAGE_WEBHOOK: '3', INTEGRATION_STILL_TAGE_ABRUF: 'x', INTEGRATION_SIGFEHLER_SCHWELLE: '0' }), { stillTageWebhook: 3, stillTageAbruf: 1, sigfehlerSchwelle: 5 });
  assert.equal(z('stripe', { letzter_empfang: vor(8), still_schwelle_tage: 500 }).zustand, 'still', 'außerhalb 1 bis 90: Standard');
});

test('Zustand: Signaturfehler gehäuft ab Schwelle, nur ohne gültige Nachricht seit der letzten Ablehnung; ausgeschaltet: aus', () => {
  const basis = { letzter_empfang: vor(2), [sigfehlerFeld(heute)]: 5, sigfehler_letzter: vor(0.1) };
  const g = z('stripe', basis);
  assert.equal(g.zustand, 'signaturfehler'); assert.equal(g.signaturfehler.gehaeuft, true); assert.equal(g.signaturfehler.heute, 5); assert.match(g.hinweis, /Signatur/);
  assert.equal(z('stripe', { ...basis, [sigfehlerFeld(heute)]: 4 }).zustand, 'aktiv', 'unter der Schwelle');
  assert.equal(z('stripe', { ...basis, letzter_empfang: vor(0.05) }).zustand, 'aktiv', 'danach kam wieder eine gültige Nachricht');
  assert.equal(z('stripe', { ...basis, [sigfehlerFeld(heute)]: 0, [sigfehlerFeld(tageZurueck(heute, 1))]: 6 }).zustand, 'signaturfehler', 'gestern zählt mit');
  assert.equal(z('stripe', { ...basis, [sigfehlerFeld(heute)]: 0, [sigfehlerFeld(tageZurueck(heute, 3))]: 9 }).signaturfehler.summe7Tage, 9);
  assert.equal(ueberwachungZustand({ plattform: 'stripe', werte: { enabled: false, letzter_empfang: vor(30) }, jetztMs: jetzt, heute }).zustand, 'aus');
  assert.equal(tageZurueck('2026-03-29', 1), '2026-03-28', 'Sommerzeitumstellung verschluckt keinen Tag');
  assert.equal(tageZurueck('2027-01-01', 1), '2026-12-31');
});

// ── Zähler für abgelehnte Signaturen, durch den Router ──────────────────────────────────────────────────────
test('Abgelehnte Signaturen werden je Integration und Tag gezählt (nur Zahl und Zeitpunkt, kein Inhalt); falsche URL zählt nicht; gültige Nachricht beendet die Warnung', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  for (let i = 0; i < 5; i++) { const r = await stripeSchlecht(); assert.equal(r.status, 400); assert.equal(r.interneHeader, false, 'interner Header verlässt den Worker nicht'); }
  const falscheUrl = await post('stripe', '{}', {}, 'falschesgeheimnis123'); assert.equal(falscheUrl.status, 404);
  const d = docs.get(pfad('stripe'));
  assert.equal(d[sigfehlerFeld(tagBerlin())].integerValue, '5', 'genau 5 (die falsche URL zählt nicht)');
  assert.ok(d.sigfehler_letzter.timestampValue);
  const gespeichert = JSON.stringify(d);
  assert.ok(!gespeichert.includes('pi_x') && !gespeichert.includes('whsec_falsches'), 'kein Inhalt der Anfrage gespeichert');
  let r = await settings({ action: 'get', plattform: 'stripe' });
  assert.equal(r.status, 200);
  assert.equal(r.body.ueberwachung.zustand, 'signaturfehler');
  assert.equal(r.body.ueberwachung.signaturfehler.heute, 5);
  assert.equal(r.body.ueberwachung.signaturfehler.gehaeuft, true);
  const gut = await stripeGut('ok1'); assert.equal(gut.status, 200);
  r = await settings({ action: 'get', plattform: 'stripe' });
  assert.equal(r.body.ueberwachung.zustand, 'aktiv', 'nach einer gültigen Nachricht keine Warnung mehr');
  assert.equal(r.body.ueberwachung.signaturfehler.heute, 5, 'Zähler bleibt als Tageszahl sichtbar');
});

test('Zähler gleichzeitig: 12 abgelehnte Signaturen auf einmal ergeben 12', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  await Promise.all(Array.from({ length: 12 }, () => stripeSchlecht()));
  assert.equal(docs.get(pfad('stripe'))[sigfehlerFeld(tagBerlin())].integerValue, '12');
});

test('Signaturfehler werden auch bei Digistore24, CopeCart, Shopify und PayPal gezählt', async () => {
  zuruecksetzen();
  config('digistore24', { passphrase: S('digistore_passphrase_test') }, '19');
  let r = await post('digistore24', new URLSearchParams({ event: 'on_payment', transaction_id: 't1', sha_sign: 'FALSCH' }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 400);
  config('copecart', { webhook_secret: S('copecart_geheimnis_test') }, '19');
  r = await post('copecart', JSON.stringify({ event_type: 'payment.made' }), { 'Content-Type': 'application/json', 'X-Copecart-Signature': 'ZmFsc2No' });
  assert.equal(r.status, 400);
  config('shopify', { webhook_secret: S('shopify_geheimnis_test') }, '19');
  const sh = shopifySigniert('orders/paid', { id: 1 }, 'ganz_anderes_geheimnis');
  r = await post('shopify', sh.body, sh.headers);
  assert.equal(r.status, 401);
  config('paypal', { client_id: S('AbCdLiveClientId123'), client_secret: S('live_secret_123456'), webhook_id: S('WH-123456') }, '19');
  api.paypalAntwort = 'FAILURE';
  r = await post('paypal', JSON.stringify({ id: 'WH-1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'C1', amount: { value: '10.00', currency_code: 'EUR' }, status: 'COMPLETED' } }), { 'Content-Type': 'application/json', 'PAYPAL-AUTH-ALGO': 'SHA256withRSA', 'PAYPAL-CERT-URL': 'https://api.paypal.com/cert', 'PAYPAL-TRANSMISSION-ID': 'tid', 'PAYPAL-TRANSMISSION-SIG': 'sig', 'PAYPAL-TRANSMISSION-TIME': new Date().toISOString() });
  assert.equal(r.status, 400);
  for (const p of ['digistore24', 'copecart', 'shopify', 'paypal']) assert.equal(docs.get(pfad(p))[sigfehlerFeld(tagBerlin())]?.integerValue, '1', p);
});

test('Fehler beim Zählen der Ablehnung ändert die Antwort nicht (weiter 400), und nach dem Trennen entsteht kein Rest-Dokument', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  api.fsCommitFehler = () => new Response('{}', { status: 500 });
  const r = await stripeSchlecht(); assert.equal(r.status, 400);
  api.fsCommitFehler = null;
  assert.equal(docs.get(pfad('stripe'))[sigfehlerFeld(tagBerlin())], undefined);
});

// ── Einstellungen get: rückwärtskompatibel, zusätzliche Felder ──────────────────────────────────────────────
test('get: bisherige Felder unverändert, zusätzlich ueberwachung und belegzaehler; ohne Daten nicht eingerichtet', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const d = docs.get(pfad('stripe'));
  d.letzter_empfang = { timestampValue: vorTagen(9) }; d.letzter_empfang_art = S('buchung'); d.letzter_empfang_info = S('ok');
  const r = await settings({ action: 'get', plattform: 'stripe' });
  assert.equal(r.status, 200);
  for (const k of ['enabled', 'hasSecret', 'secretPreview', 'secretPreviews', 'webhookUrl', 'mwstSetting', 'letzterEmpfang']) assert.ok(k in r.body, k);
  assert.equal(r.body.letzterEmpfang.art, 'buchung');
  assert.equal(r.body.ueberwachung.zustand, 'still');
  assert.equal(r.body.ueberwachung.stillTage, 9);
  assert.equal(r.body.belegzaehler.anzahl, 0);
  assert.equal(r.body.belegzaehler.monat, tagBerlin().slice(0, 7));
  assert.ok(!JSON.stringify(r.body.ueberwachung).includes('sigfehler_2'), 'keine rohen Feldnamen in der Antwort');
  const leer = await settings({ action: 'get', plattform: 'shopify' });
  assert.equal(leer.status, 200);
  assert.equal(leer.body.ueberwachung.zustand, 'aus');
});

test('get: ein Fehler beim Lesen des Belegzählers verhindert die Antwort nicht', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  api.fsFehler = (url) => (url.includes('/webhook_processed/zaehler_belege_') ? new Response('{}', { status: 500 }) : null);
  const r = await settings({ action: 'get', plattform: 'stripe' });
  assert.equal(r.status, 200);
  assert.equal(r.body.belegzaehler, null);
});

// ── Belegzähler ─────────────────────────────────────────────────────────────────────────────────────────────
test('Belegzähler: 20 gleichzeitige Plattformbelege ergeben genau 20; kein KV-Schlüssel mehr; Anzeige in der get-Antwort', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => stripeGut('last' + i)));
  assert.ok(rs.every((r) => r.status === 200), rs.map((r) => r.status).join());
  assert.equal(belege('stripe_webhook').length, 20);
  const monat = tagBerlin().slice(0, 7);
  assert.equal(docs.get(`users/${USER}/webhook_processed/zaehler_belege_${monat}`).anzahl.integerValue, '20');
  const kvDa = [...(await import('./integr-s1-helfer.mjs')).kvMap.keys()].some((k) => k.startsWith('webhook_belege:'));
  assert.equal(kvDa, false, 'der KV-Zähler entfällt');
  const r = await settings({ action: 'get', plattform: 'stripe' });
  assert.deepEqual(r.body.belegzaehler, { monat, anzahl: 20 });
});

test('Belegzähler sperrt nie: schlägt das Zählen fehl, wird der Beleg trotzdem gebucht und die Antwort bleibt 200', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  api.fsCommitFehler = (wr) => (wr.some((x) => x.update.name.includes('zaehler_belege_')) ? new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }) : null);
  const r = await stripeGut('zf1');
  assert.equal(r.status, 200, r.text);
  assert.equal(belege('stripe_webhook').length, 1);
  assert.ok([...docs.keys()].every((k) => !k.includes('zaehler_belege_')));
});

test('Belegzähler: auch ohne Limit viele Belege im Monat werden weiter gebucht (kein Sperren), Zähler zählt weiter', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const monat = tagBerlin().slice(0, 7);
  docs.set(`users/${USER}/webhook_processed/zaehler_belege_${monat}`, { anzahl: { integerValue: '99999' }, monat: S(monat) });
  const r = await stripeGut('viel1');
  assert.equal(r.status, 200);
  assert.equal(docs.get(`users/${USER}/webhook_processed/zaehler_belege_${monat}`).anzahl.integerValue, '100000');
});

// ── Dritte Korrekturrunde: U-M3 (Bezug der Überwachung ist der letzte Konfigurationszeitpunkt) ─────────────
test('U-M3: Zustand rechnet "noch nie" ab konfiguriert_am (Fallback created_at): kein Alarm direkt nach dem Einrichten, still erst nach der Schwelle ab diesem Zeitpunkt', () => {
  const alt = z('stripe', { created_at: vor(211), konfiguriert_am: vor(0.1) });
  assert.equal(alt.zustand, 'wartet'); assert.equal(alt.still, false);
  const spaeter = z('stripe', { created_at: vor(211), konfiguriert_am: vor(8) });
  assert.equal(spaeter.zustand, 'still'); assert.equal(spaeter.stillTage, 8);
  assert.equal(z('stripe', { created_at: vor(211) }).zustand, 'still', 'Bestandsintegration ohne das Feld: Rückfall auf created_at');
  const sumup = z('sumup', { created_at: vor(211), konfiguriert_am: vor(0.1) });
  assert.equal(sumup.zustand, 'wartet');
  // eine ältere Aktivität zählt nicht vor der Konfiguration: nach url_erneuern gilt die Zeit ab konfiguriert_am
  assert.equal(z('stripe', { letzter_empfang: vor(30), konfiguriert_am: vor(0.1) }).zustand, 'aktiv', 'Bezug ist der spätere Zeitpunkt');
});

test('U-M3: Nach save mit Zugangsdaten und nach url_erneuern meldet get kein "still" (Stripe, SumUp); Bestandsintegration ohne konfiguriert_am bleibt bei created_at', async () => {
  zuruecksetzen(); featureSetzen(['integrationen_verwalten']);
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  docs.get(pfad('stripe')).created_at = { timestampValue: vorTagen(211) };
  assert.equal((await settings({ action: 'get', plattform: 'stripe' })).body.ueberwachung.zustand, 'still', 'Bestand ohne Feld');
  assert.equal((await settings({ action: 'save', plattform: 'stripe', signingSecret: 'whsec_neues_geheimnis_123', mwstSetting: '19' })).status, 200);
  let u = (await settings({ action: 'get', plattform: 'stripe' })).body.ueberwachung;
  assert.equal(u.zustand, 'wartet'); assert.equal(u.hinweis, null);
  docs.get(pfad('stripe')).created_at = { timestampValue: vorTagen(211) };
  docs.get(pfad('stripe')).konfiguriert_am = { timestampValue: vorTagen(30) };
  docs.get(pfad('stripe')).letzter_empfang = { timestampValue: vorTagen(30) };
  assert.equal((await settings({ action: 'url_erneuern', plattform: 'stripe' })).status, 200);
  u = (await settings({ action: 'get', plattform: 'stripe' })).body.ueberwachung;
  assert.equal(u.zustand, 'wartet', 'nach url_erneuern kein Alarm');
  config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123') }, '19');
  docs.get(pfad('sumup')).created_at = { timestampValue: vorTagen(211) };
  assert.equal((await settings({ action: 'url_erneuern', plattform: 'sumup' })).status, 200);
  u = (await settings({ action: 'get', plattform: 'sumup' })).body.ueberwachung;
  assert.equal(u.zustand, 'wartet');
});

// ── Dritte Korrekturrunde: U-N5 (Tagesfelder aufräumen), U-N6 (Bremse) ─────────────────────────────────────
test('U-N5: Beim Zählen werden Tagesfelder älter als 7 Tage gelöscht, die letzten 7 Tage bleiben', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const d = docs.get(pfad('stripe'));
  d[sigfehlerFeld(tageZurueck(tagBerlin(), 2))] = { integerValue: '3' };
  d[sigfehlerFeld(tageZurueck(tagBerlin(), 10))] = { integerValue: '4' };
  d[sigfehlerFeld(tageZurueck(tagBerlin(), 12))] = { integerValue: '2' };
  await stripeSchlecht();
  const nach = docs.get(pfad('stripe'));
  assert.equal(nach[sigfehlerFeld(tagBerlin())].integerValue, '1');
  assert.equal(nach[sigfehlerFeld(tageZurueck(tagBerlin(), 2))].integerValue, '3');
  assert.equal(nach[sigfehlerFeld(tageZurueck(tagBerlin(), 10))], undefined);
  assert.equal(nach[sigfehlerFeld(tageZurueck(tagBerlin(), 12))], undefined);
});

test('U-N6: Je Integration werden höchstens 30 abgelehnte Signaturen je Minute gezählt (Schutz vor Schreibflut mit bekannter URL); die Antwort bleibt 400', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_integrationstest_123456') }, '19');
  api.commits.length = 0;
  let status400 = 0;
  for (let i = 0; i < 80; i++) { const r = await stripeSchlecht(); if (r.status === 400) status400++; }
  assert.equal(status400, 80);
  const gezaehlt = Number(docs.get(pfad('stripe'))[sigfehlerFeld(tagBerlin())].integerValue);
  assert.ok(gezaehlt <= 30 && gezaehlt >= 5, `gezählt: ${gezaehlt}`);
});
