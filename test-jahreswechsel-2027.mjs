// Jahreswechsel 2026/2027 (11.12.2026): Prüft mit gestellter Uhr, was der Worker um Silvester/Neujahr rechnet. Cloudflare läuft in UTC,
// deshalb TZ=UTC wie im Worker; 31.12.2026 23:30 UTC ist in Berlin schon der 01.01.2027 00:30.
// Aufruf: node test-jahreswechsel-2027.mjs
process.env.TZ = 'UTC';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const W = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const quelleVon = (name) => { const m = W.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n}\\n`)); assert.ok(m, name + ' fehlt'); return m[0]; };
const BERLIN = `const BERLIN_DATUM_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
const BERLIN_MONAT_JAHR_FORMATTER = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', month: 'long', year: 'numeric' });`;
assert.ok(W.includes(BERLIN.split('\n')[0]) && W.includes(BERLIN.split('\n')[1]), 'Formatter in worker.js geändert');
const holen = (namen) => new Function(`${BERLIN}\n${namen.map(quelleVon).join('\n')}\nreturn { ${namen.join(', ')} };`)();

const SILVESTER_NACHT = new Date('2026-12-31T23:59:00Z'); // 01.01.2027 00:59 Berlin
const NEUJAHR_CRON = new Date('2027-01-01T08:00:00Z');    // Cron "0 8 1 * *"

// ── 1. Crons ─────────────────────────────────────────────────────────────────────────────────────────
test('1 Monatsmail am 01.01.2027 08:00 UTC (und schon 00:59 Berlin) nennt Dezember 2026, am 01.02.2027 Januar 2027', async () => {
  const { vormonatNameBerlin } = await import('./worker.js');
  assert.equal(vormonatNameBerlin(NEUJAHR_CRON), 'Dezember 2026');
  assert.equal(vormonatNameBerlin(SILVESTER_NACHT), 'Dezember 2026');
  assert.equal(vormonatNameBerlin(new Date('2027-02-01T08:00:00Z')), 'Januar 2027');
  assert.equal(vormonatNameBerlin(new Date('2026-12-31T22:59:00Z')), 'November 2026', '31.12. 23:59 Berlin: noch Dezember laufend');
  assert.match(W, /async function sendMonthlyReminders\(env\) \{\n  const monat = vormonatNameBerlin\(\);/);
  assert.match(W, /if \(event\.cron === SUMUP_SYNC_CRON\)[\s\S]{0,2500}await sendMonthlyReminders\(env\);\n  }\n};/, 'Monatsmail nur im übrigen Cron (0 8 1 * *)');
});

test('1 Fristen-Erinnerung: Berliner Tag und Tage bis zur Frist über den Jahreswechsel', () => {
  const { heuteBerlinIso, fristTageBis } = holen(['heuteBerlinIso', 'fristTageBis']);
  assert.equal(heuteBerlinIso(SILVESTER_NACHT), '2027-01-01');
  assert.equal(heuteBerlinIso(new Date('2026-12-31T22:59:00Z')), '2026-12-31');
  assert.equal(fristTageBis('2027-01-11', '2027-01-04'), 7, 'Voranmeldung Dez/Q4 2026 (11.01.2027): 7-Tage-Mail am 04.01.');
  assert.equal(fristTageBis('2027-01-11', '2026-12-31'), 11);
  assert.equal(fristTageBis('2027-02-10', '2027-02-03'), 7, 'Dauerfrist/Sondervorauszahlung 10.02.2027');
  assert.equal(fristTageBis('2027-08-02', '2027-08-01'), 1, 'Erklärungen 2026: 02.08.2027');
});

