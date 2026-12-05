// Stufe 3, B13: Erinnerungsmail zum Bericht-Import, Lauf (regel/plattformbericht-erinnerung.js). ERFUNDENE Daten, Mail nur gemockt.
// Entscheidung Jona: für ALLE Konten standardmäßig AUS; nur ausdrückliches Ja (Zeitpunkt UND Fassung gespeichert) gilt als Einwilligung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { erinnerungFenster, erinnerungMail, GRENZEN } from '../regel/plattformbericht-erinnerung.js';
import { kettepruefen } from '../regel/audit.js';
import { welt, lauf, konto, KONTO, abbild, mitKonsole, STATUS, GEHEIM, uidN, mailVon, MERKER, MONAT, FASSUNG, ZUSTIMMUNG, CONFIG_AN, HEUTE, TESTKONTEN_LISTE } from './integr-s3-erinnerung-helfer.mjs';

// ── Fenster ──────────────────────────────────────────────────────────────────────────────────────────────
test('Fenster: nur der 8. bis 14. (Berliner Datum), Bezug ist der Vormonat, auch über den Jahreswechsel', () => {
  assert.deepEqual(erinnerungFenster('2026-11-07'), { imFenster: false, monat: '2026-10' });
  for (const t of ['08', '09', '12', '14']) assert.deepEqual(erinnerungFenster(`2026-11-${t}`), { imFenster: true, monat: '2026-10' });
  assert.equal(erinnerungFenster('2026-11-15').imFenster, false);
  assert.equal(erinnerungFenster('2026-11-01').imFenster, false);
  assert.deepEqual(erinnerungFenster('2027-01-10'), { imFenster: true, monat: '2026-12' });
  assert.deepEqual(erinnerungFenster('2026-03-08'), { imFenster: true, monat: '2026-02' });
  assert.equal(erinnerungFenster('kaputt').imFenster, false);
  assert.equal(erinnerungFenster(undefined).imFenster, false);
});

test('Außerhalb des Fensters: keine einzige Anfrage, keine Mail', async () => {
  for (const tag of ['2026-11-07', '2026-11-15', '2026-11-28']) {
    const w = welt();
    const vor = abbild(w.fs);
    const e = await lauf(w, { heute: tag });
    assert.equal(w.mails.length, 0);
    assert.equal(w.fs.log.anfragen, 0, 'nicht einmal config/features wird gelesen');
    assert.equal(abbild(w.fs), vor);
    assert.equal(e.gesendet, 0);
  }
});

test('Im Fenster (8. und 14.) geht die Mail genau einmal an das Konto', async () => {
  for (const tag of ['2026-11-08', '2026-11-14']) {
    const w = welt();
    const e = await lauf(w, { heute: tag });
    assert.equal(e.gesendet, 1);
    assert.equal(w.mails.length, 1);
    assert.equal(w.mails[0].an, mailVon(uidN(1)));
  }
});

// ── Einwilligung ─────────────────────────────────────────────────────────────────────────────────────────
test('Ohne ausdrückliche Einwilligung keine Mail: Standard, fehlender Zeitpunkt, fehlende Fassung, leere oder falsche Werte', async () => {
  const faelle = {
    'Standard (Feld fehlt)': { erinnerung_mail: undefined, erinnerung_mail_zustimmung_am: undefined, erinnerung_hinweis_version: undefined },
    'erinnerung_mail false (Widerruf)': { erinnerung_mail: false },
    'Zeitpunkt fehlt': { erinnerung_mail_zustimmung_am: undefined },
    'Zeitpunkt leer': { erinnerung_mail_zustimmung_am: '' },
    'Zeitpunkt kein Text': { erinnerung_mail_zustimmung_am: 12345 },
    'Fassung fehlt': { erinnerung_hinweis_version: undefined },
    'Fassung leer': { erinnerung_hinweis_version: '' },
    'Fassung zu lang': { erinnerung_hinweis_version: 'x'.repeat(41) },
    'Fassung mit Sonderzeichen': { erinnerung_hinweis_version: '<script>' },
    'erinnerung_mail als Text "true"': { erinnerung_mail: 'true' },
    'erinnerung_mail als Zahl 1': { erinnerung_mail: 1 },
  };
  for (const [name, o] of Object.entries(faelle)) {
    const w = welt({ konten: 0 });
    konto(w.fs, uidN(1), { einwilligung: o });
    w.adressen.set(uidN(1), mailVon(uidN(1)));
    const e = await lauf(w);
    assert.equal(w.mails.length, 0, name);
    assert.equal(e.gesendet, 0, name);
    assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined, `${name}: kein Merker`);
  }
});

