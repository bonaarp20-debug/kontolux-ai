// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung AV (Opus, 28.11.2026): AV-M1 (Merker der aus-Konten), AV-M2 (Duplikate derselben Erstattung), AV-M3 (Sperre bei Neuzuordnung nach Drift),
// AV-N5 (Mutanten AUS_TAGE, Verbrauch der aus-Konten, AT-N3, Zählerprüfung beim Löschen). Echter Kern, In-Memory-Firestore und KV aus integr-s1-helfer.mjs bzw. regel-fake-firestore.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { kursNachtragLauf, kursNachtragFuerKonto, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { driftStatus } from '../regel/drift.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { zuruecksetzen, USER, featureSetzen, kvMap, env, docs, api, config, post, S, stripeSigniert } from './integr-s1-helfer.mjs';

const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const lies = (pfad) => (docs.has(pfad) ? dekodiereFelder(docs.get(pfad)) : null);
const tagText = (t) => new Date(Date.UTC(2026, 10, 1 + t)).toISOString().slice(0, 10);
const uidVon = (i, p = 'u') => `${p}${String(i).padStart(4, '0')}abcdefgh`;
const merkerNamen = () => [...kvMap.keys()].filter((k) => k.startsWith(KURSOFFEN_PRAEFIX));
const deps = (extra = {}) => ({ token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-03', jetzt: '2026-11-03T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: () => null, ...extra });
// Konten 'z...' arbeiten (offen), alle anderen sind aus: Der Notaus-Schutz (alle Konten eines Laufs aus) greift damit nicht, wie bei einer neuen AGB-Fassung mit einzelnen Nutzern, die zustimmen
const ausKonto = async ({ uid } = {}) => (uid && uid.startsWith('z') ? { geschrieben: 0, klaerliste: 0, offen: 1, warten: 0, verbraucht: 5 } : { aus: true, grund: 'agb', geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, verbraucht: 2 });
const vorlaeufig = (uid, id = 'v001') => setze(`users/${uid}/dokumente/${id}`, { typ: 'rechnung_ausgehend', betrag: 59.5, bezahlt: true, bezahlt_am: '2026-09-15', quelle: 'stripe_webhook', fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, status: 'vorlaeufig_kurs_fehlt' } });
function konten(n, { mitBeleg = false, aus_seit = tagText(0), extra = {} } = {}) {
  zuruecksetzen();
  for (let i = 0; i < n; i++) {
    const uid = uidVon(i);
    kvMap.set(`${KURSOFFEN_PRAEFIX}${uid}`, JSON.stringify({ seit: 'x', n: 3, ...(aus_seit ? { aus_seit } : {}), ...extra }));
    if (mitBeleg) vorlaeufig(uid);
  }
  kvMap.set(`${KURSOFFEN_PRAEFIX}${uidVon(0, 'z')}`, '{}'); // ein arbeitendes Konto
}

// ── AV-M1: Merker von aus-Konten gehen nicht verloren, solange das Konto vorläufige Belege hat ────────────────
test('AV-M1 neue AGB-Fassung (R3): 40 aus-Konten mit vorläufigen Belegen behalten ihren Merker auch nach 16 Tagen; der Nachtrag holt sie zurück, sobald das Konto wieder zustimmt', async () => {
  konten(40, { mitBeleg: true });
  let geloescht = 0;
  for (let t = 14; t <= 16; t++) geloescht += (await kursNachtragLauf(deps({ heute: tagText(t), kontoFn: ausKonto }))).geloescht;
  assert.equal(geloescht, 0, 'kein Merker gelöscht');
  assert.equal(merkerNamen().length, 41, 'alle 40 Merker der aus-Konten und der des arbeitenden Kontos stehen noch');
});

test('AV-M1 Fehlerkonto hebelt den Notaus-Schutz nicht aus (R2): 29 aus-Konten mit vorläufigen Belegen plus ein Konto mit Fehler im Fenster: kein Merker gelöscht', async () => {
  konten(29, { mitBeleg: true });
  kvMap.set(`${KURSOFFEN_PRAEFIX}${uidVon(0, 'f')}`, '{}');
  const r = await kursNachtragLauf(deps({ heute: tagText(20), kontoFn: async ({ uid }) => (uid.startsWith('f') ? { fehler: 'FirestoreFehler', verbraucht: 1 } : ausKonto()) }));
  assert.equal(r.geloescht, 0);
  assert.equal(merkerNamen().length, 31);
});

