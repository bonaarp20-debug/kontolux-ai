// Eingabemaske Wertabgabe (Zweig wertabgabe-maske, 08.12.2026, App regel/wertabgabe-maske.js, docs/roadmap-endspurt/19-kern-f2-rechtsfragen.md W1 bis W6):
// Das Beleg-Formular schickt bei der Steuerwahl „Unentgeltliche Wertabgabe“ (Kern-Steuerwahl wertabgabe, Steuerfall A_WERTABGABE) das Dokumentfeld
// wertabgabe { art, vorsteuerabzug, euer_wert_cent } mit (BELEG_MANUELL, im Datei-Zustand BELEG_SPEICHERN). Der Worker speichert es nur zum gespeicherten
// Steuerfall A_WERTABGABE, im selben PATCH, und bestätigt mit wertabgabe_gespeichert; BELEG_MANUELL lehnt ohne gültige Angaben ab (400 PF_WERTABGABE, nichts
// geschrieben), BELEG_SPEICHERN nie (D7). Echter Endpunkt (/document) mit Fake-Firestore; der gespeicherte Beleg wird mit dem Kern nachgerechnet. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { wertabgabeFeld } from '../regel/schreibweg-v2.js';
import { kodiereFelder, dekodiereFelder } from '../regel/firestore.js';
import { erzeugeTestEnv, mockExterneDienste, anfrage } from './harness.mjs';

const UID = 'uidtestwa123456';
const users = { 'tok-a': { uid: UID, email: 'a@example.invalid', emailVerified: true } };
const PROFIL = {
  version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'ist' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }],
};
const AN = { kern_max: 'schatten', features: { beleg_formular: 'an', wertabgabe: 'an' } };
// Steuerteil wie aus dem Formular (App beleg-formular-v2-logik.js baueEingabe bei der Wahl Wertabgabe): Tag der Entnahme = Rechnungs- und Leistungsdatum,
// eine Position netto mit Satz, Gegenpartei = Beschreibung, keine Kategorie, keine Zahlung
const waSteuer = ({ netto = 10000, satz = 1900 } = {}) => {
  const r = K.normalisiereEingabe({ weg: 'manuell', richtung: 'ausgang', beleg_art: 'rechnung', herkunft: 'nutzer', erfasst_am: '2026-11-14', rechnungsdatum: '2026-10-20', leistungsdatum: '2026-10-20', steuerwahl: 'wertabgabe',
    gegenpartei: { name: 'Kaffeemaschine aus dem Lager', ust_id_status: 'nicht_geprueft', land: 'DE' }, positionen: [{ bez: 'Kaffeemaschine aus dem Lager', netto_cent: netto, satz_bp: satz }] }, { profil: PROFIL, stichtag: '2026-11-14' });
  assert.equal(r.beleg.steuer.steuerfall, 'A_WERTABGABE');
  return r.beleg.steuer;
};
const WA = { art: 'sache', vorsteuerabzug: true, euer_wert_cent: 9000 };

function mock({ config = AN, fassungen = ['2026-11-15-2'] } = {}) {
  const patches = [];
  const dienste = mockExterneDienste({ users });
  const basis = globalThis.fetch;
  const doc = (pfad, daten) => ({ name: `projects/kontolux-ai/databases/(default)/documents/${pfad}`, fields: kodiereFelder(daten), updateTime: '2026-11-14T00:00:00Z' });
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith(':batchGet')) {
      const namen = JSON.parse(init.body).documents;
      return new Response(JSON.stringify(namen.map((n) => {
        if (n.endsWith('/config/features') && config) return { found: doc('config/features', config) };
        if (n.endsWith('/steuerprofil/aktuell')) return { found: doc(`users/${UID}/steuerprofil/aktuell`, PROFIL) };
        return { missing: n };
      })), { status: 200 });
    }
    if (/\/festschreibung\?pageSize=/.test(url)) return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    if (/\/agb_zustimmung\?pageSize=/.test(url)) return new Response(JSON.stringify({ documents: fassungen.map((v, i) => doc(`users/${UID}/agb_zustimmung/z${i}`, { version: v })) }), { status: 200 });
    if (url.startsWith('https://firestore.googleapis.com/') && init.method === 'PATCH' && /\/dokumente\//.test(url)) patches.push({ url, body: JSON.parse(init.body) });
    return basis(input, init);
  };
  return { patches, restore: () => { globalThis.fetch = basis; dienste.restore(); } };
}
let ip = 60;
async function senden(m, body) {
  try {
    const env = await erzeugeTestEnv({ STEUERKERN_MODUS: 'aus' });
    const r = await anfrage(env, { path: '/document', headers: { Authorization: 'Bearer tok-a' }, ip: `198.51.100.${ip++}`, body });
    return { status: r.status, json: await r.json().catch(() => ({})), patches: m.patches };
  } finally { m.restore(); }
}
// Body wie App baueWorkerBody (legacy aus kern.legacyFelder): typ rechnung_ausgehend, brutto 119,00, Satz 'keine', unbezahlt, ohne Kategorie
const MANUELL = (extra = {}) => ({ Nachricht: 'BELEG_MANUELL', typ: 'rechnung_ausgehend', betrag: '119', betrag_netto: 119, absender: 'Kaffeemaschine aus dem Lager', mwst_satz: 'keine', datum: '2026-10-20', bezahlt: false, bezahlt_am: null, rechnungsnr: null, duplikatBestaetigt: false, kategorie: null, sachkonto: null, buchungstext: 'Kaffeemaschine aus dem Lager', schema_version: 2, steuer: waSteuer(), wertabgabe: WA, ...extra });
const DATEI = (extra = {}) => ({ ...MANUELL(), Nachricht: 'BELEG_SPEICHERN', storageUrl: `https://firebasestorage.googleapis.com/v0/b/kontolux-ai.firebasestorage.app/o/users%2F${UID}%2Fbelege%2Fx.pdf?alt=media&token=t`, name: 'w.pdf', type: 'application/pdf', size: 2048, ...extra });
// gespeichertes Dokument wie der Kern es liest (Firestore-Felder dekodiert) und nachgerechnet mit der Kern-Option wertabgabe
const nachrechnen = (felder) => {
  const d = dekodiereFelder(felder);
  return { d, w: K.belegWirkungen({ schema_version: 2, id: 'x', ...d }, PROFIL, { stichtag: '2026-12-31', regeln: { wertabgabe: true } }).filter((x) => x.status === 'berechnet').map((x) => [x.welt, x.kz, x.netto_cent, x.ust_cent, x.periode]) };
};

