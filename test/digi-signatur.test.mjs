// Digistore24-Signatur (Live-Fehler 05.12.): Testkauf mit "0"-Feldern wurde als signature_mismatch abgelehnt.
// Laut quelloffener Nachbildung des offiziellen Beispiels (GoSuccessHQ/digistore24-ipn, Signature.php) wird nur
// null/''/false übersprungen, "0" NICHT. Weitere zulässige Varianten: html_entity_decode der Werte, Keys in Großbuchstaben.
// Alle Varianten verlangen die Passphrase. Diagnose-Logzeile nur für Testkonten, ohne Werte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { zuruecksetzen, config, post, belege, S, env, USER } from './integr-s1-helfer.mjs';

const PASS = 'digistore_signatur_pass';
const kauf = { event: 'on_payment', api_mode: 'test', transaction_id: 'tds1', order_id: 'O9', transaction_date: '2026-12-05', product_name: 'Kurs &amp; Buch', email: 'k@example.com', transaction_amount: '97.00', amount_vendor: '51.00', currency: 'EUR', amount_affiliate: '0', pay_sequence_no: '0', vat_rate: '19' };
const start = (konten = USER) => { zuruecksetzen(); delete env.WEBHOOK_TESTMODUS; env.WEBHOOK_TESTKONTEN = konten; config('digistore24', { passphrase: S(PASS), gutschrift_mit_ust: S('ja') }, '19'); };
const dekod = (v) => v.replace(/&amp;/g, '&');
function signiere(f, { ueberspringe0 = false, html = false, gross = false, pass = PASS } = {}) {
  const keys = Object.keys(f).filter((k) => f[k] !== '' && !(ueberspringe0 && f[k] === '0'));
  keys.sort((a, b) => { const x = gross ? a.toUpperCase() : a, y = gross ? b.toUpperCase() : b; return x < y ? -1 : x > y ? 1 : 0; });
  const basis = keys.map((k) => `${gross ? k.toUpperCase() : k}=${html ? dekod(f[k]) : f[k]}${pass}`).join('');
  return crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
}
const sende = (f, opt) => post('digistore24', new URLSearchParams({ ...f, sha_sign: signiere(f, opt) }).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
async function mitLog(fn) {
  const zeilen = []; const alt = { log: console.log, warn: console.warn, info: console.info };
  console.log = console.warn = console.info = (...a) => zeilen.push(a.map(String).join(' '));
  try { await fn(); } finally { Object.assign(console, alt); }
  return zeilen.filter((z) => z.includes('Digistore24-Signaturdiagnose'));
}

test('"0"-Felder mitgerechnet (offizielle Regel): wird angenommen und gebucht', async () => {
  start();
  const r = await sende(kauf);
  assert.equal(r.status, 200);
  assert.equal(belege('digistore24_webhook').length, 1);
});

test('bisherige Variante ("0" übersprungen) bleibt gültig', async () => {
  start();
  await sende(kauf, { ueberspringe0: true });
  assert.equal(belege('digistore24_webhook').length, 1);
});

test('HTML-dekodierte Werte und Großbuchstaben-Keys werden angenommen', async () => {
  start();
  await sende(kauf, { html: true });
  start();
  await sende({ ...kauf, transaction_id: 'tds2' }, { gross: true });
  assert.equal(belege('digistore24_webhook').length, 1);
});

test('falsche Passphrase: in keiner Variante gültig', async () => {
  start();
  for (const opt of [{}, { ueberspringe0: true }, { html: true }, { gross: true }]) {
    const r = await sende(kauf, { ...opt, pass: 'falsch' });
    assert.equal(r.status, 400);
  }
  assert.equal(belege('digistore24_webhook').length, 0);
});

test('Diagnosezeile nur für Testkonten, ohne Werte und ohne Passphrase', async () => {
  start();
  let z = await mitLog(() => sende(kauf));
  assert.equal(z.length, 1);
  assert.match(z[0], /variante=offiziell/);
  assert.match(z[0], /felder=13/);
  assert.match(z[0], /null_felder=2/);
  assert.match(z[0], /sig_laenge_128=ja/);
  start();
  z = await mitLog(() => sende(kauf, { pass: 'falsch' }));
  assert.equal(z.length, 1);
  assert.match(z[0], /variante=keine/);
  for (const geheim of [PASS, 'falsch', 'tds1', 'k@example.com', '97.00', 'Kurs']) assert.ok(!z[0].includes(geheim), geheim);
  start('anderes_konto');
  z = await mitLog(() => sende({ ...kauf, api_mode: 'live' }));
  assert.equal(z.length, 0, 'kein Testkonto: keine Diagnose');
});

test('offizielle Regel mit Array-Feldern: Basis von Hand (Groß/klein sortiert, "0" zählt, Array-Elemente in Eingangsreihenfolge inkl. leerer)', async () => {
  start();
  const roh = [['event', 'on_payment'], ['api_mode', 'test'], ['transaction_id', 'tds3'], ['transaction_date', '2026-12-05'], ['transaction_amount', '97.00'], ['amount_vendor', '51.00'], ['currency', 'EUR'], ['Zeta', '0'], ['leer', ''], ['custom[b]', '2'], ['custom[a]', ''], ['custom[]', 'x']];
  const P = PASS;
  const basis = `Zeta=0${P}amount_vendor=51.00${P}api_mode=test${P}currency=EUR${P}custom[b]=2${P}custom[a]=${P}custom[0]=x${P}event=on_payment${P}transaction_amount=97.00${P}transaction_date=2026-12-05${P}transaction_id=tds3${P}`;
  const sig = crypto.createHash('sha512').update(basis).digest('hex').toUpperCase();
  const body = new URLSearchParams([...roh, ['sha_sign', sig]]).toString();
  const z = await mitLog(() => post('digistore24', body, { 'Content-Type': 'application/x-www-form-urlencoded' }));
  assert.match(z[0], /variante=offiziell/);
  assert.equal(belege('digistore24_webhook').length, 1);
});

test('Feldgrenze 1000 (wie PHP max_input_vars): mehr Felder werden vor jeder Rechnung abgelehnt, auch 50000 a[] schnell', async () => {
  start();
  const viele = Array.from({ length: 50000 }, (_, i) => ['a[]', String(i)]);
  const t0 = Date.now();
  const r = await post('digistore24', new URLSearchParams([...Object.entries(kauf), ...viele, ['sha_sign', 'A'.repeat(128)]]).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(r.status, 400);
  assert.ok(Date.now() - t0 < 3000, `zu langsam: ${Date.now() - t0} ms`);
  start();
  const genau = Array.from({ length: 1000 - Object.keys(kauf).length }, (_, i) => ['a[]', String(i)]);
  const roh = [...Object.entries(kauf), ...genau];
  const P = PASS;
  const aTeil = genau.map(([, v], i) => `a[${i}]=${v}${P}`).join('');
  const ks = [...Object.keys(kauf), 'a'].sort();
  const voll = ks.map((k) => (k === 'a' ? aTeil : `${k}=${kauf[k]}${P}`)).join('');
  const sig = crypto.createHash('sha512').update(voll).digest('hex').toUpperCase();
  const ok = await post('digistore24', new URLSearchParams([...roh, ['sha_sign', sig]]).toString(), { 'Content-Type': 'application/x-www-form-urlencoded' });
  assert.equal(ok.status, 200, 'genau 1000 Felder (ohne sha_sign) bleiben zulässig');
  assert.equal(belege('digistore24_webhook').length, 1);
});