test('Zustimmung als echter Zeitstempel (timestampValue) zählt wie Text', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1));
  const roh = w.fs.docs.get(KONTO(uidN(1)));
  roh.fields.erinnerung_mail_zustimmung_am = { timestampValue: ZUSTIMMUNG };
  w.adressen.set(uidN(1), mailVon(uidN(1)));
  assert.equal((await lauf(w)).gesendet, 1);
});

test('Konten mit und ohne Einwilligung gemischt: nur die mit Einwilligung bekommen die Mail', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1)); konto(w.fs, uidN(2), { einwilligung: { erinnerung_mail: false } }); konto(w.fs, uidN(3), { einwilligung: { erinnerung_mail_zustimmung_am: undefined } });
  for (const n of [1, 2, 3]) w.adressen.set(uidN(n), mailVon(uidN(n)));
  await lauf(w);
  assert.deepEqual(w.mails.map((m) => m.uid), [uidN(1)]);
});

test('Nie nach Widerruf: erinnerung_mail wieder false (auch mit erhaltener Zustimmung) schließt das Konto im Folgemonat aus', async () => {
  const w = welt();
  assert.equal((await lauf(w)).gesendet, 1);
  // Widerruf in den Einstellungen (Vertrag: erinnerung_mail false, Zustimmung gelöscht)
  const d = w.fs.lies(KONTO(uidN(1)));
  w.fs.setze(KONTO(uidN(1)), { ...d, erinnerung_mail: false, erinnerung_mail_zustimmung_am: undefined });
  const e = await lauf(w, { heute: '2026-12-10', jetzt: '2026-12-10T03:00:00.000Z' });
  assert.equal(e.gesendet, 0);
  assert.equal(w.mails.length, 1);
  // erneutes Ja im Dezember (neue Zustimmung): wieder berechtigt; der Merker gilt je Monat, die Mail geht also nochmals an, aber nur auf ausdrückliches neues Ja
  w.fs.setze(KONTO(uidN(1)), { ...w.fs.lies(KONTO(uidN(1))), erinnerung_mail: true, erinnerung_mail_zustimmung_am: '2026-12-11T08:00:00.000Z', erinnerung_hinweis_version: FASSUNG });
  assert.equal((await lauf(w, { heute: '2026-12-12', jetzt: '2026-12-12T03:00:00.000Z' })).gesendet, 1);
});

// ── Schalter ─────────────────────────────────────────────────────────────────────────────────────────────
test('Schalter aus: nichts passiert, Dokumente byte-gleich, höchstens die eine Lesung von config/features', async () => {
  const konfigurationen = {
    'config fehlt': null,
    'features leer': { kern_max: 'an', features: {} },
    'bericht_erinnerung aus': { kern_max: 'an', features: { bericht_erinnerung: 'aus', bericht_import: 'an' } },
    'bericht_erinnerung fehlt': { kern_max: 'an', features: { bericht_import: 'an' } },
    'bericht_import fehlt': { kern_max: 'an', features: { bericht_erinnerung: 'an' } },
    'bericht_import aus': { kern_max: 'an', features: { bericht_erinnerung: 'an', bericht_import: 'aus' } },
    'Wert kaputt': { kern_max: 'an', features: { bericht_erinnerung: 'ja', bericht_import: 'an' } },
  };
  for (const [name, c] of Object.entries(konfigurationen)) {
    const w = welt({ config: c, konten: 3 });
    const vor = abbild(w.fs);
    const e = await lauf(w);
    assert.equal(w.mails.length, 0, name);
    assert.equal(w.gesendetAn.length, 0, name);
    assert.equal(abbild(w.fs), vor, `${name}: byte-gleich`);
    assert.ok(w.fs.log.anfragen <= 1, `${name}: ${w.fs.log.anfragen} Anfragen`);
    assert.equal(w.fs.log.commits, 0, name);
    assert.equal(e.aus, true, name);
  }
});

