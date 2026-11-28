// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung AY (A-1, A-2, A-3): Duplikatschutz für echte Altfälle OHNE plattform_ref (Rückfrage MOEGLICHES_DUPLIKAT, Ausweg duplikat_bestaetigt),
// Digistore24/CopeCart mit zwei echten gleich hohen Teilerstattungen, PayPal/Shopify je Erstattung, Unterscheidung nach Art, Filter gutschrift_erteilt. In-Memory-Firestore, echter Kern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { einstufungDuplikat, duplikatEntscheid } from '../regel/erstattung-korrektur.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerZuordnen0000000002';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1', ...extra });
// Echter Altfall: kein erstattung-Kennzeichen, KEINE plattform_ref (Zeit vor den Markierungen), Text mit "Rückerstattung"
const ALT = (extra = {}) => ({ typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  buchungstext: 'Stripe Rückerstattung zu pi_1', name: 'Stripe-Rückerstattung', ...extra });
const ERST = (extra = {}) => ({ ...ALT(), datum: '2026-05-12', erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', ...extra });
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
    const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `az-${String(++n).padStart(6, '0')}`, erstattung_id, ursprung_id, ...extra }, {}, {}, d);
    return { status: r.status, json: await r.json() };
  };
  return { fs, rufe };
}
const code = (r) => r.json.fehler && r.json.fehler[0].code;
const AF = { altfall_bestaetigt: true };

test('A-1 zwei echte Altfälle OHNE plattform_ref, gleicher Betrag, gleicher Tag, ein Original: der zweite ergibt 409 MOEGLICHES_DUPLIKAT (nicht 200), unberührt', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), a1: ALT(), a2: ALT({ createdAt: '2026-05-12T09:00:05.000Z' }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  const r = await rufe('a2', 'o1', AF);
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(code(r), 'MOEGLICHES_DUPLIKAT');
  assert.equal(fs.lies(P('a2')).steuer, undefined, 'a2 bleibt unberührt');
});

test('A-1 mit duplikat_bestaetigt: true wird der zweite Altfall (zwei echte Teilerstattungen) zugeordnet; false und fehlend fragen weiter zurück; ungültiger Typ ergibt 400', async () => {
  const { rufe } = umgebung({ o1: ORIG(), a1: ALT(), a2: ALT(), a3: ALT() });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal(code(await rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: false })), 'MOEGLICHES_DUPLIKAT');
  assert.equal((await rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })).status, 200);
  assert.equal(code(await rufe('a3', 'o1', { ...AF, duplikat_bestaetigt: 'ja' })), 'DUPLIKAT_BESTAETIGUNG_UNGUELTIG');
  assert.equal((await rufe('a3', 'o1', { ...AF, duplikat_bestaetigt: 'ja' })).status, 400);
});

