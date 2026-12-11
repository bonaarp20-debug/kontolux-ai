// Stufe 2b-II (Worker), W6: Schalter fremdwaehrung und ust_kurse, AGB-Bindung, Kern-Abhängigkeit, Listen gegen den Kern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import {
  FEATURE_FREMDWAEHRUNG, FEATURE_UST_KURSE, FEATURES_INTEGRATIONEN_2B2, FEATURES_AGB_2B2, FEATURES_INTEGRATIONEN_2B, FEATURES_RELEASE_B, FEATURES_KASSE, FEATURES_INTEGRATIONEN,
  FEATURES_MAX, FEATURE_NAME_MUSTER, configBereinigen, featureAktiv, kernOptionenFuer, kernOptionenFuerKonto, kernOptionenNormieren,
} from '../regel/gemeinsam.js';
import { readFileSync } from 'node:fs';

const cfg = (features, kern = 'an') => configBereinigen({ kern_max: kern, features });

test('W6 Namen: fremdwaehrung und ust_kurse sind gültige Feature-Namen, fehlend = aus', () => {
  assert.equal(FEATURE_FREMDWAEHRUNG, 'fremdwaehrung');
  assert.equal(FEATURE_UST_KURSE, 'ust_kurse');
  assert.deepEqual([...FEATURES_INTEGRATIONEN_2B2].sort(), ['fremdwaehrung', 'ust_kurse']);
  for (const n of FEATURES_INTEGRATIONEN_2B2) assert.match(n, FEATURE_NAME_MUSTER);
  assert.equal(featureAktiv(null, 'fremdwaehrung'), false);
  assert.equal(featureAktiv(cfg({}), 'fremdwaehrung'), false);
  assert.equal(featureAktiv(cfg({}), 'ust_kurse'), false);
  assert.equal(featureAktiv(cfg({ fremdwaehrung: 'an', ust_kurse: 'an' }), 'fremdwaehrung'), true);
  assert.equal(featureAktiv(cfg({ fremdwaehrung: 'kaputt' }), 'fremdwaehrung'), false);
});

test('W6 kern_max aus schaltet fremdwaehrung ab (hängt am Kern), ust_kurse nicht (keine Zahlenwirkung)', () => {
  const c = cfg({ fremdwaehrung: 'an', ust_kurse: 'an', erstattung_korrektur: 'an' }, 'aus');
  assert.equal(featureAktiv(c, 'fremdwaehrung'), false);
  assert.equal(featureAktiv(c, 'erstattung_korrektur'), false);
  assert.equal(featureAktiv(c, 'ust_kurse'), true);
});

test('W6 Kern-Optionen: fremdwaehrung und erstattung_korrektur schalten die Kern-Optionen fremdwaehrung und plattform_erstattung, kern_max aus alles aus', () => {
  assert.deepEqual(kernOptionenFuer(cfg({ fremdwaehrung: 'an' })).regeln.fremdwaehrung, true);
  assert.deepEqual(kernOptionenFuer(cfg({ fremdwaehrung: 'an' })).regeln.plattform_erstattung, false);
  assert.deepEqual(kernOptionenFuer(cfg({ erstattung_korrektur: 'an' })).regeln.plattform_erstattung, true);
  assert.deepEqual(kernOptionenFuer(cfg({ fremdwaehrung: 'an', erstattung_korrektur: 'an' }, 'aus')).regeln.fremdwaehrung, false);
  assert.deepEqual(kernOptionenFuer(null), Steuerkern.optionenAusFeatures({}));
  assert.deepEqual(Object.keys(kernOptionenNormieren(undefined).regeln).sort(), [...Steuerkern.KERN_REGELN].sort());
});

test('W6 AGB-Bindung: ohne Zustimmung zur Fassung B sind beide neuen Kern-Optionen aus, mit Zustimmung an (wie die Bindung in der Kern-Liste KERN_FEATURES_AGB.B)', () => {
  const c = cfg({ fremdwaehrung: 'an', erstattung_korrektur: 'an', ausland: 'an' });
  const ohne = kernOptionenFuerKonto(c, false).regeln;
  assert.equal(ohne.fremdwaehrung, false);
  assert.equal(ohne.plattform_erstattung, false);
  assert.equal(ohne.rc_eingang, false, 'bestehende Release-B-Bindung bleibt');
  const mit = kernOptionenFuerKonto(c, true).regeln;
  assert.equal(mit.fremdwaehrung, true);
  assert.equal(mit.plattform_erstattung, true);
  assert.equal(mit.rc_eingang, true);
  for (const f of FEATURES_AGB_2B2) assert.ok(Steuerkern.KERN_FEATURES_AGB.B.includes(f), `${f} steht in der Kern-Liste B`);
  // Fassung C ausgeschaltet (fassungC null): gleiche Bindung
  assert.equal(kernOptionenFuerKonto(c, false, { fassungC: null }).regeln.fremdwaehrung, false);
});

