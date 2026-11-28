// Integrationen Stufe 2b-I, Korrekturen nach der Gegenlesung (W-gegenlesung-2b1.md): H1 Teilerstattungen gegen den Kern, M1/M3 Fremdwährung (Erstattung, Hinweistext),
// N1 Steuersätze am Original, Rückbuchungs-Hinweis. Echter Kern, Webhook-Wege wie in integr-s2b-erstattung.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { kernNimmtKorrekturAn } from '../regel/erstattung-korrektur.js';
import { zuruecksetzen, config, post, belege, S, stripeSigniert, docs, USER, featureSetzen } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
const evt = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } });
const stripe = (body) => post('stripe', body, stripeSigniert(body, SS));
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alle = () => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.quelle?.stringValue === 'stripe_webhook').map(([p, f]) => ({ id: p.split('/').pop(), d: dekodiereFelder(f) }));
const erst = () => alle().filter((x) => x.d.typ === 'rechnung_eingehend').sort((a, b) => a.d.plattform_ref.localeCompare(b.d.plattform_ref));
const einn = () => alle().filter((x) => x.d.typ === 'rechnung_ausgehend');
const PROFIL = (status = 'regel') => ({ status_verlauf: [{ gueltig_ab: '2020-01-01', status }], bestaetigt_am: '2026-01-01' });
function bereit({ status = 'regel', features = ['erstattung_korrektur'] } = {}) {
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL(status));
}
const zahlung = (pi, euro, extra = {}) => stripe(evt('evt_' + pi, { id: pi, amount_received: Math.round(euro * 100), currency: 'eur', created: unix(2026, 3, 10), ...extra }, 'payment_intent.succeeded'));
const erstattung = (re, pi, euro, tag = 12, extra = {}) => stripe(evt('evt_' + re, { id: re, object: 'refund', amount: Math.round(euro * 100), currency: 'eur', status: 'succeeded', payment_intent: pi, created: unix(2026, 5, tag), ...extra }, 'refund.created'));
const stati = () => erst().map((x) => `${x.d.plattform_ref.slice(7)}:${x.d.erstattung_status}${x.d.erstattung_grund ? '/' + x.d.erstattung_grund : ''}`);

// Kern-Gegenprobe: alle zugeordneten Teile werden berechnet, nichts ausgeschlossen
function kernAlles(profil = PROFIL()) {
  const belegeK = [...einn(), ...erst().filter((x) => x.d.steuer)].map((x) => K.belegFuerKern({ ...x.d, id: x.id }, profil).beleg);
  const ws = K.alleWirkungen(belegeK, profil, {});
  return { ws, ausgeschlossen: ws.filter((w) => w.status && w.status !== 'berechnet') };
}

test('H1: 100 € (19 %) mit 50 + 50: der zweite Teil, den der Kern ausschließen würde, wird nicht als Korrekturbeleg geschrieben (ohne_bezug / kern_summe); der Kern schließt dann nichts aus', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); bereit();
  await zahlung('pi_1', 100);
  await erstattung('re_1', 'pi_1', 50, 12); await erstattung('re_2', 'pi_1', 50, 13);
  assert.deepEqual(stati(), ['re_1:zugeordnet', 're_2:ohne_bezug/kern_summe']);
  assert.equal(erst()[1].d.steuer, undefined);
  assert.equal(kernAlles().ausgeschlossen.length, 0, 'keine ausgeschlossene Korrektur im Kern');
});

test('H1: 33,33 + 33,33 + 33,34 auf 100 (19 %): die ersten zwei Korrekturbelege, der dritte markiert; 3,33 + 3,33 + 3,34 auf 10 ebenso', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); bereit();
  await zahlung('pi_1', 100);
  await erstattung('re_1', 'pi_1', 33.33, 12); await erstattung('re_2', 'pi_1', 33.33, 13); await erstattung('re_3', 'pi_1', 33.34, 14);
  assert.deepEqual(stati(), ['re_1:zugeordnet', 're_2:zugeordnet', 're_3:ohne_bezug/kern_summe']);
  assert.equal(kernAlles().ausgeschlossen.length, 0);
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); bereit();
  await zahlung('pi_2', 10);
  await erstattung('re_4', 'pi_2', 3.33, 12); await erstattung('re_5', 'pi_2', 3.33, 13); await erstattung('re_6', 'pi_2', 3.34, 14);
  assert.deepEqual(stati(), ['re_4:zugeordnet', 're_5:zugeordnet', 're_6:ohne_bezug/kern_summe']);
});

