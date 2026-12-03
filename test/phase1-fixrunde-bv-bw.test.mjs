// Phase 1, gebündelte letzte Fixrunde (02.12.2026) nach den Gegenlesungen BV (docs/integrationen-analyse/BV-gegenlesung-fixrunde-bs.md, App-Repo) und BW (BW-nachlesung-p6-fixes.md):
//  B′  Shopify-Webhook-Beleg ohne plattform_ref_alt (Schalter klaerungsdialog aus oder Altbeleg): „schon gebucht“ mit genau diesem Beleg geht (Profil v6, Präfix shopify:, Richtung und Betrag gleich);
//      eine fremde Bestellnummer, ein abweichender Betrag (auch mit Bestätigung) und ein Beleg einer anderen Plattform bleiben 409.
//  N2  Tageslauf: eigener Kurs (S2) wird verglichen, auch wenn die Tabelle beim ersten Lauf den Monat noch nicht hat (Merker bleibt, geprueft_monat erst nach dem Vergleich); P6 mit eigenem Kurs legt den Merker an.
//  N4  Kleinunternehmer: § 14c-Pflichtbestätigung auch beim Einzelsatz mit Plattformsteuer und beim nachgebildeten Beleg (eigener Wortlaut); bei Satz 0 keine Warnung.
//  H2  P2-Warntexte § 14c knüpfen an den Steuerausweis auf einer Rechnung (wie P6).
//  H4  veraltete Klärlisten-Einträge (Kursmonat wieder passend, Tabellenkurs gleich dem eigenen Kurs) räumt der Tageslauf ab.
// Jeder Test prüft das richtige Verhalten. Alle Werte erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { regelBelegFremdKlaeren, FREMD_KLAEREN_AKTION } from '../regel/fremd-klaeren.js';
import { kursNachtragLauf, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { TEST_ENV } from './plattform-signatur-hilfe.mjs';
import { zeile, anfrage, welt, deps, ENV, UID as UID_B, TAG, DATEI, P as PB, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

// ── B′ ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CONFIG6 = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_zeilen_entscheiden: 'an', bericht_import_ungeprueft: 'an' } };
const BEST = (summe, wert) => ({ gebuehr_steuerart: { wert, hinweis_version: '2026-11-1', gebuehr_summe_cent: summe } });
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const code = (r) => r.j.fehler && r.j.fehler[0] && r.j.fehler[0].code;
const PID = 'shopify_zahlungen';
const WEBHOOK = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, quelle: 'shopify_webhook', rechnungsnr: '', absender: 'Kunde',
  createdAt: '2026-10-10T09:00:00.000Z', plattform_ref: 'shopify:5550001112223', ...extra });
async function shopifyFall(beleg, entscheidungExtra = {}) {
  const fs = welt({ config: CONFIG6, plattform: 'shopify', steuerart: 'STEUERFREI_LAUT_ANBIETER', einstellungen: { ungeprueft_hinweis_bestaetigt_am: '2026-11-30T08:00:00.000Z', ungeprueft_hinweis_version: 'bericht-ungeprueft-v1' } });
  fs.setze(PB.beleg('beleg_webhook_shop_01'), beleg);
  fs.setze(`users/${UID_B}/webhook_secrets/shopify`, { enabled: true }); // Webhook verbunden: jede Verkaufszeile möglicherweise gedeckt (V6 M1)
  const z = { ...zeile({ ref: 'TEST_v6_9001', brutto: 11900, gebuehr: -200, bezug_ref: '1001' }, 'shopify'), profil_id: PID };
  const IMPV = importIdOrakel({ datei_sha256: DATEI, profil_id: PID });
  const b = await post(fs, anfrage('buchen', [z], { plattform: 'shopify', import_id: IMPV, extra: { profil_id: PID, pruefstufe: 'ungeprueft', kopf_quelle: 'offiziell' }, bestaetigungen: BEST(0, 'STEUERFREI_LAUT_ANBIETER') }));
  assert.equal(b.status, 200, JSON.stringify(b.j));
  const basis = { aktion: 'zeile_entscheiden', anfrage_id: anfrageId('TEST_bvbw'), userId: UID_B, token: 'TESTTOKEN', plattform: 'shopify', konto_ref: 'standard', import_id: IMPV, tag: TAG, z: z.z };
  const r = await post(fs, { ...basis, entscheidung: { art: 'schon_erfasst', beleg_ids: ['beleg_webhook_shop_01'], bestaetigt: true, ...entscheidungExtra }, bestaetigungen: BEST(200, 'STEUERFREI_LAUT_ANBIETER') });
  return { fs, r };
}

