// Phase 2, Paket W6 (K3-W), Teile ohne Kern -30 (BP-k3-null-prozent-konzept.md 3.6, 3.9, 4.4 Nr. 1 und 2):
// (1) Erstattungssperre: korrekturBauen lehnt jedes Original mit klaerung_gruppe ab (original_satz_unklar), bis P4 die Zuordnung je Teil kann. Sonst würde eine Teilerstattung des
//     Gutschein-Teils als 19-%-Minderung gebucht (zu niedrige Umsatzsteuer). Fail-closed: jeder Wert von klaerung_gruppe sperrt.
// (2) Bericht-Deckung: das gekürzte Original (rolle 'rest') deckt die Verkaufszeile mit gesamt_cent; ein Geschwister (rolle 'null', ohne plattform_ref) ist kein Altbestands-Kandidat.
// Ohne klaerung_gruppe (heute nie gesetzt) ändert sich nichts. Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regelErstattungZuordnen } from '../regel/erstattung-zuordnen.js';
import { regelPlattformbericht } from '../regel/plattformbericht.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { zeile, anfrage, welt, deps, ENV, UID as UID_B, TAG, P as PB } from './integr-s3-b9-helfer.mjs';

const UID = 'nutzerZuordnen0000000010';
const PROFIL = { version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-01-01T08:00:00.000Z', status_verlauf: [{ gueltig_ab: '2020-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2020-01-01', art: 'ist' }], voranmeldung_verlauf: [{ gueltig_ab: '2020-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }] };
const ORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: '2026-03-10', quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: '2026-03-10T09:00:00.000Z', plattform_ref: 'stripe:pi_1', ...extra });
const ERST = { typ: 'rechnung_eingehend', betrag: 59.5, mwst_satz: 'keine', bezahlt: true, bezahlt_am: '2026-05-12', datum: '2026-05-12', quelle: 'stripe_webhook', absender: 'Stripe-Kunde', createdAt: '2026-05-12T09:00:00.000Z',
  erstattung: true, korrektur_art: 'erstattung', plattform_ref: 'stripe:re_1', erstattung_status: 'ohne_bezug', erstattung_grund: 'nicht_gefunden', buchungstext: 're_1 / pi_1', name: 'Stripe-Rückerstattung' };
const GRUPPE_REST = { id: 'o1', rolle: 'rest', gesamt_cent: 16900, teile: ['o1', 'o1_n0'] };
let n = 0;
async function zuordnen(orig) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'an', features: { erstattung_korrektur: 'an' } });
  fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: '2026-11-15-1' });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(`users/${UID}/dokumente/o1`, orig); fs.setze(`users/${UID}/dokumente/e1`, ERST);
  const d = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-12-04T10:00:00.000Z' };
  const r = await regelErstattungZuordnen({ userId: UID, aktion: 'erstattung_zuordnen', anfrage_id: `w6-${String(++n).padStart(6, '0')}`, erstattung_id: 'e1', ursprung_id: 'o1' }, {}, {}, d);
  return { status: r.status, json: await r.json() };
}

test('W6 (1) Erstattungssperre: Original mit klaerung_gruppe (Rest, Geschwister, kaputte Form) wird nicht gemindert (original_satz_unklar); ohne Gruppe wie bisher zugeordnet', async () => {
  assert.equal((await zuordnen(ORIG())).status, 200, 'Rückfall: ohne Gruppe unverändert');
  for (const g of [GRUPPE_REST, { id: 'o1', rolle: 'null', art: 'gutschein_mehrzweck', gesamt_cent: 16900 }, 'kaputt', {}, null]) {
    const r = await zuordnen(ORIG({ klaerung_gruppe: g }));
    assert.deepEqual([r.status, r.json.fehler && r.json.fehler[0].code, r.json.grund || (r.json.fehler && r.json.fehler[0].grund)], [409, 'ZUORDNUNG_ABGELEHNT', 'original_satz_unklar'], JSON.stringify(g));
  }
});

