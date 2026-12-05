// Live-Befund 05.12.2026 (Phase-3-Test, Zweig dashboard-erstattung): SumUp-Rückerstattung aus der Zeit vor den Schaltern, Satz wegen der Warnung von Hand auf 19 % gesetzt
// (Bearbeiten-Dialog: mwst_satz '19', betrag_netto 20). Folge: kein Altfall (Kern-Textregel verlangt Satz 'keine'), „Erstattung zuordnen“ fehlt (Sackgasse); der Kern rechnet den
// Beleg als Ausgabe mit Vorsteuer (Dashboard Ausgaben 20, Einnahmen nicht gemindert, Voranmeldung Kz 81 zu hoch, Kz 66 statt Minderung).
// Neu (nur mit Schalter erstattung_altfaelle, Bestätigung je Beleg wie jeder Altfall): ein Altfall mit von Hand gesetztem Satz 19/7/0 wird wie mit Satz „keine“ erkannt; bei der
// Zuordnung setzt der Worker die Altfelder mwst_satz auf 'keine' und betrag_netto auf den Betrag zurück (wie der Webhook sie schreibt), damit Altpfad, DATEV und Kern nicht
// zusätzlich Vorsteuer ziehen (keine Doppelminderung). Liegt die bisherige Vorsteuer-Wirkung in einem festgeschriebenen Zeitraum: GESPERRT. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Steuerkern from '../steuerkern/index.js';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerHandsatz0000000001';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'monat', quelle: 'elster_bestaetigt' }] };
const VERKAUF = { typ: 'rechnung_ausgehend', betrag: 23.8, betrag_netto: 20, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-12-02', datum: '2026-12-02', quelle: 'sumup_webhook', absender: 'SumUp-Kunde', createdAt: '2026-12-02T09:00:00.000Z' };
const ERST = (x = {}) => ({ typ: 'rechnung_eingehend', betrag: 23.8, mwst_satz: '19', betrag_netto: 20, bezahlt: true, bezahlt_am: '2026-12-03', quelle: 'sumup_webhook', absender: 'SumUp-Kunde', rechnungsnr: 'TAAA7UTZ94B',
  name: 'SumUp-Rückerstattung Dezember 2026', buchungstext: 'SumUp-Rückerstattung TAAA7UTZ94B', createdAt: '2026-12-03T09:00:00.000Z', ...x });
const AN = { erstattung_korrektur: 'an', erstattung_altfall: 'an', erstattung_altfaelle: 'an', erstattung_anteilig: 'an' };
const OHNE_P2 = { erstattung_korrektur: 'an', erstattung_altfall: 'an' };
const P = (id) => `users/${UID}/dokumente/${id}`;
let n = 0;
async function rufe(features, erst, { fest = [], body = { altfall_bestaetigt: true } } = {}) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  fs.setze(P('v0'), VERKAUF); fs.setze(P('e0'), erst);
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-05T10:00:00.000Z' };
  const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `hs-${String(++n).padStart(6, '0')}`, erstattung_id: 'e0', ursprung_id: 'v0', ...body }, {}, {}, d);
  return { status: r.status, json: await r.json(), beleg: fs.lies(P('e0')), verkauf: fs.lies(P('v0')) };
}
const code = (r) => (r.json.fehler && r.json.fehler[0] && r.json.fehler[0].code) || r.json.code;
function kz(docs) {
  const belege = docs.map((x) => Steuerkern.belegFuerKern(x, PROFIL).beleg);
  const out = {};
  for (const w of Steuerkern.alleWirkungen(belege, PROFIL, { stichtag: '2026-12-05', regeln: { plattform_erstattung: true } })) {
    if (!w.kz) continue;
    const k = `${w.welt}:${w.kz}`;
    out[k] = (out[k] || 0) + (w.welt === 'ust' ? (w.ust_cent ?? 0) : w.betrag_cent);
  }
  return out;
}

