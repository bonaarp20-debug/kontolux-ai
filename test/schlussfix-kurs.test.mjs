// Schlussfixrunde Phase 1, CD-Hinweise 1 und 2 (Kursnachtrag, Klärliste „neu klären“; Gegenlesung CD im App-Repo):
//  1  Ein Eintrag „neu klären“ (nutzerkurs_abweichend, kurs_monat_geaendert) hält den Merker des Kontos: wird der Grund später hinfällig (BMF berichtigt den Tabellenkurs), räumt die
//     nächste Monatsprüfung den Eintrag ab. Vorher verschwand der Merker am Tag nach dem Eintrag und der Eintrag blieb für immer.
//  2  Fehlt der Tabellenkurs für den Vergleich dauerhaft, wartet der Vergleich höchstens VERGLEICH_WARTEN_MONATE (3) Monate nach dem Kursmonat; danach bleibt der bestätigte Kurs des Nutzers,
//     der Merker fällt weg (vorher belegte das Konto für immer einen Platz der Rotation). Kein Eintrag geht verloren, der Beleg bleibt unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelBelegFremdKlaeren, FREMD_KLAEREN_AKTION } from '../regel/fremd-klaeren.js';
import { kursNachtragLauf, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { TEST_ENV } from './plattform-signatur-hilfe.mjs';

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

const MERKER = `${KURSOFFEN_PRAEFIX}${UID}`;

test('CD-Hinweis 1: Eintrag nutzerkurs_abweichend hält den Merker; nach berichtigtem Tabellenkurs räumt die nächste Monatsprüfung den Eintrag und danach den Merker ab', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ s: BELEG({ bezahlt_am: '2026-11-10', createdAt: '2026-11-10T09:00:00.000Z' }) }, { jetzt: '2026-12-01T10:00:00.000Z', kv });
  const r = await u.rufe('s', { rechnungsdatum: '2026-11-10', kurs: '1,3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await lauf(kv, u.fs, '2026-12-02');
  u.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-11': MONAT('1.1593') } });
  await lauf(kv, u.fs, '2026-12-03');
  assert.equal(u.fs.lies(KLAERLISTE(UID, 's')).grund, 'nutzerkurs_abweichend');
  for (const tag of ['2026-12-04', '2026-12-05']) {
    await lauf(kv, u.fs, tag);
    assert.ok(kv.m.has(MERKER), `Merker bleibt am ${tag}, solange der Eintrag besteht`);
  }
  u.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-11': MONAT('1.3000') } }); // BMF berichtigt auf den Kurs des Nutzers
  await lauf(kv, u.fs, '2026-12-06');
  await lauf(kv, u.fs, '2027-01-02');
  assert.equal(u.fs.lies(KLAERLISTE(UID, 's')), null, 'veralteter Eintrag abgeräumt');
  await lauf(kv, u.fs, '2027-01-03');
  assert.equal(kv.m.has(MERKER), false, 'danach kein Merker mehr');
  assert.equal(u.fs.lies(P('s')).fremd.kurs, '1.3000', 'Beleg unverändert');
});

test('CD-Hinweis 1: besteht der Grund weiter, bleibt der Eintrag über den Monatswechsel (nichts geht verloren)', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ s: BELEG({ bezahlt_am: '2026-11-10', createdAt: '2026-11-10T09:00:00.000Z' }) }, { jetzt: '2026-12-01T10:00:00.000Z', kv });
  await u.rufe('s', { rechnungsdatum: '2026-11-10', kurs: '1,3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  u.fs.setze('config/ust_kurse_2026', { ...TABELLE, monate: { ...TABELLE.monate, '2026-11': MONAT('1.1593') } });
  for (const tag of ['2026-12-02', '2026-12-03', '2027-01-02', '2027-01-03']) await lauf(kv, u.fs, tag);
  assert.equal(u.fs.lies(KLAERLISTE(UID, 's')).grund, 'nutzerkurs_abweichend');
  assert.ok(kv.m.has(MERKER));
});