// ── (2) Bericht-Deckung ─────────────────────────────────────────────────────────────────────────────────────────
const post = async (fs, body) => { const r = await regelPlattformbericht(structuredClone(body), ENV, {}, deps(fs, {})); return { status: r.status, j: await r.json() }; };
const verkauf = (o = {}) => zeile({ ref: 'txn_TEST_0001', brutto: 11900, gebuehr: -114, bezug_ref: 'pi_TEST_0001', auszahlung_ref: 'po_TEST_0001', ...o });
const BORIG = (extra = {}) => ({ typ: 'rechnung_ausgehend', betrag: 119, betrag_netto: 100, mwst_satz: '19', kategorie: 'Einnahmen 19%', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', rechnungsnr: '', absender: 'Kunde', createdAt: `${TAG}T09:00:00.000Z`, plattform_ref: 'stripe:pi_TEST_0001', ...extra });

test('W6 (2) Bericht-Deckung: gekürztes Original (rolle rest) deckt die Verkaufszeile über gesamt_cent; ohne Gruppe weicht der gekürzte Betrag ab', async () => {
  const vorschau = async (orig, extra = []) => {
    const fs = welt(); fs.setze(PB.beleg('beleg_webhook_TEST_0001'), orig);
    for (const [id, d] of extra) fs.setze(PB.beleg(id), d);
    const r = await post(fs, anfrage('vorschau', [verkauf()]));
    assert.equal(r.status, 200, JSON.stringify(r.j));
    return r.j.deckung;
  };
  const gekuerzt = { betrag: 95.2, betrag_netto: 80 };
  const ohne = await vorschau(BORIG(gekuerzt));
  assert.equal(ohne.betrag_weicht_ab, 1, 'Probe: ohne Gruppe weicht der gekürzte Betrag ab');
  const mit = await vorschau(BORIG({ ...gekuerzt, klaerung_gruppe: { id: 'beleg_webhook_TEST_0001', rolle: 'rest', gesamt_cent: 11900, teile: ['beleg_webhook_TEST_0001', 'beleg_webhook_TEST_0001_n0'] } }),
    [['beleg_webhook_TEST_0001_n0', { typ: 'rechnung_ausgehend', betrag: 23.8, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', klaerung_gruppe: { id: 'beleg_webhook_TEST_0001', rolle: 'null', art: 'gutschein_mehrzweck', gesamt_cent: 11900 } }]]);
  assert.deepEqual([mit.gedeckt, mit.betrag_weicht_ab, mit.moeglicherweise_gedeckt], [1, 0, 0]);
  // falsche gesamt_cent: weicht ab (nie still gedeckt)
  const falsch = await vorschau(BORIG({ ...gekuerzt, klaerung_gruppe: { id: 'beleg_webhook_TEST_0001', rolle: 'rest', gesamt_cent: 11800, teile: [] } }));
  assert.equal(falsch.betrag_weicht_ab, 1);
  void UID_B;
});

test('W6 (2) Geschwister ohne plattform_ref ist kein Altbestands-Kandidat (keine „möglicherweise gedeckt“-Markierung einer fremden Zeile gleichen Betrags)', async () => {
  const fs = welt();
  fs.setze(PB.beleg('x_n0'), { typ: 'rechnung_ausgehend', betrag: 50, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook', klaerung_gruppe: { id: 'x', rolle: 'null', art: 'gutschein_mehrzweck', gesamt_cent: 9000 } });
  const r = await post(fs, anfrage('vorschau', [zeile({ ref: 'txn_TEST_0009', brutto: 5000, gebuehr: -50, auszahlung_ref: 'po_TEST_0001' })]));
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal(r.j.deckung.moeglicherweise_gedeckt, 0, JSON.stringify(r.j.deckung));
  // Probe: derselbe Beleg ohne Gruppe wäre ein Kandidat
  const fs2 = welt();
  fs2.setze(PB.beleg('x_n0'), { typ: 'rechnung_ausgehend', betrag: 50, mwst_satz: 'keine', bezahlt: true, bezahlt_am: TAG, quelle: 'stripe_webhook' });
  assert.equal((await post(fs2, anfrage('vorschau', [zeile({ ref: 'txn_TEST_0009', brutto: 5000, gebuehr: -50, auszahlung_ref: 'po_TEST_0001' })]))).j.deckung.moeglicherweise_gedeckt, 1);
});
