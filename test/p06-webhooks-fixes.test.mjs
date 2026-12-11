// Gesamtcheck P06 (Webhooks und Abrufe): M1 Mollie-Erstattungsabruf, M2 Stripe-Erstattung über refund.updated, M3 SumUp-Cron, M4 KU-Sperre CopeCart/Ablefy. In-Memory-Firestore und nachgebaute Plattformen wie in integr-s1-*.test.mjs.
// Kein Netz, keine echten Daten, keine Secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { kodiereFelder } from '../regel/firestore.js';
import { zuruecksetzen, config, post, belege, w, S, api, stripeSigniert, docs, kvMap, worker, env, ctx, USER } from './integr-s1-helfer.mjs';

const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const mollie = (id) => post('mollie', new URLSearchParams({ id }).toString(), FORM);

test('M1 Mollie: scheitert der Abruf der Erstattungen, antwortet der Webhook 503 (Mollie wiederholt); der nächste Aufruf bucht die Erstattung genau einmal', async () => {
  zuruecksetzen();
  config('mollie', { api_key: S('live_mollie_integrationstest') }, '19');
  api.mollie.set('tr_p06', { id: 'tr_p06', status: 'paid', amount: { value: '119.00', currency: 'EUR' }, description: 'Workshop', paidAt: '2026-03-10T10:00:00+01:00', metadata: {}, _links: {}, amountRefunded: { value: '20.00', currency: 'EUR' } });
  api.mollieEmbedded.set('tr_p06', { refunds: [{ id: 're_p06', status: 'refunded', amount: { value: '20.00', currency: 'EUR' }, createdAt: '2026-05-12T10:00:00+02:00' }] });
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.mollie.com/v2/payments/tr_p06/refunds')) return new Response('{"title":"Service Unavailable"}', { status: 503 });
    return echt(input, init);
  };
  let r;
  try { r = await mollie('tr_p06'); } finally { globalThis.fetch = echt; }
  assert.equal(r.status, 503, 'kein 200, damit Mollie erneut zustellt');
  const nachErstem = belege('mollie_webhook');
  assert.equal(nachErstem.filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 1, 'die Zahlung selbst ist gebucht');
  assert.equal(nachErstem.filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 0);
  r = await mollie('tr_p06');
  assert.equal(r.status, 200, r.text);
  r = await mollie('tr_p06');
  assert.equal(r.status, 200);
  const alle = belege('mollie_webhook');
  assert.equal(alle.filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 1, 'Zahlung nicht doppelt');
  assert.equal(alle.filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 1, 'Erstattung genau einmal');
});

// ── M2 Stripe ──────────────────────────────────────────────────────────────────────────────────────────────
const SS = 'whsec_p06_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
let evtNr = 0;
const stripe = (typ, obj, vorher) => { const body = JSON.stringify({ id: `evt_p06_${++evtNr}`, type: typ, livemode: true, created: unix(2026, 12, 6), data: { object: obj, ...(vorher ? { previous_attributes: vorher } : {}) } }); return post('stripe', body, stripeSigniert(body, SS)); };
const erstattung = (status, extra = {}) => ({ id: 're_p06a', object: 'refund', amount: 5950, currency: 'eur', status, payment_intent: 'pi_p06', charge: 'ch_p06', created: unix(2026, 12, 5), ...extra });
const abfluesse = () => belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend');
const einnahmen = () => belege('stripe_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend');
const stripeKonto = () => { zuruecksetzen(); evtNr = 0; config('stripe', { stripe_signing_secret: S(SS) }, '19'); };

test('M2 Stripe: Erstattung als requires_action angelegt, später refund.updated nach succeeded: genau einmal gebucht, Wiederholung und andere Updates buchen nicht; späteres Scheitern wird gegengebucht', async () => {
  stripeKonto();
  let r = await stripe('refund.created', erstattung('requires_action'));
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 0, 'requires_action bucht noch nicht');
  r = await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' });
  assert.equal(r.status, 200, r.text);
  assert.equal(abfluesse().length, 1, 'Übergang nach succeeded über refund.updated wird gebucht');
  assert.equal(w(abfluesse()[0], 'betrag'), 59.5);
  assert.equal(w(abfluesse()[0], 'stripe_erstattung_ref'), 're_p06a');
  r = await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' }); // gleicher Übergang mit neuer Ereignis-ID
  assert.equal(r.status, 200);
  r = await stripe('refund.updated', erstattung('succeeded', { metadata: { x: '1' } }), { metadata: {} });
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 1, 'nie doppelt');
  r = await stripe('refund.failed', erstattung('failed', { failure_reason: 'expired_or_canceled_card' }));
  assert.equal(r.status, 200);
  assert.equal(einnahmen().length, 1, 'Gegenbuchung, weil die nachgebuchte Erstattung gemerkt ist');
});

