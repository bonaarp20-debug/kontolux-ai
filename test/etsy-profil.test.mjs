// Zweig etsy, Datenvertrag Version 9 (docs/plattformbericht-vertrag-v9.md): Etsy-Monatsabrechnung als ungeprüftes Profil (Kopfherkunft dritt, nur Vorschau) und Steuerprofil-Register.
// Alle Werte ERFUNDEN (TEST_…, et_…). Prüft: Vertrag (Prüfsumme, Datenblock gleich den Daten, Kopie in der App bytegleich), Register gleich App, Sperre ohne Schalter, Opt-in, NUR_VORSCHAU beim Buchen,
// Vorschau mit Kennzeichnung, leere Positivliste, die fünf Profile der Version 6 und Stripe/PayPal unverändert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { anfrageFormPruefen, PLATTFORMEN, PLATTFORMEN_ALLE } from '../regel/plattformbericht-form.js';
import { PROFILE_V6, PLATTFORMEN_V6 } from '../regel/plattformbericht-profile-v6-daten.js';
import { PROFILE_ETSY, PROFILE_UNGEPRUEFT, PLATTFORMEN_UNGEPRUEFT } from '../regel/plattformbericht-profile-etsy-daten.js';
import { ETSY_STEUERPROFIL, STEUERPROFILE, ANBIETER_LAND_REGISTER } from '../regel/plattform-steuerprofile-daten.js';
import { ANBIETER_LAND, ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL } from '../regel/plattformbericht-plan.js';
import { aktuelleProfilVersion } from '../regel/plattformbericht-aktionen.js';
import { PLATTFORM_NAMEN } from '../regel/plattformbericht-daten.js';
import { zeile, anfrage, welt, deps, ENV, UID, DATEI, P, CONFIG_AN, importIdOrakel, anfrageId } from './integr-s3-b9-helfer.mjs';

const wurzel = new URL('..', import.meta.url);
const vertrag = readFileSync(new URL('docs/plattformbericht-vertrag-v9.md', wurzel), 'utf8');
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const clone = (x) => JSON.parse(JSON.stringify(x));
const block = () => [...vertrag.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1])).find((x) => x.profile_v9_version !== undefined);
const APP = new URL('../../Kontolux/', wurzel); // Nachbarordner (Worktree etsy-wt oder Desktop)
const appDa = existsSync(new URL('docs/plattformbericht-vertrag-v9.md', APP));

const CONFIG_U = { ...CONFIG_AN, features: { ...CONFIG_AN.features, bericht_import_ungeprueft: 'an' } };
const BESTAETIGT = { ungeprueft_hinweis_bestaetigt_am: '2026-12-06T08:00:00.000Z', ungeprueft_hinweis_version: 'bericht-ungeprueft-v1' };
const ID = 'etsy_monatsabrechnung';
const zeileE = (o) => ({ ...zeile(o, 'etsy'), profil_id: ID });
const anfrageE = (aktion, zeilen, o = {}) => anfrage(aktion, zeilen, {
  plattform: 'etsy', import_id: importIdOrakel({ datei_sha256: DATEI, profil_id: ID }), ...o,
  extra: { profil_id: ID, pruefstufe: 'ungeprueft', kopf_quelle: 'dritt', ...(o.extra || {}) },
});
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs)); return { status: r.status, j: await r.json() }; };
const weltE = (o = {}) => welt({ config: CONFIG_U, plattform: 'etsy', steuerart: 'UNKLAR', einstellungen: BESTAETIGT, ...o });
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

test('V9 Vertrag: Kopf, Prüfsumme, Datenblock gleich Profil- und Registerdaten; Kopie in der App bytegleich', () => {
  assert.match(vertrag, /^vertrag_version: 9$/m); assert.match(vertrag, /^basis_version: 8$/m);
  const m = /^sha256_inhalt: ([0-9a-f]{64})$/m.exec(vertrag);
  assert.ok(m); assert.equal(sha(vertrag.split('\n').filter((l) => !l.startsWith('sha256_inhalt: ')).join('\n')), m[1]);
  const b = block();
  assert.deepEqual(clone(PROFILE_ETSY), b.profile);
  assert.deepEqual(clone(STEUERPROFILE), b.steuerprofile);
  if (appDa) {
    assert.equal(readFileSync(new URL('docs/plattformbericht-vertrag-v9.md', APP), 'utf8'), vertrag, 'Vertrag v9 in App und Worker bytegleich');
    assert.equal(readFileSync(new URL('regel/plattform-steuerprofile-daten.js', APP), 'utf8'), readFileSync(new URL('regel/plattform-steuerprofile-daten.js', wurzel), 'utf8'), 'Register bytegleich');
  }
});

