// Phase 2, P0 (CI-phase2-ausfuehrungsplan.md 3.3 Nr. 6): neue Schalter der Phase 2 im Worker. Fehlt = aus (nicht in FEATURE_STANDARD), Kontenliste möglich
// (FEATURES_KONTEN_NAMEN), höchstens FEATURES_MAX Einträge. Die Namen schalten noch nichts (kein Code fragt sie ab). Gleiche Liste in der App: regel/loader.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featureAktiv, configBereinigen, configFuerKonto, FEATURES_KONTEN_NAMEN, FEATURES_PHASE2 } from '../regel/gemeinsam.js';

const L2_SCHALTER = ['steuerfrei_spende', 'reise_firmenwagen', 'p5b_einzelruecknahme', 'p5b_tip', 'k3_hinweis', 'sitzland_hand', 'tageskurs_abgelehnt']; // PHASE2-L2 (docs/phase2/stand-l2.md)
const SCHALTER_30 = ['reise_nachbuchen', 'korrektur_gefuehrt', 'ku_firmenkunde', 'erstattung_altfaelle', 'erstattung_anteilig', 'k3_null_teil', 'ausland_ware', 'tageskurs_antrag', 'global_e', ...L2_SCHALTER];

test('Phase-2-Schalter: Liste, fehlt = aus, an nur ausdrücklich, Kontenliste', () => {
  assert.deepEqual([...FEATURES_PHASE2], SCHALTER_30);
  for (const s of SCHALTER_30) {
    assert.ok(FEATURES_KONTEN_NAMEN.includes(s), s);
    assert.equal(featureAktiv(null, s), false, s + ' ohne Konfiguration');
    assert.equal(featureAktiv({ kern_max: 'an', features: {} }, s), false, s + ' fehlt');
    assert.equal(featureAktiv({ kern_max: 'an', features: { [s]: 'an' } }, s), true, s + ' an');
  }
  const roh = { kern_max: 'an', features: { ku_firmenkunde: 'an' }, features_konten: { ku_firmenkunde: ['uidPILOT'] } };
  const c = configBereinigen(roh);
  assert.equal(featureAktiv(configFuerKonto(c, 'uidPILOT'), 'ku_firmenkunde'), true, 'Pilotkonto');
  assert.equal(featureAktiv(configFuerKonto(c, 'uidANDERS'), 'ku_firmenkunde'), false, 'anderes Konto');
});
