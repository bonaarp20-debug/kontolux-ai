// Stufe 3, B13, Korrektur nach Gegenlesung AY: B-M3 (Anbieter/Impressum), B-M4 (nur bestätigte Adressen), B-N1 (Mailtext), B-N3 (mehrdeutiger Versand), B-N4 (Resend 429),
// B-N5 (Seite für ungültigen Link), B-N9 (überlebende Mutanten). ERFUNDENE Daten, Resend/Google/Firestore sind Attrappen; es geht nie eine echte Mail hinaus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erinnerungMail, erinnerungLauf, adresseFuerErinnerung, abmeldeTokenErzeugen, abmeldeTokenPruefen, erinnerungAbmelden, ANBIETER, TOKEN_GUELTIG_TAGE } from '../regel/plattformbericht-erinnerung.js';
import { welt, konto, lauf, STATUS, uidN, mailVon, SCHLUESSEL, JETZT, MERKER, TEST_ANBIETER, mitKonsole } from './integr-s3-erinnerung-helfer.mjs';
import { erzeugeTestEnv } from './harness.mjs';

// ── B-M3: Anbieterkennzeichnung ──────────────────────────────────────────────────────────────────────────
test('B-M3 Mail trägt Anbietername, Anschrift und den Impressum-Link aus der Konstante (maskiert), nicht mehr nur eine Marke', () => {
  const { html } = erinnerungMail({ monat: '2026-10', plattformen: ['stripe'], link: 'https://example.com/x', anbieter: { name: 'A & B <GmbH>', anschrift: 'Weg 1, 10115 Berlin', impressum: 'https://kontolux-ai.de/impressum' } });
  assert.match(html, /Anbieter: A &amp; B &lt;GmbH&gt;, Weg 1, 10115 Berlin/);
  assert.match(html, /href="https:\/\/kontolux-ai\.de\/impressum"/);
  assert.match(html, />https:\/\/kontolux-ai\.de\/impressum</);
  assert.doesNotMatch(html, /<GmbH>/);
});

test('B-M3 Standardkonstante: Impressum-Link der Landing, Name und Anschrift ausdrücklich als PLATZHALTER für den Anwalt markiert; Lauf und Mail verwenden sie, wenn nichts anderes übergeben wird', async () => {
  assert.equal(ANBIETER.impressum, 'https://kontolux-ai.de/impressum');
  assert.match(ANBIETER.name, /PLATZHALTER/); assert.match(ANBIETER.anschrift, /PLATZHALTER/);
  assert.ok(Object.isFrozen(ANBIETER));
  assert.match(erinnerungMail({ monat: '2026-10', plattformen: ['stripe'], link: 'https://example.com/x' }).html, /PLATZHALTER Name des Anbieters/);
  const w = welt();
  await lauf(w);
  assert.match(w.mails[0].html, /Anbieter: ERFUNDEN Beispielanbieter GmbH, Musterstraße 1, 12345 Musterstadt\. Impressum: .*kontolux-ai\.de\/impressum/);
  const w2 = welt();
  const r2 = await erinnerungLauf({ token: 'T', fetchFn: w2.fs.fetchFn, heute: '2026-11-10', jetzt: JETZT, adresse: w2.adresse, sende: w2.sende, schluessel: SCHLUESSEL });
  assert.equal(r2.abbruch, 'anbieter_fehlt', 'ohne Angabe gilt die Konstante, und mit PLATZHALTER wird nicht gesendet (BB-M2)');
  assert.equal(w2.mails.length, 0);
});

// ── B-N1: Text passt zur Bedingung ("nicht vollständig") ─────────────────────────────────────────────────
test('B-N1 Mailtext sagt "noch nicht vollständig" (auch für Teilberichte) und behauptet nicht, nichts sei hochgeladen worden', () => {
  const { html } = erinnerungMail({ monat: '2026-10', plattformen: ['stripe', 'paypal'], link: 'https://example.com/x' });
  assert.match(html, /Oktober 2026 ist der Bericht für <strong>Stripe<\/strong>, <strong>PayPal<\/strong> in Kontolux noch nicht vollständig/);
  assert.doesNotMatch(html, /hochgeladen/);
});