test('W6 kernOptionenFuerKontoLaden: nur fremdwaehrung an braucht die Zustimmung (eine Unteranfrage) und wirkt mit ihr; ohne Zustimmung aus', async () => {
  const { fakeFirestore } = await import('./regel-fake-firestore.mjs');
  const { kernOptionenFuerKontoLaden, kernOptionenBrauchenZustimmung } = await import('../regel/gemeinsam.js');
  const { erzeugeSchicht } = await import('../regel/firestore.js');
  const c = cfg({ fremdwaehrung: 'an' });
  assert.equal(kernOptionenBrauchenZustimmung(c), true);
  assert.equal(kernOptionenBrauchenZustimmung(cfg({ ust_kurse: 'an' })), false);
  const mit = fakeFirestore(); mit.setze('users/u123456/agb_zustimmung/z1', { version: '2026-11-15-1' });
  assert.equal((await kernOptionenFuerKontoLaden('u123456', c, { fs: erzeugeSchicht({ token: 't', fetchFn: mit.fetchFn }) })).regeln.fremdwaehrung, true);
  const ohne = fakeFirestore();
  assert.equal((await kernOptionenFuerKontoLaden('u123456', c, { fs: erzeugeSchicht({ token: 't', fetchFn: ohne.fetchFn }) })).regeln.fremdwaehrung, false);
});

test('W6 Listen gegen den Kern: jede Kern-Option mit Feature 2b-II hat ihren Worker-Namen; Feature-Zahl bleibt unter der Grenze', () => {
  for (const [regel, feature] of Object.entries(Steuerkern.KERN_OPTION_FEATURES)) {
    if (['fremdwaehrung', 'plattform_erstattung'].includes(regel)) assert.ok([...FEATURES_INTEGRATIONEN_2B, ...FEATURES_INTEGRATIONEN_2B2].includes(feature), `${regel} -> ${feature}`);
  }
  const bekannt = new Set([...FEATURES_RELEASE_B, ...FEATURES_KASSE, ...FEATURES_INTEGRATIONEN, ...FEATURES_INTEGRATIONEN_2B, ...FEATURES_INTEGRATIONEN_2B2,
    'steuerprofil', 'migration', 'beleg_formular', 'voranmeldung', 'fristen', 'festschreibung', 'festschreibung_abgeben', 'euer', 'dashboard', 'zahlung', 'wechsel', 'umfang', 'ausland', 'rechnung', 'erechnung', 'datev_import', 'plattform', 'oss']);
  assert.ok(bekannt.size <= FEATURES_MAX, `bekannte Namen: ${bekannt.size}`);
});

test('W6 Kern-Version der Kopie: -29 (Bericht-Storno), Manifest und VERSION stimmen', () => {
  assert.equal(Steuerkern.KERN_VERSION, '2026.12.11-37'); // Freeze -30 (K1.6), KERN-B -31, KERN-F2 -32, UST-JAHR -33, EUER-AV -34, GEWST -35, JAHRESWECHSEL -36, GESAMTCHECK -37
  const m = JSON.parse(readFileSync(new URL('../steuerkern/MANIFEST.json', import.meta.url), 'utf8'));
  assert.equal(m.kern_version ?? m.version, '2026.12.11-37'); // Freeze -30 (K1.6), KERN-B -31, KERN-F2 -32, UST-JAHR -33, EUER-AV -34, GEWST -35, JAHRESWECHSEL -36, GESAMTCHECK -37
});

// ── W6: Sammelklärung und Festschreibung ─────────────────────────────────────────────────────────────────
import { klaerungSperren, klaerungSperrCode } from '../regel/erstattung-korrektur.js';
import { regelFestschreibung } from '../regel/festschreibung.js';
import { snapshotFuer } from '../regel/festschreibung-kern.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

test('W6 Sammelklärung: mit Schalter fremdwaehrung klärt sie auch Belege nicht, deren fremd noch nicht endgültig ist (auch ohne Hinweistext und ohne fremdwaehrung_sperre); endgültige Belege klärt sie wie Euro-Belege', () => {
  const s = klaerungSperren(cfg({ fremdwaehrung: 'an' }), 'u1');
  assert.deepEqual(s, { fremdwaehrung: true, erstattung: false });
  const d = (status) => ({ quelle: 'stripe_webhook', typ: 'rechnung_ausgehend', buchungstext: 'pi_1', fremd: { version: 1, waehrung: 'USD', status } });
  assert.equal(klaerungSperrCode(d('vorlaeufig_kurs_fehlt'), s), 'fremdwaehrung');
  assert.equal(klaerungSperrCode(d('mischsatz'), s), 'fremdwaehrung');
  assert.equal(klaerungSperrCode(d('endgueltig'), s), null);
  assert.equal(klaerungSperrCode({ ...d('endgueltig'), buchungstext: 'Fremdwährung: 1,00 USD, nicht in Euro umgerechnet' }, s), 'fremdwaehrung', 'Hinweistext zählt weiter');
  assert.equal(klaerungSperren(cfg({}), 'u1'), null, 'beide Schalter aus: alles wie heute');
  // Gegenlesung AR N4: ein vorläufiger Beleg wird auch beim Notaus (beide Schalter aus, kein Sperr-Objekt) nie für die Sammelklärung freigegeben; nur der Hinweistext hängt weiter am Schalter
  assert.equal(klaerungSperrCode(d('vorlaeufig_kurs_fehlt'), null), 'fremdwaehrung');
  assert.equal(klaerungSperrCode(d('vorlaeufig_kurs_fehlt'), undefined), 'fremdwaehrung');
  assert.equal(klaerungSperrCode(d('vorlaeufig_kurs_fehlt'), { fremdwaehrung: false, erstattung: true }), 'fremdwaehrung');
  assert.equal(klaerungSperrCode(d('endgueltig'), null), null, 'endgültige Belege sind frei');
  assert.equal(klaerungSperrCode({ ...d('endgueltig'), buchungstext: 'Fremdwährung: 1,00 USD, nicht in Euro umgerechnet' }, null), null, 'der Hinweistext allein sperrt ohne Schalter nicht (heutiges Verhalten bei aus)');
  assert.equal(klaerungSperrCode({ quelle: 'manuell', fremd: { status: 'vorlaeufig_kurs_fehlt' } }, null), null, 'nur Plattformbelege');
});