test('M2 Stripe: refund.created pending und refund.updated pending -> succeeded buchen einmal, auch gleichzeitig und in umgekehrter Reihenfolge', async () => {
  stripeKonto();
  await stripe('refund.created', erstattung('pending'));
  await stripe('refund.updated', erstattung('succeeded'), { status: 'pending' });
  assert.equal(abfluesse().length, 1, 'nacheinander');
  stripeKonto();
  await Promise.all([stripe('refund.updated', erstattung('succeeded'), { status: 'pending' }), stripe('refund.created', erstattung('pending'))]);
  assert.equal(abfluesse().length, 1, 'gleichzeitig');
  stripeKonto();
  await Promise.all([stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' }), stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' })]);
  assert.equal(abfluesse().length, 1, 'zwei gleichzeitige Übergänge: ein Schlüssel je Refund-ID');
});

test('M2 Stripe: refund.updated ohne previous_attributes.status bucht nichts (wie bisher)', async () => {
  stripeKonto();
  const r = await stripe('refund.updated', erstattung('succeeded'));
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 0);
});

// ── M3 SumUp-Cron ──────────────────────────────────────────────────────────────────────────────────────────
const sumupCron = () => worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
const sumupTx = (n, ts) => ({ transaction_id: 'tx-' + n, transaction_code: 'C' + n, type: 'PAYMENT', status: 'SUCCESSFUL', amount: 5, timestamp: ts, payment_type: 'POS' });
const belegeVon = (uid) => [...docs.keys()].filter((p) => p.startsWith(`users/${uid}/dokumente/`)).length;
const sumupKonto = (uid, seit = '2026-01-01T00:00:00.000Z') => { config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S(seit) }, '19', uid); kvMap.set('sumup_sync_u:' + uid, '1'); };

test('M3 SumUp-Cron: höchstens 30 Konten je Lauf, reihum mit Cursor im KV; der nächste Lauf beginnt beim nächsten Konto', async () => {
  zuruecksetzen();
  const uids = Array.from({ length: 35 }, (_, i) => `konto${String(i).padStart(2, '0')}`);
  for (const u of uids) sumupKonto(u);
  api.sumupTransaktionen.push(sumupTx(1, '2026-02-01T10:00:00.000Z'));
  await sumupCron();
  assert.equal(uids.filter((u) => belegeVon(u) > 0).length, 30, 'erster Lauf: 30 Konten');
  assert.equal(kvMap.get('sumup_cron_cursor'), 'konto29');
  await sumupCron();
  assert.equal(uids.filter((u) => belegeVon(u) > 0).length, 35, 'zweiter Lauf: die übrigen 5 kommen dran');
  assert.equal(uids.reduce((s, u) => s + belegeVon(u), 0), 35, 'niemand doppelt');
});

test('M3 SumUp-Cron: höchstens 100 neue Buchungen je Konto und Lauf; der nächste Lauf setzt am Cursor fort, nichts doppelt', async () => {
  zuruecksetzen();
  sumupKonto(USER);
  for (let n = 1; n <= 250; n++) api.sumupTransaktionen.push(sumupTx(n, new Date(Date.UTC(2026, 1, 1, 10, 0, n)).toISOString()));
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/transactions/history') && url.includes('offset=200')) throw new Error('Unteranfragen-Grenze (nachgestellt)');
    return echt(input, init);
  };
  try { await sumupCron(); } finally { globalThis.fetch = echt; }
  assert.equal(belegeVon(USER), 100, 'Grenze je Konto: 100 neue Buchungen');
  const cursor1 = w(docs.get(`users/${USER}/webhook_secrets/sumup`), 'sync_cursor');
  assert.equal(cursor1, new Date(Date.UTC(2026, 1, 1, 10, 0, 100)).toISOString());
  await sumupCron();
  assert.equal(belegeVon(USER), 200);
  await sumupCron();
  assert.equal(belegeVon(USER), 250, 'alles gebucht, nichts doppelt');
});

