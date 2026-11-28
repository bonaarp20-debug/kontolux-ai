// Integrationen Stufe 2b-II, Korrektur nach Gegenlesung AT (Opus, 28.11.2026): AT-M1 (Durchsatz bei Kern-Modus an), AT-M2 (Rotation unter Last), AT-M3 (Shopify ohne Weg),
// AT-N1 bis N3 und AT-N5. Echter Kern, In-Memory-Firestore und KV aus integr-s1-helfer.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dekodiereFelder, kodiereFelder } from '../regel/firestore.js';
import { kursNachtragLauf, kursNachtragFuerKonto, KURSOFFEN_PRAEFIX, KLAERLISTE } from '../regel/kurs-nachtrag.js';
import { plattformCacheLeeren } from '../regel/plattform.js';
import { zuruecksetzen, config, post, S, shopifySigniert, docs, USER, featureSetzen, kvMap, env } from './integr-s1-helfer.mjs';

const SH = 'shopify_secret_test';
const setze = (pfad, obj) => docs.set(pfad, kodiereFelder(obj));
const lies = (pfad) => (docs.has(pfad) ? dekodiereFelder(docs.get(pfad)) : null);
const alleDok = (quelle) => [...docs.entries()].filter(([p, f]) => p.startsWith(`users/${USER}/dokumente/`) && (!quelle || f.quelle?.stringValue === quelle)).map(([p, f]) => ({ id: p.split('/').pop(), pfad: p, d: dekodiereFelder(f) }));
const PROFIL = { status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel' }], bestaetigt_am: '2026-01-01' };
const TABELLE = (monate = ['2026-09', '2026-10']) => ({
  jahr: 2026, lizenz: 'DL-DE-BY-2.0', quelle_text: 'x', ausgesetzt: ['RUB'],
  monate: Object.fromEntries(monate.map((m) => [m, { kurse: { USD: m === '2026-09' ? '1.1513' : '1.1202', PLN: '4.25' }, gz: null, datum_schreiben: null, url: 'u', version_param: '13', abruf: '2026-11-03T03:00:00.000Z', sha256: 'ab'.repeat(32) }])),
});
function bereit({ features = ['fremdwaehrung'], tabelle = TABELLE(), konto = null, freigabe = false } = {}) {
  zuruecksetzen();
  plattformCacheLeeren();
  delete env.SHOPIFY_FREMD_FREIGABE;
  if (freigabe) env.SHOPIFY_FREMD_FREIGABE = 'an';
  featureSetzen(features, 'an', 'an');
  setze(`users/${USER}/agb_zustimmung/z1`, { version: '2026-11-15-2' });
  setze(`users/${USER}/steuerprofil/aktuell`, PROFIL);
  if (tabelle) setze('config/ust_kurse_2026', tabelle);
  if (konto === 'shopify') config('shopify', { webhook_secret: S(SH) }, '19');
}
const deps = (extra = {}) => ({ token: 't', fetchFn: (...a) => globalThis.fetch(...a), kv: env.PROFIL_KV, heute: '2026-11-03', jetzt: '2026-11-03T03:00:00.000Z', skrLaden: async () => 'SKR03', sachkontoFuer: (k) => (k === 'Einnahmen 19%' ? '8400' : null), ...extra });
const fremdDok = (extra = {}, fremd = {}) => ({
  typ: 'rechnung_ausgehend', betrag: 59.5, betrag_netto: 50, mwst_satz: 'keine', ust_unklar: true, bezahlt: true, bezahlt_am: '2026-09-15', createdAt: '2026-09-15T10:00:00Z', quelle: 'stripe_webhook',
  name: 'Stripe: Kurs (USD)', absender: 'Stripe-Kunde', rechnungsnr: '',
  buchungstext: 'pi_1 · Fremdwährung: 59,50 USD, nicht in Euro umgerechnet, bitte prüfen. · Steuersatz offen: Betrag in Fremdwährung, Satz und Euro-Betrag folgen mit der Umrechnung (nicht im Beleg änderbar). · Einnahme in USD: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.',
  fremd: { version: 1, waehrung: 'USD', betrag_cent: 5950, art: 'brutto', satz_bp: 1900, kurs: null, kurs_quelle: 'bmf_monat', status: 'vorlaeufig_kurs_fehlt', ...fremd }, ...extra,
});
const kontoVorbereiten = () => {
  bereit({ features: ['fremdwaehrung'], tabelle: TABELLE(['2026-09', '2026-10']) });
  kvMap.set(`${KURSOFFEN_PRAEFIX}${USER}`, JSON.stringify({ seit: '2026-10-01T00:00:00Z', geprueft_monat: null }));
};
const id3 = (i) => String(i).padStart(3, '0');

// ── AT-M1: Durchsatz bei Kern-Modus an (schema_version 2) ──────────────────────────────────────────────────
test('AT-M1 Kern-Modus an (Belege mit schema_version 2): je Konto und Lauf kommen 50 Belege nach, nicht 5; die geschätzten Kosten des Schreibwegs v2 stehen im verbraucht und bleiben unter dem Kontobudget', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 200; i++) setze(`users/${USER}/dokumente/v${id3(i)}`, fremdDok({ bezahlt_am: '2026-10-05', schema_version: 2 }));
  let aufrufe = 0;
  const v2Neu = async () => { aufrufe += 1; return null; };
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps({ v2Neu }) });
  assert.equal(r.fehler, undefined);
  assert.equal(r.geschrieben, 50, `50 statt 5 Belege (${JSON.stringify(r)})`);
  assert.equal(aufrufe, 50, 'je Beleg ein neues steuer');
  assert.ok(r.verbraucht >= aufrufe * 3, `die Kosten der Schreibwege zählen mit (verbraucht ${r.verbraucht}, mindestens ${aufrufe * 3}): sonst wäre eine Kostenschätzung von 0 unbemerkt`);
  assert.ok(r.verbraucht <= 200, `unter dem Kontobudget (${r.verbraucht})`);
  assert.equal(alleDok().filter((x) => x.d.fremd?.status === 'endgueltig').length, 50);
});

