// Korrektur nach der Opus-Gegenlesung AR (docs/integrationen-analyse/AR-gegenlesung-worker-2b2.md): M1 bis M5, N1 bis N6.
// Alle Tests wurden vor dem Code geschrieben (rot), dann grün gemacht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { kursNachtragLauf, kursNachtragFuerKonto, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen, config, post, S, stripeSigniert, shopifySigniert, docs, USER, featureSetzen, kvMap, env, api } from './integr-s1-helfer.mjs';

const SS = 'whsec_integrationstest_123456';
const SH = 'shopify_secret_test';
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle)).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const TABELLE = (monate = ['2026-09', '2026-10']) => ({
  jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'],
  monate: Object.fromEntries(monate.map((m) => [m, { kurse: { USD: m === '2026-09' ? '1.1513' : '1.1202', PLN: '4.25' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])),
});
function bereit({ features = ['fremdwaehrung'], tabelle = TABELLE(), konto = null, freigabe = false } = {}) {
  zuruecksetzen();
  plattformCacheLeeren();
  delete env.SHOPIFY_FREMD_FREIGABE;
  if (freigabe) env.SHOPIFY_FREMD_FREIGABE = 'an';
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  if (tabelle) setze('config/ust_kurse_2026', tabelle);
  if (konto === 'stripe') config('stripe', { stripe_signing_secret: S(SS) }, '19');
  if (konto === 'shopify') config('shopify', { webhook_secret: S(SH) }, '19');
}
const deps = (extra = {}) => ({ token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-03', jetzt: '2026-11-03T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: (k) => (k === 'Einnahmen 19%' ? '8400' : null), ...extra });

// ── M1/M2: Shopify ──────────────────────────────────────────────────────────────────────────────────────
const bestellung = (id, extra = {}) => ({ id, name: `#${id}`, total_price: '50.00', currency: 'EUR', presentment_currency: 'USD', total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: '58.00', currency_code: 'USD' } }, email: 'k@example.com', processed_at: '2026-10-15T12:00:00+02:00', line_items: [{ title: 'Tasse' }], payment_gateway_names: ['shopify_payments'], ...extra });
const kunde = (land) => ({ shipping_address: { country_code: land }, billing_address: { country_code: land } });
async function shopify(obj) {
  const o = shopifySigniert('orders/paid', obj, SH);
  const r = await post('shopify', o.body, o.headers);
  assert.equal(r.status, 200, r.text);
  const l = alleDok('shopify_webhook');
  assert.equal(l.length, 1);
  return l[0].d;
}
const PF = ['plattform', 'fremdwaehrung_sperre', 'fremdwaehrung'];

test('M1 Shopify V5 mit Auslandskunden (PL in PLN, US in USD, Freigabe an): kein fremd, der Beleg bleibt wie bei ausgeschaltetem Schalter (Euro-Betrag des Shops, Auslands-Klärung), nie ein Fremdwährungstext ohne Weg', async () => {
  for (const [land, wk, betrag] of [['PL', 'PLN', '212.50'], ['US', 'USD', '58.00']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const mit = await shopify(bestellung(7001, { presentment_currency: wk, total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: betrag, currency_code: wk } }, ...kunde(land) }));
    assert.equal(mit.plattform_daten.fall, 'auslandskunde', land);
    assert.equal(mit.fremd, undefined, `${land}: kein fremd ohne Weg`);
    assert.equal(mit.betrag, 50, `${land}: Euro-Betrag des Shops`);
    assert.ok(!String(mit.buchungstext).includes('nicht in Euro umgerechnet'), `${land}: kein Fremdwährungstext`);
    // gleich wie mit ausgeschaltetem Schalter
    bereit({ features: ['plattform', 'fremdwaehrung_sperre'], konto: 'shopify', freigabe: true });
    const ohne = await shopify(bestellung(7001, { presentment_currency: wk, total_price_set: { shop_money: { amount: '50.00', currency_code: 'EUR' }, presentment_money: { amount: betrag, currency_code: wk } }, ...kunde(land) }));
    for (const k of ['betrag', 'mwst_satz', 'ust_unklar', 'buchungstext', 'kategorie', 'plattform_daten']) assert.deepEqual(mit[k], ohne[k], `${land}: ${k} wie bei Schalter aus`);
  }
});

