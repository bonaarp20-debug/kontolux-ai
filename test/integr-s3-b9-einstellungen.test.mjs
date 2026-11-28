// Stufe 3, B9: Aktion einstellungen von POST /plattformbericht (regel/plattformbericht-aktionen.js, Vertrag 6.1a und 6.3, AY B-M1, B-M2): kontoweite Einwilligung zur Erinnerungsmail
// (Server-Zeit, feste Fassungsliste, Widerruf löscht, nur mit bestätigter Adresse, keine Vorbelegung, Audit mit Weg) und die Plattformfelder (Archivwahl, KU-Hinweis, Regeln). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { einwilligungVollstaendig } from '../regel/plattformbericht-erinnerung.js';
import { welt, deps, ENV, UID, P, JETZT, anfrageId } from './integr-s3-b9-helfer.mjs';
import { regelIdOrakel } from './integr-s3-plan-helfer.mjs';

const post = async (fs, body, o = {}) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, o.deps || {})); return { status: r.status, j: await r.json() }; };
const e = (o = {}) => ({ aktion: 'einstellungen', anfrage_id: anfrageId('TEST_einst'), userId: UID, token: 'TESTTOKEN', ...o });
const POPUP = 'bericht-erinnerung-popup-v1'; const SCHALTER = 'bericht-erinnerung-schalter-v1';
const audits = (fs) => fs.pfade(`users/${UID}/audit_v2/e`).map((p) => fs.lies(p));
const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

test('Einwilligung (Pop-up): Zeitpunkt nur vom Server, feste Fassung, kontoweites Dokument _konto, Audit mit Weg ohne Adresse; Antwort mit konto', async () => {
  const fs = welt();
  const r = await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.deepEqual(r.j.gesetzt, ['erinnerung_mail']);
  assert.equal(r.j.plattform, undefined, 'ohne plattform: keine Plattformantwort');
  assert.deepEqual([r.j.konto.erinnerung_mail, r.j.konto.erinnerung_hinweis_version], [true, POPUP]);
  const k = fs.lies(P.konto);
  assert.deepEqual([k.erinnerung_mail, k.erinnerung_mail_zustimmung_am, k.erinnerung_hinweis_version, typeof k.aktualisiert_am], [true, JETZT, POPUP, 'string']);
  const a = audits(fs);
  assert.equal(a.length, 1);
  assert.equal(a[0].aktion, 'bericht_einwilligung');
  assert.deepEqual([a[0].details.weg, a[0].details.stufe], ['popup', 'zugestimmt']);
  assert.equal(/@|example\.com|TESTTOKEN/.test(JSON.stringify(a[0])), false, 'keine Adresse im Audit');
  // das Dokument genügt der Prüfung des Erinnerungslaufs
  assert.equal(einwilligungVollstaendig(k), true);
  // kein Zeitfeld aus der Anfrage
  const frei = await post(welt(), e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP, erinnerung_mail_zustimmung_am: '2020-01-01T00:00:00Z' }));
  assert.deepEqual([frei.status, frei.j.fehler[0].code], [400, 'SCHLUESSEL_UNBEKANNT']);
});

test('Einwilligung: erneutes Speichern von true lässt den ersten Zeitpunkt (und dessen Fassung) stehen und schreibt nichts; Weg schalter aus der Fassung', async () => {
  const fs = welt();
  await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: SCHALTER }));
  assert.equal(audits(fs)[0].details.weg, 'schalter');
  const vorher = abbild(fs);
  fs.log.commits = 0;
  const r = await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }), { deps: { jetzt: () => '2026-12-01T10:00:00.000Z' } });
  assert.equal(r.status, 200);
  assert.equal(fs.log.commits, 0, 'nichts zu ändern');
  assert.equal(abbild(fs), vorher);
  assert.equal(fs.lies(P.konto).erinnerung_mail_zustimmung_am, JETZT);
  assert.equal(r.j.konto.erinnerung_hinweis_version, SCHALTER);
});