test('AV-M1 aus-Konten ohne vorläufige Belege verlieren den Merker nach AUS_TAGE = 14 Tagen (nicht früher); die Prüfung ist eine Abfrage je Konto und wird im Verbrauch gezählt', async () => {
  konten(10);
  const r13 = await kursNachtragLauf(deps({ heute: tagText(13), kontoFn: ausKonto }));
  assert.equal(r13.geloescht, 0, 'Tag 13: noch nicht');
  assert.equal(merkerNamen().length, 11);
  const r14 = await kursNachtragLauf(deps({ heute: tagText(14), kontoFn: ausKonto }));
  assert.equal(r14.geloescht, 10, 'Tag 14: gelöscht');
  assert.deepEqual(merkerNamen(), [KURSOFFEN_PRAEFIX + uidVon(0, 'z')], 'nur das arbeitende Konto bleibt');
  assert.equal(r14.verbraucht, 10 * 2 + 10 * 2 + 5, 'echter Verbrauch der aus-Konten (je 2) plus zwei Abfragen je Löschprüfung (vorläufige Belege, auf den Kurs wartende Erstattungen)');
});

test('AV-M1 gemischt: nur Konten ohne vorläufige Belege werden gelöscht; ein stornierter oder gelöschter vorläufiger Beleg hält den Merker nicht', async () => {
  konten(6);
  vorlaeufig(uidVon(0));
  vorlaeufig(uidVon(1));
  setze(`users/${uidVon(2)}/dokumente/v001`, { typ: 'rechnung_ausgehend', deleted: true, fremd: { status: 'vorlaeufig_kurs_fehlt' } });
  setze(`users/${uidVon(3)}/dokumente/v001`, { typ: 'rechnung_ausgehend', storniert: true, fremd: { status: 'vorlaeufig_kurs_fehlt' } });
  const r = await kursNachtragLauf(deps({ heute: tagText(20), kontoFn: ausKonto }));
  assert.equal(r.geloescht, 4);
  assert.deepEqual(merkerNamen().sort(), [uidVon(0), uidVon(1), uidVon(0, 'z')].map((u) => KURSOFFEN_PRAEFIX + u));
});

test('AV-M1 Fehler bei der Prüfung (Abfrage scheitert): Merker bleibt (im Zweifel nie löschen)', async () => {
  konten(5);
  const r = await kursNachtragLauf(deps({ heute: tagText(20), kontoFn: ausKonto, fetchFn: async () => { throw new Error('kein Netz'); } }));
  assert.equal(r.geloescht, 0);
  assert.equal(merkerNamen().length, 6);
});

test('AV-N5 Zählerprüfung beim Löschen: kommt während des Laufs ein neuer Beleg dazu (Zähler im Merker höher), bleibt der Merker eines aus-Kontos trotz leerer Abfrage stehen', async () => {
  konten(3);
  const r = await kursNachtragLauf(deps({ heute: tagText(20), kontoFn: async ({ uid }) => { kvMap.set(`${KURSOFFEN_PRAEFIX}${uid}`, JSON.stringify({ seit: 'x', n: 4, aus_seit: tagText(0) })); return ausKonto(); } }));
  assert.equal(r.geloescht, 0);
  assert.equal(merkerNamen().length, 4);
});

test('AV-N5 aus-Konten melden ihren echten Verbrauch (nicht das Kontobudget): 29 aus-Konten mit je 2 Unteranfragen und ein arbeitendes mit 5 ergeben genau 63', async () => {
  konten(29, { aus_seit: tagText(0) });
  const r = await kursNachtragLauf(deps({ heute: tagText(1), kontoFn: ausKonto }));
  assert.equal(r.konten, 30);
  assert.equal(r.verbraucht, 29 * 2 + 5);
});