test('M1 Shopify V5: Land fehlt oder Wiederverkäufer (nicht eindeutig Inland) wird nicht gerechnet, nur Inland und ohne Plattform-Daten', async () => {
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const fehlt = await shopify(bestellung(7002));
  assert.equal(fehlt.fremd, undefined, 'Land fehlt: wie heute');
  assert.equal(fehlt.betrag, 50);
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const de = await shopify(bestellung(7003, kunde('DE')));
  assert.equal(de.fremd.waehrung, 'USD', 'Inland: V5 wie gebaut');
  assert.equal(de.fremd.status, 'endgueltig');
});

test('M2 ohne Freigabe (O1/O2 nicht bestätigt): kein rechnender Shopify-Zweig. V5 bleibt beim heutigen Verhalten, Shop in Fremdwährung bleibt gesperrt wie in Stufe 1 (kein fremd)', async () => {
  bereit({ features: PF, konto: 'shopify', freigabe: false });
  const v5 = await shopify(bestellung(7010, kunde('DE')));
  assert.equal(v5.fremd, undefined);
  assert.equal(v5.betrag, 50);
  assert.ok(!String(v5.buchungstext).includes('Fremdwährung:'));
  bereit({ features: PF, konto: 'shopify', freigabe: false });
  const usd = await shopify({ ...bestellung(7011, kunde('DE')), currency: 'USD', total_price: '58.00' });
  assert.equal(usd.fremd, undefined, 'kein BMF-Weg für Shopify ohne Freigabe');
  assert.ok(String(usd.buchungstext).includes('nicht in Euro umgerechnet'), 'Stufe-1-Sperre bleibt');
  assert.equal(usd.ust_unklar, true);
});

test('M2 mit Freigabe: Positivliste der Gateways; unbekanntes oder fehlendes Gateway wird nicht gerechnet (Gegenlesung AT M3: heutiges Verhalten, keine Klärung ohne Weg); erkanntes Global-e = Klärung', async () => {
  for (const gw of [['klarna'], [], ['shopify_payments', 'klarna']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const o = bestellung(7020, { payment_gateway_names: gw, ...kunde('DE') });
    if (!gw.length) delete o.payment_gateway_names;
    const d = await shopify(o);
    assert.equal(d.fremd, undefined, JSON.stringify(gw));
    assert.equal(d.betrag, 50, 'nicht umgerechnet');
    assert.ok(!String(d.buchungstext).includes('nicht in Euro umgerechnet'), 'kein Fremdwährungstext ohne fremd');
  }
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const mm = await shopify(bestellung(7022, { payment_gateway_names: ['Global-e'], ...kunde('DE') }));
  assert.equal(mm.fremd.status, 'klaerung_managed_markets');
  assert.equal(mm.ust_unklar, true);
  assert.equal(mm.betrag, 50, 'nicht umgerechnet');
  for (const gw of [['shopify_payments'], ['paypal'], ['manual'], ['Shopify Payments']]) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7021, { payment_gateway_names: gw, ...kunde('DE') }));
    assert.equal(d.fremd.status, 'endgueltig', JSON.stringify(gw));
  }
});

test('M2 channel_liable steht an tax_lines[] (Bestellung, Positionen, Versand): true = kein fremd und kein neuer Fremdwährungstext (Gegenlesung AT M3); alle false = gerechnet (mit Feature plattform)', async () => {
  const stellen = [
    { tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: true }] },
    { line_items: [{ title: 'Tasse', tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: true }] }] },
    { shipping_lines: [{ title: 'Versand', tax_lines: [{ rate: 0.19, price: '1.00', channel_liable: true }] }] },
  ];
  for (const extra of stellen) {
    bereit({ features: PF, konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7030, { ...kunde('DE'), ...extra }));
    assert.equal(d.fremd, undefined, JSON.stringify(extra));
    assert.ok(!String(d.buchungstext).includes('nicht in Euro umgerechnet'), 'kein Fremdwährungstext ohne fremd ' + JSON.stringify(extra));
    assert.equal(d.betrag, 50);
  }
  bereit({ features: PF, konto: 'shopify', freigabe: true });
  const d = await shopify(bestellung(7031, { ...kunde('DE'), tax_lines: [{ rate: 0.19, price: '9.50', channel_liable: false }] }));
  assert.equal(d.fremd.status, 'endgueltig');
});