test('Befund: heute (ohne Schalter erstattung_altfaelle) ist die Erstattung mit Satz 19 von Hand kein Altfall; der Kern rechnet Vorsteuer statt Minderung', async () => {
  const r = await rufe(OHNE_P2, ERST());
  assert.deepEqual([r.status, code(r)], [409, 'KEINE_ERSTATTUNG']);
  const k = kz([{ id: 'v0', ...VERKAUF }, { id: 'e0', ...ERST() }]);
  assert.equal(k['ust:66'], 380, 'Vorsteuer aus der Erstattung');
  assert.equal(k['euer:112'], 2000, 'Einnahme nicht gemindert');
});

test('Satz 19 von Hand, mit Schalter: zugeordnet, Altfelder zurück auf „keine“/Betrag, Kern: Minderung statt Vorsteuer, kein Drift', async () => {
  const r = await rufe(AN, ERST());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.code, 'zugeordnet');
  assert.equal(r.beleg.mwst_satz, 'keine');
  assert.equal(r.beleg.betrag_netto, 23.8);
  assert.equal(r.beleg.betrag, 23.8);
  assert.equal(r.beleg.erstattung, true);
  assert.equal(r.beleg.korrektur_art, 'erstattung');
  assert.equal(r.beleg.steuer.beleg_art, 'gutschrift_erteilt');
  assert.equal(r.beleg.steuer.bezug.korrigiert_beleg_id, 'v0');
  assert.notEqual(Steuerkern.driftStatus(r.beleg), 'veraltet');
  const k = kz([{ id: 'v0', ...r.verkauf }, { id: 'e0', ...r.beleg }]);
  assert.equal(k['ust:66'], undefined, 'keine Vorsteuer mehr');
  assert.equal((k['euer:112'] || 0), 0, 'Einnahme um das Netto gemindert');
  assert.equal(k['euer:183'], undefined, 'keine Betriebsausgabe');
  assert.equal(k['ust:81'], 0, 'Umsatzsteuer gemindert');
});

test('Satz 7 und 0 von Hand werden ebenso zugeordnet; „gemischt“ und Rückbuchungs-/Nicht-Erstattungstexte nicht', async () => {
  for (const s of ['7', '0', 19]) {
    const r = await rufe(AN, ERST({ mwst_satz: s, betrag_netto: 22.24 }));
    assert.equal(r.status, 200, `${s} ${JSON.stringify(r.json)}`);
    assert.deepEqual([r.beleg.mwst_satz, r.beleg.betrag_netto], ['keine', 23.8]);
  }
  assert.deepEqual([(await rufe(AN, ERST({ mwst_satz: 'gemischt' }))).status], [409]);
  const k = await rufe(AN, ERST({ name: 'SumUp-Kartenzahlung Dezember 2026', buchungstext: 'SumUp-Kartenzahlung TX1' }));
  assert.deepEqual([k.status, code(k)], [409, 'KEINE_ERSTATTUNG']);
  const fremd = await rufe(AN, ERST({ quelle: 'manuell' }));
  assert.equal(fremd.status, 409);
});

test('Ohne ausdrückliche Bestätigung je Beleg nichts (wie jeder Altfall)', async () => {
  const r = await rufe(AN, ERST(), { body: {} });
  assert.deepEqual([r.status, code(r)], [409, 'KEINE_ERSTATTUNG']);
  assert.equal(r.beleg.mwst_satz, '19', 'nichts geschrieben');
});

test('Bisherige Vorsteuer-Wirkung in festgeschriebenem Zeitraum (Rechnung und Leistung im November): GESPERRT, nichts geschrieben', async () => {
  const erst = ERST({ datum: '2026-11-28', leistungsdatum: '2026-11-28' });
  const r = await rufe(AN, erst, { fest: ['ust-2026-11'] });
  assert.deepEqual([r.status, code(r)], [409, 'GESPERRT']);
  assert.equal(r.beleg.mwst_satz, '19');
  const ok = await rufe(AN, erst);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});
