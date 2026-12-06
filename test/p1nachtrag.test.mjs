// Phase-1-Nachtrag (04.12.2026, App-Repo docs/integrationen-analyse/CL-lesung-phase1-letzte-aenderung.md und docs/phase1-abschluss-bericht.md „Offene Entscheidungen“):
//  S-B  Lesefehler bei der Frage, ob die gescheiterte Stripe-Erstattung die Umsatzsteuer schon gemindert hat: Die Gegenbuchung sagt nicht „heben sich auf“ und „bleibt unverändert“
//       (die zugeordnete Erstattung kann die Umsatzsteuer gemindert haben), sondern verweist auf den Hinweis der App. Satz bleibt 'keine' (lieber offen als doppelt, CE H1).
//  H-b  Die App erkennt das Paar nicht nur am Buchungstext: Erstattung und Gegenbuchung tragen die Kennung re_… im Feld stripe_erstattung_ref.
//  H3   Kontenlisten (features_konten) auch für die Schalter ohne Liste (mischsatz, mischsatz_b, fremdwaehrung_sperre, fremdwaehrung, erstattung_korrektur, erstattung_altfall, ust_kurse,
//       integrationen_verwalten, bericht_lesen, bericht_buchen, bericht_zeilen_entscheiden). Ohne Eintrag unverändert; die Kern-Optionen eines Kontos folgen der Liste.
// Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, belege, S, stripeSigniert, featureSetzen, docs, USER, api, json } from './integr-s1-helfer.mjs';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { FEATURES_KONTEN_NAMEN, configBereinigen, configFuerKonto, featureAktiv, kernOptionenFuerKontoLaden } from '../regel/gemeinsam.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { regelUstKurs } from '../regel/ust-kurse.js';
import { regelSteuerprofil } from '../regel/steuerprofil.js';
import { KURSOFFEN_PRAEFIX } from '../regel/kurs-nachtrag.js';

const SS = 'whsec_integrationstest_123456';
const ev = (id, obj, typ) => JSON.stringify({ id, type: typ, livemode: true, created: 1790100000, data: { object: obj } });
const st = (b) => post('stripe', b, stripeSigniert(b, SS));

async function gescheitertesPaar({ lesefehler = false } = {}) {
  zuruecksetzen(); featureSetzen([], 'an', 'an'); config('stripe', { stripe_signing_secret: S(SS) }, '19');
  docs.set(`users/${USER}/agb_zustimmung/z1`, kodiereFelder({ version: '2026-11-15-1' }));
  await st(ev('evt_p', { id: 'pi_1', amount_received: 3000, currency: 'eur', created: 1790000000 }, 'payment_intent.succeeded'));
  await st(ev('evt_r', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'pending', payment_intent: 'pi_1', created: 1790050000 }, 'refund.created'));
  if (lesefehler) api.fsFehler = (url, method) => (url.endsWith(':runQuery') && method === 'POST' ? json(500, { error: { status: 'UNAVAILABLE' } }) : null);
  const r = await st(ev('evt_f', { id: 're_1', object: 'refund', amount: 3000, currency: 'eur', status: 'failed', payment_intent: 'pi_1' }, 'refund.failed'));
  api.fsFehler = null;
  assert.equal(r.status, 200, r.text);
  const alle = belege('stripe_webhook').map((b) => dekodiereFelder(b.fields || b));
  return { gegen: alle.find((d) => d.typ === 'rechnung_ausgehend' && /Gegenbuchung/.test(d.name || '')), erst: alle.find((d) => d.typ === 'rechnung_eingehend') };
}

test('H-b: Erstattung und Gegenbuchung tragen die Kennung re_… im Feld stripe_erstattung_ref (Anker der App, unabhängig vom Buchungstext)', async () => {
  const { gegen, erst } = await gescheitertesPaar();
  assert.equal(erst.stripe_erstattung_ref, 're_1');
  assert.equal(gegen.stripe_erstattung_ref, 're_1');
  const einnahme = belege('stripe_webhook').map((b) => dekodiereFelder(b.fields || b)).find((d) => d.typ === 'rechnung_ausgehend' && !/Gegenbuchung/.test(d.name || ''));
  assert.equal(einnahme.stripe_erstattung_ref, undefined, 'die Zahlung selbst trägt das Feld nicht');
});

test('S-B: Lesefehler bei der Prüfung der Minderung: Gegenbuchung ohne Satz, ohne „heben sich auf“/„unverändert“, mit Verweis auf den Hinweis der App', async () => {
  const { gegen } = await gescheitertesPaar({ lesefehler: true });
  assert.equal(gegen.mwst_satz, 'keine');
  assert.doesNotMatch(gegen.buchungstext, /heben sich auf|bleibt unverändert/);
  assert.match(gegen.buchungstext, /konnte beim Buchen nicht lesen, ob die Erstattung die Umsatzsteuer schon gemindert hat/);
  assert.match(gegen.buchungstext, /Sammelklärung/);
  // ohne Lesefehler unverändert (Nachlesung CJ S-2)
  const ok = await gescheitertesPaar();
  assert.match(ok.gegen.buchungstext, /heben sich auf/);
});

// ---------------------------------------------------------------------------------------------
// H3: Kontenlisten
// ---------------------------------------------------------------------------------------------
const TEST = 'testKonto0000000000000001';
const FREMD = 'fremdKonto000000000000001';
const NEU = ['integrationen_verwalten', 'fremdwaehrung_sperre', 'fremdwaehrung', 'ust_kurse', 'erstattung_korrektur', 'erstattung_altfall', 'mischsatz', 'mischsatz_b', 'satz_plattform', 'bericht_lesen', 'bericht_buchen', 'bericht_zeilen_entscheiden'];