test('W6 Festschreibung: vorläufige Belege (Kurs fehlt) zählen als unvollständig und werden mit ihrer Zahl genannt (Antwort und Protokoll); sie sperren die Festschreibung nicht, wenn der Nutzer bestätigt', async () => {
  const UID = 'nutzerFW0000000000000001';
  const PROFIL = { version: 2, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
    versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
  const euro = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', datum: '2026-08-10', bezahlt: true, bezahlt_am: '2026-08-20', absender: 'Kunde', rechnungsnr: 'R1', quelle: 'stripe_webhook', createdAt: '2026-08-20T09:00:00.000Z' };
  const usd = { ...euro, betrag: 59.5, betrag_netto: 59.5, mwst_satz: 'keine', rechnungsnr: 'R2', ust_unklar: true, buchungstext: 'Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen.', fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt' } };
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { festschreibung: 'an' } });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(`users/${UID}/dokumente/d1`, euro);
  fs.setze(`users/${UID}/dokumente/d2`, usd);
  const zeilen = () => fs.pfade(`users/${UID}/dokumente/`).filter((x) => x.split('/').length === 4).map((x) => ({ id: x.split('/').pop(), daten: fs.lies(x) }));
  const kernOpt = kernOptionenFuer(cfg({ festschreibung: 'an' }));
  const snap = snapshotFuer(zeilen(), PROFIL, 'ust-2026-Q3', { optionen: kernOpt });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', heute: () => '2026-11-14', jetzt: () => '2026-11-14T10:00:00.000Z' };
  const rufe = async (body) => { const r = await regelFestschreibung({ userId: UID, anfrage_id: `fw-${Math.random().toString(36).slice(2, 12)}`, ...body }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const ohneBestaetigung = await rufe({ aktion: 'festschreiben', periode_id: 'ust-2026-Q3', snapshot: { zeilen: snap.zeilen, ausgeschlossen_anzahl: snap.ausgeschlossen_anzahl } });
  assert.equal(ohneBestaetigung.status, 400);
  assert.equal(ohneBestaetigung.json.fehler[0].code, 'UNVOLLSTAENDIG_NICHT_BESTAETIGT');
  assert.equal(ohneBestaetigung.json.vorlaeufige_kurs_belege, 1);
  const mit = await rufe({ aktion: 'festschreiben', periode_id: 'ust-2026-Q3', unvollstaendig_bestaetigt: true, snapshot: { zeilen: snap.zeilen, ausgeschlossen_anzahl: snap.ausgeschlossen_anzahl } });
  assert.equal(mit.status, 200, JSON.stringify(mit.json));
  const audit = fs.pfade(`users/${UID}/audit_v2/e`).map((p) => fs.lies(p)).find((x) => x.aktion === 'festschreibung_start');
  assert.equal(audit.details.vorlaeufige_kurs_belege, 1);
  // ohne vorläufige Belege: Antwort und Protokoll wie vorher (kein neues Feld)
  fs.setze(`users/${UID}/dokumente/d2`, { ...euro, rechnungsnr: 'R3', datum: '2026-05-10', bezahlt_am: '2026-05-20', createdAt: '2026-05-20T09:00:00.000Z' });
  const snap2 = snapshotFuer(zeilen(), PROFIL, 'ust-2026-Q2', { optionen: kernOpt });
  const ok = await rufe({ aktion: 'festschreiben', periode_id: 'ust-2026-Q2', snapshot: { zeilen: snap2.zeilen, ausgeschlossen_anzahl: snap2.ausgeschlossen_anzahl } });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const a2 = fs.pfade(`users/${UID}/audit_v2/e`).map((p) => fs.lies(p)).filter((x) => x.aktion === 'festschreibung_start').pop();
  assert.equal(a2.details.vorlaeufige_kurs_belege, undefined);
});