test('Schalter nicht lesbar (Firestore-Fehler): fail-closed, keine Mail, kein Wurf nach außen', async () => {
  const w = welt();
  w.fs.haken.fehler = () => new Response('{}', { status: 500 });
  const vor = abbild(w.fs);
  let e;
  try { e = await lauf(w); } catch { e = { geworfen: true }; }
  assert.equal(w.mails.length, 0);
  assert.equal(abbild(w.fs), vor);
  assert.ok(e.aus === true || e.fehler || e.geworfen, JSON.stringify(e));
});

// ── Idempotenz ───────────────────────────────────────────────────────────────────────────────────────────
test('Einmal je Monat und Konto: zweiter Lauf am selben Tag und an den Folgetagen sendet nichts, der Merker steht im Status', async () => {
  const w = welt();
  assert.equal((await lauf(w)).gesendet, 1);
  assert.ok(typeof w.fs.lies(KONTO(uidN(1)))[MERKER] === 'string' && w.fs.lies(KONTO(uidN(1)))[MERKER].startsWith('2026-11-10'));
  assert.equal((await lauf(w)).gesendet, 0);
  for (const t of ['2026-11-11', '2026-11-14']) assert.equal((await lauf(w, { heute: t })).gesendet, 0);
  assert.equal(w.mails.length, 1);
  // nächster Monat: wieder genau eine Mail, eigener Merker
  const e = await lauf(w, { heute: '2026-12-09', jetzt: '2026-12-09T03:00:00.000Z' });
  assert.equal(e.gesendet, 1);
  assert.equal(w.mails.length, 2);
  assert.ok(w.fs.lies(KONTO(uidN(1)))['erinnerung_2026-11_am']);
  assert.match(w.mails[1].betreff, /November 2026/);
});

test('Zwei gleichzeitige Läufe senden zusammen genau eine Mail je Konto (Merker mit Vorbedingung vor dem Versand)', async () => {
  const w = welt({ konten: 4 });
  const [a, b] = await Promise.all([lauf(w), lauf(w)]);
  assert.equal(w.mails.length, 4, JSON.stringify([a, b]));
  assert.equal(new Set(w.mails.map((m) => m.uid)).size, 4);
});

test('Eine Mail je Konto für alle Plattformen; der Merker steht im Kontodokument (nicht je Plattform); ein Merker im Kontodokument sperrt das Konto', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { plattformen: { stripe: {}, paypal: {} } });
  w.adressen.set(uidN(1), mailVon(uidN(1)));
  assert.equal((await lauf(w)).gesendet, 1);
  assert.equal(w.mails.length, 1);
  assert.match(w.mails[0].html, /Stripe/); assert.match(w.mails[0].html, /PayPal/);
  assert.ok(w.fs.lies(KONTO(uidN(1)))[MERKER]);
  assert.equal(w.fs.lies(STATUS(uidN(1), 'stripe'))[MERKER], undefined, 'Plattformdokumente tragen keinen Merker mehr');
  assert.equal(w.fs.lies(STATUS(uidN(1), 'paypal'))[MERKER], undefined);
  // Konto mit Merker dieses Monats bekommt keine zweite Mail
  const v = welt({ konten: 0 });
  konto(v.fs, uidN(2), { plattformen: { stripe: {}, paypal: {} }, einwilligung: { [MERKER]: '2026-11-09T03:00:00.000Z' } });
  v.adressen.set(uidN(2), mailVon(uidN(2)));
  assert.equal((await lauf(v)).gesendet, 0);
});

