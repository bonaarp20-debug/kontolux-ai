// Integrationen Stufe 1, Ablefy: Fehler 6 (Zeitzone), 7 (eine Ereignisfamilie je Zahlung), 8 (Zahlenformat), 9 (PDF nur von Ablefy-Hosts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zuruecksetzen, config, post, settings, belege, w, S, api } from './integr-s1-helfer.mjs';

const J = { 'Content-Type': 'application/json' };
const zahlung = (extra = {}) => ({ event: 'order.one_time.paid', order_id: 'A-1', created_at: '25.06.2026 14:54', revenue: '119.00', currency: 'EUR', product: { name: 'Kurs' }, payer: { email: 'p@example.com' }, ...extra });
const sende = (payload) => post('ablefy', JSON.stringify(payload), J);
const nr = (b) => w(b, 'rechnungsnr');

// ── Fehler 6: Zeitzone (nach dem Ablefy-Bericht P korrigiert: Ablefy-Zeitstempel sind UTC) ───────────────
test('Ablefy-Zeitstempel sind UTC (Pipedream-Beispiel: created_at und created_date_utc gleich): 23:30 UTC am 31.12. ist in Berlin der 01.01.; ISO-Felder mit Z haben Vorrang', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const faelle = [
    ['T1', { created_at: '31.12.2026 23:30' }, '2027-01-01'], ['T2', { created_at: '31.12.2026 22:30' }, '2026-12-31'],
    ['T3', { created_at: '25.06.2026 21:30' }, '2026-06-25'], ['T4', { created_at: '25.06.2026 22:30' }, '2026-06-26'],
    ['T5', { created_at: '2026-12-31 23:30:00' }, '2027-01-01'], ['T6', { success_date: '2026-12-31T22:30:00Z' }, '2026-12-31'],
    ['T7', { success_date: '2026-12-31T23:30:00Z' }, '2027-01-01'], ['T8', { created_at: '01.06.2026 10:00', success_date: '2026-07-15T10:00Z' }, '2026-07-15'],
    ['T9', { created_at: '01.06.2026 10:00', created_date_utc: '20.07.2026 10:00' }, '2026-07-20'], ['T10', { created_at: '25.06.2026' }, '2026-06-25'],
  ];
  for (const [id, zeit, soll] of faelle) {
    await sende(zahlung({ order_id: id, created_at: undefined, ...zeit, invoice_number: id }));
    assert.equal(w(belege('ablefy_webhook').find((x) => nr(x) === id), 'bezahlt_am'), soll, JSON.stringify(zeit));
  }
});

// ── Fehler 8: Zahlenformat ───────────────────────────────────────────────────────────────────────────────
test('Ablefy-Zahlen: "1.234,56", "1234.56", "1,5", "1,234.56", "1.234.567,89" werden richtig gelesen', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, 'keine');
  const faelle = [['Z1', '1.234,56', 1234.56], ['Z2', '1234.56', 1234.56], ['Z3', '1,5', 1.5], ['Z4', '1,234.56', 1234.56], ['Z5', '1.234.567,89', 1234567.89], ['Z6', '97,00', 97], ['Z7', '97.00', 97]];
  for (const [id, wert, soll] of faelle) {
    await sende(zahlung({ order_id: id, revenue: wert, invoice_number: id }));
    assert.equal(w(belege('ablefy_webhook').find((x) => nr(x) === id), 'betrag'), soll, wert);
  }
});

// ── Fehler 7: eine Ereignisfamilie je Zahlung ──────────────────────────────────────────────────────────
test('Ablefy: payment.successful und order.*.paid zur selben Bestellung buchen nur einmal (in beiden Reihenfolgen)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  let r = await sende(zahlung({ event: 'payment.successful', order_id: 'D-1' }));
  assert.equal(r.status, 200);
  r = await sende(zahlung({ event: 'order.one_time.paid', order_id: 'D-1' }));
  assert.equal(r.status, 200);
  assert.equal(belege('ablefy_webhook').length, 1, 'zweite Ereignisfamilie bucht nicht');
  await sende(zahlung({ event: 'order.one_time.paid', order_id: 'D-2' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'D-2' }));
  assert.equal(belege('ablefy_webhook').length, 2);
});

test('Ablefy: order.*.refunded und refund.successful zur selben Bestellung buchen nur eine Erstattung', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'refund.successful', order_id: 'E-1', created_at: '27.06.2026 10:00' }));
  await sende(zahlung({ event: 'order.one_time.refunded', order_id: 'E-1', created_at: '27.06.2026 10:00' }));
  assert.equal(belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 1);
});

