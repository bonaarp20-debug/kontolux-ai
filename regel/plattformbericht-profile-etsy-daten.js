// regel/plattformbericht-profile-etsy-daten.js (Zweig etsy, Datenvertrag Version 9, docs/plattformbericht-vertrag-v9.md): Etsy-Monatsabrechnung als weiteres UNGEPRÜFTES Profil (DATEN).
// Gleiche Form wie die fünf Profile der Version 6 (regel/plattformbericht-profile-v6-daten.js, die unverändert bleiben). Ein Test vergleicht den Eintrag mit dem JSON-Block des Vertrags v9
// und mit der Tabelle der App (PROFILE_UNGEPRUEFT_TABELLE.etsy).
// Etsy: Kopfherkunft dritt -> nur_vorschau (der Worker bucht nie, NUR_VORSCHAU), Schalter bericht_import_ungeprueft (Standard aus) + Opt-in wie Vertrag 4.9; Positivliste der Zusatzspalten leer.
// PROFILE_UNGEPRUEFT = die fünf der Version 6 plus Etsy: die Liste, gegen die Formprüfung, Opt-in, Plan und Aktionen prüfen. Abgeleitete Tabellen wie in der v6-Datei.
import { PROFILE_V6 } from './plattformbericht-profile-v6-daten.js';

export const PROFILE_ETSY = Object.freeze({
  etsy: Object.freeze({
    profil_id: 'etsy_monatsabrechnung', anzeige: 'Etsy', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'dritt', wiederverkaeufer: false, nur_vorschau: true,
    positivliste: Object.freeze({ nur_variante: 'en', spalten: Object.freeze({}), pruefen_wenn_ungleich_null: Object.freeze([]) }),
  }),
});

export const PROFILE_UNGEPRUEFT = Object.freeze({ ...PROFILE_V6, ...PROFILE_ETSY });
export const PLATTFORMEN_UNGEPRUEFT = Object.freeze(Object.fromEntries(Object.entries(PROFILE_UNGEPRUEFT).map(([p, d]) => [p, d.profil_id])));
export const PROFIL_UNGEPRUEFT_NACH_ID = Object.freeze(Object.fromEntries(Object.entries(PROFILE_UNGEPRUEFT).map(([p, d]) => [d.profil_id, { plattform: p, ...d }])));
export const POSITIVLISTE_UNGEPRUEFT_PROFILE = Object.freeze(Object.fromEntries(Object.values(PROFILE_UNGEPRUEFT).map((d) => [d.profil_id, d.positivliste])));