// ── Empfängerkreis ───────────────────────────────────────────────────────────────────────────────────────
test('Nur wenn der Vormonat nicht vollständig ist; andere Monate zählen nicht', async () => {
  const mit = async (monate) => { const w = welt({ konten: 0 }); konto(w.fs, uidN(1), { plattformen: { stripe: { monate } } }); w.adressen.set(uidN(1), mailVon(uidN(1))); await lauf(w); return w.mails.length; };
  assert.equal(await mit({ [MONAT]: { vollstaendig: true, markiert_am: '2026-11-03T10:00:00.000Z', import_ids: [] } }), 0);
  assert.equal(await mit({ [MONAT]: { vollstaendig: false } }), 1);
  assert.equal(await mit({ '2026-09': { vollstaendig: true } }), 1);
  assert.equal(await mit({}), 1);
  assert.equal(await mit(undefined), 1);
});

test('Plattform nicht (mehr) verbunden (kein webhook_secrets-Dokument): keine Mail für diese Plattform', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { verbunden: false });
  w.adressen.set(uidN(1), mailVon(uidN(1)));
  assert.equal((await lauf(w)).gesendet, 0);
  // zwei Plattformen, nur eine verbunden: Mail nennt nur diese
  const v = welt({ konten: 0 });
  konto(v.fs, uidN(2), { plattformen: { stripe: {}, paypal: {} } });
  v.fs.docs.delete(GEHEIM(uidN(2), 'paypal'));
  v.adressen.set(uidN(2), mailVon(uidN(2)));
  await lauf(v);
  assert.equal(v.mails.length, 1);
  assert.match(v.mails[0].html, /Stripe/); assert.doesNotMatch(v.mails[0].html, /PayPal/);
  assert.equal(v.fs.lies(STATUS(uidN(2), 'paypal'))[MERKER], undefined);
});

test('Plattform ausgeschaltet (enabled false) oder Schalter nur bei einer von zwei Plattformen: nur die berechtigte Plattform steht in der Mail', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, uidN(1), { plattformen: { stripe: {}, paypal: {}, shopify: {} } });
  w.fs.setze(GEHEIM(uidN(1), 'paypal'), { enabled: false });
  w.adressen.set(uidN(1), mailVon(uidN(1)));
  await lauf(w);
  assert.equal(w.mails.length, 1);
  assert.match(w.mails[0].html, /Stripe/); assert.doesNotMatch(w.mails[0].html, /PayPal|Shopify/);
  assert.equal(w.fs.lies(STATUS(uidN(1), 'shopify'))[MERKER], undefined);
  assert.equal(w.fs.lies(STATUS(uidN(1), 'paypal'))[MERKER], undefined);
});

test('Gesperrtes oder gelöschtes Konto (keine Adresse): keine Mail, kein Merker, kein Schreibzugriff', async () => {
  const w = welt({ konten: 2 });
  w.adressen.delete(uidN(1));
  const e = await lauf(w);
  assert.deepEqual(w.mails.map((m) => m.uid), [uidN(2)]);
  assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined);
  assert.equal(e.gesendet, 1);
});

test('Ungültige Kennungen im Pfad (UID oder Plattform) werden übergangen', async () => {
  const w = welt({ konten: 0 });
  konto(w.fs, 'kurz', {}); konto(w.fs, uidN(1), { plattformen: { 'Stripe!': {} } });
  w.adressen.set('kurz', 'kurz@example.com'); w.adressen.set(uidN(1), mailVon(uidN(1)));
  assert.equal((await lauf(w)).gesendet, 0);
});

// ── Grenzen je Lauf ──────────────────────────────────────────────────────────────────────────────────────
test('Sendebudget: höchstens grenzen.mails Mails je Lauf, der Rest folgt im nächsten Lauf, niemand bekommt zwei', async () => {
  const w = welt({ konten: 7 });
  const e1 = await lauf(w, { grenzen: { mails: 3 } });
  assert.equal(e1.gesendet, 3); assert.equal(e1.abbruch, 'mails');
  const e2 = await lauf(w, { grenzen: { mails: 3 } });
  assert.equal(e2.gesendet, 3);
  const e3 = await lauf(w, { grenzen: { mails: 3 } });
  assert.equal(e3.gesendet, 1);
  assert.equal(w.mails.length, 7);
  assert.equal(new Set(w.mails.map((m) => m.uid)).size, 7);
});

