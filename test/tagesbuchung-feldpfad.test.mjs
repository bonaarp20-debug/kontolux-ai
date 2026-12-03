// Tagesbuchung Ausgabe: Feldnamen mit Datum (ausgabe_<Tag>, ausgabe_beschreibung_<Tag>) müssen in updateMask/updateTransforms in Backticks stehen.
// Firestore (Emulator, 03.12.2026 geprüft) lehnt sonst den ganzen commit mit 400 INVALID_ARGUMENT "Invalid property path" ab: Tagesdaten und tb_-Beleg
// fehlen, gebuchter_tag wird nicht gesetzt, der Nutzer sieht die Warnung "Buchung in deine Tagesdaten ist fehlgeschlagen".
// Der Test prüft jeden Feldpfad jedes Firestore-Aufrufs nach der Regel von Firestore (Segment ohne Backticks nur [A-Za-z_][A-Za-z0-9_]*).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const UID = 'uidtestfeld1234';
const users = { 'tok-f': { uid: UID, email: 'f@example.invalid', emailVerified: true } };
const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]*|`(?:[^`\\]|\\.)+`)$/;
const pfadGueltig = (p) => typeof p === 'string' && p.length > 0 && (p.match(/(?:`(?:[^`\\]|\\.)+`|[^.`]+)(?=\.|$)/g) || []).join('.') === p && p.match(/(?:`(?:[^`\\]|\\.)+`|[^.`]+)(?=\.|$)/g).every((s) => SEGMENT.test(s));
function pfadeAus(url, init) {
  const aus = [];
  const q = url.indexOf('?');
  if (q >= 0) { const sp = new URLSearchParams(url.slice(q + 1)); aus.push(...sp.getAll('updateMask.fieldPaths'), ...sp.getAll('mask.fieldPaths')); }
  const lauf = (o) => { if (Array.isArray(o)) o.forEach(lauf); else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { if (k === 'fields' && !Array.isArray(v)) continue; if (k === 'fieldPath' && typeof v === 'string') aus.push(v); else if (k === 'fieldPaths' && Array.isArray(v)) aus.push(...v); else lauf(v); } };
  try { if (typeof init.body === 'string' && init.body.startsWith('{')) lauf(JSON.parse(init.body)); } catch { /* kein JSON */ }
  return aus;
}

test('Pfadregel des Tests: Datum ohne Backticks ungültig, mit Backticks gültig', () => {
  assert.equal(pfadGueltig('ausgabe_2026-11-03'), false);
  assert.equal(pfadGueltig('`ausgabe_2026-11-03`'), true);
  assert.equal(pfadGueltig('einnahmen'), true);
  assert.equal(pfadGueltig('a.b'), true);
});

test('BELEG_MANUELL Ausgabe bezahlt: commit der Tagesbewegung nur mit gültigen Feldpfaden, keine Warnung', async () => {
  const env = await erzeugeTestEnv({});
  const dienste = mockExterneDienste({ users });
  const basis = globalThis.fetch;
  const falsch = [];
  let commitGesehen = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://firestore.googleapis.com/')) {
      if (url.endsWith(':commit')) commitGesehen = true;
      const ungueltig = pfadeAus(url, init).filter((p) => !pfadGueltig(p));
      if (ungueltig.length) { falsch.push(...ungueltig); return new Response(JSON.stringify({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid property path' } }), { status: 400 }); }
    }
    return basis(input, init);
  };
  try {
    const r = await anfrage(env, { path: '/document', headers: { Authorization: 'Bearer tok-f' }, ip: '203.0.113.77', body: { Nachricht: 'BELEG_MANUELL', betrag: '47.11', absender: 'Muster GmbH', rechnungsnr: 'RE-9', mwst_satz: '19', datum: '2026-11-02', typ: 'rechnung_eingehend', bezahlt: true, bezahlt_am: '2026-11-03' } });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    assert.ok(commitGesehen, 'Tagesbewegung als commit');
    assert.deepEqual(falsch, [], 'ungültige Feldpfade');
    assert.ok(!/fehlgeschlagen/.test(text), 'keine Warnung zur Tagesbewegung: ' + text.slice(0, 300));
  } finally { globalThis.fetch = basis; dienste.restore(); }
});