test('M3 SumUp-Cron: Seitenweise Zwischenstand – scheitert Seite 2, bleibt der Cursor nach Seite 1 stehen (nicht am Anfang)', async () => {
  zuruecksetzen();
  sumupKonto(USER);
  for (let n = 1; n <= 150; n++) api.sumupTransaktionen.push(sumupTx(n, new Date(Date.UTC(2026, 1, 1, 10, 0, n)).toISOString()));
  // Grenze je Konto ausreichend: Abbruch beim Abruf der zweiten Seite
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/transactions/history') && url.includes('offset=100')) throw new Error('Netzfehler (nachgestellt)');
    return echt(input, init);
  };
  try { await sumupCron(); } finally { globalThis.fetch = echt; }
  assert.equal(belegeVon(USER), 100);
  assert.equal(w(docs.get(`users/${USER}/webhook_secrets/sumup`), 'sync_cursor'), new Date(Date.UTC(2026, 1, 1, 10, 0, 100)).toISOString(), 'Zwischenstand nach Seite 1 gespeichert');
});

test('M3 SumUp-Cron: nach 300 neuen Buchungen im Lauf beginnt kein weiteres Konto; es kommt im nächsten Lauf zuerst dran', async () => {
  zuruecksetzen();
  const uids = ['kontoA1', 'kontoB2', 'kontoC3', 'kontoD4'];
  for (const u of uids) sumupKonto(u);
  for (let n = 1; n <= 100; n++) api.sumupTransaktionen.push(sumupTx(n, new Date(Date.UTC(2026, 1, 1, 10, 0, n)).toISOString()));
  await sumupCron();
  assert.deepEqual(uids.map(belegeVon), [100, 100, 100, 0]);
  assert.equal(kvMap.get('sumup_cron_cursor'), 'kontoC3');
  await sumupCron();
  assert.equal(belegeVon('kontoD4'), 100);
});

// ── M4 Kleinunternehmer mit Integrationssatz 19/7: CopeCart und Ablefy-Reseller ohne USt-Aufschlag (wie Digistore24, A4 Fund KU-3) ──────────
const COPE = 'copecart_shared_secret_p06';
const sendeCope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', COPE).update(body).digest('base64') }); };
const copeZahlung = (extra = {}) => ({ event_type: 'payment.made', order_id: 'o1', transaction_id: 'c1', transaction_type: 'sale', transaction_amount: 119.0, transaction_earned_amount: 85.0, transaction_date: '2026-09-22T20:40:07+02:00', payment_status: 'paid', product_name: 'Kurs', ...extra });
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const PROFIL = (verlauf) => ({ version: 1, bestaetigt_am: '2026-01-02T10:00:00.000Z', status_verlauf: verlauf });
const KU = () => setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'ku', grund: 'beginn' }]));
const ablefy = (extra = {}) => post('ablefy', JSON.stringify({ event: 'payment.successful', order_id: 'A-1', id: 'p1', created_at: '25.09.2026 14:54', revenue: '119.00', vat_amount: '19.00', amount: '85.00', currency: 'EUR', product: { name: 'Kurs' }, ...extra }), { 'Content-Type': 'application/json' });

for (const satz of ['19', '7']) {
  test(`M4 CopeCart: Kleinunternehmer mit Satz ${satz}: Anteil ohne Aufschlag (85,00), ohne USt mit Hinweis; Erstattung ebenso`, async () => {
    zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, satz); KU();
    await sendeCope(copeZahlung());
    await sendeCope(copeZahlung({ event_type: 'payment.refunded', transaction_id: 'c1r', transaction_date: '2026-10-02T10:00:00+02:00', order_date: '2026-09-22' }));
    const l = belege('copecart_webhook');
    assert.equal(l.length, 2);
    assert.deepEqual(l.map((b) => w(b, 'betrag')), [85, 85]);
    const z = l.find((b) => w(b, 'typ') === 'rechnung_ausgehend');
    assert.equal(w(z, 'mwst_satz'), 'keine');
    assert.equal(w(z, 'kategorie'), 'Einnahmen steuerfrei');
    assert.match(w(z, 'buchungstext'), /passt nicht zu deinem Status Kleinunternehmer/);
  });
}

test('M4 CopeCart: Regelbesteuert mit Satz 19 unverändert (85 × 1,19 = 101,15); Kleinunternehmer mit „keine“ unverändert', async () => {
  zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, '19');
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }]));
  await sendeCope(copeZahlung());
  assert.deepEqual([w(belege('copecart_webhook')[0], 'betrag'), w(belege('copecart_webhook')[0], 'mwst_satz')], [101.15, '19']);
  zuruecksetzen(); config('copecart', { webhook_secret: S(COPE) }, 'keine'); KU();
  await sendeCope(copeZahlung());
  assert.equal(w(belege('copecart_webhook')[0], 'betrag'), 85);
  assert.doesNotMatch(w(belege('copecart_webhook')[0], 'buchungstext'), /passt nicht/);
});