test('Ablefy: Einzelzahlungen einer Bestellung (payment.successful je Rate, eigene success_date) buchen einzeln, Wiederholung bleibt Duplikat, ein Bestellereignis zur selben Zahlung und eine Erstattung stören sich nicht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'R-1', created_at: '01.06.2026 10:00', success_date: '2026-06-01T10:00Z', id: 'r1' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'R-1', created_at: '01.06.2026 10:00', success_date: '2026-07-01T10:00Z', id: 'r2' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'R-1', created_at: '01.06.2026 10:00', success_date: '2026-07-01T10:00Z', id: 'r2' })); // Wiederholung
  await sende(zahlung({ event: 'order.one_time.paid', order_id: 'R-1', created_at: '01.06.2026 10:00', success_date: '2026-07-01T10:00Z' })); // dieselbe Zahlung über die andere Familie
  assert.equal(belege('ablefy_webhook').length, 2);
  await sende(zahlung({ event: 'refund.successful', order_id: 'R-1', created_at: '01.06.2026 10:00', success_date: '2026-07-02T10:00Z', id: 'f1' }));
  assert.equal(belege('ablefy_webhook').length, 3);
});

// ── Fehler 9: invoice_link nur von Ablefy-Hosts ────────────────────────────────────────────────────────
const pdfOk = () => new Response(new TextEncoder().encode('%PDF-1.4 test'), { status: 200, headers: { 'Content-Type': 'application/pdf' } });
const rechnung = (link, id) => sende(zahlung({ order_id: id, invoice_link: link, invoice_number: id }));
const beleg = (id) => belege('ablefy_webhook').find((x) => nr(x) === id);

test('Ablefy-PDF: Fremder Host, interne Adressen, IPv6, http, Port und Zugangsdaten in der URL werden nicht abgerufen, der Beleg entsteht ohne PDF', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const boese = ['https://evil.example/r.pdf', 'https://172.16.0.5/r.pdf', 'https://[::ffff:127.0.0.1]/r.pdf', 'http://app.ablefy.io/r.pdf', 'https://app.ablefy.io.evil.example/r.pdf', 'https://notablefy.io/r.pdf', 'https://app.ablefy.io:8443/r.pdf', 'https://user:pw@app.ablefy.io/r.pdf'];
  let i = 0;
  for (const url of boese) { api.pdfAntworten.set(url, pdfOk); const id = 'P' + (i++); const r = await rechnung(url, id); assert.equal(r.status, 200); assert.ok(beleg(id), url); assert.equal(w(beleg(id), 'storage_url'), undefined, url); }
  assert.deepEqual(api.pdfAbrufe, [], 'keiner der Links wurde abgerufen');
});

test('Ablefy-PDF: Link auf einen Ablefy-Host wird archiviert; Weiterleitung auf fremden Host wird nicht gefolgt; Nicht-PDF und zu große Datei werden verworfen', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  api.pdfAntworten.set('https://app.ablefy.io/invoices/1.pdf', pdfOk);
  await rechnung('https://app.ablefy.io/invoices/1.pdf', 'G1');
  assert.ok(w(beleg('G1'), 'storage_url'), 'Ablefy-Host wird archiviert');
  assert.equal(api.storageUploads, 1);
  api.pdfAntworten.set('https://app.ablefy.io/invoices/2.pdf', () => new Response(null, { status: 302, headers: { Location: 'https://evil.example/geheim.pdf' } }));
  api.pdfAntworten.set('https://evil.example/geheim.pdf', pdfOk);
  await rechnung('https://app.ablefy.io/invoices/2.pdf', 'G2');
  assert.equal(w(beleg('G2'), 'storage_url'), undefined);
  assert.ok(!api.pdfAbrufe.includes('https://evil.example/geheim.pdf'), 'Weiterleitung auf fremden Host nicht gefolgt');
  api.pdfAntworten.set('https://files.ablefy.com/3.pdf', () => new Response('<html>nein</html>', { status: 200 }));
  await rechnung('https://files.ablefy.com/3.pdf', 'G3');
  assert.equal(w(beleg('G3'), 'storage_url'), undefined, 'kein PDF');
  api.pdfAntworten.set('https://files.ablefy.com/4.pdf', () => new Response(new TextEncoder().encode('%PDF-1.4'), { status: 200, headers: { 'content-length': String(20 * 1024 * 1024) } }));
  await rechnung('https://files.ablefy.com/4.pdf', 'G4');
  assert.equal(w(beleg('G4'), 'storage_url'), undefined, 'zu groß');
  assert.equal(api.storageUploads, 1);
});