test('AT-M1 knappes Kontobudget mit v2-Belegen: der Abbruch richtet sich nach den Kosten des Schreibwegs, nie über das Budget, und es wird trotzdem geschrieben', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 60; i++) setze(`users/${USER}/dokumente/w${id3(i)}`, fremdDok({ bezahlt_am: '2026-10-05', schema_version: 2 }));
  let aufrufe = 0;
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps({ budget: 45, v2Neu: async () => { aufrufe += 1; return null; } }) });
  assert.equal(r.fehler, undefined);
  assert.ok(r.geschrieben >= 5 && r.geschrieben < 50, `begrenzt durch das Budget (${r.geschrieben})`);
  assert.equal(aufrufe, r.geschrieben);
  assert.ok(r.verbraucht <= 45, `verbraucht ${r.verbraucht} über dem Budget 45`);
  assert.ok(r.verbraucht >= aufrufe * 3, 'Kosten des Schreibwegs gezählt');
});

// ── AT-M2: Rotation unter Last ──────────────────────────────────────────────────────────────────────────────
const kvMitKonten = (n) => { for (let i = 0; i < n; i++) kvMap.set(`${KURSOFFEN_PRAEFIX}u${String(i).padStart(4, '0')}abcdefgh`, JSON.stringify({ seit: 'x', geprueft_monat: null })); };
const tagText = (t) => new Date(Date.UTC(2026, 10, 1 + t)).toISOString().slice(0, 10);
async function dreheTage(n, tage, { schwer = 40, gesamtBudget = 500, kv = env.PROFIL_KV } = {}) {
  const gesehen = new Map(); // uid -> erster Tag
  let jeLauf = 0;
  for (let t = 0; t < tage; t++) {
    const r = await kursNachtragLauf(deps({ kv, heute: tagText(t), gesamtBudget, kontoFn: async ({ uid }) => { if (!gesehen.has(uid)) gesehen.set(uid, t); return { geschrieben: 0, klaerliste: 0, offen: 1, verbraucht: schwer }; } }));
    jeLauf = Math.max(jeLauf, r.konten);
    if (gesehen.size === n) return { gesehen, tage: t + 1, jeLauf };
  }
  return { gesehen, tage, jeLauf };
}

test('AT-M2 Rotation unter Last: bei 30 Tagen schwerer Konten kommen bei N = 60 alle Konten dran, bei N = 300 jedes höchstens einmal je Umlauf und alle in endlicher Zeit (nicht immer dieselben Plätze)', async () => {
  zuruecksetzen();
  kvMitKonten(60);
  const a = await dreheTage(60, 30);
  assert.equal(a.gesehen.size, 60, `N = 60: alle Konten innerhalb von 30 Tagen (${a.gesehen.size}, höchstens ${a.jeLauf} je Lauf)`);
  zuruecksetzen();
  kvMitKonten(300);
  const b = await dreheTage(300, 120);
  assert.equal(b.gesehen.size, 300, `N = 300: alle Konten (${b.gesehen.size} nach ${b.tage} Tagen)`);
  assert.ok(b.tage <= Math.ceil(300 / Math.max(1, b.jeLauf)) + 2, `Umlaufzeit ${b.tage} Tage bei ${b.jeLauf} Konten je Lauf`);
});