test('B′ (BV-1): Shopify-Webhook-Beleg OHNE plattform_ref_alt, „schon gebucht“ mit genau diesem Beleg: 200 (Einnahme gedeckt, Gebühr gebucht)', async () => {
  const { r } = await shopifyFall(WEBHOOK());
  assert.equal(r.status, 200, JSON.stringify(r.j));
});
test('B′ Gegenproben: fremde Bestellnummer in plattform_ref_alt, abweichender Betrag (auch mit Bestätigung), andere Plattform, Präfix fehlt: 409', async () => {
  const fremd = await shopifyFall(WEBHOOK({ plattform_ref_alt: 'shopify:2002' }));
  assert.equal(fremd.r.status, 409); assert.equal(code(fremd.r), 'BELEG_SCHON_ZUGEORDNET'); assert.equal(fremd.r.j.grund, 'plattform_ref');
  const betrag = await shopifyFall(WEBHOOK({ betrag: 129 }), { betrag_abweichung_bestaetigt: true });
  assert.equal(betrag.r.status, 409, 'Betrag weicht ab: kein Durchrutschen über die Bestätigung'); assert.equal(betrag.r.j.grund, 'plattform_ref');
  const andere = await shopifyFall(WEBHOOK({ plattform_ref: 'stripe:pi_TEST_0001', quelle: 'stripe_webhook' }));
  assert.equal(andere.r.status, 409); assert.equal(andere.r.j.grund, 'plattform_ref');
  const praefix = await shopifyFall(WEBHOOK({ plattform_ref: 'stripe:pi_TEST_0001' })); // Schlussfixrunde: Quelle Shopify, Kennung einer anderen Plattform (Präfix-Prüfung)
  assert.equal(praefix.r.status, 409); assert.equal(praefix.r.j.grund, 'plattform_ref');
  const quelle = await shopifyFall(WEBHOOK({ quelle: 'manuell' })); // Schlussfixrunde CD-1: nur Shopify-Webhook-Belege
  assert.equal(quelle.r.status, 409); assert.equal(quelle.r.j.grund, 'plattform_ref');
  const richtung = await shopifyFall(WEBHOOK({ typ: 'rechnung_eingehend' }));
  assert.equal(richtung.r.status, 409, 'Richtung passt nicht');
});
test('B′ Gegenprobe: mit passender plattform_ref_alt weiter 200 (Muss B unverändert)', async () => {
  const { r } = await shopifyFall(WEBHOOK({ plattform_ref_alt: 'shopify:#1001' }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
});

// ── P6-Umgebung (N2, N4, H4) ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const UID = 'nutzerFixrundeBvBw00001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const KU = { ...PROFIL, status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'ku', grund: 'beginn' }] };
const IST = { ...PROFIL, versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist', grundlage: 'nr1', genehmigung: { datum: '2020-01-01', aktenzeichen: 'AZ' }, bestaetigte_jahre: [2026, 2027] }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
const MONAT = (kurs) => ({ kurse: { USD: kurs }, gz: 'g', datum_schreiben: 'd', url: 'u', version_param: '1', abruf: 'a', sha256: 'ab'.repeat(32) });
const TABELLE = { jahr: 2026, ausgesetzt: ['RUB'], monate: { '2026-09': MONAT('1.1513'), '2026-10': MONAT('1.1202') } };
const fremd = (x = {}) => ({ version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt', plattform: { euro_brutto_cent: 5100 }, ...x });
const BELEG = (x = {}, fx = {}) => ({ typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-10-15', quelle: 'mollie_webhook',
  buchungstext: 'tr_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', createdAt: '2026-10-15T09:00:00.000Z', fremd: fremd(fx), ...x });
const kvAttrappe = () => {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async ({ prefix }) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
};
let n = 0;
function umgebung(belege, { profil = PROFIL, tabelle = TABELLE, jetzt = '2026-11-30T10:00:00.000Z', kv = null } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { klaerungsdialog: 'an', klaerung_fremd: 'an', fremdwaehrung: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  if (tabelle) fs.setze('config/ust_kurse_2026', tabelle);
  for (const [id, d] of Object.entries(belege)) fs.setze(P(id), d);
  const env = kv ? { ...TEST_ENV, PROFIL_KV: kv } : TEST_ENV;
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => jetzt };
  const rufe = async (id, angaben, extra = {}) => { const r = await regelBelegFremdKlaeren({ userId: UID, aktion: FREMD_KLAEREN_AKTION, anfrage_id: `bw-${String(++n).padStart(6, '0')}`, beleg_id: id, angaben, bestaetigt: true, kurs_bestaetigt: true, ...extra }, env, {}, d); return { status: r.status, json: await r.json() }; };
  const vorschau = async (id, angaben, extra = {}) => rufe(id, angaben, { modus: 'vorschau', bestaetigt: undefined, kurs_bestaetigt: undefined, ...extra });
  return { fs, rufe, vorschau };
}
const lauf = (kv, fs, heute) => kursNachtragLauf({ kv, token: 't', fetchFn: fs.fetchFn, heute, jetzt: `${heute}T03:00:00.000Z` });

test('N2: eigener Kurs am 01.12. für November (Tabelle noch ohne November), Merker aus dem Webhook: Lauf 02.12. behält den Merker, Lauf 03.12. legt den Klärlisten-Eintrag an', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ s: BELEG({ bezahlt_am: '2026-11-10', createdAt: '2026-11-10T09:00:00.000Z' }) }, { jetzt: '2026-12-01T10:00:00.000Z' });
  await kv.put(`${KURSOFFEN_PRAEFIX}${UID}`, JSON.stringify({ seit: '2026-11-10T09:00:00.000Z', geprueft_monat: '2026-11', n: 1 }));
  const r = await u.rufe('s', { rechnungsdatum: '2026-11-10', kurs: '1,3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const l1 = await lauf(kv, u.fs, '2026-12-02');
  assert.equal(l1.geloescht, 0, JSON.stringify(l1));
  assert.ok(kv.m.has(`${KURSOFFEN_PRAEFIX}${UID}`), 'Merker bleibt, solange der Vergleich wartet');
  assert.notEqual(JSON.parse(kv.m.get(`${KURSOFFEN_PRAEFIX}${UID}`)).geprueft_monat, '2026-12', 'geprueft_monat erst nach dem Vergleich');
  u.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-11': MONAT('1.1593') } });
  await lauf(kv, u.fs, '2026-12-03');
  const k = u.fs.lies(KLAERLISTE(UID, 's'));
  assert.equal(k && k.grund, 'nutzerkurs_abweichend', 'Klärliste nach Veröffentlichung');
});
test('N2 (b): P6 mit eigenem Kurs legt den Merker an (auch ohne vorherigen Merker) und setzt geprueft_monat zurück; mit Tabellenkurs nicht', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ s: BELEG({ bezahlt_am: '2026-11-10', createdAt: '2026-11-10T09:00:00.000Z' }) }, { jetzt: '2026-12-01T10:00:00.000Z', kv });
  const r = await u.rufe('s', { rechnungsdatum: '2026-11-10', kurs: '1,3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const m = kv.m.get(`${KURSOFFEN_PRAEFIX}${UID}`);
  assert.ok(m, 'Merker angelegt');
  assert.equal(JSON.parse(m).geprueft_monat, null);
  const kv2 = kvAttrappe();
  const v = umgebung({ t: BELEG({}, { satz_bp: 0 }) }, { kv: kv2 });
  assert.equal((await v.rufe('t', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 5950 }] })).status, 200);
  assert.equal(kv2.m.size, 0, 'Tabellenkurs: kein Merker nötig');
});