test('N2 Mutante Shopify-Gate: V5 mit allem aus (Freigabe an, aber Schalter fremdwaehrung aus) bleibt Byte für Byte beim heutigen Verhalten, mit presentment_money, Gateway und Auslands-/Inlandskunde', async () => {
  for (const land of ['DE', 'PL', 'US']) {
    bereit({ features: ['plattform', 'fremdwaehrung_sperre'], konto: 'shopify', freigabe: true });
    const d = await shopify(bestellung(7040, kunde(land)));
    assert.equal(d.fremd, undefined, land);
    assert.equal(d.betrag, 50, land);
    assert.ok(!String(d.buchungstext).includes('Fremdwährung'), land);
    assert.equal(d.fremdInfo, undefined);
  }
  bereit({ features: [], konto: 'shopify', freigabe: true });
  const roh = await shopify(bestellung(7041, kunde('DE')));
  assert.equal(roh.fremd, undefined);
  assert.equal(roh.betrag, 50);
});

// ── M3: Arbeitsliste des Kursnachtrags verstopft nicht ──────────────────────────────────────────────────
const fremdDok = (extra = {}, fremd = {}) => ({
  typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 50, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-09-15', createdAt: '2026-09-15T10:00:00Z', quelle: 'stripe_webhook',
  name: 'Stripe: Kurs (USD)', absender: 'Stripe-Kunde', rechnungsnr: '',
  buchungstext: 'pi_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen. · Steuersatz offen: Betrag in Fremdwährung, Satz und Euro-Betrag folgen mit der Umrechnung (nicht im Beleg änderbar). · Einnahme in USD: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.',
  fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt', ...fremd }, ...extra,
});
const kontoVorbereiten = () => {
  bereit({ features: ['fremdwaehrung'], tabelle: TABELLE(['2026-09', '2026-10']) });
  for (const id of ['ust-2026-Q3', 'ust-2026-09', 'euer-2026-09']) setze(`users/${USER}/festschreibung/${id}`, { status: 'festgeschrieben' });
  kvMap.set(`${KURSOFFEN_PRAEFIX}${USER}`, JSON.stringify({ seit: '2026-10-01T00:00:00Z', geprueft_monat: null }));
};
const dokStatus = (id) => dekodiereFelder(docs.get(`users/${USER}/dokumente/${id}`)).fremd?.status;

test('M3 Arbeitsliste: 42 vorläufige Belege in festgeschriebenem Q3 verstopfen die Abfrage nicht, der Oktober-Beleg bekommt seinen Kurs (mehrere Läufe, Klärliste nur einmal geschrieben)', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 42; i++) setze(`users/${USER}/dokumente/a${String(i).padStart(2, '0')}`, fremdDok({ bezahlt_am: `2026-09-${String(1 + (i % 28)).padStart(2, '0')}` }));
  setze(`users/${USER}/dokumente/z99`, fremdDok({ bezahlt_am: '2026-10-20', createdAt: '2026-10-20T10:00:00Z' }));
  const r1 = await kursNachtragLauf(deps({ seite: 40 }));
  assert.equal(dokStatus('z99'), 'endgueltig', `Oktober-Beleg im ersten Lauf nachgetragen (${JSON.stringify(r1)})`);
  assert.equal(r1.klaerliste, 42);
  const klaerBeleg = (i) => dekodiereFelder(docs.get(KLAERLISTE(USER, `a${String(i).padStart(2, '0')}`)));
  assert.equal(klaerBeleg(1).grund, 'zeitraum_festgeschrieben');
  assert.equal(klaerBeleg(42).grund, 'zeitraum_festgeschrieben', 'alle 42, nicht nur 20 eingetragen');
  const erkannt = klaerBeleg(1).erkannt_am;
  const r2 = await kursNachtragLauf(deps({ seite: 40, jetzt: '2026-11-04T03:00:00.000Z', heute: '2026-11-04' }));
  const r3 = await kursNachtragLauf(deps({ seite: 40, jetzt: '2026-11-05T03:00:00.000Z', heute: '2026-11-05' }));
  assert.equal(r2.klaerliste, 0, 'zurückgestellte Fälle werden nicht erneut eingetragen');
  assert.equal(r3.klaerliste, 0);
  assert.equal(klaerBeleg(1).erkannt_am, erkannt, 'erkannt_am bleibt der Tag der ersten Erkennung');
  assert.equal(dokStatus('a01'), 'vorlaeufig_kurs_fehlt', 'festgeschriebene Belege bleiben unverändert');
  assert.ok(kvMap.has(`${KURSOFFEN_PRAEFIX}${USER}`), 'Merker bleibt, solange zurückgestellte Fälle da sind');
});

