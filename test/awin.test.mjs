// AWIN-Anbindung (Zweig awin, 06.12.2026): regel/awin-normal.js, regel/awin-stand.js, regel/awin-api.js, regel/awin.js.
// Nur synthetische, an der AWIN-Dokumentation orientierte Antworten (kein Testkonto, keine echte AWIN-Anfrage): Feldnamen aus success.awin.com
// „Publisher API GET transactions list“ und help.awin.com/apidocs (list-payments, accounts). Alle Kennungen und Beträge sind erfunden.
// Geprüft: Statuswechsel (pending -> approved -> bezahlt, declined, deleted), Währung (nie umgerechnet), Doppelabruf (gleicher Stand), Fehler 401/403/429/5xx,
// Token ungültig, mehrere Publisher-IDs (nur die gewählte wird abgefragt und gespeichert), Datenschutz (keine Personendaten, Token nie im Klartext), Schalter, Meldungen, Zuordnung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { centAus, transaktionNormalisieren, transaktionenNormalisieren, zahlungNormalisieren, kontenNormalisieren, TRANSAKTION_FELDER } from '../regel/awin-normal.js';
import { leererStand, fensterPlanen, transaktionenAnwenden, zahlungenAnwenden, standFuerApp, betragsArt, zuordnungPruefen, meldungenFaellig, summen } from '../regel/awin-stand.js';
import { transaktionenUrl, AwinFehler, awinGet, tagPlus } from '../regel/awin-api.js';
import { regelAwin, awinCronLauf, cfgPfad, standPfad, verschluesseln, entschluesseln, KV_PRAEFIX } from '../regel/awin.js';
import { REGEL_SAMMLUNGEN } from '../regel/archiv.js';
import { AUFBEWAHRUNG_SAMMLUNGEN } from '../regel/loeschlaeufe.js';

const UID = 'nutzerAwin000000000000001';
const TOKEN = 'synthetisch-awin-token-0123456789abcdefABCDEF';
const SCHLUESSEL = 'test-token-encryption-key-nur-fuer-tests';
const PUB = '45628';
const PUB2 = '77001';
const JETZT = '2026-12-06T09:30:00.000Z';
const HEUTE = '2026-12-06';

// ── synthetische AWIN-Daten ─────────────────────────────────────────────────────────────
// Vollständige Transaktion wie in der Beispielantwort der Doku, mit allen Feldern, die NICHT gespeichert werden dürfen (Personen-/Klickdaten).
function tx(id, { status = 'pending', betrag = 12.5, waehrung = 'EUR', tag = '2026-11-20', validiert = null, bezahlt = false, zahlung = 0, adv = 1001 } = {}) {
  return {
    id, url: 'https://beispiel-publisher.example/seite', advertiserId: adv, publisherId: Number(PUB), commissionSharingPublisherId: null, siteName: 'Beispielseite',
    commissionStatus: status, commissionAmount: { amount: betrag, currency: waehrung }, saleAmount: { amount: 250.0, currency: waehrung },
    ipHash: '9f86d081884c7d659a2feaa0c55ad015', customerCountry: 'DE', clickRefs: { clickRef: 'kundin-anna-mueller', clickRef2: 'mail@beispiel.de' },
    clickDate: `${tag}T10:00:00`, transactionDate: `${tag}T11:22:00`, validationDate: validiert ? `${validiert}T08:00:00` : null, type: 'Sale',
    declineReason: status === 'declined' ? 'Bestellung von Frau Muster storniert' : null, voucherCodeUsed: true, voucherCode: 'ANNA10', lapseTime: 4920,
    amended: false, amendReason: null, oldSaleAmount: null, oldCommissionAmount: null, clickDevice: 'iPhone', transactionDevice: 'iPhone', publisherUrl: 'https://beispiel.example/',
    advertiserCountry: 'DE', orderRef: 'BESTELLUNG-4711', customParameters: [{ key: 'kunde', value: 'Max Mustermann' }], transactionParts: [], paidToPublisher: bezahlt, paymentId: zahlung,
    transactionQueryId: 0, originalSaleAmount: null,
  };
}
const PERSONEN_TEXTE = ['kundin-anna-mueller', 'mail@beispiel.de', '9f86d081884c7d659a2feaa0c55ad015', 'BESTELLUNG-4711', 'Max Mustermann', 'ANNA10', 'Frau Muster', 'iPhone', 'beispiel-publisher.example', 'Beispielseite'];