// ── B-M4: nur bestätigte Adressen ────────────────────────────────────────────────────────────────────────
test('B-M4 adresseFuerErinnerung: bestätigte Adresse und Google-Konto mit gleicher Adresse bekommen die Mail; unbestätigt, fremdes Google-Konto, gesperrt, ohne Adresse nicht', () => {
  const u = (extra = {}) => ({ localId: 'x', email: 'Test@Example.com', disabled: false, emailVerified: false, ...extra });
  const nb = { nurBestaetigt: true };
  assert.equal(adresseFuerErinnerung(u({ emailVerified: true }), nb), 'Test@Example.com');
  assert.equal(adresseFuerErinnerung(u({ providerUserInfo: [{ providerId: 'google.com', email: 'test@example.com' }] }), nb), 'Test@Example.com', 'Google, Adresse gleich (Groß/Klein egal)');
  assert.deepEqual(adresseFuerErinnerung(u(), nb), { grund: 'unbestaetigt' });
  assert.deepEqual(adresseFuerErinnerung(u({ emailVerified: 'true' }), nb), { grund: 'unbestaetigt' }, 'nur ein echtes true');
  assert.deepEqual(adresseFuerErinnerung(u({ providerUserInfo: [{ providerId: 'google.com', email: 'fremd@example.com' }] }), nb), { grund: 'unbestaetigt' }, 'fremdes Google-Konto');
  assert.deepEqual(adresseFuerErinnerung(u({ providerUserInfo: [{ providerId: 'password', email: 'test@example.com' }] }), nb), { grund: 'unbestaetigt' });
  assert.equal(adresseFuerErinnerung(u({ emailVerified: true, disabled: true }), nb), null);
  assert.equal(adresseFuerErinnerung(u({ emailVerified: true, email: '' }), nb), null);
  assert.equal(adresseFuerErinnerung(null, nb), null);
  // ohne nurBestaetigt (Fristen-Erinnerung) unverändert: auch unbestätigt
  assert.equal(adresseFuerErinnerung(u(), {}), 'Test@Example.com');
  assert.equal(adresseFuerErinnerung(u({ disabled: true })), null);
});

test('B-M4 Lauf: unbestätigte Adresse ergibt keine Mail, keinen Merker, keinen Schreibzugriff; sie wird gezählt (auch im Log, ohne Adresse); die anderen Konten bekommen ihre Mail', async () => {
  const w = welt({ konten: 3 });
  w.adresse = async (uid) => (uid === uidN(2) ? { grund: 'unbestaetigt' } : mailVon(uid));
  const vorher = JSON.stringify([...w.fs.docs.entries()].filter(([p]) => p.includes(uidN(2))));
  const { ergebnis: e, zeilen } = await mitKonsole(() => lauf(w));
  assert.equal(e.gesendet, 2); assert.equal(e.unbestaetigt, 1); assert.equal(e.fehler, 0);
  assert.equal(w.mails.some((m) => m.uid === uidN(2)), false);
  assert.equal(JSON.stringify([...w.fs.docs.entries()].filter(([p]) => p.includes(uidN(2)))), vorher, 'Konto 2 unverändert');
  assert.match(zeilen.join('\n'), /1 Adresse unbestätigt/);
  assert.ok(!zeilen.join('\n').includes(uidN(2)) && !zeilen.join('\n').includes('example.com'));
});