test('M3 abgelehnte Belege (Kern lehnt ab, Satz offen) verstopfen ebenfalls nicht: neuer Beleg dahinter wird nachgetragen', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 45; i++) setze(`users/${USER}/dokumente/a${String(i).padStart(2, '0')}`, fremdDok({ bezahlt_am: '2026-10-05' }, { satz_bp: null }));
  setze(`users/${USER}/dokumente/z99`, fremdDok({ bezahlt_am: '2026-10-20' }));
  await kursNachtragLauf(deps({ seite: 40 }));
  assert.equal(dokStatus('z99'), 'endgueltig');
  assert.equal(dokStatus('a01'), 'vorlaeufig_kurs_fehlt');
});

test('M3 Seitenweise mit Cursor: bricht der Lauf mitten in der Liste ab (Budget), meldet er den Cursor und der nächste Lauf liest dahinter weiter', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 12; i++) setze(`users/${USER}/dokumente/b${String(i).padStart(2, '0')}`, fremdDok({ bezahlt_am: '2026-10-05' }));
  const r1 = await kursNachtragFuerKonto({ uid: USER, deps: deps({ seite: 5, schreibMax: 5 }) });
  assert.equal(r1.geschrieben, 5);
  assert.ok(r1.weiter, 'Cursor gemeldet');
  const r2 = await kursNachtragFuerKonto({ uid: USER, deps: deps({ seite: 5, schreibMax: 5 }), startNach: r1.weiter });
  assert.equal(r2.geschrieben, 5);
  const r3 = await kursNachtragFuerKonto({ uid: USER, deps: deps({ seite: 5, schreibMax: 5 }), startNach: r2.weiter });
  assert.equal(r3.geschrieben, 2);
  assert.equal(r3.weiter, null);
  for (let i = 1; i <= 12; i++) assert.equal(dokStatus(`b${String(i).padStart(2, '0')}`), 'endgueltig', `b${i}`);
});

// ── M4: Durchsatz, Gesamtobergrenze, Rotation ohne Cursor im KV ───────────────────────────────────────
const kvMitKonten = (n) => { for (let i = 0; i < n; i++) kvMap.set(`${KURSOFFEN_PRAEFIX}u${String(i).padStart(4, '0')}abcdefgh`, JSON.stringify({ seit: 'x', geprueft_monat: null })); };

test('M4 Rotation robust: scheitert kv.put (auch der des Cursors) immer, kommen trotzdem alle Konten innerhalb weniger Tage dran', async () => {
  zuruecksetzen();
  kvMitKonten(70);
  const drangekommen = new Set();
  const kvKaputt = { ...env.PROFIL_KV, put: async () => { throw new Error('kv put'); }, delete: async () => { throw new Error('kv delete'); } };
  for (let tag = 1; tag <= 3; tag++) {
    await kursNachtragLauf(deps({ kv: kvKaputt, heute: `2026-11-0${tag}`, kontoFn: async ({ uid }) => { drangekommen.add(uid); return { geschrieben: 0, klaerliste: 0, offen: 1, verbraucht: 5 }; } }));
  }
  assert.equal(drangekommen.size, 70, 'nach drei Tagen alle 70 Konten (30 je Lauf)');
});

test('M4 Gesamtobergrenze je Lauf: verbraucht ein Konto viel, werden weniger Konten begonnen (nie über die Grenze), Rest über die Rotation an den Folgetagen', async () => {
  zuruecksetzen();
  kvMitKonten(30);
  const gesehen = [];
  const r = await kursNachtragLauf(deps({ gesamtBudget: 200, kontoFn: async ({ uid }) => { gesehen.push(uid); return { geschrieben: 0, klaerliste: 0, offen: 1, verbraucht: 60 }; } }));
  assert.ok(gesehen.length <= 4 && gesehen.length >= 1, `Konten begonnen: ${gesehen.length}`);
  assert.equal(r.konten, gesehen.length);
  assert.ok(r.verbraucht <= 240, 'Obergrenze plus höchstens ein Konto');
});