// Attrappe der AWIN-API. Szenario: transaktionen (Rohobjekte), zahlungen, konten, fehler(url) -> Response|null
function fakeAwin(szenario) {
  const aufrufe = [];
  const json = (o, status = 200, kopf = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...kopf } });
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    aufrufe.push({ url: String(url), auth: init && init.headers && init.headers.Authorization, pfad: u.pathname, q: Object.fromEntries(u.searchParams) });
    if (szenario.fehler) { const r = szenario.fehler(u); if (r) return r; }
    if ((init.headers.Authorization || '') !== `Bearer ${szenario.token || TOKEN}`) return json({ error: 'unauthorized' }, 401);
    if (u.pathname === '/accounts') return json({ userId: 1, accounts: szenario.konten || [{ accountId: Number(PUB), accountName: 'Mein Blog', accountType: 'publisher', userRole: 'Full Access' }] });
    const mt = /^\/publishers\/(\d+)\/transactions\/$/.exec(u.pathname);
    if (mt) {
      const von = u.searchParams.get('startDate').slice(0, 10);
      const bis = u.searchParams.get('endDate').slice(0, 10);
      const art = u.searchParams.get('dateType');
      const liste = (szenario.transaktionen || []).filter((t) => t.publisherId === Number(mt[1])).filter((t) => {
        const d = (art === 'validation' ? t.validationDate : t.transactionDate);
        return d && d.slice(0, 10) >= von && d.slice(0, 10) <= bis;
      });
      return json(liste);
    }
    const mz = /^\/public\/v1\/publishers\/(\d+)\/payments$/.exec(u.pathname);
    if (mz) {
      if (szenario.zahlungen403) return json({ code: 'FORBIDDEN' }, 403);
      return json({ total: (szenario.zahlungen || []).length, offset: 0, limit: 25, results: szenario.zahlungen || [] });
    }
    return json({}, 404);
  };
  return { fetchFn, aufrufe };
}

const env = { TOKEN_ENCRYPTION_KEY: SCHLUESSEL };
function kvAttrappe() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
function umgebung(szenario = {}, { feature = 'an', jetzt = JETZT, heute = HEUTE } = {}) {
  const fs = fakeFirestore();
  if (feature) fs.setze('config/features', { kern_max: 'an', features: { awin: feature } });
  const awin = fakeAwin(szenario);
  const kv = kvAttrappe();
  const uhr = { jetzt, heute };
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', awinFetch: awin.fetchFn, kv, jetzt: () => uhr.jetzt, heute: () => uhr.heute, tokenSchluessel: SCHLUESSEL };
  const rufe = async (body) => { const r = await regelAwin({ userId: UID, ...body }, env, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, awin, kv, deps, rufe, uhr };
}
const verbinde = (u, extra = {}) => u.rufe({ aktion: 'verbinden', awin_token: TOKEN, publisher_id: PUB, hinweis_alle_konten: true, ...extra });

// ── rein: Normalisierung ─────────────────────────────────────────────────────────────────
test('centAus: Zahl und Text, Rundung ab der dritten Stelle, Unsinn = null', () => {
  assert.equal(centAus(12.5), 1250);
  assert.equal(centAus('125.50'), 12550);
  assert.equal(centAus('0.285'), 29);
  assert.equal(centAus(0.285), 29);
  assert.equal(centAus('-3.10'), -310);
  assert.equal(centAus(19.99), 1999);
  assert.equal(centAus('12,50'), null);
  assert.equal(centAus(NaN), null);
  assert.equal(centAus(null), null);
});

test('Datenschutz: eine Transaktion behält nur die Positivliste; keine Klick-, Kunden- oder Bestelldaten', () => {
  const r = transaktionNormalisieren(tx(900001, { status: 'approved', validiert: '2026-11-25' }));
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.t).sort(), [...TRANSAKTION_FELDER].sort());
  assert.deepEqual(r.t, { id: '900001', s: 'a', c: 1250, w: 'EUR', t: '2026-11-20', v: '2026-11-25', bz: false, z: null, a: '1001' });
  const text = JSON.stringify(r.t);
  for (const p of PERSONEN_TEXTE) assert.ok(!text.includes(p), p);
});

test('Normalisierung fail-closed: unbekannter Status, fehlender Betrag oder Tag = unlesbar; keine Liste = null', () => {
  assert.equal(transaktionNormalisieren({ ...tx(1), commissionStatus: 'paid' }).ok, false);
  assert.equal(transaktionNormalisieren({ ...tx(1), commissionAmount: { amount: 'x', currency: 'EUR' } }).ok, false);
  assert.equal(transaktionNormalisieren({ ...tx(1), transactionDate: null }).ok, false);
  const n = transaktionenNormalisieren([tx(1), { kaputt: true }]);
  assert.equal(n.transaktionen.length, 1);
  assert.equal(n.unlesbar, 1);
  assert.equal(transaktionenNormalisieren({ fehler: 'x' }), null);
});

