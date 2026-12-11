// Live-Fehler 01.12.2026: die monatliche Erinnerung (Cron "0 8 1 * *") nannte den laufenden Monat ("der Dezember 2026 ist vorbei").
// Richtig: der Vormonat nach Berliner Datum (Januar -> Dezember Vorjahr). Betreff, Vorschau und Text. ERFUNDENE Adressen, Resend/Google sind Attrappen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erzeugeTestEnv } from './harness.mjs';

async function lauf(jetztIso) {
  const env = await erzeugeTestEnv();
  await env.ABO_KV.put('erfunden@example.com', '{}');
  const mails = [];
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'test-access', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) return Response.json({ users: [{ localId: 'u1', email: 'erfunden@example.com', emailVerified: true, disabled: false }] });
    if (url.startsWith('https://api.resend.com/emails')) { mails.push(JSON.parse(init.body)); return Response.json({ id: 'TEST' }); }
    return new Response('{}', { status: 404 });
  };
  const RealDate = Date; const FEST = RealDate.parse(jetztIso);
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FEST); } static now() { return FEST; } };
  try { await (await import('../worker.js')).default.scheduled({ cron: '0 8 1 * *' }, env, {}); } finally { globalThis.fetch = echt; globalThis.Date = RealDate; }
  assert.equal(mails.length, 1);
  return mails[0];
}

for (const [jetzt, soll, nicht] of [
  ['2026-12-01T08:00:00Z', 'November 2026', 'Dezember 2026'],
  ['2027-01-01T08:00:00Z', 'Dezember 2026', 'Januar 2027'],
  ['2026-11-30T23:30:00Z', 'November 2026', 'Oktober 2026'], // Berlin schon 01.12. 00:30, UTC noch 30.11.
  ['2026-03-31T22:30:00Z', 'März 2026', 'Februar 2026'], // Sommerzeit: Berlin 01.04. 00:30
]) {
  test(`Monats-Erinnerung am ${jetzt}: Vormonat ${soll} in Betreff, Vorschau und Text`, async () => {
    const m = await lauf(jetzt);
    assert.equal(m.subject, `Dein Monatsabschluss für ${soll} wartet`);
    assert.match(m.html, new RegExp(`Kontolux-Reminder für ${soll}`));
    assert.match(m.html, new RegExp(`der <strong>${soll}</strong> ist vorbei`));
    assert.ok(!m.html.includes(nicht) && !m.subject.includes(nicht), `nicht ${nicht}`);
  });
}

// Gleicher Fehlertyp beim Archiv-Aufbewahrungsende (Grundlage Vorwarn-Mail und Löschlauf): das Sperrjahr zählt nach Berliner Datum, nicht nach UTC
test('archivAufbewahrungBis: Sperre am 01.01. 00:30 Berlin (UTC noch 31.12.) zählt zum neuen Jahr', async () => {
  const { archivAufbewahrungBis } = await import('../worker.js');
  assert.equal(archivAufbewahrungBis(new Date('2026-12-31T23:30:00Z')), '2037-12-31');
  assert.equal(archivAufbewahrungBis(new Date('2026-12-31T22:30:00Z')), '2036-12-31'); // Berlin 23:30 am 31.12.
  assert.equal(archivAufbewahrungBis(new Date('2026-06-15T12:00:00Z')), '2036-12-31');
});