test('M4 Ablefy (Reseller): Kleinunternehmer mit Satz 19: Anteil ohne Aufschlag, ohne USt mit Hinweis; eigener Name unverändert', async () => {
  zuruecksetzen(); config('ablefy', {}, '19'); KU();
  await ablefy();
  let b = belege('ablefy_webhook')[0];
  assert.deepEqual([w(b, 'betrag'), w(b, 'mwst_satz')], [85, 'keine']);
  assert.match(w(b, 'buchungstext'), /passt nicht zu deinem Status Kleinunternehmer/);
  zuruecksetzen(); config('ablefy', {}, '19');
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL([{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }]));
  await ablefy();
  assert.equal(w(belege('ablefy_webhook')[0], 'betrag'), 101.15, 'Regelbesteuert: Aufschlag wie bisher');
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19'); KU();
  await ablefy();
  b = belege('ablefy_webhook')[0];
  assert.equal(w(b, 'betrag'), 119, 'eigener Name: Kaufpreis wie bisher (kein Anteil, kein Aufschlag)');
  assert.doesNotMatch(w(b, 'buchungstext'), /passt nicht/);
});

// ── N1 Stripe: nicht numerischer Zeitstempel in der Signatur gilt nicht mehr als im Fenster ──────────────────
test('N1 Stripe: Signatur mit t=abc (HMAC sonst gültig) wird abgelehnt; numerisches t wie bisher', async () => {
  stripeKonto();
  const body = JSON.stringify({ id: 'evt_p06_n1', type: 'refund.created', livemode: true, data: { object: erstattung('succeeded', { id: 're_p06n1' }) } });
  const sig = (t) => ({ 'Stripe-Signature': `t=${t},v1=${crypto.createHmac('sha256', SS).update(`${t}.${body}`).digest('hex')}` });
  let r = await post('stripe', body, sig('abc'));
  assert.equal(r.status, 400);
  assert.equal(abfluesse().length, 0);
  r = await post('stripe', body, sig(Math.floor(Date.now() / 1000)));
  assert.equal(r.status, 200, r.text);
  assert.equal(abfluesse().length, 1);
});

// ── N2 markAsProcessed prüft die Antwort: ein nicht gesetzter Erstattungs-Marker bleibt nicht still ─────────────
test('N2 Stripe: scheitert der Marker stripe_refund_pending einmal, antwortet der Webhook 500; die Wiederholung bucht nicht doppelt und setzt den Marker, die spätere Gegenbuchung greift', async () => {
  stripeKonto();
  let einmal = true;
  api.fsFehler = (url, method) => {
    if (method === 'PATCH' && einmal && url.includes('/webhook_processed/stripe_refund_pending_re_p06n2')) { einmal = false; return new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 }); }
    return null;
  };
  const body = JSON.stringify({ id: 'evt_p06_n2', type: 'refund.created', livemode: true, data: { object: erstattung('pending', { id: 're_p06n2' }) } });
  let r = await post('stripe', body, stripeSigniert(body, SS));
  assert.equal(r.status, 500, 'Marker fehlt: Stripe soll wiederholen');
  r = await post('stripe', body, stripeSigniert(body, SS));
  assert.equal(r.status, 200, r.text);
  assert.equal(abfluesse().length, 1, 'nicht doppelt');
  api.fsFehler = null;
  r = await stripe('refund.failed', erstattung('failed', { id: 're_p06n2' }));
  assert.equal(r.status, 200);
  assert.equal(einnahmen().length, 1, 'Gegenbuchung, weil der Marker bei der Wiederholung gesetzt wurde');
});

// ── Gegenlesung B3: refund.created prüft ebenfalls den Erstattungs-Marker und bucht über stripe_refund_<id> ─────────────
test('B3 Stripe: refund.updated (requires_action -> succeeded) zuerst, danach refund.created succeeded: eine Buchung; gleichzeitig ebenso', async () => {
  stripeKonto();
  await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' });
  const r = await stripe('refund.created', erstattung('succeeded'));
  assert.equal(r.status, 200);
  assert.equal(abfluesse().length, 1, 'umgekehrte Reihenfolge');
  stripeKonto();
  await stripe('refund.created', erstattung('pending'));
  await stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' });
  assert.equal(abfluesse().length, 1, 'refund.created zuerst');
  stripeKonto();
  await Promise.all([stripe('refund.created', erstattung('succeeded')), stripe('refund.updated', erstattung('succeeded'), { status: 'requires_action' })]);
  assert.equal(abfluesse().length, 1, 'gleichzeitig');
});
