// Endspurt 06.12.2026, A5 (Worker-Teil): Satzwahl der Integration passt nicht zum Kleinunternehmer-Status (heute, Berliner Tag).
// Kleinunternehmer mit 19/7 oder Regelbesteuerte mit "keine": Antwortfeld satzWarnung. Kern-Modus 'an' (Testkonten): Sperre (409 SATZ_PASST_NICHT_ZUM_STATUS, nichts
// geschrieben), bis die App satzTrotzdem: true mitschickt. Kern 'warnung'/'aus': gespeichert, satzWarnung in der Antwort (alte App ignoriert das Feld).
// Datenvertrag: docs/roadmap-endspurt/04-schnittstelle-A6a-A5.md (App-Repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kodiereFelder } from '../regel/firestore.js';
import { kernModusCacheLeeren } from '../regel/kern-modus.js';
import { zuruecksetzen, config, settings, docs, USER, S, w, env } from './integr-s1-helfer.mjs';

const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const PROFIL = (status) => ({ version: 1, bestaetigt_am: '2026-01-02T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2024-01-01', status, grund: 'beginn' }] });
const satz = (p = 'stripe') => w(docs.get(`users/${USER}/webhook_secrets/${p}`), 'mwst_setting');
async function mitKern(modus, fn) {
  const alt = env.STEUERKERN_MODUS;
  if (modus === undefined) delete env.STEUERKERN_MODUS; else env.STEUERKERN_MODUS = modus;
  kernModusCacheLeeren();
  try { return await fn(); } finally { if (alt === undefined) delete env.STEUERKERN_MODUS; else env.STEUERKERN_MODUS = alt; kernModusCacheLeeren(); }
}

test('A5 Kern warnung: Kleinunternehmer wählt 19 -> gespeichert, satzWarnung KU_MIT_SATZ in der Antwort (nur Satz ändern)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_x_123456789') }, 'keine'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'));
  const r = await mitKern('warnung', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(satz(), '19');
  assert.deepEqual(r.body.satzWarnung, { code: 'KU_MIT_SATZ', status: 'ku', satz: '19', quelle: 'steuerprofil', sperre: false, bestaetigt: false, text: r.body.satzWarnung.text });
  assert.match(r.body.satzWarnung.text, /Kleinunternehmer/);
});

test('A5 Kern an: Kleinunternehmer wählt 7 -> 409 SATZ_PASST_NICHT_ZUM_STATUS, nichts geschrieben; mit satzTrotzdem gespeichert (Warnung mit bestaetigt)', async () => {
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_x_123456789') }, 'keine'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('ku'));
  let r = await mitKern('an', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: '7' }));
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'SATZ_PASST_NICHT_ZUM_STATUS');
  assert.equal(typeof r.body.error, 'string', 'alte App zeigt error');
  assert.equal(r.body.satzWarnung.sperre, true);
  assert.equal(satz(), 'keine', 'nichts geschrieben');
  r = await mitKern('an', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: '7', satzTrotzdem: true }));
  assert.equal(r.status, 200);
  assert.equal(satz(), '7');
  assert.equal(r.body.satzWarnung.bestaetigt, true);
});

test('A5 Regelbesteuerte wählen "keine" -> REGEL_OHNE_UST; volles Speichern (mit Zugangsdaten) ebenso; Kern an sperrt', async () => {
  zuruecksetzen(); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('regel'));
  let r = await mitKern('warnung', () => settings({ action: 'save', plattform: 'stripe', signingSecret: 'whsec_neu_123456789', mwstSetting: 'keine' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.satzWarnung.code, 'REGEL_OHNE_UST');
  assert.equal(r.body.satzWarnung.status, 'regel');
  zuruecksetzen(); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL('regel'));
  r = await mitKern('an', () => settings({ action: 'save', plattform: 'stripe', signingSecret: 'whsec_neu_123456789', mwstSetting: 'keine' }));
  assert.equal(r.status, 409);
  assert.equal(docs.has(`users/${USER}/webhook_secrets/stripe`), false, 'nichts angelegt');
});

test('A5 passende Wahl, "offen", unbekannter Status: keine satzWarnung (Antwort wie bisher); Profilfeld als Rückfall ohne bestätigtes Profil', async () => {
  for (const [status, wahl] of [['ku', 'keine'], ['regel', '19'], ['regel', '7'], ['ku', 'offen'], ['regel', 'offen']]) {
    zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_x_123456789') }, '19'); setze(`users/${USER}/steuerprofil/aktuell`, PROFIL(status));
    const r = await mitKern('an', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: wahl }));
    assert.equal(r.status, 200, `${status}/${wahl}`);
    assert.equal(r.body.satzWarnung, undefined, `${status}/${wahl}`);
  }
  zuruecksetzen(); config('stripe', { stripe_signing_secret: S('whsec_x_123456789') }, 'keine');
  let r = await mitKern('warnung', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' }));
  assert.equal(r.body.satzWarnung, undefined, 'Status unbekannt (weder Profil noch Profilfeld): keine Warnung');
  setze(`users/${USER}/profil/settings`, { kleinunternehmer: 'Ja — ich zahle keine Umsatzsteuer' });
  r = await mitKern('warnung', () => settings({ action: 'save', plattform: 'stripe', mwstSetting: '19' }));
  assert.deepEqual([r.body.satzWarnung.code, r.body.satzWarnung.quelle], ['KU_MIT_SATZ', 'profilfeld']);
});