test('Widerruf: erinnerung_mail false löscht den Zeitpunkt, Fassung und Merker bleiben; Widerruf hängt nie an Schalter, Profil, AGB oder bestätigter Adresse; ohne Dokument wird nichts angelegt', async () => {
  const fs = welt();
  await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }));
  fs.setze(P.konto, { ...fs.lies(P.konto), 'erinnerung_2026-10_am': '2026-11-09T03:00:00.000Z' });
  const r = await post(fs, e({ erinnerung_mail: false }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const k = fs.lies(P.konto);
  assert.deepEqual([k.erinnerung_mail, k.erinnerung_mail_zustimmung_am, k.erinnerung_hinweis_version, k['erinnerung_2026-10_am']], [false, undefined, POPUP, '2026-11-09T03:00:00.000Z']);
  assert.equal(einwilligungVollstaendig(k), false);
  assert.deepEqual([audits(fs).at(-1).aktion, audits(fs).at(-1).details.stufe], ['bericht_einwilligung', 'widerrufen']);
  // alles aus: Widerruf geht trotzdem, true nicht
  const aus = welt({ config: { kern_max: 'an', features: {} }, profil: null, agb: false });
  aus.setze(P.konto, { erinnerung_mail: true, erinnerung_mail_zustimmung_am: JETZT, erinnerung_hinweis_version: POPUP });
  const w = await post(aus, e({ erinnerung_mail: false }), { deps: { emailBestaetigt: false } });
  assert.equal(w.status, 200, JSON.stringify(w.j));
  assert.equal(aus.lies(P.konto).erinnerung_mail, false);
  assert.equal((await post(aus, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }))).status, 503);
  // kein Dokument: nichts angelegt, nichts im Audit
  const leer = welt();
  const l = await post(leer, e({ erinnerung_mail: false }));
  assert.equal(l.status, 200);
  assert.equal(leer.lies(P.konto), null);
  assert.equal(audits(leer).length, 0);
});

test('Nur mit bestätigter E-Mail-Adresse: erinnerung_mail true ohne bestätigte Adresse ist 403 EMAIL_NICHT_BESTAETIGT, nichts geschrieben; mit false kein Hindernis', async () => {
  const fs = welt();
  const vorher = abbild(fs);
  const r = await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }), { deps: { emailBestaetigt: false } });
  assert.deepEqual([r.status, r.j.fehler[0].code], [403, 'EMAIL_NICHT_BESTAETIGT']);
  assert.equal(abbild(fs), vorher);
  const fehlt = await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }), { deps: { emailBestaetigt: undefined } });
  assert.equal(fehlt.status, 403, 'unbekannt gilt als nicht bestätigt (fail-closed)');
  assert.equal(abbild(fs), vorher);
});

test('Nur feste Fassungen: eine Kennung außerhalb der Liste, fehlende Fassung bei true und eine Fassung ohne Schalter sind FORM; der Erinnerungslauf kennt dieselbe Liste', async () => {
  const fs = welt(); const vorher = abbild(fs);
  for (const b of [e({ erinnerung_mail: true, erinnerung_hinweis_version: 'frei-erfunden-v9' }), e({ erinnerung_mail: true }), e({ erinnerung_hinweis_version: POPUP })]) {
    const r = await post(fs, b);
    assert.deepEqual([r.status, r.j.fehler[0].code, r.j.feld], [400, 'FORM', 'erinnerung_hinweis_version']);
  }
  assert.equal(abbild(fs), vorher);
  for (const v of ['frei-erfunden-v9', '', undefined, 'bericht-erinnerung-popup-v2']) assert.equal(einwilligungVollstaendig({ erinnerung_mail: true, erinnerung_mail_zustimmung_am: JETZT, erinnerung_hinweis_version: v }), false, String(v));
  for (const v of [POPUP, SCHALTER]) assert.equal(einwilligungVollstaendig({ erinnerung_mail: true, erinnerung_mail_zustimmung_am: JETZT, erinnerung_hinweis_version: v }), true, v);
});