test('A-1 kein Fehlalarm: anderer Betrag oder anderer Tag ohne Referenz bleibt ohne Rückfrage; ein Altfall gegen eine zugeordnete Erstattung MIT anderer Referenz und anderem Betrag ebenso', async () => {
  const { rufe } = umgebung({ o1: ORIG(), a1: ALT(), a2: ALT({ betrag: 10 }), a3: ALT({ bezahlt_am: '2026-05-13', betrag: 5 }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal((await rufe('a2', 'o1', AF)).status, 200);
  assert.equal((await rufe('a3', 'o1', AF)).status, 200);
});

test('A-1 gemischt: markierte Erstattung (mit Referenz) bereits zugeordnet, Altfall ohne Referenz mit gleichem Betrag und Tag: Rückfrage; umgekehrt ebenso', async () => {
  const a = umgebung({ o1: ORIG(), e1: ERST(), a1: ALT() });
  assert.equal((await a.rufe('e1', 'o1')).status, 200);
  assert.equal(code(await a.rufe('a1', 'o1', AF)), 'MOEGLICHES_DUPLIKAT');
  const b = umgebung({ o1: ORIG(), e1: ERST(), a1: ALT() });
  assert.equal((await b.rufe('a1', 'o1', AF)).status, 200);
  assert.equal(code(await b.rufe('e1', 'o1')), 'MOEGLICHES_DUPLIKAT');
  assert.equal((await b.rufe('e1', 'o1', { duplikat_bestaetigt: true })).status, 200);
});

test('A-1 Stripe mit gleicher re_...-Referenz bleibt eine harte Ablehnung: duplikat_bestaetigt hilft nicht (DUPLIKAT_ERSTATTUNG)', async () => {
  const { rufe } = umgebung({ o1: ORIG(), a1: ALT({ plattform_ref: 'stripe:re_1' }), a2: ALT({ plattform_ref: 'stripe:re_1' }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal(code(await rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })), 'DUPLIKAT_ERSTATTUNG');
});

test('A-2 Digistore24: zwei echte Teilerstattungen gleicher Höhe am selben Tag zur selben transaction_id: der zweite fragt zurück (MOEGLICHES_DUPLIKAT), mit duplikat_bestaetigt wird er zugeordnet; zwei Rückbuchungen derselben Referenz ebenso', async () => {
  const q = 'digistore24_webhook';
  const o = ORIG({ quelle: q, plattform_ref: 'digistore24:ord_1' });
  const alt = (extra = {}) => ALT({ quelle: q, plattform_ref: 'digistore24:tx_1', buchungstext: 'Digistore24-Rückerstattung (Verkäuferanteil): Kurs', ...extra });
  const a = umgebung({ o1: o, a1: alt(), a2: alt() });
  assert.equal((await a.rufe('a1', 'o1', AF)).status, 200);
  const r = await a.rufe('a2', 'o1', AF);
  assert.equal(r.status, 409);
  assert.equal(code(r), 'MOEGLICHES_DUPLIKAT');
  assert.equal((await a.rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })).status, 200);
  const e = umgebung({ o1: o, e1: ERST({ quelle: q, plattform_ref: 'digistore24:tx_1' }), e2: ERST({ quelle: q, plattform_ref: 'digistore24:tx_1' }) });
  assert.equal((await e.rufe('e1', 'o1')).status, 200);
  assert.equal(code(await e.rufe('e2', 'o1')), 'MOEGLICHES_DUPLIKAT');
  assert.equal((await e.rufe('e2', 'o1', { duplikat_bestaetigt: true })).status, 200);
});

test('A-2 PayPal und Shopify (Referenz je Erstattung): gleiche Referenz ist ein sicheres Duplikat, auch bei abweichendem Tag und Betrag und trotz duplikat_bestaetigt; Digistore24 mit abweichendem Tag nicht', async () => {
  for (const [q, ref, oref] of [['paypal_webhook', 'paypal:R1', 'paypal:CAP1'], ['shopify_webhook', 'shopify:refund_9', 'shopify:100']]) {
    const { rufe } = umgebung({ o1: ORIG({ quelle: q, plattform_ref: oref }), a1: ALT({ quelle: q, plattform_ref: ref }), a2: ALT({ quelle: q, plattform_ref: ref, bezahlt_am: '2026-05-20', betrag: 20 }) });
    assert.equal((await rufe('a1', 'o1', AF)).status, 200, q);
    assert.equal(code(await rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })), 'DUPLIKAT_ERSTATTUNG', q);
  }
  const q = 'digistore24_webhook';
  const alt = (extra = {}) => ALT({ quelle: q, plattform_ref: 'digistore24:tx_1', ...extra });
  const { rufe } = umgebung({ o1: ORIG({ quelle: q, plattform_ref: 'digistore24:ord_1' }), a1: alt(), a2: alt({ bezahlt_am: '2026-05-20' }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal((await rufe('a2', 'o1', AF)).status, 200, 'anderer Tag: keine Rückfrage');
});

// ── A-3: überlebende Mutanten ─────────────────────────────────────────────────────────────────────────────
test('A-3 Unterscheidung nach Art: eine Rückbuchung mit derselben Referenz wie eine zugeordnete Erstattung ist kein Duplikat (und umgekehrt)', async () => {
  const q = 'digistore24_webhook';
  const base = { quelle: q, plattform_ref: 'digistore24:tx_1' };
  assert.equal(einstufungDuplikat('digistore24:tx_1', q, [{ ...base, betrag: 59.5, bezahlt_am: '2026-05-12', korrektur_art: 'rueckbuchung' }], { art: 'erstattung', betragCent: 5950, tag: '2026-05-12' }), null);
  assert.equal(einstufungDuplikat('digistore24:tx_1', q, [{ ...base, betrag: 59.5, bezahlt_am: '2026-05-12' }], { art: 'rueckbuchung', betragCent: 5950, tag: '2026-05-12' }), null);
  assert.equal(einstufungDuplikat('digistore24:tx_1', q, [{ ...base, betrag: 59.5, bezahlt_am: '2026-05-12' }], { art: 'erstattung', betragCent: 5950, tag: '2026-05-12' }), 'gleiche_ref');
  assert.equal(einstufungDuplikat('stripe:re_1', 'stripe_webhook', [{ plattform_ref: 'stripe:re_1', korrektur_art: 'rueckbuchung' }], { art: 'erstattung', betragCent: 1, tag: 'x' }), null);
  // über die Aktion: Rückbuchung gleicher Referenz neben zugeordneter Erstattung bleibt zuordenbar
  const { rufe } = umgebung({ o1: ORIG({ quelle: q, plattform_ref: 'digistore24:ord_1' }), e1: ERST({ ...base }), r1: ERST({ ...base, korrektur_art: 'rueckbuchung' }) });
  assert.equal((await rufe('e1', 'o1')).status, 200);
  assert.equal((await rufe('r1', 'o1')).status, 200);
});

test('A-3 Filter in der Abfrage über andere Originale: ein Beleg mit derselben Referenz, der KEINER Erstattung zugeordnet ist (kein ursprung_id, keine gutschrift_erteilt), zählt nicht; ein gutschrift_erteilt ohne ursprung_id zählt', async () => {
  const q = 'digistore24_webhook';
  const ref = 'digistore24:tx_1';
  const o = (id) => ORIG({ quelle: q, plattform_ref: `digistore24:${id}` });
  // e1 (ohne_bezug, nicht zugeordnet) mit gleicher Referenz, Betrag, Tag: kein Duplikat für a1 an o2
  const a = umgebung({ o1: o('ord_1'), o2: o('ord_2'), e1: ERST({ quelle: q, plattform_ref: ref }), a1: ALT({ quelle: q, plattform_ref: ref }) });
  assert.equal((await a.rufe('a1', 'o2', AF)).status, 200, 'nicht zugeordnete Erstattung ist kein Verdacht');
  // gutschrift_erteilt ohne ursprung_id (Korrekturbeleg der Kern-Form) zählt als zugeordnet
  const b = umgebung({ o1: o('ord_1'), o2: o('ord_2'), k1: { ...ERST({ quelle: q, plattform_ref: ref, erstattung_status: undefined, erstattung_grund: undefined }), schema_version: 2, steuer: { beleg_art: 'gutschrift_erteilt' } }, a1: ALT({ quelle: q, plattform_ref: ref }) });
  assert.equal(code(await b.rufe('a1', 'o2', AF)), 'MOEGLICHES_DUPLIKAT');
});

test('duplikatEntscheid: Modi hart (Webhook: ohne_ref ignoriert), rueckfrage, bestaetigt', () => {
  assert.equal(duplikatEntscheid('sicher', 'hart'), 'duplikat_erstattung');
  assert.equal(duplikatEntscheid('gleiche_ref', 'hart'), 'duplikat_erstattung');
  assert.equal(duplikatEntscheid('ohne_ref', 'hart'), null);
  assert.equal(duplikatEntscheid('ohne_ref', 'rueckfrage'), 'moegliches_duplikat');
  assert.equal(duplikatEntscheid('gleiche_ref', 'rueckfrage'), 'moegliches_duplikat');
  assert.equal(duplikatEntscheid('sicher', 'bestaetigt'), 'duplikat_erstattung');
  assert.equal(duplikatEntscheid('ohne_ref', 'bestaetigt'), null);
  assert.equal(duplikatEntscheid(null, 'rueckfrage'), null);
});

// ── BB-M1: übergangener Verdacht steht im Audit; BB-N4: Betrag gleich, Tag anders ───────────────────────
const auditsZ = (fs) => fs.pfade(`users/${UID}/audit_v2/`).map((x) => fs.lies(x)).filter((a) => a.aktion === 'erstattung_zuordnen');

test('BB-M1 übergangener Verdacht (ohne_ref) mit duplikat_bestaetigt: Audit trägt duplikat_bestaetigt und duplikat_einstufung; ohne Verdacht trotz Bestätigung kein Eintrag; ohne Bestätigung kein Eintrag', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), a1: ALT({ betrag: 10 }), a2: ALT({ betrag: 10 }), a3: ALT({ betrag: 11 }), a4: ALT({ betrag: 7 }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal((await rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })).status, 200);
  assert.equal((await rufe('a3', 'o1', { ...AF, duplikat_bestaetigt: true })).status, 200); // kein Verdacht: bestätigt, aber nichts übergangen
  assert.equal((await rufe('a4', 'o1', AF)).status, 200);
  const l = auditsZ(fs);
  assert.equal(l.length, 4);
  const d = (id) => l.find((a) => a.details.erstattung_id === id).details;
  assert.equal(d('a1').duplikat_bestaetigt, undefined);
  assert.equal(d('a2').duplikat_bestaetigt, true);
  assert.equal(d('a2').duplikat_einstufung, 'ohne_ref');
  assert.equal(d('a3').duplikat_bestaetigt, undefined, 'kein Verdacht, kein Eintrag');
  assert.equal(d('a3').duplikat_einstufung, undefined);
  assert.equal(d('a4').duplikat_bestaetigt, undefined);
});