test('V9 Daten: Etsy dritt -> nur_vorschau, leere Positivliste; v6-Tabelle, Stripe/PayPal-Tabelle, Prüfspalten und Anbieterland des Plans unverändert', () => {
  const e = PROFILE_ETSY.etsy;
  assert.deepEqual([e.profil_id, e.anzeige, e.profil_version, e.pruefstufe, e.kopf_quelle, e.wiederverkaeufer, e.nur_vorschau], [ID, 'Etsy', 1, 'ungeprueft', 'dritt', false, true]);
  assert.equal(e.nur_vorschau, e.wiederverkaeufer || ['dritt', 'vermutet'].includes(e.kopf_quelle));
  assert.deepEqual(clone(e.positivliste), { nur_variante: 'en', spalten: {}, pruefen_wenn_ungleich_null: [] });
  assert.deepEqual(Object.keys(PROFILE_V6).sort(), ['copecart', 'digistore24', 'mollie', 'shopify', 'sumup']);
  assert.equal(Object.hasOwn(PLATTFORMEN_V6, 'etsy'), false);
  assert.deepEqual(Object.keys(PROFILE_UNGEPRUEFT).sort(), ['copecart', 'digistore24', 'etsy', 'mollie', 'shopify', 'sumup']);
  assert.equal(PLATTFORMEN_UNGEPRUEFT.etsy, ID); assert.equal(PLATTFORMEN_ALLE.etsy, ID);
  assert.deepEqual(Object.keys(PLATTFORMEN).sort(), ['paypal', 'stripe']);
  assert.deepEqual(clone(ANBIETER_LAND), { stripe_payout_itemized: 'IE', paypal_aktivitaet: 'LU' });
  assert.equal(Object.hasOwn(ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL, ID), false);
  assert.equal(aktuelleProfilVersion('etsy'), 1); assert.equal(PLATTFORM_NAMEN.etsy, 'Etsy');
});

test('V9 Register: Etsy Ireland UC (IE, Doku), nichts vorausgewählt, Einnahmewerte nur aus Version 8; Land nur aus belegten Einträgen', () => {
  assert.deepEqual([ETSY_STEUERPROFIL.vertragspartner.name, ETSY_STEUERPROFIL.vertragspartner.land, ETSY_STEUERPROFIL.vertragspartner.kennz], ['Etsy Ireland UC', 'IE', 'Doku']);
  assert.equal(ETSY_STEUERPROFIL.gebuehr_vorschlag.vorausgewaehlt, null);
  for (const w of [...ETSY_STEUERPROFIL.einnahme_werte.regel, ...ETSY_STEUERPROFIL.einnahme_werte.ku]) assert.ok(['DE_19', 'DE_7', 'KU', 'OFFEN'].includes(w), w);
  assert.deepEqual(clone(ANBIETER_LAND_REGISTER), { etsy_monatsabrechnung: 'IE' });
  assert.equal(Object.isFrozen(ETSY_STEUERPROFIL) && Object.isFrozen(ETSY_STEUERPROFIL.gebuehr_vorschlag), true);
});

test('V9 Form: ohne Freigabe FORM plattform; mit Freigabe angenommen; pruefstufe/kopf_quelle Pflicht und gleich der Tabelle; jede Zusatzspalte SCHLUESSEL_UNBEKANNT', () => {
  const b = anfrageE('vorschau', [zeileE({ ref: 'et_TEST_0001', brutto: 2500 })]);
  const aus = anfrageFormPruefen(b);
  assert.deepEqual([aus.ok, aus.fehler.code, aus.fehler.feld], [false, 'FORM', 'plattform']);
  const an = anfrageFormPruefen(b, { ungeprueft: true });
  assert.equal(an.ok, true, JSON.stringify(an.fehler));
  for (const [feld, wert] of [['pruefstufe', 'geprueft'], ['kopf_quelle', 'offiziell'], ['kopf_quelle', 'teils_offiziell'], ['pruefstufe', undefined]]) {
    const r = anfrageFormPruefen({ ...b, [feld]: wert }, { ungeprueft: true });
    assert.deepEqual([r.ok, r.fehler.code, r.fehler.feld], [false, 'FORM', feld], `${feld}=${wert}`);
  }
  const mitZusatz = anfrageE('vorschau', [{ ...zeileE({ ref: 'et_TEST_0002', brutto: 2500 }), zusatz: { title: 'Testbecher ERFUNDEN' } }]);
  const r = anfrageFormPruefen(mitZusatz, { ungeprueft: true });
  assert.equal(r.ok, false); assert.equal(r.fehler.code, 'SCHLUESSEL_UNBEKANNT');
});

test('V9 Endpunkt: ohne bericht_import_ungeprueft 400 FORM plattform (nichts geschrieben); ohne Opt-in 403 UNGEPRUEFT_NICHT_BESTAETIGT; buchen nach Opt-in 403 NUR_VORSCHAU', async () => {
  const z = [zeileE({ ref: 'et_TEST_0003', brutto: 2500 })];
  for (const features of [CONFIG_AN.features, { ...CONFIG_AN.features, bericht_import_ungeprueft: 'aus' }]) {
    const fs = weltE({ config: { ...CONFIG_AN, features } }); const vorher = abbild(fs); fs.log.commits = 0;
    const r = await post(fs, anfrageE('vorschau', z));
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld], [400, 'FORM', 'plattform']);
    assert.equal(fs.log.commits, 0); assert.equal(abbild(fs), vorher);
  }
  const ohne = weltE({ einstellungen: {} }); const vorher = abbild(ohne);
  const r1 = await post(ohne, anfrageE('vorschau', z));
  assert.deepEqual([r1.status, r1.j.fehler[0].code, r1.j.plattform], [403, 'UNGEPRUEFT_NICHT_BESTAETIGT', 'etsy']);
  assert.equal(abbild(ohne), vorher);
  const fs = weltE(); const vorher2 = abbild(fs); fs.log.commits = 0;
  const r2 = await post(fs, anfrageE('buchen', z, { bestaetigungen: { einnahme_fehlt: true } }));
  assert.deepEqual([r2.status, r2.j.fehler[0].code], [403, 'NUR_VORSCHAU']);
  assert.equal(fs.log.commits, 0); assert.equal(abbild(fs), vorher2);
});