// § 108 Abs. 3 AO: Wochenende und bundeseinheitliche Feiertage verschieben auf den nächsten Werktag. Ostern 2027 = 28.03. (Gauß).
function ostersonntag(j) {
  const a = j % 19, b = Math.floor(j / 100), c = j % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monat = Math.floor((h + l - 7 * m + 114) / 31), tag = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(j, monat - 1, tag));
}
const iso = (d) => d.toISOString().slice(0, 10);
function feiertage(j) {
  const o = ostersonntag(j); const plus = (n) => { const d = new Date(o); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
  return new Set([`${j}-01-01`, plus(-2), plus(1), `${j}-05-01`, plus(39), plus(50), `${j}-10-03`, `${j}-12-25`, `${j}-12-26`]);
}
function fristTag(j, m, t) {
  const d = new Date(Date.UTC(j, m - 1, t));
  while ([0, 6].includes(d.getUTCDay()) || feiertage(d.getUTCFullYear()).has(iso(d))) d.setUTCDate(d.getUTCDate() + 1);
  return `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

test('1/4 steuerrecht_de.json: Fristen 2026 (fällig 2027) und 2027 stimmen mit § 108 Abs. 3 AO überein', () => {
  assert.equal(iso(ostersonntag(2027)), '2027-03-28');
  const t = JSON.parse(readFileSync(new URL('./steuerrecht_de.json', import.meta.url), 'utf8')).inhalt;
  const a26 = t.indexOf('### Fristen 2026'); const a27 = t.indexOf('### Fristen 2027'); const e27 = t.indexOf('###', a27 + 5);
  const f26 = t.slice(a26, a27); const f27 = t.slice(a27, e27);
  assert.ok(f26.includes(`Dez→${fristTag(2027, 1, 10)}.2027`) && f26.includes(`Q4→${fristTag(2027, 1, 10)}.2027`), 'Dez/Q4 2026 ohne Dauerfrist: 11.01.2027');
  assert.ok(f26.includes(`Dez→${fristTag(2027, 2, 10)}.2027`) && f26.includes(`Q4→${fristTag(2027, 2, 10)}.2027`), 'mit Dauerfrist: 10.02.2027');
  const monate = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov'];
  const ohne = f27.split('\n').find((z) => z.startsWith('Ohne Dauerfrist')); const mit = f27.split('\n').find((z) => z.startsWith('Mit Dauerfrist'));
  monate.forEach((n, i) => {
    assert.ok(ohne.includes(`${n}→${fristTag(2027, i + 2, 10)}`), `ohne Dauerfrist ${n} 2027`);
    if (i < 10) assert.ok(mit.includes(`${n}→${fristTag(2027, i + 3, 10)}`), `mit Dauerfrist ${n} 2027`);
  });
  assert.ok(ohne.includes(`Dez→${fristTag(2028, 1, 10)}.2028`) && mit.includes(`Nov→${fristTag(2028, 1, 10)}.2028`) && mit.includes(`Dez→${fristTag(2028, 2, 10)}.2028`));
  assert.ok(mit.includes(`Sondervorauszahlung→${fristTag(2027, 2, 10)}`));
  assert.ok(f27.includes(`Q1 ${fristTag(2027, 4, 10)}/${fristTag(2027, 5, 10)} | Q2 ${fristTag(2027, 7, 10)}/${fristTag(2027, 8, 10)} | Q3 ${fristTag(2027, 10, 10)}/${fristTag(2027, 11, 10)}`));
  assert.ok(f27.includes(`ESt-Vorauszahlungen 2027: ${[3, 6, 9, 12].map((m) => fristTag(2027, m, 10)).join(' | ')}`));
  assert.ok(f27.includes(`GewSt-Vorauszahlungen 2027: ${[2, 5, 8, 11].map((m) => fristTag(2027, m, 15)).join(' | ')}`), 'GewSt 15.05.2027 Sa, 17.05. Pfingstmontag -> 18.05.');
  assert.ok(t.includes(`VZ 2026: ${fristTag(2027, 7, 31)}.2027`), 'Erklärungen 2026: 31.07.2027 ist Samstag -> 02.08.2027');
});

test('1 Kurstabelle: fünfter Werktag im Januar ohne Neujahr (Alarm für Dezember 2026 nicht vor dem 08.01.2027)', async () => {
  const { fuenfterWerktag } = await import('./regel/ust-kurse.js');
  assert.equal(fuenfterWerktag(2027, 1), '2027-01-08'); // Fr 1 Neujahr, Mo 4, Di 5, Mi 6, Do 7, Fr 8 (vorher 07.01.)
  assert.equal(fuenfterWerktag(2026, 11), '2026-11-06');
  assert.equal(fuenfterWerktag(2026, 10), '2026-10-07');
});

// ── 2. Löschläufe und Aufbewahrung ───────────────────────────────────────────────────────────────────
test('2 Löschgrenzen hängen am Alter bzw. an Jahr minus 3, nicht am laufenden Jahr; Aufbewahrung nach Berliner Jahr', async () => {
  const { dreiJahreGrenze, feedbackGrenze } = await import('./regel/loeschlaeufe-fristen.js');
  assert.equal(dreiJahreGrenze(SILVESTER_NACHT), '2024-01-01', 'Anfragen/Protokoll: nur vor 2024, nichts aus 2026');
  assert.equal(feedbackGrenze(SILVESTER_NACHT), '2024-12-31T23:59:00.000Z', 'Feedback: 24 Monate');
  const { archivAufbewahrungBis } = await import('./worker.js');
  assert.equal(archivAufbewahrungBis(SILVESTER_NACHT), '2037-12-31');
  assert.equal(archivAufbewahrungBis(new Date('2026-12-31T22:59:00Z')), '2036-12-31');
  const { fruehesteFrist } = await import('./regel/loeschlaeufe-plan.js');
  assert.equal(fruehesteFrist('2026-06-01T10:00:00Z'), '2036-12-31');
});

test('2 ELSTER-Dateiprotokoll: Datei vom 01.01.2027 00:30 Berlin wird bis Ende 2037 aufbewahrt (vorher 2036)', async () => {
  const { aufbewahrungBis } = await import('./regel/elster-dateien.js');
  assert.equal(aufbewahrungBis('2026-12-31T23:30:00.000Z'), '2037-12-31');
  assert.equal(aufbewahrungBis('2026-12-31T22:30:00.000Z'), '2036-12-31');
  assert.equal(aufbewahrungBis('2027-06-15T10:00:00.000Z'), '2037-12-31');
  assert.equal(aufbewahrungBis('2026-12-31'), '2036-12-31');
});

// ── 3. Buchungstexte, Rechnungsnummern, Jahreszahlen ─────────────────────────────────────────────────
test('3 Plattform-Belege: Monat/Jahr und Zahlungstag nach Berliner Zeit (22:30 UTC = 2026, 23:30 UTC = 2027)', () => {
  const f = holen(['berlinDatumAlsString', 'unixToMonatJahr', 'isoToMonatJahr', 'sumupTransaktionZuBeleg']);
  const vor = Date.parse('2026-12-31T22:30:00Z') / 1000; const nach = Date.parse('2026-12-31T23:30:00Z') / 1000;
  assert.equal(f.unixToMonatJahr(vor), 'Dezember 2026');
  assert.equal(f.unixToMonatJahr(nach), 'Januar 2027');
  assert.equal(f.isoToMonatJahr('2026-12-31T23:30:00Z'), 'Januar 2027');
  const s1 = f.sumupTransaktionZuBeleg({ type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10, timestamp: '2026-12-31T22:30:00Z', payment_type: 'POS' });
  const s2 = f.sumupTransaktionZuBeleg({ type: 'PAYMENT', status: 'SUCCESSFUL', amount: 10, timestamp: '2026-12-31T23:30:00Z', payment_type: 'POS' });
  assert.equal(s1.bezahlt_am, '2026-12-31'); assert.equal(s1.name, 'SumUp-Kartenzahlung Dezember 2026');
  assert.equal(s2.bezahlt_am, '2027-01-01'); assert.equal(s2.name, 'SumUp-Kartenzahlung Januar 2027');
});

test('3 Rechnungsnummer: Jahr nach Berliner Datum, Zähler läuft jahresübergreifend weiter (vorgesehen), keine Doppelvergabe', async () => {
  const { regelZaehler } = await import('./regel/zaehler.js');
  const { fakeFirestore } = await import('./test/regel-fake-firestore.mjs');
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features: { rechnung: 'an' } });
  const UID = 'nutzerJW00000000000000000001';
  const rufe = async (id, jetzt, heute) => {
    const r = await regelZaehler('/zaehler/reservieren', { userId: UID, anfrage_id: id, zaehler: 'RE', zweck: 'rechnung' }, {}, {}, { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => jetzt, heute: () => heute, warte: async () => {} });
    return r.json();
  };
  assert.equal((await rufe('jw-00000001', '2026-12-31T22:30:00.000Z', '2026-12-31')).nummer, 'RE-2026-001');
  assert.equal((await rufe('jw-00000002', '2026-12-31T23:30:00.000Z', '2027-01-01')).nummer, 'RE-2027-002');
  assert.equal((await rufe('jw-00000001', '2027-01-02T09:00:00.000Z', '2027-01-02')).nummer, 'RE-2026-001', 'gleicher Schlüssel: gleiche Nummer');
  assert.match(W, /heute: \(\) => berlinDatumAlsString\(\),/, 'Worker gibt den Berliner Tag an regel/ weiter');
});

test('3 Kern-Tabellen 2027 vorhanden (USt 1 A 2027 seit Kern -36 bestätigt, Anlage EÜR 2027 vorläufig), der KI-Text aus den Tabellen 2026 gilt damit auch für 2027', async () => {
  const S = await import('./steuerkern/index.js');
  assert.equal(S.USTVA_ZEILEN['2027'].vorlaeufig, undefined);
  assert.equal(S.EUER_ZEILEN['2027'].vorlaeufig, true);
  assert.deepEqual(S.USTVA_ZEILEN['2027'].zeilen.map((z) => [z.z, z.kz_basis, z.kz_steuer]), S.USTVA_ZEILEN['2026'].zeilen.map((z) => [z.z, z.kz_basis, z.kz_steuer]));
});

// ── 4. KI-Chat ───────────────────────────────────────────────────────────────────────────────────────
test('4 KI-Kontext im Januar 2027: Datum ist Anker, das Vorjahr bleibt erlaubt (vorher „Niemals ein anderes Jahr verwenden“)', () => {
  const buildDynamicContext = new Function(`${quelleVon('buildDynamicContext')}\nreturn buildDynamicContext;`)();
  const t = buildDynamicContext('Profil: Test', '02.01.2027', null, false, null, '');
  assert.ok(t.includes('Das heutige Datum ist 02.01.2027.'));
  assert.ok(!/Niemals ein anderes Jahr|ausschließlich dieses Jahr/.test(t), 'Verbot anderer Jahre würde Belege und EÜR 2026 auf 2027 umschreiben');
  assert.ok(t.includes('auch das Vorjahr') && t.includes('Dezember des Vorjahres') && t.includes('PROFIL_UPDATE'));
  assert.ok(t.includes('Nimm ein Jahr nie aus deinem eigenen Wissen'));
});

// ── 5. DATEV ─────────────────────────────────────────────────────────────────────────────────────────
test('5 DATEV: Kopf mit WJ-Beginn und Zeitraum des gewählten Jahres, TTMM und Jahr aus demselben Belegdatum', async () => {
  assert.match(W, /const wjBeginnDate = `\$\{jahrNum\}0101`;[\s\S]{0,120}const vonDatum = `\$\{jahrNum\}0101`;\n    const bisDatum = `\$\{jahrNum\}1231`;/);
  const { datevBelegDatum, datevJahrNamen } = await import('./regel/datev-lesen.js');
  const { datevTTMM } = holen(['datevTTMM']);
  const fv = (x) => (x === undefined ? undefined : x);
  const d = datevBelegDatum({ bezahlt_am: '2026-12-31' }, fv);
  assert.equal(d.getFullYear(), 2026); assert.equal(datevTTMM(d), '3112');
  const n = datevBelegDatum({ bezahlt_am: '2027-01-01' }, fv);
  assert.equal(n.getFullYear(), 2027); assert.equal(datevTTMM(n), '0101');
  const docs = [{ name: 'a', fields: { bezahlt_am: '2026-12-31' } }, { name: 'b', fields: { bezahlt_am: '2027-01-01' } }];
  assert.deepEqual([...datevJahrNamen(docs, '2026', fv)], ['a'], 'Export 2026 im Jahr 2027: nur Belege 2026');
  assert.deepEqual([...datevJahrNamen(docs, 2027, fv)], ['b']);
});

// ── 6. Laufendes Jahr per UTC ────────────────────────────────────────────────────────────────────────
test('6 Keine Jahres-/Tagesbestimmung aus der UTC-Uhr in den Pfaden mit Wirkung (nur die genannten Ausnahmen)', () => {
  const ohneKommentar = W.split('\n').map((z, i) => [i + 1, z.replace(/\/\/.*$/, '')]);
  const treffer = ohneKommentar.filter(([, z]) => /new Date\(\)\.getFullYear\(\)|new Date\(\)\.toISOString\(\)\.(slice|substring)\(0, ?(4|7|10)\)|new Date\(\)\.toISOString\(\)\.split\('T'\)/.test(z)).map(([n]) => n);
  assert.deepEqual(treffer, [], 'UTC-Jahr/Tag aus new Date() in worker.js');
  // uploadLimitKey (getFullYear/getMonth in UTC) dient nur noch dem Löschen alter Schlüssel beim Entfernen eines Kontos
  assert.match(W, /function uploadLimitKey\(userId, jetzt\) \{ \/\/ nur noch für die Altlast-Löschung/);
});