test('BB-M1 gleiche_ref (strenge Plattform, Rückbuchung und Erstattung über alle Originale): Einstufung gleiche_ref im Audit; sicher bleibt abgelehnt und schreibt nichts', async () => {
  const q = 'digistore24_webhook';
  const alt = (extra = {}) => ALT({ quelle: q, plattform_ref: 'digistore24:tx_1', ...extra });
  const { fs, rufe } = umgebung({ o1: ORIG({ quelle: q, plattform_ref: 'digistore24:ord_1' }), o2: ORIG({ quelle: q, plattform_ref: 'digistore24:ord_2' }), a1: alt(), a2: alt() });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  // zweites Original: nur die Prüfung über alle Originale (doppelteErstattungMitRef) sieht den Verdacht
  assert.equal(code(await rufe('a2', 'o2', AF)), 'MOEGLICHES_DUPLIKAT');
  assert.equal((await rufe('a2', 'o2', { ...AF, duplikat_bestaetigt: true })).status, 200);
  const a = auditsZ(fs).find((x) => x.details.erstattung_id === 'a2').details;
  assert.equal(a.duplikat_bestaetigt, true);
  assert.equal(a.duplikat_einstufung, 'gleiche_ref');
  const s = umgebung({ o1: ORIG(), a1: ALT({ plattform_ref: 'stripe:re_1' }), a2: ALT({ plattform_ref: 'stripe:re_1' }) });
  await s.rufe('a1', 'o1', AF);
  assert.equal(code(await s.rufe('a2', 'o1', { ...AF, duplikat_bestaetigt: true })), 'DUPLIKAT_ERSTATTUNG');
  assert.equal(auditsZ(s.fs).length, 1, 'abgelehnt: kein Audit-Eintrag');
});