test('Zahlung und Konten: unbekannte Zahlungsart ist kein Fehler; Kontenliste nur Publisher', () => {
  assert.deepEqual(zahlungNormalisieren({ paymentId: '9876543', amount: { amount: '125.50', currency: 'EUR' }, processingDate: '2026-11-15', periodEnd: '2026-10-31', paymentMethod: 'NEU_2027' }),
    { id: '9876543', cent: 12550, w: 'EUR', tag: '2026-11-15', ende: '2026-10-31', methode: 'NEU_2027' });
  assert.equal(zahlungNormalisieren({ paymentId: 'abc', amount: { amount: '1', currency: 'EUR' }, processingDate: '2026-11-15' }), null);
  const k = kontenNormalisieren({ accounts: [{ accountId: 1, accountName: 'A', accountType: 'advertiser' }, { accountId: 2, accountName: 'B<script>', accountType: 'publisher', userRole: 'Full Access' }] });
  assert.deepEqual(k, [{ id: '2', name: 'Bscript', rolle: 'Full Access' }]);
  assert.equal(kontenNormalisieren('kaputt'), null);
});

test('API: Token nur im Kopf, Fenster höchstens 31 Tage, Fehlerarten aus dem Status', async () => {
  const url = transaktionenUrl(PUB, '2026-11-01', '2026-12-01');
  assert.ok(!url.includes('accessToken'));
  assert.match(url, /startDate=2026-11-01T00%3A00%3A00/);
  assert.match(url, /timezone=Europe%2FBerlin/);
  assert.throws(() => transaktionenUrl(PUB, '2026-11-01', '2026-12-02'), /Fenster/);
  for (const [status, art] of [[401, 'TOKEN_UNGUELTIG'], [403, 'KEIN_ZUGRIFF'], [404, 'NICHT_GEFUNDEN'], [429, 'AWIN_LIMIT'], [500, 'AWIN_NICHT_ERREICHBAR'], [503, 'AWIN_NICHT_ERREICHBAR']]) {
    await assert.rejects(awinGet('https://api.awin.com/x', TOKEN, async () => new Response('{}', { status, headers: { 'Retry-After': '120' } })), (e) => e instanceof AwinFehler && e.art === art && (status !== 429 || e.wartenSek === 120));
  }
  await assert.rejects(awinGet('https://api.awin.com/x', TOKEN, async () => { throw new Error('netz'); }), (e) => e.art === 'AWIN_NICHT_ERREICHBAR');
  await assert.rejects(awinGet('https://api.awin.com/x', TOKEN, async () => new Response('kein json', { status: 200 })), (e) => e.art === 'AWIN_ANTWORT_UNBEKANNT');
});

// ── rein: Stand ──────────────────────────────────────────────────────────────────────────
const n = (roh) => transaktionNormalisieren(roh).t;
test('Statuswechsel: pending -> approved -> bezahlt; declined und deleted fallen aus „erwartet“', () => {
  const s = leererStand(PUB, JETZT);
  transaktionenAnwenden(s, [n(tx(1)), n(tx(2, { betrag: 5 })), n(tx(3, { betrag: 7 }))], HEUTE);
  assert.deepEqual(summen(s).erwartet.EUR, { offen_cent: 2450, offen_anzahl: 3, bestaetigt_cent: 0, bestaetigt_anzahl: 0 });
  transaktionenAnwenden(s, [n(tx(1, { status: 'approved', validiert: '2026-11-28' })), n(tx(2, { status: 'declined', betrag: 5, validiert: '2026-11-28' })), n(tx(3, { status: 'deleted', betrag: 7 }))], HEUTE);
  assert.deepEqual(summen(s).erwartet.EUR, { offen_cent: 0, offen_anzahl: 0, bestaetigt_cent: 1250, bestaetigt_anzahl: 1 });
  assert.deepEqual(summen(s).abgelehnt.EUR, { cent: 500, anzahl: 1 });
  assert.equal(Object.keys(s.offen).length + Object.keys(s.abgelehnt).length, 2, 'gelöscht verschwindet ganz');
  transaktionenAnwenden(s, [n(tx(1, { status: 'approved', validiert: '2026-11-28', bezahlt: true, zahlung: 555 }))], HEUTE);
  assert.equal(summen(s).erwartet.EUR, undefined, 'nichts mehr erwartet');
  assert.deepEqual(s.bezahlt.t1, { z: '555', c: 1250, w: 'EUR', t: '2026-11-20' });
});

test('Währung: Summen je Währung, nie umgerechnet', () => {
  const s = leererStand(PUB, JETZT);
  transaktionenAnwenden(s, [n(tx(1, { betrag: 10, waehrung: 'GBP' })), n(tx(2, { betrag: 3 }))], HEUTE);
  const e = summen(s).erwartet;
  assert.equal(e.GBP.offen_cent, 1000);
  assert.equal(e.EUR.offen_cent, 300);
});

test('Fensterplanung: Erstabruf drei Fenster zu höchstens 31 Tagen; danach neu, Status und Nachprüfen', () => {
  const s = leererStand(PUB, JETZT);
  const p = fensterPlanen(s, HEUTE);
  assert.equal(p.length, 3);
  assert.equal(p[0].von, tagPlus(HEUTE, -92));
  assert.equal(p[2].bis, HEUTE);
  for (const f of p) assert.doesNotThrow(() => transaktionenUrl(PUB, f.von, f.bis, f.art));
  s.cursor_t = '2026-12-01'; s.cursor_v = '2026-12-01';
  s.offen.t9 = { s: 'a', c: 100, w: 'EUR', t: '2026-08-01', v: '2026-09-01', a: null };
  const q = fensterPlanen(s, HEUTE);
  assert.deepEqual(q.map((f) => [f.art, f.zweck, f.von, f.bis]), [['transaction', 'neu', '2026-11-29', HEUTE], ['validation', 'status', '2026-11-29', HEUTE], ['validation', 'nachpruefen', '2026-09-01', '2026-10-01']]);
});

