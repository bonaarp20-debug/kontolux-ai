// Schlussfixrunde Phase 1 (03.12.2026): Firestore-Feldpfade mit Datum (ausgabe_2026-10-12, ausgabe_beschreibung_<Tag>) müssen in Backticks stehen, sonst lehnt Firestore
// den ganzen commit mit 400 INVALID_ARGUMENT "Invalid property path" ab (im Emulator beobachtet: jedes Bericht-Buchen und jede bezahlte Webhook-Ausgabe scheiterten).
// Geprüft: der zentrale Prüfer selbst (test/firestore-feldpfad-wache.mjs), die Tagesbewegung des Berichtsimports (tagesbewegungSchreiben) gegen den strengen In-Memory-Firestore
// und der Webhook-Weg (buchTagesBewegung, Richtung Ausgabe) mit dem Feld im Dokument.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feldpfadSegmente, feldSchluessel, anfragePruefen, verstoesse } from './firestore-feldpfad-wache.mjs';
import { tagesbewegungSchreiben } from '../regel/plattformbericht-daten.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { erzeugeSchicht, kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { zuruecksetzen, config, post, S, stripeSigniert, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';

test('Feldpfad-Prüfer: einfache Namen, Punkte, Backticks gültig; Datum, Bindestrich, Ziffer vorn, leere Segmente ungültig', () => {
  for (const ok of ['einnahmen', '__name__', 'a.b', '`ausgabe_2026-10-12`', 'a.`b-c`.d', '`a\\`b`', '_x9']) assert.doesNotThrow(() => feldpfadSegmente(ok), ok);
  for (const falsch of ['ausgabe_2026-10-12', 'ausgabe_beschreibung_2026-10-12', '9a', 'a..b', 'a.', '.a', '``', '`offen', 'a-b', '', 'a b']) assert.throws(() => feldpfadSegmente(falsch), /Invalid property path/, falsch);
  assert.equal(feldSchluessel('`ausgabe_2026-10-12`'), 'ausgabe_2026-10-12');
  assert.equal(feldSchluessel('a.`b.c`'), 'a.b.c');
});

test('Feldpfad-Prüfer: prüft Query-Masken und jeden fieldPath/fieldPaths im Body, nicht die Feldnamen in fields', () => {
  const n = verstoesse.length;
  const U = 'https://firestore.googleapis.com/v1/projects/kontolux-ai/databases/(default)/documents';
  assert.equal(anfragePruefen(`${U}/users/x/profil/settings?updateMask.fieldPaths=ausgabe_2026-10-12`, { method: 'PATCH', body: '{"fields":{}}' }) !== null, true);
  assert.equal(anfragePruefen(`${U}/users/x/profil/settings?updateMask.fieldPaths=%60ausgabe_2026-10-12%60`, { method: 'PATCH', body: JSON.stringify({ fields: { 'ausgabe_2026-10-12': { doubleValue: 1 } } }) }), null);
  assert.equal(anfragePruefen(`${U}:runQuery`, { method: 'POST', body: JSON.stringify({ structuredQuery: { where: { fieldFilter: { field: { fieldPath: 'a-b' } } } } }) }) !== null, true);
  assert.equal(anfragePruefen(`${U}:commit`, { method: 'POST', body: JSON.stringify({ writes: [{ update: { name: 'n', fields: { 'x-y': { stringValue: '' } } }, updateMask: { fieldPaths: ['`x-y`'] } }] }) }), null);
  assert.equal(anfragePruefen('https://api.stripe.com/v1/x?updateMask.fieldPaths=a-b', {}), null, 'nur Firestore');
  verstoesse.length = n; // die absichtlichen Verstöße dieses Tests nicht als Fehler des Prozesses melden
});

test('Bericht-Tagesbewegung (tagesbewegungSchreiben): Ausgabe mit Datum im Feldnamen wird vom strengen Firestore angenommen und landet im richtigen Feld', async () => {
  const fake = fakeFirestore();
  const fs = erzeugeSchicht({ token: 't', fetchFn: fake.fetchFn, budget: 20 });
  const w = tagesbewegungSchreiben({ uid: 'nutzerFeldpfad000000001', tag: '2026-10-12', eintraege: [{ beleg_id: 'b1', richtung: 'ausgabe', cent: 114, beschreibung: 'Gebühr' }, { beleg_id: 'b2', richtung: 'einnahme', cent: 11900, beschreibung: 'Verkauf' }], tagesdatenDok: null, settingsDok: null, beschreibung: 'Stripe-Bericht' });
  for (const x of w) for (const p of [...(x.updateMask?.fieldPaths || []), ...(x.updateTransforms || []).map((t) => t.fieldPath)]) assert.doesNotThrow(() => feldpfadSegmente(p), p);
  await fs.commit(w);
  const st = fake.lies('users/nutzerFeldpfad000000001/profil/settings');
  assert.equal(st['ausgabe_2026-10-12'], 1.14);
  assert.equal(fake.lies('users/nutzerFeldpfad000000001/tagesdaten/2026-10-12').einnahmen, 119);
});

test('Webhook-Ausgabe (buchTagesBewegung, Stripe-Erstattung bezahlt): commit mit zitiertem Feldpfad, profil/settings trägt ausgabe_<Tag> und ausgabe_beschreibung_<Tag>', async () => {
  zuruecksetzen();
  featureSetzen([], 'an', 'aus');
  const SS = 'whsec_integrationstest_123456';
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  const unix = (j, m, t) => Math.floor(Date.UTC(j, m - 1, t, 11) / 1000);
  const evt = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
  const b1 = evt('evt_pi1', { id: 'pi_FP1', amount_received: 5000, currency: 'eur', created: unix(2026, 10, 10), description: 'Kurs' }, 'payment_intent.succeeded');
  assert.equal((await post('stripe', b1, stripeSigniert(b1, SS))).status, 200);
  const b2 = evt('evt_re1', { id: 're_FP1', object: 'refund', amount: 2000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_FP1', created: unix(2026, 10, 12) }, 'refund.created');
  assert.equal((await post('stripe', b2, stripeSigniert(b2, SS))).status, 200);
  const st = docs.get(`users/${USER}/profil/settings`);
  assert.ok(st, 'profil/settings geschrieben');
  const d = dekodiereFelder(st);
  assert.equal(d['ausgabe_2026-10-12'], 20);
  assert.equal(typeof d['ausgabe_beschreibung_2026-10-12'], 'string');
  assert.ok(!Object.keys(d).some((k) => k.includes('`')), 'kein Feldname mit Backticks');
  assert.ok(kodiereFelder); // Import genutzt
});