test('BB-M1 Webhook-Modus hart und Rückfrage-Modus schreiben nie duplikat_bestaetigt (Rückgabe von korrekturBauen ohne duplikat_einstufung)', async () => {
  const { fs, rufe } = umgebung({ o1: ORIG(), e1: ERST(), e2: ERST({ plattform_ref: 'stripe:re_2', betrag: 5 }) });
  assert.equal((await rufe('e1', 'o1')).status, 200);
  assert.equal((await rufe('e2', 'o1', { duplikat_bestaetigt: true })).status, 200);
  for (const a of auditsZ(fs)) assert.equal(a.details.duplikat_bestaetigt, undefined);
});

test('BB-N4 ohne_ref: gleicher Betrag, anderer Tag ist kein Verdacht (Mutante "Tag egal"); gleicher Tag, anderer Betrag ebenso', async () => {
  const { rufe } = umgebung({ o1: ORIG(), a1: ALT({ betrag: 10 }), a2: ALT({ betrag: 10, bezahlt_am: '2026-05-13' }), a3: ALT({ betrag: 12 }) });
  assert.equal((await rufe('a1', 'o1', AF)).status, 200);
  assert.equal((await rufe('a2', 'o1', AF)).status, 200, 'anderer Tag, gleicher Betrag: keine Rückfrage');
  assert.equal((await rufe('a3', 'o1', AF)).status, 200, 'anderer Betrag, gleicher Tag: keine Rückfrage');
  assert.equal(einstufungDuplikat(null, 'stripe_webhook', [{ betrag: 59.5, bezahlt_am: '2026-05-13' }], { art: 'erstattung', betragCent: 5950, tag: '2026-05-12', mitOhneRef: true }), null);
});