test('CD-Hinweis 2: Tabellenkurs fehlt dauerhaft: der Vergleich wartet bis 3 Monate nach dem Kursmonat, danach fällt der Merker weg; kein Eintrag, Beleg unverändert', async () => {
  const kv = kvAttrappe();
  const u = umgebung({ s: BELEG({ bezahlt_am: '2026-11-10', createdAt: '2026-11-10T09:00:00.000Z' }) }, { jetzt: '2026-12-01T10:00:00.000Z', kv });
  const r = await u.rufe('s', { rechnungsdatum: '2026-11-10', kurs: '1,3000' }, { kurs_eigener_bestaetigt: true, kurs_abweichung_bestaetigt: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const vorher = JSON.stringify(u.fs.lies(P('s')));
  for (const tag of ['2026-12-02', '2027-01-02', '2027-02-02', '2027-02-03']) {
    await lauf(kv, u.fs, tag);
    assert.ok(kv.m.has(MERKER), `${tag}: Vergleich wartet noch`);
  }
  await lauf(kv, u.fs, '2027-03-02');
  await lauf(kv, u.fs, '2027-03-03');
  assert.equal(kv.m.has(MERKER), false, 'nach der Frist kein Merker mehr');
  assert.equal(u.fs.lies(KLAERLISTE(UID, 's')), null);
  assert.equal(JSON.stringify(u.fs.lies(P('s'))), vorher, 'Beleg unverändert');
});

// CD-Hinweis 1, zweiter Teil: eine Profiländerung (Versteuerung Soll/Ist) legt den Merker an, damit der Tageslauf P6-Belege mit geändertem Kursmonat in die Klärliste bringt
// (vorher erfuhr der Kursnachtrag ohne bestehenden Merker nie davon). Nur mit Schalter fremdwaehrung; ohne ihn kein KV-Zugriff.
import { regelSteuerprofil } from '../regel/steuerprofil.js';
const PROFIL_UID = 'nutzerProfilMerker0000001';
async function profilAendern(features) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { steuerprofil: 'an', ...features } });
  const kv = kvAttrappe();
  let t = 0;
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => '2026-12-03', jetzt: () => new Date(Date.parse('2026-12-03T09:00:00Z') + (t++) * 1000).toISOString(), kv };
  const rufe = async (body) => (await regelSteuerprofil({ userId: PROFIL_UID, anfrage_id: `pm-${String(++n).padStart(6, '0')}`, ...body }, {}, {}, d)).json();
  const REGEL = { beruf_art: 'gewerbe', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }], versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }],
    voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
  assert.equal((await rufe({ aktion: 'anlegen', profil: REGEL, bestaetigt: true })).ok, true);
  const nachAnlage = kv.m.size;
  if (features.fremdwaehrung) await kv.put(`${KURSOFFEN_PRAEFIX}${PROFIL_UID}`, JSON.stringify({ seit: '2026-11-01T00:00:00.000Z', geprueft_monat: '2026-12', n: 1 })); // bestehender, schon geprüfter Merker
  const r = await rufe({ aktion: 'eintrag', bereich: 'versteuerung', eintrag: { gueltig_ab: '2026-07-01', art: 'ist', grundlage: 'nr1', genehmigung: { datum: '2026-06-15', aktenzeichen: 'St 12/345', art: 'ausdruecklich' }, bestaetigte_jahre: [2026] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { kv, nachAnlage };
}
test('CD-Hinweis 1: Wechsel der Versteuerung mit Schalter fremdwaehrung legt den Merker an (geprueft_monat zurückgesetzt); ohne Schalter kein Merker', async () => {
  const mit = await profilAendern({ fremdwaehrung: 'an' });
  const m = mit.kv.m.get(`${KURSOFFEN_PRAEFIX}${PROFIL_UID}`);
  assert.ok(m, 'Merker angelegt');
  assert.equal(JSON.parse(m).geprueft_monat, null, 'bestehender Merker: Monat neu prüfen');
  const ohne = await profilAendern({});
  assert.equal(ohne.kv.m.size, 0, 'ohne Schalter kein KV-Zugriff');
});