test('Ablefy-PDF: Weiterleitung innerhalb der Ablefy-Hosts wird gefolgt', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  api.pdfAntworten.set('https://app.ablefy.io/invoices/5.pdf', () => new Response(null, { status: 302, headers: { Location: 'https://files.ablefy.com/5.pdf' } }));
  api.pdfAntworten.set('https://files.ablefy.com/5.pdf', pdfOk);
  await rechnung('https://app.ablefy.io/invoices/5.pdf', 'H1');
  assert.ok(w(beleg('H1'), 'storage_url'));
});

// ── Nach der Gegenlesung: H2 (Marker je Zahlung statt je Bestellung) ─────────────────────────────────────
test('H2: Rate 1 über die Bestellfamilie, spätere Raten nur noch über die Zahlungsfamilie (Bestellfamilie abbestellt): jede Rate wird genau einmal gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.installment.paid', order_id: 'S-1', created_at: '01.06.2026 10:00' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'S-1', created_at: '01.06.2026 10:00' })); // gleiche Zahlung, andere Familie
  await sende(zahlung({ event: 'payment.successful', order_id: 'S-1', created_at: '01.07.2026 10:00' })); // Rate 2: nur noch Zahlungsfamilie
  await sende(zahlung({ event: 'payment.successful', order_id: 'S-1', created_at: '01.08.2026 10:00' })); // Rate 3
  await sende(zahlung({ event: 'order.installment.paid', order_id: 'S-1', created_at: '01.08.2026 10:00' })); // gleiche Rate, andere Familie
  assert.equal(belege('ablefy_webhook').length, 3);
});

test('Ablefy-Bericht W1: order.installment.paid / order.limited_subscription.paid melden "alle Raten bezahlt": wurden die Raten über payment.successful gebucht, wird das Abschlussereignis nicht noch einmal gebucht; wer nur Bestellereignisse abonniert, bekommt es weiter gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'ABO-1', created_at: '05.06.2026 08:00', success_date: '2026-06-05T08:00Z', id: 'z1' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'ABO-1', created_at: '05.06.2026 08:00', success_date: '2026-07-05T08:00Z', id: 'z2' }));
  await sende(zahlung({ event: 'order.limited_subscription.paid', order_id: 'ABO-1', created_at: '05.06.2026 08:00', success_date: '2026-08-05T08:00Z', revenue: '357.00' }));
  assert.equal(belege('ablefy_webhook').length, 2, 'Abschlussereignis nicht zusätzlich');
  await sende(zahlung({ event: 'order.installment.paid', order_id: 'NUR-ORDER', created_at: '05.06.2026 08:00' }));
  assert.equal(belege('ablefy_webhook').length, 3, 'ohne Zahlungsereignisse bleibt das Bestellereignis die Quelle');
});

test('Ablefy-Bericht W5: created_at ist das Kaufdatum. Zweite und weitere Raten/Abo-Zahlungen mit demselben created_at werden nicht als Duplikat verworfen (Schlüssel aus Zahlungs-ID), ebenso eine zweite Teilerstattung', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  for (const [id, monat] of [['p1', '06'], ['p2', '07'], ['p3', '08']]) await sende(zahlung({ event: 'payment.successful', order_id: 'K-1', created_at: '01.06.2026 10:00', success_date: `2026-${monat}-01T10:00Z`, id }));
  assert.equal(belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend').length, 3);
  await sende(zahlung({ event: 'payment.successful', order_id: 'K-1', created_at: '01.06.2026 10:00', success_date: '2026-07-01T10:00Z', id: 'p2' })); // Wiederholung
  assert.equal(belege('ablefy_webhook').length, 3, 'Wiederholung bleibt Duplikat');
  for (const [id, teil] of [['r1', '20.00'], ['r2', '30.00']]) await sende(zahlung({ event: 'refund.successful', order_id: 'K-1', created_at: '01.06.2026 10:00', success_date: '2026-08-10T10:00Z', revenue: teil, id }));
  assert.equal(belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 2, 'zwei Teilerstattungen');
});