test('Betragsart und Zuordnungsprüfung: gleich, plus 19 %, sonst Abweichung', () => {
  assert.equal(betragsArt(10000, 10000), 'gleich');
  assert.equal(betragsArt(11900, 10000), 'plus19');
  assert.equal(betragsArt(10500, 10000), 'unklar');
  assert.deepEqual(zuordnungPruefen({ cent: 10000 }, 10001), { passt: true, art: 'gleich' });
  assert.deepEqual(zuordnungPruefen({ cent: 10000 }, 11900), { passt: true, art: 'plus19' });
  assert.equal(zuordnungPruefen({ cent: 10000 }, 9000).passt, false);
});

// ── Endpunkt und Abruf ───────────────────────────────────────────────────────────────────
const SZENARIO = () => ({
  transaktionen: [tx(1001, { tag: '2026-11-20' }), tx(1002, { status: 'approved', tag: '2026-10-05', validiert: '2026-11-02' }), tx(1003, { status: 'declined', tag: '2026-10-10', validiert: '2026-11-01' }),
    tx(1004, { status: 'approved', tag: '2026-09-10', validiert: '2026-10-15', bezahlt: true, zahlung: 9000001, betrag: 40 }), tx(1005, { tag: '2026-11-30', betrag: 3.33, waehrung: 'GBP' })],
  zahlungen: [{ paymentId: '9000001', amount: { amount: '40.00', currency: 'EUR' }, processingDate: '2026-11-01', periodEnd: '2026-10-31', paymentMethod: 'SEPA' }],
});

test('Schalter fehlt oder aus: 503 für alles außer trennen; nichts an AWIN', async () => {
  for (const feature of [null, 'aus']) {
    const u = umgebung(SZENARIO(), { feature });
    assert.equal((await u.rufe({ aktion: 'status' })).status, 503);
    assert.equal((await verbinde(u)).status, 503);
    assert.equal((await u.rufe({ aktion: 'trennen' })).status, 200);
    assert.equal(u.awin.aufrufe.length, 0);
  }
});

test('Verbinden: Hinweis „gilt für alle Konten“ Pflicht, Token verschlüsselt, nur gewählte Publisher-ID gespeichert und abgefragt; Erstabruf liefert „erwartet“', async () => {
  const sz = SZENARIO();
  sz.konten = [{ accountId: Number(PUB), accountName: 'Mein Blog', accountType: 'publisher' }, { accountId: Number(PUB2), accountName: 'Zweitseite', accountType: 'publisher' }];
  sz.transaktionen.push({ ...tx(2001), publisherId: Number(PUB2) });
  const u = umgebung(sz);
  assert.equal((await verbinde(u, { hinweis_alle_konten: false })).json.fehler[0].code, 'HINWEIS_FEHLT');
  const k = await u.rufe({ aktion: 'konten', awin_token: TOKEN });
  assert.deepEqual(k.json.konten, [{ id: PUB, name: 'Mein Blog' }, { id: PUB2, name: 'Zweitseite' }]);
  assert.equal(u.fs.log.commits, 0, 'Kontenliste wird nie gespeichert');
  assert.equal((await verbinde(u, { publisher_id: '99999' })).json.fehler[0].code, 'PUBLISHER_NICHT_IM_TOKEN');
  const r = await verbinde(u);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.verbunden, true);
  const cfg = u.fs.lies(cfgPfad(UID));
  assert.equal(cfg.publisher_id, PUB);
  assert.ok(!JSON.stringify(cfg).includes(TOKEN), 'Token nie im Klartext');
  assert.equal(await entschluesseln(cfg.token_ct, cfg.token_iv, SCHLUESSEL), TOKEN);
  assert.ok(!JSON.stringify(cfg).includes('Zweitseite') && !JSON.stringify(cfg).includes(PUB2), 'andere Konten nicht gespeichert');
  for (const a of u.awin.aufrufe.filter((x) => x.pfad.includes('/publishers/'))) assert.ok(a.pfad.includes(`/publishers/${PUB}/`), `nur gewählte ID: ${a.pfad}`);
  for (const a of u.awin.aufrufe) { assert.ok(!a.url.includes(TOKEN), 'Token nie in der Adresse'); assert.equal(a.auth, `Bearer ${TOKEN}`); }
  assert.ok(!JSON.stringify(r.json).includes(TOKEN));
  const st = r.json.stand;
  assert.deepEqual(st.erwartet.EUR, { offen_cent: 1250, offen_anzahl: 1, bestaetigt_cent: 1250, bestaetigt_anzahl: 1 });
  assert.equal(st.erwartet.GBP.offen_cent, 333);
  assert.deepEqual(st.abgelehnt.EUR, { cent: 1250, anzahl: 1 });
  assert.equal(st.zahlungen.length, 1);
  assert.equal(st.zahlungen[0].provision_cent, 4000);
  assert.equal(st.zahlungen[0].betrags_art, 'gleich');
  assert.equal(u.kv.m.get(KV_PRAEFIX + UID), '1');
  assert.ok(!JSON.stringify(u.fs.lies(standPfad(UID))).includes('2001'), 'Transaktion der anderen Publisher-ID nie gelesen');
});

