// Prompt-Anker: Nicht-Kleinunternehmer bekommen im Chat nie mwst_satz=0 (die App bricht 0 % ohne Kleinunternehmer-Status und ohne Reverse Charge ab).
// Aufruf: node test-prompt-null-prozent.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const W = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const zeile = (start) => { const a = W.indexOf(start); assert.ok(a >= 0, start + ' fehlt'); return W.slice(a, W.indexOf('\n', a)); };
test('ANGEBOT_ERSTELLEN, ZEIT_ABRECHNEN, REISE_ABRECHNEN nennen den Satz als "KU: 0, sonst 19 oder 7"', () => {
  for (const b of ['ANGEBOT_ERSTELLEN:angebotsnummer', 'ZEIT_ABRECHNEN:kunde', 'REISE_ABRECHNEN:kunde']) {
    const z = zeile(b);
    assert.ok(z.includes('mwst_satz=[KU: 0, sonst 19 oder 7]'), b);
    assert.ok(!z.includes('mwst_satz=[19/7/0]'), b + ' alte Fassung');
  }
});
test('Angebot-Prompt: Nicht-Kleinunternehmer nie 0', () => {
  const a = W.indexOf('## ANGEBOT ERSTELLEN'); const t = W.slice(a, a + 1500);
  assert.ok(/KU: mwst_satz=0, Nicht-KU: mwst_satz=19 oder 7, nie 0/.test(t));
});
test('RECHNUNG_ERSTELLEN: Vorlage ohne 0 für Nicht-KU, KI sagt 0 % ohne Reverse Charge VOR der j/n-Frage', () => {
  const z = zeile('RECHNUNG_ERSTELLEN:absender_name');
  assert.ok(z.includes('mwst_satz=[KU: 0, sonst 19 oder 7; bei Reverse Charge setzt das System den Satz]') && !z.includes('[19/7/0]'));
  const a = W.indexOf('## RECHNUNG ERSTELLEN'); assert.ok(a >= 0);
  const t = W.slice(a, W.indexOf('## E-RECHNUNGEN', a));
  assert.ok(/sage das VOR der j\/n-Frage und vor "Super, ich erstelle deine Rechnung"/.test(t));
  assert.ok(/Gib dann keinen Befehl mit mwst_satz=0 aus/.test(t));
  assert.ok(!/du musst|du darfst/i.test(t.slice(t.indexOf('Wünscht ein Nicht-KU'), t.indexOf('Wünscht ein Nicht-KU') + 700)));
});