test('Standardgrenze: nie mehr als 100 Mails je Lauf; solange BERICHT_NUR_TESTKONTEN gilt, gehen Mails nur an die höchstens 50 Konten der Liste', async () => {
  assert.equal(GRENZEN.mails, 100);
  const w = welt({ konten: 130 });
  const e = await lauf(w);
  assert.equal(e.gesendet, 50); assert.equal(w.mails.length, 50);
  assert.ok(w.mails.every((m) => TESTKONTEN_LISTE.includes(m.uid)));
  assert.equal((await lauf(w)).gesendet, 0);
  const g = welt({ konten: 50 });
  assert.equal((await lauf(g, { grenzen: { mails: 30 } })).gesendet, 30, 'Grenze greift');
});

test('Unteranfragen-Budget: bei Erschöpfung Abbruch ohne Fehler; jede gesendete Mail hat ihren Merker (nie Mail ohne Merker)', async () => {
  const w = welt({ konten: 20 });
  const e = await lauf(w, { grenzen: { unteranfragen: 40 } });
  assert.equal(e.abbruch, 'budget');
  assert.ok(w.mails.length > 0 && w.mails.length < 20, String(w.mails.length));
  for (const m of w.mails) assert.ok(w.fs.lies(KONTO(m.uid))[MERKER], 'Merker steht');
  assert.ok(w.fs.log.anfragen <= 40, `${w.fs.log.anfragen} Anfragen`);
  const rest = await lauf(w);
  assert.equal(w.mails.length, 20);
  assert.equal(new Set(w.mails.map((m) => m.uid)).size, 20);
  assert.equal(rest.fehler ?? 0, 0);
});

// ── Fehlerverhalten ──────────────────────────────────────────────────────────────────────────────────────
test('Versand schlägt für ein Konto fehl: Merker zurückgenommen, die anderen Konten bekommen ihre Mail, morgen wird nachgeholt', async () => {
  const w = welt({ konten: 3 });
  w.sendeFehler.add(uidN(1));
  const e = await lauf(w);
  assert.equal(e.gesendet, 2); assert.equal(e.fehler, 1);
  assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined, 'Merker zurückgenommen');
  w.sendeFehler.clear();
  const e2 = await lauf(w, { heute: '2026-11-11' });
  assert.equal(e2.gesendet, 1);
  assert.equal(w.mails.filter((m) => m.uid === uidN(1)).length, 1);
});

test('Versand wirft (mehrdeutig, AY B-N3): zählt als Fehler, der Merker BLEIBT stehen (kein Doppelversand am Folgetag), Lauf wirft nicht', async () => {
  const w = welt({ konten: 2 });
  w.sendeWirft.add(uidN(1));
  const e = await lauf(w);
  assert.equal(e.gesendet, 1); assert.equal(e.fehler, 1);
  assert.ok(w.fs.lies(KONTO(uidN(1)))[MERKER], 'Merker bleibt');
});

test('Massenfehler (Dienst down): nach grenzen.fehler Fehlversuchen Abbruch, kein Durchprobieren aller Konten', async () => {
  const w = welt({ konten: 20 });
  for (const u of w.uids) w.sendeFehler.add(u);
  const e = await lauf(w);
  assert.equal(e.abbruch, 'fehlerlimit');
  assert.equal(e.gesendet, 0);
  assert.equal(w.gesendetAn.length, 5, 'Standard: 5 Versuche, dann Schluss');
  const e2 = await lauf(w, { grenzen: { fehler: 2 } });
  assert.equal(w.gesendetAn.length, 7);
  assert.equal(e2.abbruch, 'fehlerlimit');
  assert.equal(w.mails.length, 0);
});

