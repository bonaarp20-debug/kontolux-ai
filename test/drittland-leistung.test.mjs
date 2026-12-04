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
  assert.match(s, /in der Regel der Sitz des Kunden \(§ 3a Abs\. 2 UStG\)/, 'H-B4');
  assert.match(s, /\(§ 3a Abs\. 3 ff\., §§ 3b, 3e UStG\)/, 'S-B1: Ausnahmen laut ustg-3a.md Abs. 2 „vorbehaltlich der Absätze 3 bis 8 und der §§ 3b und 3e“');
  assert.match(s, /„Dienstleistung an ein Unternehmen außerhalb der EU“/);
  assert.match(s, /Zeile 36, Kz 45/); assert.match(s, /19 % oder 7 %/);
  // S-1 (DA 04.12.): die drei „→ wie Inland, ohne empfaenger_ust_id und art“ stehen jetzt als eine Schlussregel am Ende des Abschnitts (gleiche Fälle)
  assert.match(RC, /Ware bleibt in Deutschland, Ort nach Ausnahme in Deutschland, n, keine USt-IdNr\. oder kein Auslandsbezug → wie Inland, ohne empfaenger_ust_id und art\./);
  assert.equal(RC.split('→ wie Inland, ohne empfaenger_ust_id und art').length, 2, 'Schlussregel genau einmal');
  assert.doesNotMatch(s, /Steuerberater|korrekt|geprüft|du musst/i);
  assert.doesNotMatch(RC, /1 und Kunde außerhalb der EU → wie bei einem deutschen Kunden/);
});

test('DL2 M1 (BY): Tokenbudget: neben dem künftigen Land-Satz bleiben mindestens 30 Token Reserve unter der Grenze (chat_alle)', async () => {
  const { messen, BUDGET_FAKTOR } = await import('./prompt-messung.mjs');
  const { readFileSync } = await import('node:fs');
  const b = JSON.parse(readFileSync(new URL('./prompt-baseline.json', import.meta.url), 'utf8')).zusammenstellungen.chat_alle;
  const z = messen().zusammenstellungen.chat_alle;
  // Der Land-Satz (KI_RC_LAND_TEXT, heute aus: KI_RC_LAND_BEFEHL_AKTIV false, einschalten nur per Code-Deploy) braucht 44 Token. Die Phase-2-Zweige (W9, CU H-6) hatten
  // die Luft auf 44 gedrückt (Reserve 0). S-1 (DA-Abschlusslesung 04.12.): ohne Verhaltensänderung gekürzt (Schlussregel „→ wie Inland“ statt dreimal; doppelte Pflicht
  // Empfänger-Name/-Adresse in RECHNUNG ERSTELLEN in einen Satz), Luft 95 = Land-Satz 44 + Reserve 51. Geprüft wird wieder scharf: Land-Satz + 30.
  const { KI_RC_LAND_TEXT } = await import('../regel/prompts.js');
  const land = Math.ceil(KI_RC_LAND_TEXT.length / 3.5);
  const luft = Math.floor(b.token_gesamt * BUDGET_FAKTOR) - z.token_gesamt;
  assert.ok(luft - land >= 30, `Luft ${luft}, Land-Satz ${land}, Reserve ${luft - land}`);
});
