// Drittland-Leistung (02.12.2026, Entscheidung Jona zu BX-N3): Dienstleistung an ein Unternehmen außerhalb der EU nicht mehr still mit 19 %.
// Ort beim Kunden (§ 3a Abs. 2 UStG, App-Repo docs/quellen/ustg-3a.md), Ausnahmen § 3a Abs. 3; Kontolux hat dafür keinen Rechnungsweg → kein Befehl, Ausweg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kiPromptTeile } from '../worker.js';

const ALLES = kiPromptTeile().bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools']);
const A = ALLES.indexOf('REVERSE CHARGE BEI EU-AUSLANDSKUNDEN');
const RC = ALLES.slice(A, ALLES.indexOf('Alles vorhanden → antworte SO', A));

test('DL1 Antwort 1 bei Kunde außerhalb der EU: kein Befehl, Text mit Fundstelle, Formular-Auswahl, Zeile/Kz und Ausnahme-Weg', () => {
  const s = RC.slice(RC.indexOf('1 und Kunde außerhalb der EU →'), RC.indexOf('1 und Kunde im EU-Ausland →'));
  assert.ok(s.length > 50, RC);
  assert.match(s, /keinen Befehl/);
  assert.match(s, /§ 3a Abs\. 2 UStG/); assert.match(s, /§ 3a Abs\. 3 UStG/);
  assert.match(s, /„Dienstleistung an ein Unternehmen außerhalb der EU“/);
  assert.match(s, /Zeile 36, Kz 45/); assert.match(s, /19 % oder 7 %/);
  assert.match(s, /Ort in Deutschland → wie Inland, ohne empfaenger_ust_id und art/);
  assert.doesNotMatch(s, /Steuerberater|korrekt|geprüft|du musst/i);
  assert.doesNotMatch(RC, /1 und Kunde außerhalb der EU → wie bei einem deutschen Kunden/);
});