test('Datenschutz: im gesamten Speicher (Firestore) keine Personen-, Klick- oder Bestelldaten und kein Klartext-Token', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  u.uhr.jetzt = '2026-12-20T09:30:00.000Z'; u.uhr.heute = '2026-12-20';
  await u.rufe({ aktion: 'jetzt_abrufen' });
  const alles = JSON.stringify([...u.fs.docs.entries()]);
  for (const p of [...PERSONEN_TEXTE, TOKEN, 'Mein Blog']) assert.ok(!alles.includes(p), `gespeichert: ${p}`);
  const stand = u.fs.lies(standPfad(UID));
  for (const t of Object.values(stand.offen)) assert.deepEqual(Object.keys(t).sort(), ['a', 'c', 's', 't', 'v', 'w']);
});

test('Doppelabruf: zweimal derselbe Abruf ergibt denselben Stand (keine doppelten Beträge)', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  u.uhr.jetzt = '2026-12-06T10:00:00.000Z';
  const a = await u.rufe({ aktion: 'jetzt_abrufen' });
  u.uhr.jetzt = '2026-12-06T10:10:00.000Z';
  const b = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const ohneZeit = (s) => ({ ...s, stand_am: null });
  assert.deepEqual(ohneZeit(b.json.stand), ohneZeit(a.json.stand));
  assert.deepEqual(a.json.stand.erwartet.EUR, { offen_cent: 1250, offen_anzahl: 1, bestaetigt_cent: 1250, bestaetigt_anzahl: 1 });
});

test('„Jetzt abrufen“ höchstens alle 5 Minuten (429 mit Wartezeit), ohne AWIN-Aufruf', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  await u.rufe({ aktion: 'jetzt_abrufen' });
  const vorher = u.awin.aufrufe.length;
  u.uhr.jetzt = '2026-12-06T09:32:00.000Z';
  const r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(r.status, 429);
  assert.equal(r.json.fehler[0].code, 'ABRUF_WARTEN');
  assert.ok(r.json.warten_sek > 0 && r.json.warten_sek <= 300);
  assert.equal(u.awin.aufrufe.length, vorher);
});

test('Statuswechsel über zwei Abrufe: aus pending wird approved, dann bezahlt mit neuer Zahlung', async () => {
  const sz = { transaktionen: [tx(3001, { tag: '2026-11-20', betrag: 20 })], zahlungen: [] };
  const u = umgebung(sz);
  await verbinde(u);
  // AWIN bestätigt am 2026-12-10
  sz.transaktionen = [tx(3001, { tag: '2026-11-20', betrag: 20, status: 'approved', validiert: '2026-12-10' })];
  u.uhr.jetzt = '2026-12-11T09:30:00.000Z'; u.uhr.heute = '2026-12-11';
  let r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.deepEqual(r.json.stand.erwartet.EUR, { offen_cent: 0, offen_anzahl: 0, bestaetigt_cent: 2000, bestaetigt_anzahl: 1 });
  // Auszahlung am 2026-12-15 (Periode bis 2026-12-14); die Provision trägt jetzt paidToPublisher und paymentId
  sz.transaktionen = [tx(3001, { tag: '2026-11-20', betrag: 20, status: 'approved', validiert: '2026-12-10', bezahlt: true, zahlung: 9100001 })];
  sz.zahlungen = [{ paymentId: '9100001', amount: { amount: '23.80', currency: 'EUR' }, processingDate: '2026-12-15', periodEnd: '2026-12-14', paymentMethod: 'SEPA' }];
  u.uhr.jetzt = '2026-12-16T09:30:00.000Z'; u.uhr.heute = '2026-12-16';
  r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(r.json.stand.erwartet.EUR, undefined, 'bezahlt: nicht mehr erwartet');
  assert.equal(r.json.stand.zahlungen[0].provision_cent, 2000);
  assert.equal(r.json.stand.zahlungen[0].betrags_art, 'plus19', 'Auszahlung = Provision + 19 %');
});

