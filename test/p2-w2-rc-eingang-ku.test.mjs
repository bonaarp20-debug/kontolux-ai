// Phase 2, Paket W2 (CI-phase2-ausfuehrungsplan.md 3.1; BR (8) „rc_eingang für KU-Pilotkonten“; AU-q18-13b-kleinunternehmer.md Abschnitt 4):
// Ein Kleinunternehmer-Pilotkonto mit Kern-Option rc_eingang (Feature ausland an, AGB-Zustimmung) bucht eine § 13b-Gebühr aus dem Bericht; der Kern rechnet daraus
// mit DENSELBEN Optionen wie der Worker Kz 46/47 und keine Vorsteuer Kz 67 (Q18). Ohne Option bleibt die Gebühr mit RC_EINGANG_AUS offen (kein Beleg ohne Summenwirkung).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { kernOptionenFuerKonto, configBereinigen } from '../regel/gemeinsam.js';
import { zeile, anfrage, welt, deps, ENV, UID, P, CONFIG_AN, PROFIL_KU, BEST_RC, belegIdOrakel } from './integr-s3-b9-helfer.mjs';

const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const verkauf = () => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -114, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', land: { code: 'DE', quelle: 'karte' }, artikel: 'TEST Kurs Einsteiger' });
const ORIG = { typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 119, mwst_satz: 'keine', kategorie: 'Einnahmen steuerfrei', bezahlt: true, bezahlt_am: '2026-10-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', plattform_ref: 'stripe:pi_TEST_0001' };

test('W2: Kleinunternehmer-Pilotkonto mit rc_eingang bucht die § 13b-Gebühr; Kern mit den Worker-Optionen: Kz 46/47 (Netto 1,14 €, Steuer 0,22 €), keine Kz 67', async () => {
  const fs = welt({ profil: PROFIL_KU });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const z = verkauf();
  const r = await post(fs, anfrage('buchen', [z], { bestaetigungen: BEST_RC(114) }));
  assert.equal(r.j.ergebnis, 'gebucht', JSON.stringify(r.j));
  const belegId = belegIdOrakel({ bericht_art: 'gebuehr', steuerschluessel: 'gebuehr/RC_13B_EU/transaktion/-', zs: [z.z] });
  const beleg = fs.lies(P.beleg(belegId));
  assert.equal(beleg.steuer.steuerfall, 'E_13B_EU_DL');
  assert.equal(beleg.steuer.gegenpartei && beleg.steuer.gegenpartei.land, 'IE');
  const opt = kernOptionenFuerKonto(configBereinigen(CONFIG_AN), true);
  assert.equal(opt.regeln.rc_eingang, true, 'Pilotkonto: Feature ausland an und AGB-Zustimmung');
  const w = Steuerkern.belegWirkungen({ schema_version: 2, steuer: beleg.steuer, id: belegId }, PROFIL_KU, opt).filter((x) => x.welt === 'ust' && x.status === 'berechnet');
  // Zeile 30: Kz 46 (Netto) und Kz 47 (Steuer) in einer Wirkung
  assert.deepEqual(w.filter((x) => x.kz === 46).map((x) => [x.zeile, x.netto_cent, x.ust_cent, x.rolle]), [[30, 114, 22, 'rc_umsatz']], JSON.stringify(w));
  assert.equal(w.some((x) => x.kz === 67 || x.rolle === 'rc_vorsteuer'), false, 'Kleinunternehmer: kein Vorsteuerabzug');
  assert.ok(w[0].hinweise.includes('W_RC_KU_KEIN_VORSTEUERABZUG'));
});

test('W2: ohne rc_eingang (Feature ausland aus) bleibt die Gebühr auch beim Kleinunternehmer offen (RC_EINGANG_AUS), kein Beleg', async () => {
  const fs = welt({ profil: PROFIL_KU, config: { ...CONFIG_AN, features: { ...CONFIG_AN.features, ausland: 'aus' } } });
  fs.setze(P.beleg('beleg_webhook_TEST_0001'), ORIG);
  const r = await post(fs, anfrage('buchen', [verkauf()], { bestaetigungen: BEST_RC(114) }));
  assert.deepEqual(r.j.gebuehren_offen, [{ code: 'RC_EINGANG_AUS', summe_cent: 114 }]);
  assert.equal(fs.pfade(`users/${UID}/dokumente`).some((p) => p.includes('beleg_pb_')), false);
});