// ── A-4 und A-3: kursHatVorlaeufige ───────────────────────────────────────────────────────────────────────
import { kursHatVorlaeufige } from '../regel/kurs-nachtrag.js';
const KUID = 'kursKontoAbcdefgh0001';
const kdeps = (fs) => ({ token: 't', fetchFn: fs.fetchFn });
const kwelt = (belege) => { const fs = fakeFirestore(); for (const [id, d] of Object.entries(belege)) fs.setze(`users/${KUID}/dokumente/${id}`, d); return fs; };

test('A-4 kursHatVorlaeufige: eine Erstattung mit erstattung_grund kurs_offen (Original endgültig, Nachbau offen) zählt als wartend; gelöscht oder storniert nicht', async () => {
  const kurs = { typ: 'rechnung_eingehend', erstattung: true, erstattung_status: 'ohne_bezug', erstattung_grund: 'kurs_offen' };
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt({ k1: kurs })) })).vorlaeufig, true);
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt({ k1: { ...kurs, deleted: true }, k2: { ...kurs, storniert: true } })) })).vorlaeufig, false);
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt({ k1: { ...kurs, erstattung_grund: 'nicht_gefunden' } })) })).vorlaeufig, false, 'anderer Grund zählt nicht');
  const leer = await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt({})) });
  assert.deepEqual({ v: leer.vorlaeufig, n: leer.verbraucht }, { v: false, n: 2 }, 'zwei Abfragen im Budget 2');
});

test('A-3 kursHatVorlaeufige: "Seite voll gilt als ja" (5 unbrauchbare Treffer in voller Länge, beide Abfragen)', async () => {
  const geloescht = (extra) => ({ typ: 'rechnung_ausgehend', deleted: true, ...extra });
  const a = {}; for (let i = 0; i < 5; i++) a[`v${i}`] = geloescht({ fremd: { status: 'vorlaeufig_kurs_fehlt' } });
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt(a)) })).vorlaeufig, true, 'fünf gelöschte vorläufige: Seite voll = ja');
  const b = {}; for (let i = 0; i < 5; i++) b[`k${i}`] = geloescht({ erstattung_grund: 'kurs_offen' });
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt(b)) })).vorlaeufig, true, 'fünf gelöschte wartende: Seite voll = ja');
  const c = {}; for (let i = 0; i < 4; i++) c[`v${i}`] = geloescht({ fremd: { status: 'vorlaeufig_kurs_fehlt' } });
  assert.equal((await kursHatVorlaeufige({ uid: KUID, deps: kdeps(kwelt(c)) })).vorlaeufig, false, 'vier gelöschte: nicht voll, nichts Brauchbares');
});