test('Adressabfrage schlägt fehl (wirft): zählt als Fehler, kein Merker, kein Versand für dieses Konto', async () => {
  const w = welt({ konten: 2 });
  const ad = w.adresse;
  w.adresse = async (uid) => { if (uid === uidN(1)) throw new Error('Identity down'); return ad(uid); };
  const e = await lauf(w);
  assert.deepEqual(w.mails.map((m) => m.uid), [uidN(2)]);
  assert.equal(e.fehler, 1);
  assert.equal(w.fs.lies(KONTO(uidN(1)))[MERKER], undefined);
});

test('Merker kann nicht geschrieben werden: dann wird NICHT gesendet (Merker immer vor dem Versand)', async () => {
  const w = welt({ konten: 2 });
  w.fs.haken.fehler = (url) => (url.endsWith(':commit') ? new Response('{}', { status: 500 }) : null);
  const e = await lauf(w);
  assert.equal(w.mails.length, 0);
  assert.equal(w.gesendetAn.length, 0);
  assert.ok(e.abbruch === 'fehlerlimit' || e.fehler >= 1, JSON.stringify(e));
});

test('Merker lässt sich nach Fehlschlag nicht zurücknehmen: bleibt stehen, nie ein zweiter Versand (at-most-once)', async () => {
  const w = welt({ konten: 1 });
  w.sendeFehler.add(uidN(1));
  let commits = 0;
  w.fs.haken.fehler = (url) => { if (url.endsWith(':commit') && ++commits >= 2) return new Response('{}', { status: 500 }); return null; };
  await lauf(w);
  assert.ok(w.fs.lies(KONTO(uidN(1)))[MERKER]);
  w.fs.haken.fehler = null; w.sendeFehler.clear();
  assert.equal((await lauf(w, { heute: '2026-11-11' })).gesendet, 0);
  assert.equal(w.mails.length, 0);
});

// ── Mail und Datenschutz ─────────────────────────────────────────────────────────────────────────────────
test('Mail: Betreff, Empfänger, List-Unsubscribe (Link und One-Click), Abmeldelink im Text, Plattform und Monat, sachlich ohne Werbung', async () => {
  const w = welt();
  await lauf(w);
  const m = w.mails[0];
  assert.equal(m.betreff, 'Dein Auszahlungsbericht für Oktober 2026 fehlt noch');
  assert.equal(m.an, mailVon(uidN(1)));
  const link = /<(https:\/\/[^>]+\/bericht-erinnerung-abmelden\?t=[^>]+)>/.exec(m.headers['List-Unsubscribe']);
  assert.ok(link, m.headers['List-Unsubscribe']);
  assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(m.html.includes(link[1].replace(/&/g, '&amp;')) || m.html.includes(link[1]), 'derselbe Link steht im Text');
  assert.match(m.html, /Oktober 2026/); assert.match(m.html, /Stripe/);
  assert.match(m.html, /weil du die Erinnerung an fehlende Plattformberichte eingeschaltet hast/);
  assert.match(m.html, /Abmelden/);
  assert.doesNotMatch(m.html, /€|EUR|Tarif|Preis|Rabatt|Angebot|Upgrade|Pro-Tarif|neue Funktion|jetzt (testen|buchen|sichern)/i);
});

test('Mailtext reine Funktion: Plattformnamen werden gesetzt, fremde Zeichen maskiert, mehrere Plattformen in Reihenfolge', () => {
  const { betreff, html } = erinnerungMail({ monat: '2026-12', plattformen: ['stripe', 'paypal'], link: 'https://example.com/x?t=a&b=c' });
  assert.equal(betreff, 'Dein Auszahlungsbericht für Dezember 2026 fehlt noch');
  assert.match(html, /Stripe/); assert.match(html, /PayPal/);
  assert.ok(html.includes('t=a&amp;b=c'), 'Link maskiert im HTML');
  const x = erinnerungMail({ monat: '2026-01', plattformen: ['mein_shop'], link: 'https://example.com/' });
  assert.match(x.html, /Mein_shop|mein_shop/);
  assert.doesNotMatch(x.html, /<script/i);
});