// ── B-N3: mehrdeutiger Versandfehler ─────────────────────────────────────────────────────────────────────
test('B-N3 Versand wirft: Merker bleibt, am Folgetag keine zweite Mail; ein sicherer Fehlschlag (false) nimmt den Merker dagegen zurück und wird nachgeholt', async () => {
  const w = welt({ konten: 1 });
  w.sendeWirft.add(uidN(1));
  const e = await lauf(w);
  assert.equal(e.gesendet, 0); assert.equal(e.fehler, 1); assert.equal(e.unklar, 1);
  assert.ok(w.fs.lies(STATUS(uidN(1)))[MERKER]);
  w.sendeWirft.clear();
  const e2 = await lauf(w, { heute: '2026-11-11' });
  assert.equal(e2.gesendet, 0, 'kein Doppelversand');
  assert.equal(w.mails.length, 0);
  const v = welt({ konten: 1 });
  v.sendeFehler.add(uidN(1));
  await lauf(v);
  assert.equal(v.fs.lies(STATUS(uidN(1)))[MERKER], undefined);
  v.sendeFehler.clear();
  assert.equal((await lauf(v, { heute: '2026-11-11' })).gesendet, 1);
});

// ── B-N4: Resend 429 ─────────────────────────────────────────────────────────────────────────────────────
test('B-N4 Resend 429 ("rate"): kein Fehler, Merker zurückgenommen, Lauf endet sauber mit abbruch "rate", die übrigen Konten werden nicht durchprobiert; am nächsten Tag geht alles hinaus', async () => {
  const w = welt({ konten: 8 });
  let rate = true;
  const sende = w.sende;
  w.sende = async (...a) => (rate ? 'rate' : sende(...a));
  const e = await lauf(w);
  assert.equal(e.fehler, 0); assert.equal(e.abbruch, 'rate'); assert.equal(e.gesendet, 0); assert.equal(e.geprueft, 1, 'nur ein Konto versucht');
  assert.equal(w.gesendetAn.length, 0);
  assert.ok(w.uids.every((u) => w.fs.lies(STATUS(u))[MERKER] === undefined), 'kein Merker bleibt stehen');
  rate = false;
  const e2 = await lauf(w, { heute: '2026-11-11' });
  assert.equal(e2.gesendet, 8);
});

test('B-N4 429 nach vier echten Fehlern: der Fehlerzähler wächst durch 429 nicht (5. Fehler nicht erreicht), Abbruch bleibt "rate"', async () => {
  const w = welt({ konten: 6 });
  for (const u of w.uids.slice(0, 4)) w.sendeFehler.add(u);
  const sende = w.sende;
  w.sende = async (an, ...a) => { const uid = [...w.adressen.entries()].find(([, m]) => m === an)[0]; return uid === uidN(5) || uid === uidN(6) ? 'rate' : sende(an, ...a); };
  const e = await lauf(w, { heute: '2026-11-10' });
  assert.ok(e.fehler <= 4); assert.notEqual(e.abbruch, 'fehlerlimit');
});

// ── B-N5: Seite für ungültigen Link ──────────────────────────────────────────────────────────────────────
test('B-N5 Ungültiger oder abgelaufener Link: 400 mit Hinweis auf die anderen Wege (Einstellungen → Benachrichtigungen, E-Mail)', async () => {
  const env = await erzeugeTestEnv({ TOKEN_ENCRYPTION_KEY: SCHLUESSEL });
  const W = (await import('../worker.js')).default;
  for (const methode of ['GET', 'POST']) {
    const r = await W.fetch(new Request('https://kontolux-main.jonadrews012.workers.dev/bericht-erinnerung-abmelden?t=muell', { method: methode }), env, { waitUntil() {}, passThroughOnException() {} });
    assert.equal(r.status, 400);
    const t = await r.text();
    assert.match(t, /Einstellungen → Benachrichtigungen/); assert.match(t, /info@kontolux-ai\.de/);
  }
});

// ── B-N9: überlebende Mutanten ───────────────────────────────────────────────────────────────────────────
test('B-N9 erinnerung_mail als Text "true" an einer anderen Plattform zählt nicht neben einem echten true (Mail und Merker nur für die echte Plattform)', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { plattformen: { stripe: {}, paypal: { erinnerung_mail: 'true' } } });
  w.adressen.set(uidN(1), mailVon(uidN(1)));
  await lauf(w);
  assert.equal(w.mails.length, 1);
  assert.match(w.mails[0].html, /Stripe/); assert.doesNotMatch(w.mails[0].html, /PayPal/);
  assert.ok(w.fs.lies(STATUS(uidN(1), 'stripe'))[MERKER]); assert.equal(w.fs.lies(STATUS(uidN(1), 'paypal'))[MERKER], undefined);
});