test('Token ungültig (401): Fehler im Stand, Meldung „Verbindung prüfen“, nichts gebucht; Cron wartet einen Tag', async () => {
  const sz = SZENARIO();
  const u = umgebung(sz);
  await verbinde(u);
  sz.token = 'anderer-token-nach-loeschung-0000000000';
  u.uhr.jetzt = '2026-12-06T12:00:00.000Z';
  const r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(r.status, 200);
  assert.equal(r.json.abruf.fehler, 'TOKEN_UNGUELTIG');
  assert.match(r.json.abruf.meldung, /neuen/);
  const st = u.fs.lies(standPfad(UID));
  assert.equal(st.fehler.code, 'TOKEN_UNGUELTIG');
  assert.ok(st.warten_bis > u.uhr.jetzt);
  const meldungen = u.fs.pfade(`users/${UID}/plattform_meldungen/`).map((p) => u.fs.lies(p));
  assert.equal(meldungen.filter((m) => m.art === 'awin_verbindung').length, 1);
  assert.equal(u.fs.pfade(`users/${UID}/dokumente/`).length, 0, 'nie gebucht');
  // Cron im Wartezeitraum: kein AWIN-Aufruf
  const vorher = u.awin.aufrufe.length;
  await awinCronLauf(u.deps);
  assert.equal(u.awin.aufrufe.length, vorher);
});

test('429 von AWIN: Abbruch, Wartezeit aus Retry-After (mindestens 60 s), bisheriger Stand bleibt', async () => {
  const sz = SZENARIO();
  const u = umgebung(sz);
  await verbinde(u);
  const vorher = u.fs.lies(standPfad(UID));
  sz.fehler = (url) => (url.pathname.includes('/transactions/') ? new Response('{}', { status: 429, headers: { 'Retry-After': '30' } }) : null);
  u.uhr.jetzt = '2026-12-06T12:00:00.000Z';
  const r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(r.json.abruf.fehler, 'AWIN_LIMIT');
  const st = u.fs.lies(standPfad(UID));
  assert.equal(st.warten_bis, '2026-12-06T12:01:00.000Z');
  assert.deepEqual(st.offen, vorher.offen);
  assert.equal(u.fs.pfade(`users/${UID}/plattform_meldungen/`).filter((p) => u.fs.lies(p).art === 'awin_verbindung').length, 0, '429 ist keine Verbindungsstörung');
});

test('AWIN nicht erreichbar (503) und unbekannte Antwortform: nichts geändert, Fehler gemerkt', async () => {
  for (const kaputt of [() => new Response('{}', { status: 503 }), () => new Response(JSON.stringify({ unerwartet: true }), { status: 200 })]) {
    const sz = SZENARIO();
    const u = umgebung(sz);
    await verbinde(u);
    const vorher = u.fs.lies(standPfad(UID)).offen;
    sz.fehler = (url) => (url.pathname.includes('/transactions/') ? kaputt() : null);
    u.uhr.jetzt = '2026-12-06T12:00:00.000Z';
    const r = await u.rufe({ aktion: 'jetzt_abrufen' });
    assert.ok(['AWIN_NICHT_ERREICHBAR', 'AWIN_ANTWORT_UNBEKANNT'].includes(r.json.abruf.fehler));
    assert.deepEqual(u.fs.lies(standPfad(UID)).offen, vorher);
  }
});

test('Rolle ohne „Full Access“: Auszahlungen nicht lesbar (403), Provisionen trotzdem da', async () => {
  const sz = SZENARIO(); sz.zahlungen403 = true;
  const u = umgebung(sz);
  const r = await verbinde(u);
  assert.equal(r.json.abruf.fehler, null);
  assert.equal(r.json.stand.zahlungen_lesbar, false);
  assert.equal(r.json.stand.erwartet.EUR.offen_cent, 1250);
});

test('Mehrere Publisher-IDs: Wechsel auf eine andere ID verwirft den alten Stand; nur die neue ID wird abgefragt', async () => {
  const sz = SZENARIO();
  sz.konten = [{ accountId: Number(PUB), accountName: 'A', accountType: 'publisher' }, { accountId: Number(PUB2), accountName: 'B', accountType: 'publisher' }];
  sz.transaktionen.push({ ...tx(2001, { betrag: 99 }), publisherId: Number(PUB2) });
  const u = umgebung(sz);
  await verbinde(u);
  u.awin.aufrufe.length = 0;
  const r = await verbinde(u, { publisher_id: PUB2 });
  assert.equal(r.json.publisher_id, PUB2);
  assert.deepEqual(r.json.stand.erwartet, { EUR: { offen_cent: 9900, offen_anzahl: 1, bestaetigt_cent: 0, bestaetigt_anzahl: 0 } });
  for (const a of u.awin.aufrufe.filter((x) => x.pfad.includes('/publishers/'))) assert.ok(a.pfad.includes(`/publishers/${PUB2}/`));
  assert.equal(u.fs.lies(cfgPfad(UID)).publisher_id, PUB2);
});