test('AT-M2 Rotation ohne KV-Fortschritt (put scheitert immer): ohne Last kommen weiter alle Konten innerhalb weniger Tage dran', async () => {
  zuruecksetzen();
  kvMitKonten(70);
  const kvKaputt = { ...env.PROFIL_KV, put: async () => { throw new Error('kv put'); }, delete: async () => { throw new Error('kv delete'); } };
  const r = await dreheTage(70, 4, { schwer: 5, kv: kvKaputt });
  assert.equal(r.gesehen.size, 70);
});

test('AT-M2 Konten mit aus (ohne AGB-Zustimmung, ohne Option) zählen mit ihrem echten Verbrauch, nicht mit 40: ein Lauf beginnt alle 30 Konten; ihr Merker wird nach 14 Tagen entfernt, der anderer Konten nicht', async () => {
  zuruecksetzen();
  kvMitKonten(30);
  const gearbeitet = `${KURSOFFEN_PRAEFIX}live0001abcdefgh`;
  kvMap.set(gearbeitet, JSON.stringify({ seit: 'x', geprueft_monat: null }));
  const r1 = await kursNachtragLauf(deps({ gesamtBudget: 500, kontoFn: async ({ uid }) => (uid.startsWith('live') ? { geschrieben: 0, klaerliste: 0, offen: 1, verbraucht: 5 } : { aus: true, grund: 'agb', geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, verbraucht: 2 }) }));
  assert.equal(r1.konten, 30, 'alle 30 Plätze des Fensters werden begonnen');
  assert.ok(r1.verbraucht <= 30 * 5, `echter Verbrauch gezählt (${r1.verbraucht})`);
  assert.ok([...kvMap.keys()].filter((k) => k.startsWith(KURSOFFEN_PRAEFIX)).length >= 30, 'nach einem Tag bleiben die Merker');
  // 15 Tage später: Konten mit aus seit mehr als 14 Tagen verlieren den Merker, das lebende Konto behält ihn
  for (let t = 1; t <= 16; t++) await kursNachtragLauf(deps({ heute: tagText(t), gesamtBudget: 500, kontoFn: async ({ uid }) => (uid.startsWith('live') ? { geschrieben: 0, klaerliste: 0, offen: 1, verbraucht: 5 } : { aus: true, grund: 'agb', geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, verbraucht: 2 }) }));
  const rest = [...kvMap.keys()].filter((k) => k.startsWith(KURSOFFEN_PRAEFIX));
  assert.deepEqual(rest, [gearbeitet], 'nur das Konto mit offener Arbeit bleibt vorgemerkt');
});

test('AT-M2 Notaus-Schutz: sind alle Konten eines Laufs aus (z. B. kern_max aus für alle), wird kein Merker entfernt, solange die Konten vorläufige Belege haben (AV-M1: Schutz je Konto über eine Abfrage statt über "alle aus")', async () => {
  zuruecksetzen();
  kvMitKonten(5);
  for (let i = 0; i < 5; i++) setze(`users/u${String(i).padStart(4, '0')}abcdefgh/dokumente/v001`, fremdDok({ bezahlt_am: '2026-10-05' }));
  for (let t = 0; t <= 20; t++) await kursNachtragLauf(deps({ heute: tagText(t), kontoFn: async () => ({ aus: true, geschrieben: 0, klaerliste: 0, offen: 0, warten: 0, verbraucht: 2 }) }));
  assert.equal([...kvMap.keys()].filter((k) => k.startsWith(KURSOFFEN_PRAEFIX)).length, 5);
});

test('AT-M2 Konto ohne Schalter (echte Funktion): meldet seinen echten Verbrauch (kleine Zahl), nicht 0 und nicht das Kontobudget', async () => {
  bereit({ features: [] });
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps() });
  assert.equal(r.aus, true);
  assert.ok(r.verbraucht >= 1 && r.verbraucht <= 5, `verbraucht ${r.verbraucht}`);
});

// ── AT-N1 bis N3: Arbeitsliste ────────────────────────────────────────────────────────────────────────────
const endDok = (extra = {}) => fremdDok({ bezahlt_am: '2026-10-05', ust_unklar: undefined, mwst_satz: '19', kategorie: 'Einnahmen 19%', ...extra }, { status: 'endgueltig', kurs: '1.1513', kurs_monat: '2026-09', kurs_bezug: 'ist', euro_cent: 5168 });
const marker = () => JSON.parse(kvMap.get(`${KURSOFFEN_PRAEFIX}${USER}`) || 'null');