test('H1: 7-%-Fall (1,00 € mit 0,33 + 0,33 + 0,34) ebenso; glatte Fälle (119 mit 59,50 + 59,50, 107 mit 53,50 + 53,50) bleiben Korrekturbelege', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '7'); bereit();
  await zahlung('pi_1', 1);
  await erstattung('re_1', 'pi_1', 0.33, 12); await erstattung('re_2', 'pi_1', 0.33, 13); await erstattung('re_3', 'pi_1', 0.34, 14);
  assert.deepEqual(stati(), ['re_1:zugeordnet', 're_2:zugeordnet', 're_3:ohne_bezug/kern_summe']);
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); bereit();
  await zahlung('pi_2', 119); await erstattung('re_4', 'pi_2', 59.5, 12); await erstattung('re_5', 'pi_2', 59.5, 13);
  assert.deepEqual(stati(), ['re_4:zugeordnet', 're_5:zugeordnet']);
  assert.equal(kernAlles().ausgeschlossen.length, 0);
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '7'); bereit();
  await zahlung('pi_3', 107); await erstattung('re_6', 'pi_3', 53.5, 12); await erstattung('re_7', 'pi_3', 53.5, 13);
  assert.deepEqual(stati(), ['re_6:zugeordnet', 're_7:zugeordnet']);
});

test('H1: kernNimmtKorrekturAn arbeitet mit dem echten Kern (Einheit): einzelne Teilerstattung ja, voller Rest mit Rundung nein', () => {
  const orig = { id: 'o1', typ: 'rechnung_ausgehend', betrag: 100, mwst_satz: '19', quelle: 'stripe_webhook', bezahlt: true, bezahlt_am: '2026-03-10', datum: '2026-03-10', createdAt: '2026-03-10T10:00:00Z' };
  const bau = (id, betrag, tag) => {
    const leg = { id, typ: 'rechnung_eingehend', betrag, quelle: 'stripe_webhook', mwst_satz: 'keine', erstattung: true, ursprung_id: 'o1', datum: tag, createdAt: tag + 'T10:00:00Z', bezahlt: true, bezahlt_am: tag };
    return { leg, steuer: K.migrationsPlan([leg, orig], PROFIL(), { kern_version: K.KERN_VERSION }).plan.eintraege[0].schreibe.steuer };
  };
  const e1 = bau('e1', 50, '2026-05-12'), e2 = bau('e2', 50, '2026-05-13');
  assert.equal(kernNimmtKorrekturAn({ profil: PROFIL(), origId: 'o1', origDaten: orig, fruehere: [], docId: 'e1', steuer: e1.steuer }), true);
  assert.equal(kernNimmtKorrekturAn({ profil: PROFIL(), origId: 'o1', origDaten: orig, fruehere: [{ id: 'e1', daten: { ...e1.leg, schema_version: 2, steuer: e1.steuer } }], docId: 'e2', steuer: e2.steuer }), false);
});

test('M1: Kleinunternehmer mit Erstattung in Fremdwährung: ust_unklar an der Erstattung, der Kern rechnet sie nicht mehr als Euro-Abfluss (Kz 183), nur mit Schalter fremdwaehrung_sperre', async () => {
  const lauf = async (an) => {
    zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
    if (an) featureSetzen(['fremdwaehrung_sperre']);
    await stripe(evt('evt_rj', { id: 're_jpy', object: 'refund', amount: 10000, currency: 'jpy', status: 'succeeded', payment_intent: 'pi_j', created: unix(2026, 5, 12) }, 'refund.created'));
    const x = alle()[0];
    const b = K.belegFuerKern({ ...x.d, id: x.id }, PROFIL('ku')).beleg;
    return { raw: docs.get(`users/${USER}/dokumente/${x.id}`), b, x };
  };
  const aus = await lauf(false);
  assert.equal(aus.raw.ust_unklar, undefined);
  assert.equal(aus.b.steuer.steuerfall, 'E_INLAND_OHNE_VORSTEUER', 'heute: Fremdbetrag als Euro-Ausgabe');
  const an = await lauf(true);
  assert.equal(an.raw.ust_unklar.booleanValue, true);
  assert.equal(an.b.steuer.steuerfall, 'UNBEKANNT');
  const ws = K.alleWirkungen([an.b], PROFIL('ku'), {});
  assert.equal(ws.filter((w) => w.welt === 'euer' && w.kz === 183 && w.status === 'berechnet').length, 0);
  assert.equal(an.x.d.betrag, 10000, 'Betrag bleibt');
});