test('H3: alle Schalter ohne Liste stehen in FEATURES_KONTEN_NAMEN; Liste wirkt je Konto, ohne Eintrag unverändert, schaltet nie ein', () => {
  for (const n of NEU) assert.ok(FEATURES_KONTEN_NAMEN.includes(n), n);
  const features = Object.fromEntries(NEU.map((n) => [n, 'an']));
  const ohne = configBereinigen({ kern_max: 'an', features: Object.fromEntries(NEU.filter((n) => !n.startsWith('bericht_')).map((n) => [n, 'an'])) });
  assert.equal(configFuerKonto(ohne, FREMD), ohne, 'ohne Liste dasselbe Objekt (Bericht-Schalter ausgenommen: ohne Liste aus, BERICHT_NUR_TESTKONTEN)');
  for (const n of NEU) {
    const c = configBereinigen({ kern_max: 'an', features, features_konten: { [n]: [TEST] } });
    assert.equal(featureAktiv(configFuerKonto(c, TEST), n), true, `${n} Testkonto`);
    assert.equal(featureAktiv(configFuerKonto(c, FREMD), n), false, `${n} Fremdkonto`);
    for (const m of NEU.filter((x) => x !== n)) assert.equal(featureAktiv(configFuerKonto(c, FREMD), m), !m.startsWith('bericht_'), `${n}: ${m} unberührt (Bericht-Schalter ohne eigene Liste aus)`);
    const aus = configBereinigen({ kern_max: 'an', features: {}, features_konten: { [n]: [TEST] } });
    assert.equal(featureAktiv(configFuerKonto(aus, TEST), n), false, `${n}: Liste schaltet nichts ein`);
  }
});

test('H3: Kern-Optionen des Kontos folgen der Kontenliste (fremdwaehrung, erstattung_korrektur); ohne Liste wie bisher', async () => {
  const fs = { list: async () => ({ dokumente: [{ daten: { version: '2026-11-25-1' } }] }) };
  const features = { fremdwaehrung: 'an', erstattung_korrektur: 'an' };
  const ohne = configBereinigen({ kern_max: 'an', features });
  const o0 = await kernOptionenFuerKontoLaden(FREMD, ohne, { fs });
  assert.equal(o0.regeln.fremdwaehrung, true);
  assert.equal(o0.regeln.plattform_erstattung, true);
  const mit = configBereinigen({ kern_max: 'an', features, features_konten: { fremdwaehrung: [TEST], erstattung_korrektur: [TEST] } });
  const oF = await kernOptionenFuerKontoLaden(FREMD, mit, { fs });
  assert.equal(oF.regeln.fremdwaehrung, false);
  assert.equal(oF.regeln.plattform_erstattung, false);
  const oT = await kernOptionenFuerKontoLaden(TEST, mit, { fs });
  assert.equal(oT.regeln.fremdwaehrung, true);
  assert.equal(oT.regeln.plattform_erstattung, true);
});

test('H3: Endpunkt /ust-kurs folgt der Kontenliste von ust_kurse', async () => {
  for (const [uid, erwartet] of [[TEST, false], [FREMD, true]]) {
    const fs = fakeFirestore();
    fs.setze('config/features', { kern_max: 'an', features: { ust_kurse: 'an' }, features_konten: { ust_kurse: [TEST] } });
    const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => '2026-11-03', jetzt: () => '2026-11-03T03:00:00.000Z' };
    const r = await regelUstKurs({ userId: uid, monat: '2026-10', waehrung: 'USD' }, {}, {}, deps);
    assert.equal(r.status === 503, erwartet, `${uid}: ${r.status}`);
  }
});

test('H3: Wechsel der Versteuerung legt den Kursnachtrag-Merker nur an, wenn fremdwaehrung für das Konto gilt (Kontenliste)', async () => {
  const PROFIL_UID = 'nutzerProfilMerker0000002';
  async function aendern(konten) {
    const fs = fakeFirestore();
    fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an', fremdwaehrung: 'an' }, ...(konten ? { features_konten: konten } : {}) });
    const kv = { m: new Map(), async get(k) { return this.m.has(k) ? this.m.get(k) : null; }, async put(k, v) { this.m.set(k, v); }, async delete(k) { this.m.delete(k); } };
    let t = 0; let n = 0;
    const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => '2026-12-03', jetzt: () => new Date(Date.parse('2026-12-03T09:00:00Z') + (t++) * 1000).toISOString(), kv };
    const rufe = async (body) => (await regelSteuerprofil({ userId: PROFIL_UID, anfrage_id: `pn-${String(++n).padStart(6, '0')}`, ...body }, {}, {}, d)).json();
    const REGEL = { beruf_art: 'gewerbe', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
      voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
    assert.equal((await rufe({ aktion: 'anlegen', profil: REGEL, bestaetigt: true })).ok, true);
    const r = await rufe({ aktion: 'eintrag', bereich: 'versteuerung', eintrag: { gueltig_ab: '2026-07-01', art: 'ist', grundlage: 'nr1', genehmigung: { datum: '2026-06-15', aktenzeichen: 'St 12/345', art: 'ausdruecklich' }, bestaetigte_jahre: [2026] } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return kv.m.has(`${KURSOFFEN_PRAEFIX}${PROFIL_UID}`);
  }
  assert.equal(await aendern(null), true, 'ohne Liste wie bisher');
  assert.equal(await aendern({ fremdwaehrung: [TEST] }), false, 'Konto nicht auf der Liste');
  assert.equal(await aendern({ fremdwaehrung: [PROFIL_UID] }), true, 'Konto auf der Liste');
});