test('N4: Kleinunternehmer, Plattform hat 19 % berechnet (Einzelsatz): Vorschau verlangt die § 14c-Bestätigung, ohne sie 409, mit ihr 200 und Vermerk', async () => {
  const u = umgebung({ a: BELEG() }, { profil: KU });
  const v = await u.vorschau('a', { rechnungsdatum: '2026-10-15' });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  assert.equal(v.json.vorschau.ku_warnung_noetig, true);
  assert.match(v.json.vorschau.warnung_14c, /§ 14c/);
  const ohne = await u.rufe('a', { rechnungsdatum: '2026-10-15' });
  assert.equal(ohne.status, 409); assert.equal(ohne.json.grund, 'ku_warnung_bestaetigung_fehlt');
  const mit = await u.rufe('a', { rechnungsdatum: '2026-10-15' }, { ku_warnung_bestaetigt: true });
  assert.equal(mit.status, 200, JSON.stringify(mit.json));
  assert.match(u.fs.lies(P('a')).buchungstext, /§ 14c/);
});
test('N4: Satz 0 (keine Plattformsteuer): keine Warnung; nachgebildeter Beleg (Steuer unbekannt): Warnung mit eigenem Wortlaut', async () => {
  const null0 = umgebung({ a: BELEG({}, { satz_bp: 0 }) }, { profil: KU });
  const v0 = await null0.vorschau('a', { rechnungsdatum: '2026-10-15' });
  assert.notEqual(v0.json.vorschau && v0.json.vorschau.ku_warnung_noetig, true, 'Satz 0: keine Warnung');
  assert.notEqual((await null0.rufe('a', { rechnungsdatum: '2026-10-15' })).json.grund, 'ku_warnung_bestaetigung_fehlt');
  const alt = BELEG(); delete alt.fremd;
  const nb = umgebung({ n: alt }, { profil: KU });
  const vn = await nb.vorschau('n', { rechnungsdatum: '2026-10-15' });
  assert.equal(vn.status, 200, JSON.stringify(vn.json));
  assert.equal(vn.json.vorschau.nachgebildet, true);
  assert.equal(vn.json.vorschau.ku_warnung_noetig, true);
  assert.match(vn.json.vorschau.warnung_14c, /nicht bekannt/);
  assert.equal((await nb.rufe('n', { rechnungsdatum: '2026-10-15' })).json.grund, 'ku_warnung_bestaetigung_fehlt');
});

