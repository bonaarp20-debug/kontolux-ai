// Stufe 3, B13: Hilfsbausteine für die Tests der Erinnerungsmail (regel/plattformbericht-erinnerung.js). Kein Test, nur Werkzeug.
// ALLES ERFUNDEN: Konten und Kennungen tragen TEST, Adressen nur @example.com. Es wird NIE eine echte Mail gesendet: `sende` ist eine Attrappe.
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { erinnerungLauf, ANBIETER } from '../regel/plattformbericht-erinnerung.js';

export const SCHLUESSEL = 'testschluessel-erinnerung-0123456789';
export const JETZT = '2026-11-10T03:00:00.000Z';
export const HEUTE = '2026-11-10'; // Berliner Datum: im Fenster 8. bis 14., Vormonat = 2026-10
export const MONAT = '2026-10';
export const TEST_ANBIETER = Object.freeze({ name: 'ERFUNDEN Beispielanbieter GmbH', anschrift: 'Musterstraße 1, 12345 Musterstadt', impressum: ANBIETER.impressum });
export const MERKER = 'erinnerung_2026-10_am';
export const FASSUNG = 'bericht-erinnerung-popup-v1';
export const ZUSTIMMUNG = '2026-11-02T09:00:00.000Z';
export const STATUS = (uid, plattform = 'stripe') => `users/${uid}/plattformbericht_status/${plattform}`;
export const KONTO = (uid) => `users/${uid}/plattformbericht_status/_konto`; // kontoweite Einwilligung und Merker (Vertrag 6.1a, Version 4)
export const GEHEIM = (uid, plattform = 'stripe') => `users/${uid}/webhook_secrets/${plattform}`;
export const uidN = (n) => `TESTUID${String(n).padStart(4, '0')}`;
export const mailVon = (uid) => `${uid.toLowerCase()}@example.com`;

// Bericht-Import nur Testkonto (gemeinsam.js BERICHT_NUR_TESTKONTEN): beide Schalter brauchen eine Kontenliste (höchstens KONTEN_MAX = 50 Einträge); hier TESTUID0001 bis TESTUID0050
export const TESTKONTEN_LISTE = Array.from({ length: 50 }, (_, i) => `TESTUID${String(i + 1).padStart(4, '0')}`);
export const CONFIG_AN = { kern_max: 'an', features: { bericht_erinnerung: 'an', bericht_import: 'an' }, features_konten: { bericht_erinnerung: TESTKONTEN_LISTE, bericht_import: TESTKONTEN_LISTE } };

// Ein Konto mit kontoweiter Einwilligung (_konto) und einer (oder mehreren) Plattformen, standardmäßig verbunden. einwilligung überschreibt Felder des Kontodokuments (Version 4: Einwilligung, Fassung
// und Merker gelten kontoweit), plattformen die Statusdokumente je Plattform (monate usw.).
export function konto(fs, uid, { plattformen = { stripe: {} }, verbunden = true, einwilligung = {} } = {}) {
  fs.setze(KONTO(uid), {
    erinnerung_mail: true, erinnerung_mail_zustimmung_am: ZUSTIMMUNG, erinnerung_hinweis_version: FASSUNG,
    letzter_betrag_cent: 987654, kundenname: 'ERFUNDEN_Kundin Muster', // Sentinel-Felder: dürfen NIE in Mail, Log oder Audit auftauchen
    ...einwilligung,
  });
  for (const [p, o] of Object.entries(plattformen)) {
    fs.setze(STATUS(uid, p), { original_archiv: 'kontolux', letzter_betrag_cent: 987654, kundenname: 'ERFUNDEN_Kundin Muster', ...o });
    if (verbunden) fs.setze(GEHEIM(uid, p), { enabled: true });
  }
}

export function welt({ config = CONFIG_AN, konten = 1, plattformen } = {}) {
  const fs = fakeFirestore();
  if (config) fs.setze('config/features', config);
  const uids = [];
  for (let i = 1; i <= konten; i++) { const uid = uidN(i); uids.push(uid); konto(fs, uid, plattformen ? { plattformen } : {}); }
  const w = { fs, uids, mails: [], adressen: new Map(uids.map((u) => [u, mailVon(u)])), sendeFehler: new Set(), sendeWirft: new Set(), gesendetAn: [] };
  w.adresse = async (uid) => (w.adressen.has(uid) ? w.adressen.get(uid) : null);
  w.sende = async (an, betreff, html, headers) => {
    const uid = [...w.adressen.entries()].find(([, m]) => m === an)?.[0];
    w.gesendetAn.push(an);
    if (uid && w.sendeWirft.has(uid)) throw new Error('Versand abgestürzt');
    if (uid && w.sendeFehler.has(uid)) return false;
    w.mails.push({ an, betreff, html, headers, uid });
    return true;
  };
  return w;
}

export function lauf(w, extra = {}) {
  return erinnerungLauf({ token: 'TESTTOKEN', fetchFn: w.fs.fetchFn, heute: HEUTE, jetzt: JETZT, adresse: w.adresse, sende: w.sende, schluessel: SCHLUESSEL, anbieter: TEST_ANBIETER, ...extra });
}

// Zustand aller Dokumente als Text (für "byte-gleich")
export const abbild = (fs) => JSON.stringify([...fs.docs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

// Konsole abfangen (Logs dürfen keine Personendaten tragen)
export async function mitKonsole(fn) {
  const zeilen = [];
  const alt = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(alt)) console[k] = (...a) => zeilen.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  try { return { ergebnis: await fn(), zeilen }; } finally { Object.assign(console, alt); }
}