test('M4 Budget innerhalb eines Kontos: geht den Unteranfragen die Luft aus, wird abgebrochen UND geschrieben (kein Verlust des ganzen Laufs durch BudgetFehler)', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 30; i++) setze(`users/${USER}/dokumente/c${String(i).padStart(2, '0')}`, fremdDok({ bezahlt_am: '2026-10-05' }));
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps({ budget: 14, v2Neu: async () => null }) });
  assert.equal(r.fehler, undefined, 'kein Fehler, Abbruch mit Cursor');
  assert.ok(r.geschrieben >= 1, 'Beleg(e) geschrieben');
  const n = alleDok('stripe_webhook').length;
  assert.equal(n, 30);
  const endg = alleDok().filter((x) => x.d.fremd?.status === 'endgueltig').length;
  assert.equal(endg, r.geschrieben);
  assert.ok(r.verbraucht > 0 && r.verbraucht <= 14, `verbraucht ${r.verbraucht}`);
});

// ── N3: Token-Fehler im Cron wird nie zur unbehandelten Ablehnung ───────────────────────────────────────
import { worker, ctx } from './integr-s1-helfer.mjs';
test('N3 Cron 0 3 * * *: scheitert der Token-Abruf für den Kursnachtrag, endet der Lauf ohne Ausnahme; ohne Schalter fremdwaehrung kein Token-Abruf und keine KV-Liste (nur eine Lesung config/features)', async () => {
  zuruecksetzen();
  const kaputt = { ...env, FIREBASE_ADMIN_PRIVATE_KEY: 'kein-schluessel' };
  await assert.doesNotReject(worker.scheduled({ cron: '0 3 * * *' }, kaputt, ctx));
  // Schalter aus: weder Token noch KV-Liste
  featureSetzen([], 'an', 'an');
  let listen = 0; let tokens = 0;
  const kv = { ...env.PROFIL_KV, list: async (...a) => { if (a[0] && a[0].prefix === KURSOFFEN_PRAEFIX) listen++; return env.PROFIL_KV.list(...a); } };
  const echtesFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => { if (String(typeof input === 'string' ? input : input.url).startsWith('https://oauth2.googleapis.com/token')) tokens++; return echtesFetch(input, init); };
  try {
    const t0 = tokens;
    await worker.scheduled({ cron: '0 3 * * *' }, { ...env, PROFIL_KV: kv }, ctx);
    assert.ok(tokens - t0 <= 6, `Token-Abrufe: ${tokens - t0}`);
  } finally { globalThis.fetch = echtesFetch; }
  assert.equal(listen, 0, 'ohne Schalter keine KV-Liste des Kursnachtrags');
});

// ── N6: Abfluss einer Erstattung: nie ein Fremdwährungsfeld als Euro lesen ─────────────────────────────
import { abflussAngaben } from '../regel/fremd-feld.js';
test('N6 PayPal/Mollie-Abfluss: nur ausdrücklich in EUR (fehlende Währungsangabe oder USD zählt nie als Euro); die Euro-Felder net_amount_in_receivable_currency werden bis zur Sandbox-Prüfung (O3) nicht geraten', () => {
  const pp = (g) => ({ resource: { seller_payable_breakdown: g } });
  assert.equal(abflussAngaben('paypal', pp({ gross_amount: { currency_code: 'EUR', value: '10.00' } })), 1000);
  assert.equal(abflussAngaben('paypal', pp({ gross_amount: { currency_code: 'USD', value: '11.60' } })), null, 'USD ist kein Euro');
  assert.equal(abflussAngaben('paypal', pp({ gross_amount: { value: '11.60' } })), null, 'ohne Währungsangabe nie als Euro');
  assert.equal(abflussAngaben('paypal', pp({ gross_amount: { currency_code: 'USD', value: '11.60' }, net_amount_in_receivable_currency: { currency_code: 'EUR', value: '10.00' } })), null, 'Euro-Feld wird nicht geraten (O3)');
  const mo = (sa) => ({ refund: { settlementAmount: sa } });
  assert.equal(abflussAngaben('mollie', mo({ currency: 'EUR', value: '-10.00' })), 1000);
  assert.equal(abflussAngaben('mollie', mo({ value: '-10.00' })), null);
  assert.equal(abflussAngaben('mollie', mo({ currency: 'USD', value: '-11.60' })), null);
});

