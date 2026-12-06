// Integrationen Stufe 1 (J4): Digistore24-Einstellung gutschrift_mit_ust ('ja' | 'nein' | 'unbekannt') und kein stilles Zurückfallen auf den Kundenpreis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, settings, belege, w, S, docs, USER } from './integr-s1-helfer.mjs';

const PASS = 'digistore_passphrase_test';
const HINWEIS_UNBEKANNT = 'USt auf der Gutschrift unbestätigt: bitte in den Einstellungen der Digistore24-Integration angeben';
const zahlung = (extra = {}) => ({ event: 'on_payment', api_mode: 'live', transaction_id: 't1', order_id: 'O1', transaction_date: '2026-09-21', product_name: 'Kurs', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR', ...extra });
function sende(felder) {
  const f = Object.fromEntries(Object.entries(felder).filter(([, v]) => v !== undefined));
  const basis = Object.keys(f).filter((k) => f[k] !== '' && f[k] !== '0').sort().map((k) => `${k}=${f[k]}${PASS}`).join('');
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  return post('digistore24', new URLSearchParams({ ...f, sha_sign: sig }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
}
const cfg = (satz, ust) => config('digistore24', { passphrase: S(PASS), ...(ust ? { gutschrift_mit_ust: S(ust) } : {}) }, satz);

test('Standard (Feld fehlt = unbekannt): bisheriges Rechenverhalten (51 × 1,19 = 60,69) bleibt, der Beleg trägt den Hinweis "USt auf der Gutschrift unbestätigt"', async () => {
  zuruecksetzen(); cfg('19');
  await sende(zahlung());
  const b = belege('digistore24_webhook')[0];
  assert.equal(w(b, 'betrag'), 60.69);
  assert.equal(w(b, 'kategorie'), 'Einnahmen 19%');
  assert.ok(w(b, 'buchungstext').includes(HINWEIS_UNBEKANNT));
});

test("'ja': Verhalten wie bisher, kein Hinweis; Erstattung gleich gerechnet", async () => {
  zuruecksetzen(); cfg('19', 'ja');
  await sende(zahlung());
  await sende(zahlung({ event: 'on_refund', transaction_id: 't2', amount_vendor: '-51.00' }));
  for (const b of belege('digistore24_webhook')) { assert.equal(w(b, 'betrag'), 60.69); assert.ok(!w(b, 'buchungstext').includes('unbestätigt')); }
});

test("'nein' (Digistore24 weist keine USt aus, J4): der erhaltene Betrag ist brutto, die USt wird herausgerechnet (Satz 19 gewählt); bei Satz 7 oder offen bleibt der Satz offen mit eigenem Hinweis; Kleinunternehmer steuerfrei", async () => {
  zuruecksetzen(); cfg('19', 'nein');
  await sende(zahlung());
  let b = belege('digistore24_webhook')[0];
  assert.equal(w(b, 'betrag'), 51);
  assert.equal(w(b, 'betrag_netto'), 42.86, '51 / 1,19');
  assert.equal(w(b, 'mwst_satz'), '19');
  assert.equal(w(b, 'kategorie'), 'Einnahmen 19%');
  assert.ok(!w(b, 'buchungstext').includes('unbestätigt'));
  assert.ok(!w(b, 'buchungstext').includes('kein Umsatzsteuersatz gewählt'));
  zuruecksetzen(); cfg('7', 'nein');
  await sende(zahlung());
  b = belege('digistore24_webhook')[0];
  assert.equal(w(b, 'betrag'), 51); assert.equal(w(b, 'mwst_satz'), '7'); assert.equal(w(b, 'kategorie'), 'Einnahmen 7%');
  assert.equal(w(b, 'betrag_netto'), 47.66, 'U-N2: 51 / 1,07');
  for (const satz of ['offen']) {
    zuruecksetzen(); cfg(satz, 'nein');
    await sende(zahlung());
    b = belege('digistore24_webhook')[0];
    assert.equal(w(b, 'betrag'), 51, satz);
    assert.equal(w(b, 'kategorie'), undefined, satz);
    assert.equal(w(b, 'mwst_satz'), 'keine', satz);
    assert.ok(w(b, 'buchungstext').includes('Steuersatz offen:'), satz);
    assert.ok(w(b, 'buchungstext').includes('Gutschrift ohne USt'), satz);
    assert.ok(!w(b, 'buchungstext').includes('kein Umsatzsteuersatz gewählt'), `${satz}: falscher Hinweistext entfällt`);
  }
  zuruecksetzen(); cfg('keine', 'nein');
  await sende(zahlung());
  b = belege('digistore24_webhook')[0];
  assert.equal(w(b, 'betrag'), 51);
  assert.equal(w(b, 'kategorie'), 'Einnahmen steuerfrei');
  zuruecksetzen(); cfg('19', 'nein');
  await sende(zahlung({ event: 'on_refund', transaction_id: 't9', amount_vendor: '-51.00' }));
  assert.equal(w(belege('digistore24_webhook')[0], 'betrag'), 51, 'Erstattung ohne Aufschlag');
});

test('Kein Rückfall auf den Kundenpreis (kein amount_vendor): A4 (06.12.) bucht gar nicht, sondern legt eine Plattform-Meldung an (Digistore24, test/rep-a4-a6a.test.mjs)', async () => {
  zuruecksetzen(); cfg('19', 'ja');
  await sende(zahlung({ amount_vendor: undefined }));
  assert.equal(belege('digistore24_webhook').length, 0);
  assert.equal([...docs.keys()].filter((p) => p.startsWith(`users/${USER}/plattform_meldungen/`)).length, 1);
});

// Welle A (06.12.2026): CopeCart wie Digistore24 (A4): ohne transaction_earned_amount nie den Kundenpreis buchen, sondern eine Plattform-Meldung (anteil_fehlt, Einnahme bzw.
// Erstattung von Hand); kommt die Transaktion später mit Anteil, bucht der Worker nicht automatisch nach (S2: betrag_nachgeliefert). Mit Anteil unverändert.
test('CopeCart ohne transaction_earned_amount: kein Beleg mit dem Kundenpreis, sondern Meldung; mit Anteil unverändert; 0-€-Bestellung ohne Meldung; später mit Anteil: Meldung statt Buchung', async () => {
  zuruecksetzen();
  const SECRET = 'copecart_shared_secret_test';
  config('copecart', { webhook_secret: S(SECRET) }, '19');
  const sendeCope = (obj) => { const body = JSON.stringify(obj); return post('copecart', body, { 'Content-Type': 'application/json', 'X-Copecart-Signature': crypto.createHmac('sha256', SECRET).update(body).digest('base64') }); };
  const meld = () => [...docs.entries()].filter(([p]) => p.startsWith(`users/${USER}/plattform_meldungen/`)).map(([, f]) => f);
  const basis = { event_type: 'payment.made', order_id: 'o1', transaction_type: 'sale', transaction_amount: 119.0, transaction_date: '2026-09-22T20:40:07+02:00', payment_status: 'paid', product_name: 'Kurs', buyer_email: 'm@example.com' };
  const r = await sendeCope({ ...basis, transaction_id: 'a1' });
  assert.equal(r.status, 200);
  await sendeCope({ ...basis, transaction_id: 'a1' }); // Wiederholung: dieselbe Meldung
  await sendeCope({ ...basis, transaction_id: 'a2', transaction_earned_amount: 85.0 });
  await sendeCope({ ...basis, transaction_id: 'a3', transaction_amount: 0 }); // Gratisbestellung
  await sendeCope({ ...basis, event_type: 'payment.refunded', transaction_id: 'a4' });
  const liste = belege('copecart_webhook');
  assert.deepEqual(liste.map((b) => w(b, 'betrag')), [101.15], 'nur die Zahlung mit Anteil');
  assert.ok(!/nicht gesendet/.test(w(liste[0], 'buchungstext')));
  let m = meld();
  assert.deepEqual(m.map((f) => [w(f, 'art'), w(f, 'plattform'), w(f, 'ref'), w(f, 'richtung'), w(f, 'weg'), w(f, 'tag'), f.betrag_cent?.integerValue, w(f, 'status')]).sort(),
    [['anteil_fehlt', 'copecart', 'a1', 'einnahme', 'einnahme_von_hand', '2026-09-22', '11900', 'offen'], ['anteil_fehlt', 'copecart', 'a4', 'erstattung', 'erstattung_von_hand', '2026-09-22', '11900', 'offen']]);
  assert.ok(!JSON.stringify(m).includes('m@example.com'), 'keine Kundendaten');
  // später dieselbe Transaktion mit Anteil: kein Beleg, Meldung mit Betrag
  await sendeCope({ ...basis, transaction_id: 'a1', transaction_earned_amount: 85.0 });
  assert.equal(belege('copecart_webhook').length, 1);
  m = meld();
  assert.deepEqual(m.filter((f) => w(f, 'art') === 'betrag_nachgeliefert').map((f) => [w(f, 'ref'), f.betrag_cent?.integerValue]), [['a1', '10115']]);
  // App: Karte CopeCart zeigt die offenen Meldungen
  assert.equal((await settings({ action: 'get', plattform: 'copecart' })).body.meldungen.length, 2);
});

test('Einstellung: save speichert gutschriftMitUst, get liefert sie (Standard unbekannt), Satz ändern ohne Zugangsdaten und nur diese Einstellung ändern lässt den Empfangsnachweis stehen', async () => {
  zuruecksetzen(); cfg('19');
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.gutschriftMitUst, 'unbekannt');
  docs.get(`users/${USER}/webhook_secrets/digistore24`).letzter_empfang_art = S('buchung');
  let r = await settings({ action: 'save', plattform: 'digistore24', gutschriftMitUst: 'nein' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.gutschriftMitUst, 'nein');
  assert.equal(w(docs.get(`users/${USER}/webhook_secrets/digistore24`), 'gutschrift_mit_ust'), 'nein');
  assert.equal(w(docs.get(`users/${USER}/webhook_secrets/digistore24`), 'letzter_empfang_art'), 'buchung');
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.gutschriftMitUst, 'nein');
  r = await settings({ action: 'save', plattform: 'digistore24', passphrase: 'neue_passphrase_123', mwstSetting: '19', gutschriftMitUst: 'ja' });
  assert.equal(r.status, 200);
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.gutschriftMitUst, 'ja');
  r = await settings({ action: 'save', plattform: 'digistore24', gutschriftMitUst: 'vielleicht' });
  assert.equal(r.status, 400, 'ungültiger Wert ohne weitere Angaben');
  r = await settings({ action: 'save', plattform: 'digistore24', passphrase: 'neue_passphrase_123', mwstSetting: '19', gutschriftMitUst: 'vielleicht' });
  assert.equal((await settings({ action: 'get', plattform: 'digistore24' })).body.gutschriftMitUst, 'ja', 'ungültiger Wert ändert nichts');
  // nur eine andere Plattform kennt das Feld nicht
  assert.equal((await settings({ action: 'get', plattform: 'stripe' })).body.gutschriftMitUst, undefined);
});

test('U-N2: Kleinunternehmer bekommen bei unbekannt keinen "unbestätigt"-Hinweis (sie weisen keine USt aus)', async () => {
  zuruecksetzen(); cfg('keine');
  await sende(zahlung());
  const b = belege('digistore24_webhook')[0];
  assert.equal(w(b, 'betrag'), 51);
  assert.ok(!w(b, 'buchungstext').includes('unbestätigt'));
  zuruecksetzen(); cfg('19');
  await sende(zahlung());
  assert.ok(w(belege('digistore24_webhook')[0], 'buchungstext').includes('unbestätigt'), 'Regelbesteuerte weiter mit Hinweis');
});
