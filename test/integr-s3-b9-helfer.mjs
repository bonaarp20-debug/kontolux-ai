// Stufe 3, B9: Hilfsbausteine für die Tests des Endpunkts POST /plattformbericht (regel/plattformbericht.js). Kein Test, nur Werkzeug.
// ALLES ERFUNDEN: Konten und Kennungen tragen TEST, E-Mails nur @example.com. Das Orakel für IDs ist unabhängig vom Modul (node:crypto), Firestore ist eine Nachbildung.
import { createHash, createHmac } from 'node:crypto';
import { fakeFirestore } from './regel-fake-firestore.mjs';
import { zeile, summenApp, UID, TAG, DATEI, zOrakel, belegIdOrakel, importIdOrakel, sha } from './integr-s3-plan-helfer.mjs';

export { zeile, summenApp, UID, TAG, DATEI, zOrakel, belegIdOrakel, importIdOrakel, sha };
export const SCHLUESSEL = 'testschluessel-plattformbericht-0123456789abcdef';
export const ENV = { PLATTFORMBERICHT_HMAC_KEY: SCHLUESSEL, STEUERKERN_MODUS: 'an' };
export const JETZT = '2026-11-28T10:00:00.000Z';
export const HEUTE = '2026-11-28';
export const FASSUNG_BERICHT = '2026-11-28-1';
// Bericht-Import nur Testkonto (gemeinsam.js BERICHT_NUR_TESTKONTEN): jeder Bericht-Schalter braucht eine Kontenliste; das Testkonto UID steht auf allen Listen
export const TESTKONTEN = (uids = [UID]) => Object.fromEntries(['bericht_lesen', 'bericht_import', 'bericht_import_paypal', 'bericht_import_ungeprueft', 'bericht_erinnerung', 'bericht_buchen', 'bericht_zeilen_entscheiden'].map((n) => [n, [...uids]]));
export const CONFIG_AN = { kern_max: 'an', features: { bericht_import: 'an', bericht_buchen: 'an', bericht_import_paypal: 'an', bericht_erinnerung: 'an', erstattung_korrektur: 'an', plattform: 'an', zahlung: 'an', ausland: 'an', auszahlung: 'an', korrektur: 'an', anlagegut: 'an', integration_paypal: 'an', integration_copecart: 'an', integration_ablefy: 'an' }, features_konten: TESTKONTEN() };
export const PROFIL_REGEL = {
  version: 3, gewinnermittlung: 'euer', beruf_art: 'gewerbe', bestaetigt_am: '2026-11-14T08:00:00.000Z',
  status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'regel', grund: 'beginn' }],
  versteuerung_verlauf: [{ gueltig_ab: '2024-01-01', art: 'soll' }],
  voranmeldung_verlauf: [{ gueltig_ab: '2024-01-01', zeitraum: 'quartal', quelle: 'elster_bestaetigt' }],
};
export const PROFIL_KU = { ...PROFIL_REGEL, status_verlauf: [{ gueltig_ab: '2024-01-01', status: 'ku', grund: 'beginn' }] };
export const P = {
  index: (plattform = 'stripe', tag = TAG, n = 1) => `users/${UID}/plattformtage/${plattform}_standard_${tag}${n > 1 ? `_${n}` : ''}`,
  protokoll: (id) => `users/${UID}/plattformimporte/${id}`,
  paket: (id) => `users/${UID}/plattformpakete/${id}`,
  beleg: (id) => `users/${UID}/dokumente/${id}`,
  status: (plattform = 'stripe') => `users/${UID}/plattformbericht_status/${plattform}`,
  konto: `users/${UID}/plattformbericht_status/_konto`,
  tagesdaten: (tag = TAG) => `users/${UID}/tagesdaten/${tag}`,
  settings: `users/${UID}/profil/settings`,
  tb: (belegId) => `users/${UID}/tagesbuchungen/tb_${belegId}`,
  auszahlung: (plattform, ref) => `users/${UID}/plattformauszahlungen/${plattform}_${sha(ref).slice(0, 24)}`,
  bank: (plattform, fp) => `users/${UID}/plattformbank/${plattform}_standard_${fp}`,
  zaehler: (monat = '2026-11') => `users/${UID}/webhook_processed/zaehler_belege_${monat}`,
  festschreibung: (id) => `users/${UID}/festschreibung/${id}`,
  audit: `users/${UID}/audit_v2/_kopf`,
};