test('Zuordnung Auszahlung ↔ Beleg: nur Einnahme, Betrag muss passen (sonst Bestätigung), ein Beleg nur einmal, Meldung wird erledigt', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  // 20 Tage später: Auszahlung vom 01.11. ist ohne Beleg -> Meldung
  u.uhr.jetzt = '2026-12-07T09:30:00.000Z'; u.uhr.heute = '2026-12-07';
  await u.rufe({ aktion: 'jetzt_abrufen' });
  const mPfade = () => u.fs.pfade(`users/${UID}/plattform_meldungen/`).map((p) => u.fs.lies(p)).filter((m) => m.art === 'awin_auszahlung_offen');
  assert.equal(mPfade().length, 1);
  assert.deepEqual({ ref: mPfade()[0].ref, betrag: mPfade()[0].betrag_cent, tag: mPfade()[0].tag, weg: mPfade()[0].weg }, { ref: '9000001', betrag: 4000, tag: '2026-11-01', weg: 'gutschrift_zuordnen' });
  u.fs.setze(`users/${UID}/dokumente/ausgabe1`, { typ: 'rechnung_eingehend', betrag: 40 });
  u.fs.setze(`users/${UID}/dokumente/gutschrift1`, { typ: 'rechnung_ausgehend', betrag: 47.6, absender: 'AWIN AG' });
  u.fs.setze(`users/${UID}/dokumente/falsch1`, { typ: 'rechnung_ausgehend', betrag: 30 });
  assert.equal((await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000001', beleg_id: 'ausgabe1' })).json.fehler[0].code, 'BELEG_KEINE_EINNAHME');
  const ab = await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000001', beleg_id: 'falsch1' });
  assert.equal(ab.status, 409); assert.equal(ab.json.fehler[0].code, 'BETRAG_WEICHT_AB');
  const ok = await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000001', beleg_id: 'gutschrift1' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.stand.zahlungen[0].beleg_id, 'gutschrift1');
  assert.equal(mPfade()[0].status, 'erledigt');
  // Abruf danach behält die Zuordnung; keine neue Meldung
  u.uhr.jetzt = '2026-12-08T09:30:00.000Z'; u.uhr.heute = '2026-12-08';
  const r = await u.rufe({ aktion: 'jetzt_abrufen' });
  assert.equal(r.json.stand.zahlungen[0].beleg_id, 'gutschrift1');
  assert.equal(mPfade().length, 1);
  assert.equal(mPfade()[0].status, 'erledigt');
  // Lösen
  const l = await u.rufe({ aktion: 'zuordnung_loesen', zahlung_id: '9000001' });
  assert.equal(l.json.stand.zahlungen[0].beleg_id, null);
  // mit Bestätigung auch abweichend
  const best = await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000001', beleg_id: 'falsch1', abweichung_bestaetigt: true });
  assert.equal(best.json.stand.zahlungen[0].abweichung_bestaetigt, true);
  assert.equal(u.fs.lies(`users/${UID}/dokumente/falsch1`).betrag, 30, 'Beleg unverändert, nichts gebucht');
});

test('Meldung erst nach 14 Tagen ohne Beleg', () => {
  const s = leererStand(PUB, JETZT);
  zahlungenAnwenden(s, [{ id: '1', cent: 100, w: 'EUR', tag: '2026-11-30', ende: null, methode: 'SEPA' }]);
  assert.equal(meldungenFaellig(s, '2026-12-13').length, 0);
  assert.equal(meldungenFaellig(s, '2026-12-14').length, 1);
});

test('Trennen: Schlüssel und Stand gelöscht, Abrufliste ausgetragen, Belege bleiben; Cron fragt danach nichts mehr ab', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  u.fs.setze(`users/${UID}/dokumente/gutschrift1`, { typ: 'rechnung_ausgehend', betrag: 40 });
  const r = await u.rufe({ aktion: 'trennen' });
  assert.equal(r.status, 200);
  assert.equal(u.fs.lies(cfgPfad(UID)), null);
  assert.equal(u.fs.lies(standPfad(UID)), null);
  assert.ok(u.fs.lies(`users/${UID}/dokumente/gutschrift1`));
  assert.ok(!u.kv.m.has(KV_PRAEFIX + UID));
  const vorher = u.awin.aufrufe.length;
  await awinCronLauf(u.deps);
  assert.equal(u.awin.aufrufe.length, vorher);
  assert.equal((await u.rufe({ aktion: 'status' })).json.verbunden, false);
});

test('Cron: holt nur mit Schalter an; Konto ohne Schlüssel wird ausgetragen', async () => {
  const u = umgebung(SZENARIO());
  await verbinde(u);
  u.fs.setze('config/features', { kern_max: 'an', features: { awin: 'aus' } });
  const vorher = u.awin.aufrufe.length;
  u.uhr.jetzt = '2026-12-06T15:00:00.000Z';
  await awinCronLauf(u.deps);
  assert.equal(u.awin.aufrufe.length, vorher, 'Schalter aus: kein Abruf');
  u.fs.setze('config/features', { kern_max: 'an', features: { awin: 'an' } });
  const r = await awinCronLauf(u.deps);
  assert.equal(r.konten, 1);
  assert.ok(u.awin.aufrufe.length > vorher);
  u.fs.loesche(cfgPfad(UID));
  await awinCronLauf(u.deps);
  assert.ok(!u.kv.m.has(KV_PRAEFIX + UID));
});

