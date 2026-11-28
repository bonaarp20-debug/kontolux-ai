// Stufe 3, B6: Hilfsbausteine für die Tests des Plan-Moduls (regel/plattformbericht-plan.js). Kein Test, nur Werkzeug.
// ALLES ERFUNDEN: Kennungen tragen TEST, E-Mails nur @example.com. Das Orakel für Zeilenschlüssel, Regel-ID, Import-ID und Beleg-ID ist hier
// UNABHÄNGIG vom Modul nach dem Datenvertrag v4 (docs/plattformbericht-vertrag.md, Abschnitte 2, 5, 8, 10) mit node:crypto nachgebaut.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
export const UID = 'TESTUID0001';
export const TAG = '2026-10-14';
export const DATEI = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

// Vorzeichen für z: nach netto, bei netto == 0 nach brutto, sonst 0 (Vertrag Abschnitt 2); für regel_id ohne die Brutto-Ausnahme (Abschnitt 5)
export const vzZ = (netto, brutto) => (netto > 0 ? '+' : netto < 0 ? '-' : brutto > 0 ? '+' : brutto < 0 ? '-' : '0');
export const vzRegel = (netto) => (netto > 0 ? '+' : netto < 0 ? '-' : '0');
export const zOrakel = ({ plattform = 'stripe', konto_ref = 'standard', ref, waehrung = 'EUR', brutto_cent, netto_cent }) =>
  sha([plattform, konto_ref, ref, waehrung, vzZ(netto_cent, brutto_cent)].join('|')).slice(0, 32);
export const regelIdOrakel = ({ plattform = 'stripe', profil_id = 'stripe_payout_itemized', profil_version = 1, art_roh, netto_cent }) =>
  sha([plattform, profil_id, profil_version, art_roh, vzRegel(netto_cent)].join('|')).slice(0, 24);
export const importIdOrakel = ({ uid = UID, datei_sha256 = DATEI, profil_id = 'stripe_payout_itemized', profil_version = 1 }) =>
  sha([uid, datei_sha256, profil_id, profil_version].join('|')).slice(0, 32);
export const belegIdOrakel = ({ uid = UID, plattform = 'stripe', konto_ref = 'standard', tag = TAG, bericht_art, steuerschluessel, land = '-', waehrung = 'EUR', zs }) =>
  'beleg_pb_' + sha([uid, plattform, konto_ref, tag, bericht_art, steuerschluessel, land, waehrung, [...zs].sort().join(',')].join('|')).slice(0, 32);

// Normalisierte Zeile (Vertrag Abschnitt 2). gebuehr ist vorzeichenbehaftet (Stripe: -fee), netto = brutto + gebuehr.
export function zeile(o, plattform = 'stripe') {
  const brutto = o.brutto;
  const gebuehr = o.gebuehr ?? 0;
  const netto = o.netto ?? brutto + gebuehr;
  const waehrung = o.waehrung ?? 'EUR';
  const z = {
    z: zOrakel({ plattform, ref: o.ref, waehrung, brutto_cent: brutto, netto_cent: netto }),
    ref: o.ref,
    art: o.art ?? 'verkauf',
    art_roh: o.art_roh ?? 'charge',
    zeit_utc: o.zeit ?? '2026-10-14T09:12:44Z',
    tag: o.tag ?? TAG,
    brutto_cent: brutto, gebuehr_cent: gebuehr, netto_cent: netto, waehrung,
    profil_id: plattform === 'stripe' ? 'stripe_payout_itemized' : 'paypal_aktivitaet',
    profil_version: 1,
  };
  for (const k of ['bezug_ref', 'auszahlung_ref', 'objekt_ref', 'saldo_wirkung', 'fremd', 'land', 'artikel', 'rechnung_nr', 'pruefen', 'zusatz', 'steuer_einbehalt_cent', 'saldo_cent']) if (o[k] !== undefined) z[k] = o[k];
  return z;
}

export function summenApp(zeilen) {
  const m = {};
  for (const z of zeilen) {
    const k = `${z.art}|${z.waehrung}`;
    const e = (m[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 });
    e.n += 1; e.brutto_cent += z.brutto_cent; e.gebuehr_cent += z.gebuehr_cent; e.netto_cent += z.netto_cent;
  }
  return m;
}

// Version 4: 'extra' gibt es nicht mehr (zusatz, steuer_einbehalt_cent); rc_eingang (Kern-Option des Kontos) ist für RC_13B_EU Pflicht (Abschnitt 8), der Rückgabe-Schalter ist entfernt (Abschnitt 12 Nr. 18)
export const BEST_RC = (summe, extra = {}) => ({ gebuehr_steuerart: { wert: 'RC_13B_EU', hinweis_version: '2026-11-1', gebuehr_summe_cent: summe, ...extra } });

// Eingabe für planBilden. kontext.einstellungen.gebuehr_steuerart = Wert in profil/settings (muss zur Bestätigung passen).
export function eingabe(zeilen, o = {}) {
  const plattform = o.plattform ?? 'stripe';
  return {
    uid: UID, plattform, konto_ref: 'standard', tag: o.tag ?? TAG, teil: 1, teile: 1,
    profil_id: plattform === 'stripe' ? 'stripe_payout_itemized' : 'paypal_aktivitaet', profil_version: 1, datei_sha256: DATEI,
    zeilen,
    summen_app: o.summen_app === undefined ? summenApp(zeilen) : o.summen_app,
    auszahlungen: o.auszahlungen ?? [],
    bestaetigungen: o.bestaetigungen ?? {},
    tage_ausnehmen: o.tage_ausnehmen ?? [],
    kontext: {
      steuerstatus: 'regel',
      regeln: {},
      deckung: {},
      gebuehr_altbestand: [],
      index: { zeilen: {}, pakete_anzahl: 0 },
      festschreibung: { festgeschrieben: false },
      korrektur: {},
      ...(o.kontext || {}),
      einstellungen: { gebuehr_steuerart: 'RC_13B_EU', ku_13b_hinweis_bestaetigt_am: null, ku_13b_goldentest_gruen: true, rc_eingang: true, ...(o.einstellungen || {}) },
    },
  };
}

export const GEDECKT = (extra = {}) => ({ ergebnis: 'gedeckt', quelle: 'beleg', beleg_id: 'beleg_TESTWEBHOOK_0001', ...extra });
export const NICHT_GEDECKT = { ergebnis: 'nicht_gedeckt', quelle: null };

// Das Plan-Modul wird hier geladen. Der Mutationstest (integr-s3-plan-mutanten.test.mjs) setzt PLAN_MODUL_PFAD auf eine veränderte Kopie und lässt dieselben Tests dagegen laufen.
const modulUrl = process.env.PLAN_MODUL_PFAD ? pathToFileURL(process.env.PLAN_MODUL_PFAD).href : new URL('../regel/plattformbericht-plan.js', import.meta.url).href;
export const plan = await import(modulUrl);
export const { planBilden, berlinTag, unteranfragenBudget, importId, regelId, zeilenSchluessel, deckungBenoetigt } = plan;