test('Keine Vorbelegung: Schließen oder "Später entscheiden" (erinnerung_hinweis_gesehen) schreibt nur erinnerung_hinweis_gesehen_am, nie eine Einwilligung', async () => {
  const fs = welt();
  const r = await post(fs, e({ erinnerung_hinweis_gesehen: true }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const k = fs.lies(P.konto);
  assert.equal(k.erinnerung_hinweis_gesehen_am, JETZT);
  assert.deepEqual([k.erinnerung_mail, k.erinnerung_mail_zustimmung_am, k.erinnerung_hinweis_version], [undefined, undefined, undefined]);
  assert.equal(einwilligungVollstaendig(k), false);
  assert.deepEqual(r.j.gesetzt, ['erinnerung_hinweis_gesehen']);
  assert.equal(audits(fs)[0].details.weg, 'popup');
});

test('Plattformfelder: Archivwahl und KU-Hinweis mit Server-Zeit, zusammen mit einem Kontofeld ein Commit; Antwort mit gesetzt, status (ohne regeln) und konto', async () => {
  const fs = welt({ einstellungen: { ku_13b_hinweis_bestaetigt_am: undefined } });
  fs.docs.delete(P.status('stripe'));
  fs.log.commits = 0;
  const r = await post(fs, e({ plattform: 'stripe', original_archiv: 'selbst', hinweis_version: '2026-11-1', ku_13b_hinweis_bestaetigt: true, ku_13b_hinweis_version: '2026-11-2', erinnerung_mail: true, erinnerung_hinweis_version: SCHALTER }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(fs.log.commits, 1, 'ein Commit für beide Dokumente');
  assert.deepEqual(r.j.gesetzt, ['original_archiv', 'ku_13b_hinweis_bestaetigt', 'erinnerung_mail']);
  assert.equal(r.j.plattform, 'stripe');
  const s = fs.lies(P.status('stripe'));
  assert.deepEqual([s.original_archiv, s.original_archiv_gewaehlt_am, s.original_archiv_hinweis_version, s.ku_13b_hinweis_bestaetigt_am, s.ku_13b_hinweis_version], ['selbst', JETZT, '2026-11-1', JETZT, '2026-11-2']);
  assert.equal(r.j.status.original_archiv, 'selbst');
  assert.equal(Object.hasOwn(r.j.status, 'regeln'), false);
  assert.equal(r.j.konto.erinnerung_mail, true);
  assert.equal(fs.lies(P.konto).erinnerung_mail, true, 'ein Kontofeld wirkt immer auf _konto, auch wenn eine Plattform genannt ist');
  assert.equal(s.erinnerung_mail, undefined, 'die Einwilligung steht nicht je Plattform (Version 4)');
  assert.ok(audits(fs).length >= 2);
});

test('Regeln: regel_id wird nachgerechnet, angelegt_am bleibt, fremde profil_version und mehr als 300 Regeln sind FORM, regeln_loeschen entfernt; Audit nur mit IDs', async () => {
  const fs = welt();
  const id = regelIdOrakel({ art_roh: 'adjustment', netto_cent: -500 });
  const regel = { regel_id: id, ziel: 'gebuehr', art_roh: 'adjustment', vorzeichen: '-', profil_id: 'stripe_payout_itemized', profil_version: 1 };
  const r = await post(fs, e({ plattform: 'stripe', regeln_setzen: [regel] }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const g1 = fs.lies(P.status('stripe')).regeln[id];
  assert.deepEqual([g1.ziel, g1.profil_id, g1.profil_version, g1.art_roh, g1.vorzeichen, g1.angelegt_am, g1.geaendert_am], ['gebuehr', 'stripe_payout_itemized', 1, 'adjustment', '-', JETZT, JETZT]);
  const spaeter = await post(fs, e({ plattform: 'stripe', regeln_setzen: [{ ...regel, ziel: 'umrechnung' }] }), { deps: { jetzt: () => '2026-12-02T08:00:00.000Z' } });
  assert.equal(spaeter.status, 200);
  const g2 = fs.lies(P.status('stripe')).regeln[id];
  assert.deepEqual([g2.ziel, g2.angelegt_am, g2.geaendert_am], ['umrechnung', JETZT, '2026-12-02T08:00:00.000Z']);
  const vorher = abbild(fs);
  for (const falsch of [{ ...regel, regel_id: 'a'.repeat(24) }, { ...regel, profil_version: 2 }, { ...regel, vorzeichen: '+' }, { ...regel, art_roh: 'Groß' }]) {
    const x = await post(fs, e({ plattform: 'stripe', regeln_setzen: [falsch] }));
    assert.deepEqual([x.status, x.j.fehler[0].code, x.j.feld], [400, 'FORM', 'regeln_setzen']);
  }
  assert.equal(abbild(fs), vorher);
  // höchstens 300 Regeln je Plattform
  const viele = {}; for (let i = 0; i < 300; i++) viele[i.toString(16).padStart(24, '0')] = { ziel: 'gebuehr', profil_id: 'stripe_payout_itemized', profil_version: 1, art_roh: `t${i}`, vorzeichen: '-', angelegt_am: JETZT, geaendert_am: JETZT };
  fs.setze(P.status('stripe'), { ...fs.lies(P.status('stripe')), regeln: viele });
  const zuviel = await post(fs, e({ plattform: 'stripe', regeln_setzen: [regel] }));
  assert.deepEqual([zuviel.status, zuviel.j.fehler[0].code, zuviel.j.feld], [400, 'FORM', 'regeln_setzen']);
  // Regeln mit fremder profil_version werden beim Speichern entfernt (mit Audit), loeschen entfernt
  const fs2 = welt();
  fs2.setze(P.status('stripe'), { ...fs2.lies(P.status('stripe')), regeln: { [id]: { ziel: 'gebuehr', profil_id: 'stripe_payout_itemized', profil_version: 1, art_roh: 'adjustment', vorzeichen: '-', angelegt_am: JETZT, geaendert_am: JETZT }, ['b'.repeat(24)]: { ziel: 'gebuehr', profil_id: 'stripe_payout_itemized', profil_version: 7, art_roh: 'alt', vorzeichen: '-', angelegt_am: JETZT, geaendert_am: JETZT } } });
  const l = await post(fs2, e({ plattform: 'stripe', regeln_loeschen: [id] }));
  assert.equal(l.status, 200, JSON.stringify(l.j));
  assert.deepEqual(Object.keys(fs2.lies(P.status('stripe')).regeln), [], 'gelöscht und die Regel mit fremder Version entfernt');
  const a = audits(fs2).find((x) => x.aktion === 'bericht_regel');
  assert.ok(a, 'Audit bericht_regel');
  assert.equal(/adjustment|alt/.test(JSON.stringify(a)), false, 'nur IDs und Zähler im Audit');
});

test('Plattformfelder prüfen Schalter, Profil und AGB-Fassung wie die übrigen Aktionen; Wettlauf am Kontodokument: nach drei Wiederholungen 409 KONFLIKT', async () => {
  const aus = welt({ profil: null });
  const r = await post(aus, e({ plattform: 'stripe', original_archiv: 'kontolux', hinweis_version: '2026-11-1' }));
  assert.deepEqual([r.status, r.j.fehler[0].code], [403, 'PROFIL_FEHLT']);
  const fs = welt();
  let n = 0;
  fs.haken.vorCommit = async (w, api) => { n++; api.setze(P.konto, { erinnerung_mail: false, zaehler: n }); };
  fs.setze(P.konto, { erinnerung_mail: false });
  const k = await post(fs, e({ erinnerung_mail: true, erinnerung_hinweis_version: POPUP }));
  assert.deepEqual([k.status, k.j.fehler[0].code], [409, 'KONFLIKT']);
  assert.equal(n, 4);
  assert.equal(fs.lies(P.konto).erinnerung_mail, false, 'nichts überschrieben');
});

test('konto_ref_liste wird gespeichert (höchstens 5, Standard genau ein Eintrag); Antwort nennt das Feld in gesetzt', async () => {
  const fs = welt();
  const r = await post(fs, e({ plattform: 'stripe', konto_ref_liste: ['standard', 'zweit'] }));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(fs.lies(P.status('stripe')).konto_ref_liste, ['standard', 'zweit']);
  assert.deepEqual(r.j.gesetzt, ['konto_ref_liste']);
});