test('H2: P2-Warntexte § 14c knüpfen an den Steuerausweis auf einer Rechnung (nicht mehr „Hat der Kunde … gezahlt“)', () => {
  const q = readFileSync(new URL('../regel/beleg-klaeren.js', import.meta.url), 'utf8');
  for (const name of ['const KU_WARNUNG =', 'export const KU_WARNUNG_BERICHT =']) {
    const zeileText = q.split('\n').find((l) => l.startsWith(name));
    assert.ok(zeileText, name);
    assert.match(zeileText, /Rechnung in deinem Namen/, name);
    assert.ok(!/Umsatzsteuer gezahlt/.test(zeileText), name);
  }
});

test('H4: veraltete Klärlisten-Einträge räumt der Tageslauf ab (Kursmonat passt wieder; Tabellenkurs gleich dem eigenen Kurs)', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ b1: BELEG({}, { status: 'mischsatz' }) });
  const r = await u.rufe('b1', { rechnungsdatum: '2026-10-15', positionen: [{ satz_bp: 1900, betrag_cent: 3570 }, { satz_bp: 700, betrag_cent: 2380 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  u.fs.setze(KLAERLISTE(UID, 'b1'), { beleg_id: 'b1', grund: 'kurs_monat_geaendert', perioden: [], waehrung: 'USD', kurs_monat: '2026-09' });
  await kv.put(`${KURSOFFEN_PRAEFIX}${UID}`, JSON.stringify({ seit: '2026-10-15T09:00:00.000Z', geprueft_monat: null, n: 1 }));
  await lauf(kv, u.fs, '2026-12-02');
  assert.equal(u.fs.lies(KLAERLISTE(UID, 'b1')), null, 'Kursmonat passt (Profil zurückgestellt): Eintrag weg');
  const kv2 = kvAttrappe();
  const w = umgebung({ s: BELEG({ bezahlt_am: '2026-08-10', createdAt: '2026-08-10T09:00:00.000Z' }) }, { tabelle: null });
  assert.equal((await w.rufe('s', { rechnungsdatum: '2026-08-10', kurs: '1.1593' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true })).status, 200);
  w.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-08': MONAT('1.1593') } });
  w.fs.setze(KLAERLISTE(UID, 's'), { beleg_id: 's', grund: 'nutzerkurs_abweichend', perioden: [], waehrung: 'USD', kurs_monat: '2026-08' });
  await kv2.put(`${KURSOFFEN_PRAEFIX}${UID}`, JSON.stringify({ seit: '2026-08-10T09:00:00.000Z', geprueft_monat: null, n: 1 }));
  await lauf(kv2, w.fs, '2026-12-02');
  assert.equal(w.fs.lies(KLAERLISTE(UID, 's')), null, 'Tabellenkurs gleich dem eigenen (korrigierte Tabelle): Eintrag weg');
  // Gegenprobe: abweichender Kurs bleibt in der Klärliste
  const x = umgebung({ s: BELEG({ bezahlt_am: '2026-08-10', createdAt: '2026-08-10T09:00:00.000Z' }) }, { tabelle: null });
  await x.rufe('s', { rechnungsdatum: '2026-08-10', kurs: '1.3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  x.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-08': MONAT('1.1593') } });
  x.fs.setze(KLAERLISTE(UID, 's'), { beleg_id: 's', grund: 'nutzerkurs_abweichend', perioden: [], waehrung: 'USD', kurs_monat: '2026-08' });
  const kv3 = kvAttrappe(); await kv3.put(`${KURSOFFEN_PRAEFIX}${UID}`, JSON.stringify({ seit: 'x', geprueft_monat: null, n: 1 }));
  await lauf(kv3, x.fs, '2026-12-02');
  assert.equal(x.fs.lies(KLAERLISTE(UID, 's')).grund, 'nutzerkurs_abweichend');
  void IST;
});