test('H2: Gleiche Zahlung über beide Familien mit abweichendem created_at (Kaufdatum) aber gleichem success_date wird nur einmal gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.one_time.paid', order_id: 'ID-1', created_at: '30.06.2026 10:00', success_date: '2026-07-01T10:00Z' }));
  await sende(zahlung({ event: 'payment.successful', order_id: 'ID-1', created_at: '01.07.2026 10:00', success_date: '2026-07-01T10:00Z', id: 'x9' }));
  assert.equal(belege('ablefy_webhook').length, 1);
});

test('H2: Ist der Marker der anderen Familie nicht lesbar, antwortet der Worker 503 (Ablefy wiederholt) statt doppelt zu buchen oder zu verwerfen', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'L-1' }));
  api.fsFehler = (url, method) => (method === 'GET' && url.includes('ablefy_zahlung') ? new Response('{}', { status: 500 }) : null);
  const r = await sende(zahlung({ event: 'order.one_time.paid', order_id: 'L-1' }));
  assert.equal(r.status, 503);
  assert.equal(belege('ablefy_webhook').length, 1);
  api.fsFehler = null;
  const r2 = await sende(zahlung({ event: 'order.one_time.paid', order_id: 'L-1' }));
  assert.equal(r2.status, 200);
  assert.equal(belege('ablefy_webhook').length, 1, 'Wiederholung wird als doppelt erkannt');
});

// ── Nach der Gegenlesung: M3 ────────────────────────────────────────────────────────────────────────────
test('M3: Ein Link auf einen nicht erlaubten Host ergibt einen Beleg ohne PDF, mit Hinweis am Beleg und Warnprotokoll mit dem Hostnamen (ohne Pfad)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  const warnungen = []; const alt = console.warn; console.warn = (...a) => warnungen.push(a.join(' '));
  try {
    api.pdfAntworten.set('https://cdn.beispiel-speicher.example/geheimer/pfad/r.pdf?token=abc', pdfOk);
    await rechnung('https://cdn.beispiel-speicher.example/geheimer/pfad/r.pdf?token=abc', 'M3');
  } finally { console.warn = alt; }
  const b = beleg('M3');
  assert.equal(w(b, 'storage_url'), undefined);
  assert.match(w(b, 'buchungstext'), /Rechnungs-PDF nicht archiviert: Host nicht erlaubt/);
  const zeile = warnungen.find((x) => x.includes('Host nicht erlaubt'));
  assert.ok(zeile && zeile.includes('cdn.beispiel-speicher.example'), 'Hostname im Warnprotokoll');
  assert.ok(!zeile.includes('geheimer') && !zeile.includes('token'), 'kein Pfad, kein Token im Protokoll');
});

// ── Ablefy-Bericht W4: Rückbuchungen ──────────────────────────────────────────────────────────────────────
test('Ablefy-Bericht W4: chargeback.successful und order.*.chargebacked buchen eine Rückbuchung als Abfluss mit Hinweis (einmal je Zahlung); Gebühren der Rückbuchung nicht gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'CB-1', id: 'z1', success_date: '2026-06-01T10:00Z' }));
  const r = await sende(zahlung({ event: 'chargeback.successful', order_id: 'CB-1', id: 'c1', success_date: '2026-06-20T10:00Z' }));
  assert.equal(r.status, 200);
  await sende(zahlung({ event: 'order.one_time.chargebacked', order_id: 'CB-1', success_date: '2026-06-20T10:00Z' })); // dieselbe Rückbuchung, andere Familie
  const abfluesse = belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend');
  assert.equal(abfluesse.length, 1);
  assert.equal(w(abfluesse[0], 'betrag'), 119);
  assert.match(w(abfluesse[0], 'buchungstext'), /Rückbuchung/);
  assert.match(w(abfluesse[0], 'buchungstext'), /Gebühren der Rückbuchung nicht gebucht/);
  // eine Erstattung derselben Zahlung schluckt die Rückbuchung nicht (eigene Art)
  await sende(zahlung({ event: 'refund.successful', order_id: 'CB-1', id: 'r1', success_date: '2026-06-20T10:00Z' }));
  assert.equal(belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend').length, 2);
});

// ── Zweite Korrekturrunde: R-M1, R-M2, R-M3, R-N1, R-N2 ──────────────────────────────────────────────────
const summe = (liste) => Math.round(liste.reduce((a, b) => a + (w(b, 'betrag') || 0), 0) * 100) / 100;
const abfluesse = () => belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_eingehend');