test('M1: Regelbesteuerter: Erstattung in Fremdwährung bleibt wie bisher UNBEKANNT, trägt zusätzlich ust_unklar; Euro-Erstattung unverändert', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); featureSetzen(['fremdwaehrung_sperre']);
  await stripe(evt('evt_a', { id: 're_u', object: 'refund', amount: 1000, currency: 'usd', status: 'succeeded', payment_intent: 'pi_u', created: unix(2026, 5, 12) }, 'refund.created'));
  await stripe(evt('evt_b', { id: 're_e', object: 'refund', amount: 1000, currency: 'eur', status: 'succeeded', payment_intent: 'pi_e', created: unix(2026, 5, 12) }, 'refund.created'));
  const l = alle();
  assert.equal(docs.get(`users/${USER}/dokumente/${l.find((x) => /USD/.test(x.d.buchungstext)).id}`).ust_unklar.booleanValue, true);
  assert.equal(docs.get(`users/${USER}/dokumente/${l.find((x) => !/USD/.test(x.d.buchungstext)).id}`).ust_unklar, undefined);
});

test('M3: der Beleg nennt den Grund: "Einnahme in USD: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist." (ohne DATEV); Erstattung entsprechend; ohne Schalter kein Zusatz', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine'); featureSetzen(['fremdwaehrung_sperre']);
  await zahlung('pi_usd', 59.5, { currency: 'usd' });
  await stripe(evt('evt_r', { id: 're_usd', object: 'refund', amount: 1000, currency: 'usd', status: 'succeeded', payment_intent: 'pi_usd', created: unix(2026, 5, 12) }, 'refund.created'));
  const t = Object.fromEntries(alle().map((x) => [x.d.typ, x.d.buchungstext]));
  assert.match(t.rechnung_ausgehend, /Einnahme in USD: nicht in Euro umgerechnet\. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist\./);
  assert.match(t.rechnung_eingehend, /Erstattung in USD: nicht in Euro umgerechnet\. Sie zählt vorerst nicht in Gewinn und Umsatz/);
  assert.doesNotMatch(t.rechnung_ausgehend, /DATEV/);
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, 'keine');
  await zahlung('pi_usd', 59.5, { currency: 'usd' });
  assert.doesNotMatch(alle()[0].d.buchungstext, /zählt vorerst nicht/);
});

test('N1: mehrere Steuersätze der Plattform am Original (plattform_daten.plattform_steuer.saetze 19 und 7 %): kein Satz geraten, ohne_bezug / original_satz_unklar', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S(SS) }, '19'); bereit();
  await zahlung('pi_1', 119);
  const o = einn()[0];
  const pfad = `users/${USER}/dokumente/${o.id}`;
  docs.set(pfad, { ...docs.get(pfad), ...kodiereFelder({ plattform_daten: { plattform_steuer: { saetze: [1900, 700] } } }) });
  await erstattung('re_1', 'pi_1', 20);
  assert.deepEqual(stati(), ['re_1:ohne_bezug/original_satz_unklar']);
});

test('Hinweis zur Rückbuchung bleibt auch ohne Bezug im Buchungstext, nur mit Schalter (SumUp CHARGE_BACK)', async () => {
  const mit = async (an) => {
    zuruecksetzen(); if (an) bereit();
    const { worker, env, ctx, kvMap, api } = await import('./integr-s1-helfer.mjs');
    config('sumup', { api_key: S('sup_sk_gueltig123456'), merchant_code: S('MTEST123'), sync_seit: S('2026-01-01T00:00:00.000Z') }, '19');
    kvMap.set('sumup_sync_uids', JSON.stringify([USER]));
    api.sumupTransaktionen.push({ transaction_id: 'tx-9', transaction_code: 'C9', type: 'CHARGE_BACK', status: 'SUCCESSFUL', amount: 30, timestamp: '2026-05-12T10:00:00.000Z', payment_type: 'POS' });
    await worker.scheduled({ cron: '15 */3 * * *' }, env, ctx);
    return belege('sumup_webhook')[0];
  };
  assert.match(dekodiereFelder(await mit(true)).buchungstext, /Streit offen: bitte nach Abschluss prüfen\./);
  assert.doesNotMatch(dekodiereFelder(await mit(false)).buchungstext, /Streit offen/);
});
