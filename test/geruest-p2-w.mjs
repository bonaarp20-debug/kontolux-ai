// Phase 2, Paket W: Gerüst (rot) für die Teile, die auf den Kern warten. Ohne Endung .test.mjs, damit npm test nicht rot wird.
// Aufruf: node --import ./test/firestore-feldpfad-wache.mjs --test test/geruest-p2-w.mjs
// Wartet auf: W6 null_teil auf Z1/K2.1 (Gutschein-Freigabe mit Bestätigung im Kern), W7 auf K2.1 (Kanal gutschein_einloesung), W8 Buchung je Satz auf Z2 (korrekturVorschlag/korrekturRest),
// W9 auf K1.4 (A_IG_LIEFERUNG/A_AUSFUHR, Lieferung 2). Wer seinen Abschnitt grün macht, zieht ihn in eine eigene test/p2-w*.test.mjs um (Muster P0 geruest-kern30.mjs).
// Grundlage: BP-k3-null-prozent-konzept.md 3.2 bis 4.4, BO 2.8/2.9, BR (4), (5), (7). Alles erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../steuerkern/index.js';
import { regelBelegKlaeren, regelBelegKlaerungZuruecknehmen, BELEG_KLAEREN_AKTION, ZURUECK_AKTION } from '../regel/beleg-klaeren.js';
import { fakeFirestore } from './regel-fake-firestore.mjs';

const UID = 'nutzerGeruestW0000000001';
const PROFIL = { version: 1, gewinnermittlung: 'euer', bestaetigt_am: '2026-11-01T10:00:00.000Z', status_verlauf: [{ gueltig_ab: '2026-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2026-01-01', art: 'soll' }], voranmeldung_verlauf: [{ gueltig_ab: '2026-01-01', zeitraum: 'quartal', dauerfrist: false, quelle: 'elster_bestaetigt' }] };
const P = (id) => `users/${UID}/dokumente/${id}`;
// Shopify-Bestellung 19 % Ware 23,80 plus Mehrzweck-Gutschein 50,00 (Satz offen, Variante A)
const BELEG = () => ({ typ: 'rechnung_ausgehend', betrag: 73.8, betrag_netto: 73.8, mwst_satz: 'gemischt', bezahlt: true, bezahlt_am: '2026-10-26', quelle: 'shopify_webhook', plattform_ref: 'shopify:99002',
  rechnungsnr: '#4002', buchungstext: 'Shopify-Bestellung #4002 · Mehrere Steuersätze in dieser Bestellung: Kontolux nimmt keinen Satz an. Der Beleg bleibt offen, bis die Aufteilung nach Sätzen möglich ist; die Beträge je Satz findest du in deiner Plattform.', createdAt: '2026-10-26T09:00:00.000Z' });
const ANG = (art = 'gutschein_mehrzweck') => ({ rechnungsdatum: '2026-10-26', positionen: [{ satz_bp: 1900, brutto_cent: 2380, ust_cent: 380 }], null_teil: { art, brutto_cent: 5000 } });
let n = 0;
function welt(features = { klaerungsdialog: 'an', k3_null_teil: 'an' }, fest = []) {
  const fs = fakeFirestore();
  fs.setze('config/features', { kern_max: 'schatten', features });
  fs.setze(`users/${UID}/steuerprofil/aktuell`, PROFIL);
  fs.setze(P('b1'), BELEG());
  for (const f of fest) fs.setze(`users/${UID}/festschreibung/${f}`, { status: 'festgeschrieben' });
  const deps = { fetchFn: fs.fetchFn, adminToken: async () => 't', jetzt: () => '2026-11-30T10:00:00.000Z' };
  const klaeren = async (angaben, extra = {}) => { const r = await regelBelegKlaeren({ userId: UID, aktion: BELEG_KLAEREN_AKTION, anfrage_id: `gw-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', angaben, bestaetigt: true, ...extra }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  const zurueck = async () => { const r = await regelBelegKlaerungZuruecknehmen({ userId: UID, aktion: ZURUECK_AKTION, anfrage_id: `gz-${String(++n).padStart(6, '0')}`, beleg_id: 'b1', bestaetigt: true }, {}, {}, deps); return { status: r.status, json: await r.json() }; };
  return { fs, klaeren, zurueck };
}

// W6 (K3-W) ist gebaut: test/p2-w6-null-teil.test.mjs

// ── W7 K3-E (wartet auf K2.1: Kanal gutschein_einloesung) ──────────────────────────────────────────────────────────
test('W7: Shopify-Bestellung, teils mit vorher gebuchtem Mehrzweck-Gutschein bezahlt: Zahlung des Gutschein-Teils mit Kanal gutschein_einloesung, EÜR zählt nur den Rest', async () => {
  assert.ok(K.KANAELE.includes('gutschein_einloesung'), 'wartet auf K2.1');
});

// W8 (Buchung je Satz) ist gebaut: test/p2-w8-buchung.test.mjs, test/p2-w8-datev.test.mjs

// ── W9 K7 (wartet auf K1.4, Lieferung 2) ────────────────────────────────────────────────────────────────────────────
test('W9: beleg_klaeren mit steuerwahl ig_lieferung verlangt USt-IdNr., eigene USt-IdNr. und Gelangensnachweis (Pflichtbestätigungen); Kleinunternehmer nie', async () => {
  assert.ok(K.STEUERFAELLE && Object.hasOwn(K.STEUERFAELLE, 'A_IG_LIEFERUNG'), 'wartet auf K1.4');
});