test('R-M1: drei Teilerstattungen zu je 40 € und danach order.installment.refunded über 120 € ergeben 120 €, nicht 240 € (auch in der anderen Reihenfolge und bei Rückbuchungen)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  for (const id of ['a', 'b', 'c']) await sende(zahlung({ event: 'refund.successful', order_id: 'RM1', revenue: '40.00', id, success_date: `2026-07-0${id === 'a' ? 1 : id === 'b' ? 2 : 3}T10:00Z` }));
  await sende(zahlung({ event: 'order.installment.refunded', order_id: 'RM1', revenue: '120.00', success_date: '2026-07-04T10:00Z' }));
  assert.equal(summe(abfluesse()), 120);
  // umgekehrt: erst das Bestellereignis (vollständig erstattet), danach die gleiche Erstattung als Einzelereignis
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.one_time.refunded', order_id: 'RM1b', revenue: '120.00', success_date: '2026-07-04T10:00Z' }));
  await sende(zahlung({ event: 'refund.successful', order_id: 'RM1b', revenue: '120.00', id: 'x', success_date: '2026-07-04T10:00Z' }));
  assert.equal(summe(abfluesse()), 120);
  // Rückbuchung
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'chargeback.successful', order_id: 'RM1c', revenue: '50.00', id: 'cb1', success_date: '2026-07-01T10:00Z' }));
  await sende(zahlung({ event: 'order.installment.chargebacked', order_id: 'RM1c', revenue: '120.00', success_date: '2026-07-05T10:00Z' }));
  assert.equal(summe(abfluesse()), 120, 'Sammelereignis bucht nur den Rest (50 + 70)');
});

test('R-M2: chargeback.canceled (Verkäufer gewinnt) bucht die Rückbuchung gegen (Einnahme mit Hinweis), einmal; Wiederholung bleibt Duplikat', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'CC-1', id: 'z1', success_date: '2026-06-01T10:00Z' }));
  await sende(zahlung({ event: 'chargeback.successful', order_id: 'CC-1', id: 'c1', success_date: '2026-06-20T10:00Z' }));
  const r = await sende(zahlung({ event: 'chargeback.canceled', order_id: 'CC-1', id: 'c1', success_date: '2026-07-05T10:00Z' }));
  assert.equal(r.status, 200);
  await sende(zahlung({ event: 'chargeback.canceled', order_id: 'CC-1', id: 'c1', success_date: '2026-07-05T10:00Z' }));
  const einnahmen = belege('ablefy_webhook').filter((b) => w(b, 'typ') === 'rechnung_ausgehend');
  assert.equal(einnahmen.length, 2);
  assert.equal(abfluesse().length, 1);
  const gegen = einnahmen.find((b) => /aufgehoben/.test(String(w(b, 'buchungstext'))));
  assert.ok(gegen, 'Gegenbuchung mit Hinweis "Rückbuchung aufgehoben"');
  assert.equal(w(gegen, 'betrag'), 119);
});

test('R-M3: Bestellabschluss ohne payment.successful (nur Bestellereignisse abonniert) bekommt einen Hinweis am Beleg und die Karte meldet den Zustand in get; payment.successful löscht ihn wieder', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.installment.paid', order_id: 'N-1', revenue: '120.00', success_date: '2026-08-01T10:00Z' }));
  const b = belege('ablefy_webhook')[0];
  assert.match(w(b, 'buchungstext'), /Nur Bestellereignisse abonniert: Raten einzeln nicht erfasst, bitte payment\.successful abonnieren/);
  assert.equal((await settings({ action: 'get', plattform: 'ablefy' })).body.nurBestellereignisse, true);
  await sende(zahlung({ event: 'payment.successful', order_id: 'N-2', revenue: '30.00', id: 'p1', success_date: '2026-08-02T10:00Z' }));
  assert.equal((await settings({ action: 'get', plattform: 'ablefy' })).body.nurBestellereignisse, false);
  assert.ok(!/Nur Bestellereignisse/.test(w(belege('ablefy_webhook').find((x) => w(x, 'betrag') === 30), 'buchungstext')));
});

test('R-N1: success_date_utc (Zahlungszeit) hat Vorrang vor created_date (Kaufdatum)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'D-1', created_at: undefined, created_date: '2026-06-01T10:00Z', success_date_utc: '15.08.2026 10:00', id: 'd1', invoice_number: 'D-1' }));
  assert.equal(w(beleg('D-1'), 'bezahlt_am'), '2026-08-15');
});