// Konto mit Steuerprofil, Konfiguration, Einstellungen (Gebühren-Steuerart, Archivwahl) und Zustimmung zur Mindestfassung
export function welt({ config = CONFIG_AN, profil = PROFIL_REGEL, steuerart = 'RC_13B_EU', archiv = 'kontolux', plattform = 'stripe', agb = true, einstellungen = {} } = {}) {
  const fs = fakeFirestore();
  if (config) fs.setze('config/features', config);
  if (profil) fs.setze(`users/${UID}/steuerprofil/aktuell`, profil);
  fs.setze(P.settings, { ...(steuerart ? { plattform_gebuehr_steuerart: { [plattform]: { wert: steuerart, bestaetigt_am: '2026-11-20T08:00:00.000Z', hinweis_version: '2026-11-1' } } } : {}) });
  fs.setze(P.status(plattform), { original_archiv: archiv, original_archiv_gewaehlt_am: '2026-11-20T08:00:00.000Z', ku_13b_hinweis_bestaetigt_am: '2026-11-20T08:00:00.000Z', konto_ref_liste: ['standard'], ...einstellungen });
  if (agb) fs.setze(`users/${UID}/agb_zustimmung/z1`, { version: FASSUNG_BERICHT, zeitpunkt: '2026-11-21T08:00:00.000Z' });
  return fs;
}

let zaehlerAufruf = 0;
export const anfrageId = (praefix = 'TEST_b9') => `${praefix}_${String(++zaehlerAufruf).padStart(6, '0')}`;

// Anfrage vorschau/buchen. zeilen wie von zeile() (Vertrag Abschnitt 2); summen_app über die entdoppelten Zeilen
export function anfrage(aktion, zeilen, o = {}) {
  const plattform = o.plattform ?? 'stripe';
  const b = {
    aktion, anfrage_id: o.anfrage_id ?? anfrageId(), plattform, konto_ref: 'standard',
    profil_id: plattform === 'stripe' ? 'stripe_payout_itemized' : 'paypal_aktivitaet', profil_version: 1, datei_sha256: o.datei_sha256 ?? DATEI, datei_groesse: 48213,
    tag: o.tag ?? TAG, teil: 1, teile: 1, zusatz_version: 1,
    spalten: { gesamt: 10, rollen: 6, zusatz: 1, ignoriert: 3, zusatz_verworfen: 0, kopf_sha256: 'b7e0c41d9a2f58630e1d7a94c3b58f02a6d19e47c0b3825f7d64a1e9083cf5b2' },
    summen_app: o.summen_app === undefined ? summenApp(zeilen) : o.summen_app,
    zeilen,
    ...(o.zeitzone_datei ? { zeitzone_datei: o.zeitzone_datei } : {}),
    ...(o.auszahlungen ? { auszahlungen: o.auszahlungen } : {}),
    ...(o.saldo_vor_cent ? { saldo_vor_cent: o.saldo_vor_cent } : {}),
    userId: UID, token: 'TESTTOKEN',
  };
  if (aktion === 'buchen') {
    const dateiSha = b.datei_sha256;
    const id = o.import_id ?? importIdOrakel({ datei_sha256: dateiSha, profil_id: b.profil_id });
    Object.assign(b, {
      original: o.original ?? { modus: 'kontolux', original_sha256: dateiSha, archiv_sha256: dateiSha, archiv_pfad: `users/${UID}/plattformberichte/${id}.zip`, archiv_groesse: 9120 },
      tage_erwartet: o.tage_erwartet ?? [b.tag], zeitraum: o.zeitraum ?? { von: b.tag, bis: b.tag },
      ...(o.tage_ausnehmen ? { tage_ausnehmen: o.tage_ausnehmen } : {}),
      ...(o.bestaetigungen ? { bestaetigungen: o.bestaetigungen } : {}),
      zeilen_gesamt: zeilen.length, app_version: 'TEST', kern_version: 'TEST',
    });
  }
  return { ...b, ...(o.extra || {}) };
}

export const BEST_RC = (summe, extra = {}) => ({ gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: '2026-11-1', gebuehr_summe_cent: summe, ...extra } });

// Abhängigkeiten des Endpunkts: Speicherprüfung (Archiv), Uhr, Schicht, Fassung. archivGroesse: Größe des Objekts oder null (fehlt)
export function deps(fs, o = {}) {
  const d = {
    schicht: undefined,
    adminToken: async () => 'TESTTOKEN', fetchFn: fs.fetchFn, jetzt: () => JETZT, heute: () => HEUTE,
    agbMindestfassungBericht: FASSUNG_BERICHT, emailBestaetigt: true,
    storageMeta: async () => ({ groesse: o.archivGroesse === undefined ? 9120 : o.archivGroesse }),
    warte: async () => {}, // kein echter Abstand von 1 Sekunde in den Tests (der Endpunkt ruft deps.warte)
    ...o,
  };
  return d;
}

export const hmacOrakel = (nachricht, schluessel = SCHLUESSEL) => createHmac('sha256', schluessel).update(nachricht, 'utf8').digest('base64url');
export const kanonischOrakel = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(kanonischOrakel).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + kanonischOrakel(v[k])).join(',') + '}';
};
export const shaBytes = (t) => createHash('sha256').update(t, 'utf8').digest('hex');

// Konsole abfangen (Logs und Audit dürfen keine Beträge oder Kundendaten tragen)
export async function mitKonsole(fn) {
  const zeilen = [];
  const alt = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const k of Object.keys(alt)) console[k] = (...a) => zeilen.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  try { return { ergebnis: await fn(), zeilen }; } finally { Object.assign(console, alt); }
}