// ── AV-N5: AT-N3, unveränderter Klärlisten-Eintrag wird nicht noch einmal geschrieben ──────────────────────────
// Erreichbar ist der Zweig nur in der Prüfung der endgültigen Belege (dort gibt es kein Zurückstellen): geänderter Kursmonat, neuer Zeitraum festgeschrieben.
test('AV-N5 AT-N3: endgültiger Beleg mit geändertem Kursmonat in festgeschriebenem Zeitraum: der Klärlisten-Eintrag wird beim zweiten Lauf nicht noch einmal geschrieben (kein commit, erkannt_am bleibt)', async () => {
  zuruecksetzen();
  featureSetzen(['fremdwaehrung'], 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' });
  setze('config/ust_kurse_2026', { jahr: 2026, lizenz: 'x', quelle_text: 'x', ausgesetzt: [], monate: Object.fromEntries(['2026-09', '2026-10'].map((m) => [m, { kurse: { USD: '1.1513' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])) });
  setze(`users/${USER}/festschreibung/ust-2026-Q4`, { status: 'festgeschrieben' });
  setze(`users/${USER}/festschreibung/euer-2026-10`, { status: 'festgeschrieben' });
  setze(`users/${USER}/dokumente/e001`, { typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 50, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-10-05', createdAt: '2026-10-05T10:00:00Z', quelle: 'stripe_webhook', name: 'Stripe: Kurs (USD)', absender: 'x', rechnungsnr: '', buchungstext: 'pi_1',
    fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: '1.1513', kurs_monat: '2026-09', kurs_bezug: 'ist', kurs_quelle: 'bmf_monat', status: 'endgueltig', euro_cent: 5168 } });
  const r1 = await kursNachtragFuerKonto({ uid: USER, deps: deps(), mitEndgueltig: true });
  assert.equal(r1.klaerliste, 1, `erste Erkennung: Eintrag (${JSON.stringify(r1)})`);
  const erstes = lies(KLAERLISTE(USER, 'e001'));
  assert.ok(erstes && erstes.perioden.length > 0);
  const commits = api.commits.length;
  const r2 = await kursNachtragFuerKonto({ uid: USER, deps: deps({ jetzt: '2026-11-04T03:00:00.000Z' }), mitEndgueltig: true });
  assert.equal(r2.klaerliste, 0, 'unverändert: nicht noch einmal geschrieben');
  assert.equal(api.commits.length, commits, 'kein weiterer commit');
  assert.equal(lies(KLAERLISTE(USER, 'e001')).erkannt_am, erstes.erkannt_am);
});

// ── AV-M2 und AV-M3: Zuordnung ─────────────────────────────────────────────────────────────────────────────
const UID = 'nutzerZuordnen0000000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1', ...extra });
const ERST = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung', ...extra });
const ALTFALL = (extra = {}) => { const { erstattung, korrektur_art, erstattung_status, erstattung_grund, datum, ...rest } = ERST(); return { ...rest, buchungstext: 'Stripe Rückerstattung re_1 zu pi_1', ...extra }; }; // eslint-disable-line no-unused-vars
let n = 0;
const P = (id) => `users/${UID}/dokumente/${id}`;
function umgebung(belege) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an', erstattung_altfall: 'an' } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-28T10:00:00.000Z' };
  const rufe = async (erstattung_id, ursprung_id, extra = {}) => {
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `av-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, d);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const fehlerCode = (r) => r.json.fehler && r.json.fehler[0].code;

test('AV-M2 A1: zwei Altfälle derselben Erstattung (gleiche plattform_ref) auf ein Original: der zweite wird als DUPLIKAT_ERSTATTUNG abgelehnt, die Minderung steht nur einmal im Konto', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), a1: ALTFALL(), a2: ALTFALL({ createdAt: '2026-05-12T09:00:05.000Z' }) });
  assert.equal((await rufe('a1', 'o1', { altfall_bestaetigt: true })).status, 200);
  const r = await rufe('a2', 'o1', { altfall_bestaetigt: true });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(fehlerCode(r), 'DUPLIKAT_ERSTATTUNG');
  assert.equal(fs.lies(P('a2')).steuer, undefined, 'der Duplikat-Beleg bleibt unberührt');
});

test('AV-M2 A2: markierte Erstattung plus Altfall-Duplikat (gleiche plattform_ref), in beiden Reihenfolgen und auch zu einem anderen Verkauf: DUPLIKAT_ERSTATTUNG', async () => {
  const a = umgebung({ o1: ORIG(), e1: ERST(), a1: ALTFALL() });
  assert.equal((await a.rufe('e1', 'o1')).status, 200);
  const ra = await a.rufe('a1', 'o1', { altfall_bestaetigt: true });
  assert.equal(fehlerCode(ra), 'DUPLIKAT_ERSTATTUNG');
  const b = umgebung({ o1: ORIG(), e1: ERST(), a1: ALTFALL() });
  assert.equal((await b.rufe('a1', 'o1', { altfall_bestaetigt: true })).status, 200);
  assert.equal(fehlerCode(await b.rufe('e1', 'o1')), 'DUPLIKAT_ERSTATTUNG');
  // dieselbe Erstattung (Referenz) einem ANDEREN Verkauf zuordnen: ebenfalls Duplikat
  const c = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST(), a1: ALTFALL() });
  assert.equal((await c.rufe('e1', 'o1')).status, 200);
  assert.equal(fehlerCode(await c.rufe('a1', 'o2', { altfall_bestaetigt: true })), 'DUPLIKAT_ERSTATTUNG');
});

test('AV-M2 keine falschen Treffer: zwei verschiedene Erstattungen (andere plattform_ref) zum selben Verkauf, und derselbe Beleg erneut (bereits_zugeordnet), bleiben möglich', async () => {
  const { rufe } = umgebung({ o1: ORIG(), e1: ERST(), e2: ERST({ plattform_ref: 'stripe:re_2', buchungstext: 're_2 / pi_1' }) });
  assert.equal((await rufe('e1', 'o1')).status, 200);
  assert.equal((await rufe('e2', 'o1')).status, 200);
  const wieder = await rufe('e1', 'o1');
  assert.equal(wieder.status, 200);
  assert.equal(wieder.json.code, 'bereits_zugeordnet');
});

test('AV-M3 Neuzuordnung nach Drift über bezahlt_am bei festgeschriebenem Q2: GESPERRT mit periode_id ust-2026-Q2 (zum selben und zu einem anderen Verkauf); ohne die Sperre würde die gemeldete Minderung nach Q3 wandern', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), o2: ORIG({ plattform_ref: 'stripe:pi_2' }), e1: ERST() });
  assert.equal((await rufe('e1', 'o1')).status, 200);
  fs.setze(`users/${UID}/festschreibung/ust-2026-Q2`, { status: 'festgeschrieben' });
  fs.setze(`users/${UID}/festschreibung/euer-2026-05`, { status: 'festgeschrieben' });
  fs.setze(P('e1'), { ...fs.lies(P('e1')), bezahlt_am: '2026-07-15' });
  assert.equal(driftStatus(fs.lies(P('e1'))), 'veraltet');
  for (const ziel of ['o1', 'o2']) {
    const r = await rufe('e1', ziel);
    assert.equal(r.status, 409, JSON.stringify(r.json));
    assert.equal(fehlerCode(r), 'GESPERRT');
    assert.equal(r.json.periode_id, 'ust-2026-Q2');
  }
  assert.equal(fs.lies(P('e1')).steuer.rueckzahlung.datum, '2026-05-12', 'die gemeldete Minderung bleibt in Q2');
});

test('AV-M2 Plattformen, deren Referenz die Zahlung bezeichnet (Digistore24): Duplikat nur bei gleicher Referenz, Art, Betrag und Zahltag; zwei Teilerstattungen mit anderem Betrag derselben Zahlung bleiben möglich', async () => {
  const q = 'digistore24_webhook';
  const o = ORIG({ quelle: q, plattform_ref: 'digistore24:ord_1' });
  const alt = (extra = {}) => ALTFALL({ quelle: q, plattform_ref: 'digistore24:tx_1', buchungstext: 'Digistore24-Rückerstattung (Verkäuferanteil): Kurs', ...extra });
  const a = umgebung({ o1: o, a1: alt(), a2: alt(), a3: alt({ betrag: 10 }) });
  assert.equal((await a.rufe('a1', 'o1', { altfall_bestaetigt: true })).status, 200);
  assert.equal(fehlerCode(await a.rufe('a2', 'o1', { altfall_bestaetigt: true })), 'MOEGLICHES_DUPLIKAT', 'gleiche Referenz, Betrag und Tag: Rückfrage (AY A-2), mit duplikat_bestaetigt zuordenbar');
  assert.equal((await a.rufe('a3', 'o1', { altfall_bestaetigt: true })).status, 200, 'anderer Betrag: eine eigene Teilerstattung');
});

// Webhook-Weg (kein Duplikat-Schutz über andere Originale, aber über frühere Erstattungen desselben Originals): eine Erstattung, deren Referenz schon einem Beleg dieses Originals zugeordnet ist, wird nicht noch einmal gemindert
test('AV-M2 Webhook: eine Stripe-Erstattung mit einer Referenz, die schon einem Beleg desselben Originals zugeordnet ist (alter Altfall), wird als Duplikat markiert (ohne_bezug, duplikat_erstattung), nicht noch einmal gemindert', async () => {
  const SS = 'whsec_integrationstest_123456';
  const unix = (j, m, t, h = 11) => Math.floor(Date.UTC(j, m - 1, t, h) / 1000);
  const stripe = (obj, typ, id) => { const body = JSON.stringify({ id, type: typ, livemode: true, data: { object: obj } }); return post('stripe', body, stripeSigniert(body, SS)); };
  zuruecksetzen();
  config('stripe', { stripe_signing_secret: S(SS) }, '19');
  featureSetzen(['erstattung_korrektur'], 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  setze(`users/${USER}/steuerprofil/aktuell`, { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' });
  await stripe({ id: 'pi_1', amount_received: 11900, currency: 'eur', created: unix(2026, 3, 10), description: 'Coaching', status: 'succeeded' }, 'payment_intent.succeeded', 'evt_pi_1');
  const orig = [...docs.entries()].find(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && f.typ?.stringValue === 'rechnung_ausgehend');
  assert.ok(orig, 'Original angelegt');
  const origId = orig[0].split('/').pop();
  setze(`users/${USER}/dokumente/altdup`, { typ: 'rechnung_eingehend', quelle: 'stripe_webhook', plattform_ref: 'stripe:re_1', korrektur_art: 'erstattung', erstattung: true, erstattung_status: 'zugeordnet', ursprung_id: origId, betrag: 59.5, bezahlt: true, bezahlt_am: '2026-05-12', mwst_satz: 'keine' });
  await stripe({ id: 're_1', object: 'refund', amount: 5950, currency: 'eur', status: 'succeeded', payment_intent: 'pi_1', charge: 'ch_1', created: unix(2026, 5, 12) }, 'refund.created', 'evt_re_1');
  const neu = [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && !p.endsWith('/altdup') && f.typ?.stringValue === 'rechnung_eingehend').map(([, f]) => dekodiereFelder(f));
  assert.equal(neu.length, 1, 'die neue Erstattung wurde geschrieben');
  assert.equal(neu[0].erstattung_status, 'ohne_bezug');
  assert.equal(neu[0].erstattung_grund, 'duplikat_erstattung');
  assert.equal(neu[0].steuer, undefined, 'keine zweite Minderung');
});

test('AV-N5 Konto ohne AGB-Zustimmung (echte Funktion): aus mit dem echten, kleinen Verbrauch (nicht das Kontobudget)', async () => {
  zuruecksetzen();
  featureSetzen(['fremdwaehrung'], 'an', 'an');
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps() });
  assert.equal(r.aus, true);
  assert.equal(r.grund, 'agb');
  assert.ok(r.verbraucht >= 1 && r.verbraucht <= 6, `verbraucht ${r.verbraucht}`);
});

test('AV-M2 Stripe: die Referenz re_... bezeichnet die einzelne Erstattung, das Duplikat wird auch bei abweichendem Zahltag oder Betrag erkannt', async () => {
  const { rufe } = umgebung({ o1: ORIG(), a1: ALTFALL(), a2: ALTFALL({ bezahlt_am: '2026-05-13', betrag: 30 }) });
  assert.equal((await rufe('a1', 'o1', { altfall_bestaetigt: true })).status, 200);
  assert.equal(fehlerCode(await rufe('a2', 'o1', { altfall_bestaetigt: true })), 'DUPLIKAT_ERSTATTUNG');
});