test('R-N2: zwei Teilerstattungen derselben Zahlung ohne eigene ID (nur refunded_transfer_id) werden beide gebucht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'refund.successful', order_id: 'TR-1', refunded_transfer_id: 'T9', revenue: '20.00', success_date: '2026-08-01T10:00Z' }));
  await sende(zahlung({ event: 'refund.successful', order_id: 'TR-1', refunded_transfer_id: 'T9', revenue: '30.00', success_date: '2026-08-05T10:00Z' }));
  assert.equal(abfluesse().length, 2);
});

// ── Dritte Korrekturrunde: U-M1, U-M2, U-N4 ───────────────────────────────────────────────────────────────
test('U-M1: Kommt das Sammelereignis (order.*.refunded) zuerst und danach Einzelerstattungen, ergeben sie zusammen 120 € (nicht 240 €); ebenso Rückbuchungen', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.installment.refunded', order_id: 'UM1', revenue: '120.00', success_date: '2026-07-10T10:00Z' }));
  for (const [id, tag] of [['a', '01'], ['b', '02'], ['c', '03']]) await sende(zahlung({ event: 'refund.successful', order_id: 'UM1', revenue: '40.00', id, success_date: `2026-07-${tag}T10:00Z` }));
  assert.equal(summe(abfluesse()), 120);
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.installment.chargebacked', order_id: 'UM1c', revenue: '120.00', success_date: '2026-07-10T10:00Z' }));
  await sende(zahlung({ event: 'chargeback.successful', order_id: 'UM1c', revenue: '120.00', id: 'c1', success_date: '2026-07-09T10:00Z' }));
  assert.equal(summe(abfluesse()), 120);
});

test('U-M1: Teilerstattung zuerst, dann das Sammelereignis bucht nur den Rest (40 + 80 = 120); Wiederholung des Sammelereignisses und weitere Einzelerstattungen ändern nichts; eine Resterstattung, die nur als Sammelereignis kommt, geht nicht verloren (U-N3)', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'refund.successful', order_id: 'UM1b', revenue: '40.00', id: 'a', success_date: '2026-07-01T10:00Z' }));
  await sende(zahlung({ event: 'order.installment.refunded', order_id: 'UM1b', revenue: '120.00', success_date: '2026-07-10T10:00Z' }));
  assert.equal(summe(abfluesse()), 120);
  const rest = abfluesse().find((b) => w(b, 'betrag') === 80);
  assert.ok(rest, 'Rest 80 € gebucht');
  assert.match(w(rest, 'buchungstext'), /Rest der Gesamterstattung/);
  await sende(zahlung({ event: 'order.installment.refunded', order_id: 'UM1b', revenue: '120.00', success_date: '2026-07-10T10:00Z' })); // Wiederholung
  await sende(zahlung({ event: 'refund.successful', order_id: 'UM1b', revenue: '80.00', id: 'z', success_date: '2026-07-11T10:00Z' })); // darüber hinaus
  assert.equal(summe(abfluesse()), 120);
});

test('U-M2: chargeback.canceled bucht nur gegen, wenn zuvor eine Rückbuchung zur Bestellung gebucht wurde; sonst nur bestätigen', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'payment.successful', order_id: 'UM2', id: 'z1', success_date: '2026-06-01T10:00Z' }));
  const r = await sende(zahlung({ event: 'chargeback.canceled', order_id: 'UM2', id: 'c1', success_date: '2026-07-05T10:00Z' }));
  assert.equal(r.status, 200);
  assert.equal(belege('ablefy_webhook').length, 1, 'keine zweite Einnahme');
  assert.equal(abfluesse().length, 0);
});

test('U-N4: chargeback.canceled löscht den Zustand "nur Bestellereignisse" nicht', async () => {
  zuruecksetzen(); config('ablefy', { verkaufsmodell: S('eigener_name') }, '19');
  await sende(zahlung({ event: 'order.installment.paid', order_id: 'UN4', revenue: '120.00', success_date: '2026-08-01T10:00Z' }));
  await sende(zahlung({ event: 'chargeback.successful', order_id: 'UN4', id: 'c', revenue: '120.00', success_date: '2026-08-02T10:00Z' }));
  await sende(zahlung({ event: 'chargeback.canceled', order_id: 'UN4', id: 'c', revenue: '120.00', success_date: '2026-08-03T10:00Z' }));
  assert.equal((await settings({ action: 'get', plattform: 'ablefy' })).body.nurBestellereignisse, true);
});