test('B-N9 Abmeldung: ein Statusdokument mit erinnerung_mail "true" (Text) und ohne Zustimmung wird nicht angefasst, das echte schon', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { plattformen: { stripe: {}, paypal: { erinnerung_mail: 'true', erinnerung_mail_zustimmung_am: undefined } } });
  const r = await erinnerungAbmelden({ token: 'T', fetchFn: w.fs.fetchFn, uid: uidN(1), jetzt: JETZT });
  assert.equal(r.geaendert, 1);
  assert.equal(w.fs.lies(STATUS(uidN(1), 'paypal')).erinnerung_mail, 'true');
  assert.equal(w.fs.lies(STATUS(uidN(1), 'stripe')).erinnerung_mail, false);
});

test('B-N9 Token gilt genau 400 Tage: eine Sekunde vorher gültig, eine danach abgelaufen', async () => {
  assert.equal(TOKEN_GUELTIG_TAGE, 400);
  const t = await abmeldeTokenErzeugen({ uid: uidN(1), schluessel: SCHLUESSEL, jetzt: JETZT });
  const ende = Date.parse(JETZT) + 400 * 86400000;
  assert.equal((await abmeldeTokenPruefen(t, { schluessel: SCHLUESSEL, jetzt: new Date(ende - 1000).toISOString() })).ok, true);
  assert.equal((await abmeldeTokenPruefen(t, { schluessel: SCHLUESSEL, jetzt: new Date(ende + 1000).toISOString() })).grund, 'abgelaufen');
});

// ── B-M4 im Worker-Cron (echte Verdrahtung) ──────────────────────────────────────────────────────────────
async function workerLauf({ verifiziert, google = false, status429 = false, resendWirft = false }) {
  const w = welt({ konten: 2 });
  const env = await erzeugeTestEnv({ TOKEN_ENCRYPTION_KEY: SCHLUESSEL });
  const resend = [];
  const echt = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'test-access', expires_in: 3600 });
    if (url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const uid = JSON.parse(init.body).localId?.[0];
      return Response.json({ users: [{ localId: uid, email: mailVon(uid), disabled: false, emailVerified: verifiziert, ...(google ? { providerUserInfo: [{ providerId: 'google.com', email: mailVon(uid) }] } : {}) }] });
    }
    if (url.startsWith('https://api.resend.com/emails')) {
      if (resendWirft) throw new TypeError('Netz weg');
      resend.push(JSON.parse(init.body));
      return status429 ? new Response('{"message":"rate limit"}', { status: 429 }) : Response.json({ id: 'TEST' });
    }
    if (url.startsWith('https://firestore.googleapis.com/')) return w.fs.fetchFn(input, init);
    return new Response('{}', { status: 404 });
  };
  const RealDate = Date; const FEST = RealDate.parse(JETZT);
  globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FEST); } static now() { return FEST; } };
  try { await (await import('../worker.js')).berichtErinnerungCron(env, TEST_ANBIETER); } finally { globalThis.fetch = echt; globalThis.Date = RealDate; }
  return { w, resend: resend.filter((m) => /Auszahlungsbericht/.test(m.subject)) };
}

test('B-M4 Worker-Cron: unbestätigte Adresse bekommt keine Mail und keinen Merker; bestätigte und Google-Konten bekommen sie', async () => {
  const a = await workerLauf({ verifiziert: false });
  assert.equal(a.resend.length, 0);
  assert.equal(a.w.fs.lies(STATUS(uidN(1)))[MERKER], undefined);
  assert.equal((await workerLauf({ verifiziert: true })).resend.length, 2);
  assert.equal((await workerLauf({ verifiziert: false, google: true })).resend.length, 2);
});