test('Verschlüsselung gleich dem Worker-Verfahren (SHA-256 über den Schlüssel, AES-GCM): Rundweg und falscher Schlüssel scheitert', async () => {
  const { ct, iv } = await verschluesseln(TOKEN, SCHLUESSEL);
  assert.equal(await entschluesseln(ct, iv, SCHLUESSEL), TOKEN);
  await assert.rejects(entschluesseln(ct, iv, 'anderer'));
});

test('Archiv-, Lösch- und Exportlisten: awin_stand ist dabei, aber keine Aufbewahrungssammlung', () => {
  assert.ok(REGEL_SAMMLUNGEN.includes('awin_stand'));
  assert.ok(!AUFBEWAHRUNG_SAMMLUNGEN.includes('awin_stand'));
});

test('App-Ausgabe enthält keine Transaktions- oder Programmkennungen', async () => {
  const u = umgebung(SZENARIO());
  const r = await verbinde(u);
  const text = JSON.stringify(r.json);
  for (const id of ['1001', '1002', '1003', '1005']) assert.ok(!new RegExp(`"t?${id}"`).test(text), id);
  assert.ok(!text.includes('advertiser'));
  assert.ok(standFuerApp(leererStand(PUB, JETZT)).zahlungen.length === 0);
});

// ── Gegenlesung 06.12.2026 ───────────────────────────────────────────────────────────────
test('Gegenlesung: Fremdwährung passt nie automatisch zu einem Euro-Beleg (nie umgerechnet), nur mit Bestätigung', async () => {
  assert.deepEqual(zuordnungPruefen({ cent: 4000, w: 'GBP' }, 4000), { passt: false, art: 'waehrung' });
  assert.deepEqual(zuordnungPruefen({ cent: 4000, w: 'EUR' }, 4000), { passt: true, art: 'gleich' });
  const sz = SZENARIO();
  sz.zahlungen = [{ paymentId: '9000002', amount: { amount: '40.00', currency: 'GBP' }, processingDate: '2026-11-01', periodEnd: '2026-10-31', paymentMethod: 'BACS' }];
  const u = umgebung(sz);
  await verbinde(u);
  u.fs.setze(`users/${UID}/dokumente/gutschriftGbp`, { typ: 'rechnung_ausgehend', betrag: 40 });
  const ab = await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000002', beleg_id: 'gutschriftGbp' });
  assert.equal(ab.status, 409);
  assert.equal(ab.json.fehler[0].code, 'BETRAG_WEICHT_AB');
  assert.equal(ab.json.art, 'waehrung');
  const ok = await u.rufe({ aktion: 'zuordnen', zahlung_id: '9000002', beleg_id: 'gutschriftGbp', abweichung_bestaetigt: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.stand.zahlungen[0].abweichung_bestaetigt, true);
});

test('Gegenlesung: keine Weiterleitung mit dem Schlüssel (redirect manual); 3xx = unbekannte Antwort', async () => {
  let init = null;
  await assert.rejects(awinGet('https://api.awin.com/accounts?type=publisher', TOKEN, async (url, i) => { init = i; return new Response(null, { status: 302, headers: { Location: 'https://fremd.example/' } }); }),
    (e) => e instanceof AwinFehler && e.art === 'AWIN_ANTWORT_UNBEKANNT' && e.status === 302 && e.wo === 'konten');
  assert.equal(init.redirect, 'manual');
  assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.ok(!JSON.stringify(init).includes('accessToken'));
});

test('Gegenlesung: Live-Test Schlüssel nur im Kopf — 401 bei Transaktionen direkt nach angenommener Kontenliste wird als Verdacht protokolliert, ohne Schlüssel in Adresse oder Log', async () => {
  const sz = SZENARIO();
  sz.fehler = (url) => (url.pathname.includes('/transactions/') ? new Response('{}', { status: 401 }) : null);
  const u = umgebung(sz);
  const logs = [];
  const alt = { warn: console.warn, error: console.error, log: console.log };
  console.warn = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' ')); console.log = (...a) => logs.push(a.join(' '));
  let r;
  try { r = await verbinde(u); } finally { Object.assign(console, alt); }
  assert.equal(r.status, 200);
  assert.equal(r.json.abruf.fehler, 'TOKEN_UNGUELTIG');
  const text = logs.join('\n');
  assert.match(text, /awin_kopf_verdacht/);
  assert.match(text, /"wo":"transaktionen"/);
  assert.ok(!text.includes(TOKEN), 'Schlüssel nie im Log');
  for (const a of u.awin.aufrufe) assert.ok(!a.url.includes(TOKEN) && !a.url.includes('accessToken'), 'Schlüssel nie in der Adresse');
  assert.ok(!JSON.stringify(r.json).includes(TOKEN));
});