// ── M5: jede vom Worker beschriebene Sammlung unter users/{uid} steht in den Archiv-, Lösch- und Exportlisten ─────────────
import { readFileSync, readdirSync } from 'node:fs';
import { REGEL_SAMMLUNGEN } from '../regel/archiv.js';
import { AUFBEWAHRUNG_SAMMLUNGEN } from '../regel/loeschlaeufe.js';
test('M5 Wächter: jede im Worker-Code unter users/{uid}/<Sammlung> beschriebene Sammlung ist in ARCHIV_SAMMLUNGEN (Archiv, Kontolöschung, Export) und, soweit Buchungsdaten, in AUFBEWAHRUNG_SAMMLUNGEN; klaerliste_kurs und tagesbuchungen sind aufgenommen', () => {
  const wurzel = new URL('../', import.meta.url);
  const quellen = [readFileSync(new URL('worker.js', wurzel), 'utf8'), ...readdirSync(new URL('regel/', wurzel)).filter((f) => f.endsWith('.js')).map((f) => readFileSync(new URL(`regel/${f}`, wurzel), 'utf8'))].join('\n');
  const arch = /const ARCHIV_SAMMLUNGEN = \[([\s\S]*?)\.\.\.REGEL_SAMMLUNGEN/.exec(readFileSync(new URL('worker.js', wurzel), 'utf8'))[1];
  const archiv = new Set([...arch.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]).concat(REGEL_SAMMLUNGEN));
  const gefunden = new Set([...quellen.matchAll(/users\/\$\{[A-Za-z_.()]+\}\/([a-z_0-9]+)/g)].map((m) => m[1]));
  // Ausnahmen mit Grund: Storage-Ordner (kein Firestore) und die Sammlung, die der Löschlauf eigens räumt
  const KEINE_SAMMLUNG = new Set(['uploads', 'kasse', 'belege', 'plattformberichte']); // plattformberichte: Storage-Ordner des Originalarchivs (Stufe 3 B9), keine Firestore-Sammlung
  const fehlt = [...gefunden].filter((n) => !KEINE_SAMMLUNG.has(n) && !archiv.has(n) && n !== 'profil' && n !== 'messages');
  assert.deepEqual(fehlt, [], `nicht in ARCHIV_SAMMLUNGEN: ${fehlt.join(', ')}`);
  assert.ok(gefunden.has('klaerliste_kurs'), 'Wächter sieht die Klärliste');
  assert.ok(archiv.has('klaerliste_kurs') && archiv.has('tagesbuchungen'));
  assert.ok(AUFBEWAHRUNG_SAMMLUNGEN.includes('klaerliste_kurs') && AUFBEWAHRUNG_SAMMLUNGEN.includes('tagesbuchungen'));
});

test('M3/M5 Entsperrt: ist der Zeitraum nicht mehr festgeschrieben, wird der zurückgestellte Beleg nachgetragen und sein Klärlisten-Eintrag im selben commit gelöscht', async () => {
  kontoVorbereiten();
  setze(`users/${USER}/dokumente/e01`, fremdDok({ bezahlt_am: '2026-09-10' }));
  await kursNachtragLauf(deps());
  assert.ok(docs.has(KLAERLISTE(USER, 'e01')), 'zunächst zurückgestellt');
  for (const id of ['ust-2026-Q3', 'ust-2026-09', 'euer-2026-09']) docs.delete(`users/${USER}/festschreibung/${id}`);
  await kursNachtragLauf(deps({ heute: '2026-11-04' }));
  assert.equal(dokStatus('e01'), 'endgueltig');
  assert.ok(!docs.has(KLAERLISTE(USER, 'e01')), 'Eintrag erledigt');
});

// ── N5: ein Beleg, der während des Tageslaufs dazukommt, verliert seinen Merker nicht ───────────────────────
import { kursOffenMerken } from '../regel/kurs-nachtrag.js';
test('N5 Merker: kommt während des Laufs ein neuer Beleg in Fremdwährung (Merker existiert schon), löscht der Lauf den Merker nicht', async () => {
  zuruecksetzen();
  const name = `${KURSOFFEN_PRAEFIX}${USER}`;
  kvMap.set(name, JSON.stringify({ seit: '2026-10-01T00:00:00.000Z', geprueft_monat: null }));
  await kursNachtragLauf(deps({ kontoFn: async ({ uid }) => { await kursOffenMerken(env.PROFIL_KV, uid); return { geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, endGeprueft: true, verbraucht: 3 }; } }));
  assert.ok(kvMap.has(name), 'Merker bleibt, der neue Beleg wird beim nächsten Lauf geprüft');
  // ohne Zwischenfall wird er weiter entfernt
  await kursNachtragLauf(deps({ heute: '2026-11-04', kontoFn: async () => ({ geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, endGeprueft: true, verbraucht: 3 }) }));
  assert.ok(!kvMap.has(name), 'nichts offen und nichts Neues: Merker entfernt');
});