test('wertabgabeFeld: nur die drei gerechneten Arten, Vorsteuerabzug als Wahrheitswert (bei leistung ohne), EÜR-Wert ganze Cent > 0; sonst null', () => {
  assert.deepEqual(wertabgabeFeld(WA), WA);
  assert.deepEqual(wertabgabeFeld({ art: 'nutzung', vorsteuerabzug: false, euer_wert_cent: 1 }), { art: 'nutzung', vorsteuerabzug: false, euer_wert_cent: 1 });
  assert.deepEqual(wertabgabeFeld({ art: 'leistung', euer_wert_cent: 5000 }), { art: 'leistung', euer_wert_cent: 5000 });
  assert.deepEqual(wertabgabeFeld({ art: 'leistung', vorsteuerabzug: true, euer_wert_cent: 5000 }), { art: 'leistung', euer_wert_cent: 5000 }, 'bei leistung ohne Bedeutung, nicht gespeichert');
  for (const x of [null, 'x', [], {}, { ...WA, art: 'pkw' }, { ...WA, art: 'geschenk' }, { ...WA, art: 'anlagegut' }, { ...WA, vorsteuerabzug: 'ja' }, { art: 'sache', euer_wert_cent: 9000 },
    { ...WA, euer_wert_cent: 0 }, { ...WA, euer_wert_cent: -5 }, { ...WA, euer_wert_cent: 90.5 }, { ...WA, euer_wert_cent: '9000' }, { ...WA, euer_wert_cent: 1000000001 }, { ...WA, extra: 1 }]) {
    assert.equal(wertabgabeFeld(x), null, JSON.stringify(x));
  }
});

test('BELEG_MANUELL: Wertabgabe mit Feature angenommen, steuer und wertabgabe im selben PATCH, Antwort bestätigt; Kern rechnet den gespeicherten Beleg (Kz 81, 108, 140)', async () => {
  const r = await senden(mock(), MANUELL());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.steuer_gespeichert, true);
  assert.equal(r.json.wertabgabe_gespeichert, true);
  assert.equal(r.patches.length, 1);
  const f = r.patches[0].body.fields;
  assert.deepEqual(f.wertabgabe, { mapValue: { fields: { art: { stringValue: 'sache' }, vorsteuerabzug: { booleanValue: true }, euer_wert_cent: { integerValue: '9000' } } } });
  const { d, w } = nachrechnen(f);
  assert.equal(d.steuer.steuerfall, 'A_WERTABGABE');
  assert.equal(d.typ, 'rechnung_ausgehend');
  assert.equal(d.bezahlt, false);
  assert.equal(d.kategorie, undefined);
  assert.deepEqual(d.wertabgabe, WA);
  assert.deepEqual(w, [['ust', 81, 10000, 1900, '2026-Q4'], ['euer', 108, 9000, 0, '2026'], ['euer', 140, 1900, 0, '2026']]);
  // ohne Vorsteuerabzug: nur EÜR
  const n = await senden(mock(), MANUELL({ wertabgabe: { ...WA, vorsteuerabzug: false } }));
  assert.equal(n.status, 200);
  assert.deepEqual(nachrechnen(n.patches[0].body.fields).w, [['euer', 108, 9000, 0, '2026']]);
  // andere Leistung, 7 %
  const l = await senden(mock(), MANUELL({ steuer: waSteuer({ netto: 5000, satz: 700 }), betrag: '53.5', betrag_netto: 53.5, wertabgabe: { art: 'leistung', euer_wert_cent: 5000 } }));
  assert.equal(l.status, 200, JSON.stringify(l.json));
  assert.deepEqual(nachrechnen(l.patches[0].body.fields).w, [['ust', 86, 5000, 350, '2026-Q4'], ['euer', 108, 5000, 0, '2026'], ['euer', 140, 350, 0, '2026']]);
});