test('V9 Endpunkt: Opt-in über einstellungen speichert Fassung und Zeit; danach Vorschau 200 mit pruefstufe, kopf_quelle dritt und Hinweis PROFIL_UNGEPRUEFT; Verkauf, Gebühr, Auszahlung klassifiziert', async () => {
  const fs = weltE({ einstellungen: {} });
  const e = await post(fs, { aktion: 'einstellungen', anfrage_id: anfrageId('TEST_etsy_s'), userId: UID, plattform: 'etsy', ungeprueft_hinweis_bestaetigt: true, ungeprueft_hinweis_version: 'bericht-ungeprueft-v1' });
  assert.equal(e.status, 200, JSON.stringify(e.j));
  assert.equal(fs.lies(P.status('etsy')).ungeprueft_hinweis_version, 'bericht-ungeprueft-v1');
  const zeilen = [
    zeileE({ ref: 'et_TEST_0010', brutto: 2500, objekt_ref: '1000001' }),
    { ...zeileE({ ref: 'et_TEST_0011', brutto: 0, gebuehr: -163 }), art: 'gebuehr', art_roh: 'fee', objekt_ref: '1000001' },
    { ...zeileE({ ref: 'et_TEST_0012', brutto: -2337, auszahlung_ref: 'et_TEST_0012' }), art: 'auszahlung', art_roh: 'deposit' },
  ];
  const v = await post(fs, anfrageE('vorschau', zeilen));
  assert.equal(v.status, 200, JSON.stringify(v.j));
  assert.deepEqual([v.j.pruefstufe, v.j.kopf_quelle], ['ungeprueft', 'dritt']);
  assert.ok(v.j.hinweise.some((h) => h.code === 'PROFIL_UNGEPRUEFT'));
  assert.ok(Array.isArray(v.j.belege_geplant) && v.j.belege_geplant.some((b) => b.bericht_art === 'einnahme'), JSON.stringify(v.j.belege_geplant));
});

test('V9 Gegenlesung: NUR_VORSCHAU fail-closed – nach Opt-in und mit allen Schaltern schreibt keine andere Aktion für etsy etwas (kein Protokoll, kein Beleg)', async () => {
  const CFG = { ...CONFIG_U, features: { ...CONFIG_U.features, bericht_zeilen_entscheiden: 'an', p5b_einzelruecknahme: 'an' } };
  const H = 'a'.repeat(32);
  const faelle = {
    buchen: null,
    zeile_entscheiden: { import_id: H, tag: '2026-10-14', z: H, entscheidung: { art: 'fehlt_buchen', bestaetigt: true } },
    nachtrag: { import_id: H, tag: '2026-10-14', z: H, bestritten: false },
    zeilen_ausnehmen: { import_id: H, tag: '2026-10-14', zeilen: [{ zeile_nr: 3, code: 'BETRAG_UNLESBAR', grund: 'datei_fehlerhaft', bestaetigt: true }] },
    zeile_zuruecknehmen: { import_id: H, tag: '2026-10-14', z: H, bestaetigt: true },
    auszahlung_bank: { auszahlung_ref: 'et_' + H, bank: { datum: '2026-10-17', betrag_cent: -3153, fingerabdruck: 'abc' }, zugeordnet_durch: 'nutzer', nutzer_bestaetigt: true },
    monat_vollstaendig: { monat: '2026-10', vollstaendig: true, import_ids: [], offene_punkte_bestaetigt: true },
    zurueckziehen: { import_id: H, tag: '2026-10-14' },
  };
  for (const [aktion, extra] of Object.entries(faelle)) {
    const fs = weltE({ config: CFG }); const vorher = abbild(fs); fs.log.commits = 0;
    const body = extra ? { aktion, anfrage_id: anfrageId('TEST_etsy_' + aktion), userId: UID, plattform: 'etsy', ...extra }
      : anfrageE('buchen', [zeileE({ ref: 'et_TEST_0020', brutto: 2500 })], { bestaetigungen: { einnahme_fehlt: true } });
    const r = await post(fs, body);
    assert.ok(r.status >= 400, `${aktion}: ${r.status} ${JSON.stringify(r.j)}`);
    assert.equal(fs.log.commits, 0, aktion); assert.equal(abbild(fs), vorher, aktion);
  }
});