test('Kein Personendatenleck: weder Mail noch Log noch Audit enthalten Adresse, Namen, Beträge oder Kontokennung (der Link trägt nur das signierte Token)', async () => {
  const w = welt({ konten: 2 });
  const { zeilen } = await mitKonsole(() => lauf(w));
  assert.equal(w.mails.length, 2);
  for (const m of w.mails) {
    const alles = m.betreff + m.html;
    assert.ok(!alles.includes(m.an) && !alles.includes('example.com'), 'keine Adresse im Text');
    assert.ok(!/ERFUNDEN_|Kundin|987654|9876[.,]54/.test(alles), 'keine Kundendaten oder Beträge');
    assert.ok(!alles.includes(m.uid.slice(0, 12)) || /abmelden\?t=/.test(alles), 'UID nur innerhalb des Links');
  }
  const log = zeilen.join('\n');
  for (const m of w.mails) assert.ok(!log.includes(m.an) && !log.includes(m.uid) && !log.includes('example.com'), 'Log ohne Adresse und Kennung');
  assert.ok(!/ERFUNDEN_|987654|t=/.test(log));
  const audit = JSON.stringify(w.fs.pfade('users/').filter((p) => p.includes('/audit_v2/')).map((p) => w.fs.lies(p)));
  assert.ok(audit.length > 10, 'Audit vorhanden');
  assert.ok(!/example\.com|@|ERFUNDEN_|987654|Kundin/.test(audit), 'Audit ohne Adresse und Kundendaten');
});

test('Audit: je Mail ein verketteter Eintrag (reserviert), bei Rücknahme ein zweiter (zurückgenommen); Kette bleibt gültig; nur Monat und Zähler in den Details', async () => {
  const w = welt({ konten: 1 });
  await lauf(w);
  const eintraege = () => w.fs.pfade(`users/${uidN(1)}/audit_v2/e`).map((p) => w.fs.lies(p));
  let e = eintraege();
  assert.equal(e.length, 1);
  assert.equal(e[0].aktion, 'bericht_erinnerung');
  assert.deepEqual(Object.keys(e[0].details).sort(), ['monat', 'plattformen', 'stufe']);
  assert.equal(e[0].details.monat, MONAT); assert.equal(e[0].details.plattformen, 1); assert.equal(e[0].details.stufe, 'reserviert');
  assert.equal((await kettepruefen(e)).ok, true);
  // Fehlschlag am Folgetag eines anderen Kontos: Rücknahme erzeugt zweiten Eintrag
  const v = welt({ konten: 1 });
  v.sendeFehler.add(uidN(1));
  await lauf(v);
  e = v.fs.pfade(`users/${uidN(1)}/audit_v2/e`).map((p) => v.fs.lies(p));
  assert.deepEqual(e.map((x) => x.details.stufe), ['reserviert', 'zurueckgenommen']);
  assert.equal((await kettepruefen(e)).ok, true);
});

test('Erinnerung ändert nichts außer dem Merker im Kontodokument (und Audit): übrige Felder unverändert, Plattformdokumente unberührt', async () => {
  const w = welt({ konten: 1 });
  const vor = w.fs.lies(KONTO(uidN(1))); const plattformVor = JSON.stringify(w.fs.lies(STATUS(uidN(1))));
  await lauf(w);
  const nach = w.fs.lies(KONTO(uidN(1)));
  const { [MERKER]: m, ...rest } = nach;
  assert.ok(m);
  assert.deepEqual(rest, vor);
  assert.equal(JSON.stringify(w.fs.lies(STATUS(uidN(1)))), plattformVor);
});

test('CONFIG_AN-Konstante der Tests passt zur Schalterlogik (Kontrolle: mit beiden an wird gesendet)', async () => {
  assert.deepEqual(CONFIG_AN.features, { bericht_erinnerung: 'an', bericht_import: 'an' });
  assert.equal(HEUTE, '2026-11-10');
  assert.equal((await lauf(welt())).gesendet, 1);
});