test('BELEG_MANUELL: Steuerfall A_WERTABGABE ohne gültige Angaben -> 400 PF_WERTABGABE, nichts geschrieben; Feld bei anderem Steuerfall nicht gespeichert', async () => {
  for (const wa of [undefined, null, { ...WA, art: 'pkw' }, { art: 'sache', euer_wert_cent: 9000 }, { ...WA, euer_wert_cent: 0 }]) {
    const r = await senden(mock(), MANUELL({ wertabgabe: wa }));
    assert.equal(r.status, 400, JSON.stringify(wa));
    assert.deepEqual(r.json.codes, ['PF_WERTABGABE']);
    assert.match(r.json.error, /nicht gespeichert/);
    assert.equal(r.patches.length, 0);
  }
  const inland = K.normalisiereEingabe({ weg: 'manuell', richtung: 'ausgang', beleg_art: 'rechnung', herkunft: 'nutzer', erfasst_am: '2026-11-14', rechnungsdatum: '2026-10-20', leistungsdatum: '2026-10-20', steuerwahl: 'inland_19', gegenpartei: { name: 'Kunde', land: 'DE' }, positionen: [{ bez: 'x', netto_cent: 10000, satz_bp: 1900 }] }, { profil: PROFIL, stichtag: '2026-11-14' }).beleg.steuer;
  const r = await senden(mock(), MANUELL({ steuer: inland, mwst_satz: '19', betrag_netto: 100 }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.wertabgabe_gespeichert, undefined);
  assert.equal(r.patches[0].body.fields.wertabgabe, undefined);
});

// Gegenlesung 08.12.: ohne übernommenes Steuerteil wäre die Wertabgabe eine unbezahlte Ausgangsrechnung (offene Forderung, Mahnung, Kunde „Kaffeemaschine“)
test('BELEG_MANUELL ohne Freigabe des Formulars (kern_max aus) oder ohne Steuerteil des Servers: Wertabgabe abgelehnt (400 PF_WERTABGABE), nichts geschrieben', async () => {
  for (const config of [{ ...AN, kern_max: 'aus' }, { ...AN, features: { wertabgabe: 'an' } }]) {
    const r = await senden(mock({ config }), MANUELL());
    assert.equal(r.status, 400, JSON.stringify(r.json));
    assert.deepEqual(r.json.codes, ['PF_WERTABGABE']);
    assert.equal(r.patches.length, 0);
  }
  // nur das Steuerteil sagt Wertabgabe (ohne Feld): ebenso
  const s = await senden(mock({ config: { ...AN, kern_max: 'aus' } }), MANUELL({ wertabgabe: undefined }));
  assert.equal(s.status, 400);
  assert.equal(s.patches.length, 0);
});

test('BELEG_SPEICHERN ohne übernommenes Steuerteil: nie abgelehnt (D7), aber als gelöscht gespeichert (keine offene Forderung), Antwort sagt es', async () => {
  const r = await senden(mock({ config: { ...AN, kern_max: 'aus' } }), DATEI());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.wertabgabe_gespeichert, undefined);
  assert.equal(r.json.wertabgabe_geloescht, true);
  const d = dekodiereFelder(r.patches[0].body.fields);
  assert.equal(d.deleted, true);
  assert.equal(d.deleted_by, 'wertabgabe_ohne_steuer');
  assert.equal(d.wertabgabe, undefined);
  // normaler Beleg ohne Wertabgabe: unverändert
  const n = await senden(mock({ config: { ...AN, kern_max: 'aus' } }), DATEI({ steuer: undefined, wertabgabe: undefined, mwst_satz: '19' }));
  assert.equal(n.status, 200);
  assert.equal(n.json.wertabgabe_geloescht, undefined);
  assert.equal(dekodiereFelder(n.patches[0].body.fields).deleted, undefined);
});

test('BELEG_SPEICHERN (Datei-Zustand): gültig gespeichert und bestätigt; ungültig nie abgelehnt (D7), Feld nicht gespeichert', async () => {
  const ok = await senden(mock(), DATEI());
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.steuer_gespeichert, true);
  assert.equal(ok.json.wertabgabe_gespeichert, true);
  assert.deepEqual(nachrechnen(ok.patches[0].body.fields).d.wertabgabe, WA);
  const schlecht = await senden(mock(), DATEI({ wertabgabe: { ...WA, art: 'anlagegut' } }));
  assert.equal(schlecht.status, 200);
  assert.equal(schlecht.json.wertabgabe_gespeichert, undefined);
  assert.equal(schlecht.patches[0].body.fields.wertabgabe, undefined);
});