test('AT-N1 Prüfung der endgültigen Belege: liest nicht nur die ersten 80, geht über mehrere Läufe mit eigenem Cursor durch; geprueft_monat wird erst gesetzt, wenn die Prüfung bis zum Ende lief', async () => {
  kontoVorbereiten();
  for (let i = 1; i <= 130; i++) setze(`users/${USER}/dokumente/e${id3(i)}`, endDok());
  let tag = 0;
  let vorher = null;
  for (; tag < 6; tag++) {
    await kursNachtragLauf(deps({ heute: `2026-11-0${3 + tag}`, jetzt: `2026-11-0${3 + tag}T03:00:00.000Z` }));
    const m = marker();
    if (!m) break;
    if (m.geprueft_monat === '2026-11') break;
    assert.notEqual(m.geprueft_monat, '2026-11', 'noch nicht fertig geprüft');
    vorher = m;
  }
  assert.ok(vorher && vorher.end_cursor, 'nach dem ersten Lauf steht ein Cursor der Endgültig-Prüfung im Merker (Prüfung nicht fertig, geprueft_monat nicht gesetzt)');
  const korrigiert = alleDok().filter((x) => x.d.fremd?.kurs_monat === '2026-10').length;
  assert.equal(korrigiert, 130, 'alle 130 endgültigen Belege auf den Kursmonat Oktober geprüft (nicht nur eine Stichprobe von 80)');
});

test('AT-N2 Klärliste wird nicht in jedem Lauf ganz gelesen: kein Auflisten der Sammlung, der Verbrauch an Unteranfragen hängt nicht von der Größe der Klärliste ab', async () => {
  const lauf = async (klaerZahl) => {
    kontoVorbereiten();
    for (let i = 1; i <= 5; i++) setze(`users/${USER}/dokumente/k${id3(i)}`, fremdDok({ bezahlt_am: '2026-10-05' }));
    for (let i = 1; i <= klaerZahl; i++) setze(`users/${USER}/klaerliste_kurs/x${id3(i)}`, { beleg_id: `x${id3(i)}`, perioden: ['ust-2026-08'], grund: 'zeitraum_festgeschrieben' });
    const urls = [];
    const r = await kursNachtragFuerKonto({ uid: USER, deps: deps({ fetchFn: (u, ...a) => { urls.push(String(u)); return globalThis.fetch(u, ...a); } }) });
    return { r, aufgelistet: urls.filter((u) => /klaerliste_kurs\?/.test(u)).length };
  };
  const klein = await lauf(2);
  const gross = await lauf(700);
  assert.equal(klein.r.geschrieben, 5);
  assert.equal(gross.r.geschrieben, 5);
  assert.equal(gross.aufgelistet, 0, 'die Klärliste wird nicht als Ganzes gelesen');
  assert.equal(gross.r.verbraucht, klein.r.verbraucht, `Verbrauch gleich (klein ${klein.r.verbraucht}, groß ${gross.r.verbraucht})`);
});

test('AT-N3 ein endgültiger Beleg, der über die Monatsprüfung neu geschrieben wird, verliert seinen Klärlisten-Eintrag; ein teilweise entsperrter Fall behält sein erkannt_am und wird nicht bei jedem Lauf neu eingetragen', async () => {
  kontoVorbereiten();
  setze(`users/${USER}/dokumente/e001`, endDok());
  setze(KLAERLISTE(USER, 'e001'), { beleg_id: 'e001', perioden: ['ust-2026-09'], grund: 'zeitraum_festgeschrieben', erkannt_am: '2026-10-01T03:00:00.000Z' });
  await kursNachtragFuerKonto({ uid: USER, deps: deps(), mitEndgueltig: true });
  assert.equal(lies(`users/${USER}/dokumente/e001`).fremd.kurs_monat, '2026-10');
  assert.equal(lies(KLAERLISTE(USER, 'e001')), null, 'Eintrag mit dem Beleg gelöscht');
  // teilweise entsperrt: Klärliste kennt ust und euer, nur ust ist noch festgeschrieben
  kontoVorbereiten();
  setze(`users/${USER}/festschreibung/ust-2026-Q3`, { status: 'festgeschrieben' });
  setze(`users/${USER}/dokumente/a001`, fremdDok({ bezahlt_am: '2026-09-15' }));
  setze(KLAERLISTE(USER, 'a001'), { beleg_id: 'a001', perioden: ['euer-2026-09', 'ust-2026-Q3'], grund: 'zeitraum_festgeschrieben', erkannt_am: '2026-10-01T03:00:00.000Z' });
  const r = await kursNachtragFuerKonto({ uid: USER, deps: deps() });
  const e = lies(KLAERLISTE(USER, 'a001'));
  assert.deepEqual(e.perioden, ['ust-2026-Q3'], 'Zeiträume aktualisiert');
  assert.equal(e.erkannt_am, '2026-10-01T03:00:00.000Z', 'erkannt_am bleibt der Tag der ersten Erkennung');
  assert.equal(r.klaerliste, 1);
  const r2 = await kursNachtragFuerKonto({ uid: USER, deps: deps({ jetzt: '2026-11-04T03:00:00.000Z' }) });
  assert.equal(r2.klaerliste, 0, 'unveränderter Eintrag wird nicht noch einmal geschrieben');
});