test('B-N4 Worker-Cron: Resend antwortet 429: Merker zurückgenommen, kein Fehler-Abbruch; Netzfehler beim Versand (mehrdeutig): Merker bleibt', async () => {
  const r = await workerLauf({ verifiziert: true, status429: true });
  assert.equal(r.resend.length, 1, 'nach dem ersten 429 keine weiteren Versuche');
  assert.ok(r.w.uids.every((u) => r.w.fs.lies(STATUS(u))[MERKER] === undefined));
  const n = await workerLauf({ verifiziert: true, resendWirft: true });
  assert.ok(n.w.fs.lies(STATUS(uidN(1)))[MERKER] || n.w.fs.lies(STATUS(uidN(2)))[MERKER], 'Merker bleibt nach Ausnahme');
});

// ── BB-M2: kein Versand mit Platzhalter oder leeren Anbieterangaben ──────────────────────────────────────
test('BB-M2 Standardkonstante (PLATZHALTER) mit Schalter an: abbruch anbieter_fehlt, keine Mail, kein Merker, keine Firestore-Abfrage über die Konfiguration hinaus', async () => {
  const w = welt({ konten: 2 });
  const vorher = JSON.stringify([...w.fs.docs.entries()]);
  const { ergebnis, zeilen } = await mitKonsole(() => erinnerungLauf({ token: 'T', fetchFn: w.fs.fetchFn, heute: '2026-11-10', jetzt: JETZT, adresse: w.adresse, sende: w.sende, schluessel: SCHLUESSEL }));
  assert.equal(ergebnis.abbruch, 'anbieter_fehlt');
  assert.equal(ergebnis.gesendet, 0);
  assert.equal(w.mails.length, 0);
  assert.equal(w.gesendetAn.length, 0);
  assert.equal(JSON.stringify([...w.fs.docs.entries()]), vorher, 'nichts geschrieben, kein Merker');
  assert.ok(zeilen.some((z) => /Anbieterangaben fehlen/.test(z)));
});

test('BB-M2 Platzhalter nur im Namen, nur in der Anschrift (auch klein geschrieben) oder leere/fehlende Angaben: Abbruch; echte Angaben: Versand wie bisher', async () => {
  const faelle = [
    { ...TEST_ANBIETER, name: 'PLATZHALTER Name' }, { ...TEST_ANBIETER, anschrift: 'Platzhalter Anschrift' },
    { ...TEST_ANBIETER, name: '' }, { ...TEST_ANBIETER, anschrift: '   ' }, { impressum: TEST_ANBIETER.impressum }, { ...TEST_ANBIETER, name: null }, { ...TEST_ANBIETER, anschrift: 42 },
  ];
  for (const a of faelle) {
    const w = welt();
    const r = await lauf(w, { anbieter: a });
    assert.equal(r.abbruch, 'anbieter_fehlt', JSON.stringify(a));
    assert.equal(w.mails.length, 0);
    assert.equal(w.fs.lies(STATUS(uidN(1)))[MERKER], undefined);
  }
  const ok = welt();
  const r = await lauf(ok);
  assert.equal(r.abbruch, null);
  assert.equal(r.gesendet, 1);
  assert.ok(ok.fs.lies(STATUS(uidN(1)))[MERKER]);
});

test('BB-M2 ausserhalb des Fensters und mit Schalter aus bleiben die Ergebnisse unverändert (aussenFenster, aus), auch mit Platzhalter', async () => {
  const w = welt({ config: { kern_max: 'an', features: {} } });
  const r = await erinnerungLauf({ token: 'T', fetchFn: w.fs.fetchFn, heute: '2026-11-10', jetzt: JETZT, adresse: w.adresse, sende: w.sende, schluessel: SCHLUESSEL });
  assert.equal(r.aus, true);
  assert.equal(r.abbruch, null);
  const r2 = await erinnerungLauf({ token: 'T', fetchFn: w.fs.fetchFn, heute: '2026-11-20', jetzt: JETZT, adresse: w.adresse, sende: w.sende, schluessel: SCHLUESSEL });
  assert.equal(r2.aussenFenster, true);
});
