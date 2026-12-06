// regel/plattformbericht-form.js: Stufe 3, B9 (Schritt S9): Formprüfung des Endpunkts POST /plattformbericht. REINE FUNKTIONEN: kein Netz, kein Firestore, keine Uhr.
// Wahrheit ist der Datenvertrag Version 5 (docs/plattformbericht-vertrag.md), Abschnitte 2, 2a, 4, 6.3, 7.1 bis 7.7.
//   - Positivliste der Felder je Aktion und je Zeile, rekursiv: jedes unbekannte Feld ist SCHLUESSEL_UNBEKANNT (kein stilles Verwerfen).
//   - Zusatzspalten (zusatz): Schlüssel gegen die Positivliste des Profils der angegebenen zusatz_version (nie nachfiltern, nie streichen), Typen betrag/datum/id/wert/text.
//     Eine Typverletzung ist FORM. Der Wertfilter läuft nochmals auf text, artikel und rechnung_nr (Treffer: ersetzt, bei rechnung_nr verworfen; gezählt, keine Werte).
//   - Tabelle der Währungen ohne genau 2 Nachkommastellen (Daten): fehlt WAEHRUNG_STELLEN, setzt es die Formprüfung (vor dem Plan, Vertrag 2a, 7.1 Schritt 5).
//   - nur die sieben Parser-Codes in pruefen.
// Fehler haben die Form { code, feld?, zeile? }: feld ist ein Name (nie ein Wert), zeile der Index. Keine Beträge, keine Werte in Fehlern.
import { POSITIVLISTE } from './plattformbericht-positivliste-daten.js';
import { NEGATIVLISTE } from './plattformbericht-negativliste-daten.js';
import { UNGEPRUEFT_FASSUNGEN } from './plattformbericht-profile-v6-daten.js';
// Zweig etsy (Vertrag v9): die Tabellen der ungeprüften Profile umfassen die fünf der Version 6 und Etsy (gleiche Regeln, 4.9); Namen bleiben, damit der Code gleich bleibt.
import { PLATTFORMEN_UNGEPRUEFT as PLATTFORMEN_V6, PROFIL_UNGEPRUEFT_NACH_ID as PROFIL_V6_NACH_ID, POSITIVLISTE_UNGEPRUEFT_PROFILE as POSITIVLISTE_V6_PROFILE } from './plattformbericht-profile-etsy-daten.js';
import { einnahmeSatzFormFehler } from './plattformbericht-satz-form.js';
import { AKTIONEN_ZEILEN, FELDER_ZEILEN_AKTIONEN, PFLICHT_ZEILEN_AKTIONEN, zeilenAnfragePruefen, LOKAL_CODES } from './plattformbericht-zeilen-form.js';

export const ZEILEN_MAX = 2000;
export const TAGE_MAX = 400;
export const AUSZAHLUNGEN_MAX = 50;
export const ZUSATZ_VERSIONEN = Object.freeze([1]); // bekannte Versionen der Positivliste (aktuelle und unmittelbar vorige; Version 1 ist die erste)
export const PLATTFORMEN = Object.freeze({ stripe: 'stripe_payout_itemized', paypal: 'paypal_aktivitaet' });
// Version 6: mit der Freigabe (opts.ungeprueft, Schalter bericht_import_ungeprueft) kennt die Formprüfung zusätzlich die fünf ungeprüften Profile; ohne sie bleibt es bei Stripe und PayPal (FORM, feld plattform).
export const PLATTFORMEN_ALLE = Object.freeze({ ...PLATTFORMEN, ...PLATTFORMEN_V6 });
export const PARSER_CODES = Object.freeze(['STATUS_FEHLT', 'STATUS_UNBEKANNT', 'WAEHRUNG_STELLEN', 'SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']);
export const ARTEN = Object.freeze(['verkauf', 'erstattung', 'gebuehr', 'rueckbuchung', 'rueckbuchung_zurueck', 'umrechnung', 'auszahlung', 'auszahlung_zurueck', 'sonstiges']);
export const REGEL_ZIELE = Object.freeze(['gebuehr', 'auszahlung', 'verkauf', 'erstattung', 'umrechnung', 'ohne_wirkung']);
export const STEUERARTEN = Object.freeze(['RC_13B_EU', 'STEUERFREI_LAUT_ANBIETER', 'DE_UST_AUSGEWIESEN', 'UNKLAR']);
// Feste Liste der Fassungen der Einwilligung zur Erinnerungsmail (Vertrag 6.1a, Daten; B13 einwilligungVollstaendig prüft dieselbe Liste). Wert -> Weg des Audits.
export const ERINNERUNG_FASSUNGEN = Object.freeze({ 'bericht-erinnerung-popup-v1': 'popup', 'bericht-erinnerung-schalter-v1': 'schalter' });

export const ZEILEN_SCHLUESSEL = Object.freeze(['z', 'ref', 'bezug_ref', 'auszahlung_ref', 'objekt_ref', 'saldo_wirkung', 'art', 'art_roh', 'zeit_utc', 'tag', 'brutto_cent', 'gebuehr_cent', 'netto_cent',
  'waehrung', 'fremd', 'land', 'artikel', 'rechnung_nr', 'pruefen', 'profil_id', 'profil_version', 'zusatz', 'steuer_einbehalt_cent', 'saldo_cent']);

const REF = /^[A-Za-z0-9_-]{1,64}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const MONAT = /^\d{4}-(0[1-9]|1[0-2])$/;
const KONTO_REF = /^[a-z0-9_-]{1,32}$/;
const ANFRAGE_ID = /^[A-Za-z0-9_-]{8,64}$/;
const BETRAG_MAX = 10 ** 12;
const istObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const ganz = (n) => Number.isSafeInteger(n);
const istTag = (s) => typeof s === 'string' && TAG.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
const punkte = (s) => [...s].length;

const fe = (code, feld, zeile) => ({ code, ...(feld === undefined ? {} : { feld }), ...(zeile === undefined ? {} : { zeile }) });
// Feldnamen in Fehlern: nur unbedenkliche Namen (Muster), sonst '?': ein Schlüssel kann beliebiger Text sein und wird nie roh zurückgegeben
const feldName = (k) => (typeof k === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(k) ? k : '?');
const unbekannt = (feld, zeile) => fe('SCHLUESSEL_UNBEKANNT', feld, zeile);
const nurSchluessel = (obj, erlaubt) => Object.keys(obj).find((k) => !erlaubt.includes(k));

// ── IBAN-Prüfziffer (Vertrag 4.3, BE-M2): gleiche Funktion wie die App (plattformbericht-negativliste.js) ────────────────────────────────
export function ibanPruefzifferOk(wert) {
  if (typeof wert !== 'string') return false;
  const s = wert.replace(/ /g, '').toUpperCase();
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let rest = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) {
    const z = c >= 'A' ? String(c.charCodeAt(0) - 55) : c;
    for (const d of z) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest === 1;
}

// ── Wertfilter (Daten: NEGATIVLISTE.wertfilter) ───────────────────────────────────────────────────────────────────────────────────────────
export const WERTFILTER_NAMEN = Object.freeze(['regex_email', 'regex_iban', 'regex_kartengruppen', 'regex_telefon', 'regex_ziffern']);
const WF = NEGATIVLISTE.wertfilter;
const WF_REGEX = {};
for (const n of WERTFILTER_NAMEN) WF_REGEX[n] = new RegExp(WF[n], 'g');
const WF_IBAN_GANZ = new RegExp(WF.regex_iban_ganz);
const WF_TELEFON_AUSNAHME = WF.telefon_ausnahme_ganzer_wert.map((r) => new RegExp(r));
// namen: Teilmenge von WERTFILTER_NAMEN plus optional 'regex_iban_ganz' (nur Typ id). Ergebnis { text, treffer, gekappt }.
export function wertfilter(text, namen) {
  let s = String(text ?? '');
  const gekappt = s.length > WF.eingabe_max_zeichen;
  if (gekappt) s = s.slice(0, WF.eingabe_max_zeichen);
  const ganzWert = s.trim();
  const ohneTelefon = WF_TELEFON_AUSNAHME.some((r) => r.test(ganzWert));
  let treffer = 0;
  for (const n of WERTFILTER_NAMEN) {
    if (!namen.includes(n)) continue;
    if (n === 'regex_telefon' && ohneTelefon) continue;
    s = s.replace(WF_REGEX[n], () => { treffer++; return WF.ersatz; });
  }
  if (namen.includes('regex_iban_ganz') && WF_IBAN_GANZ.test(ganzWert) && ibanPruefzifferOk(ganzWert)) { treffer++; s = WF.ersatz; }
  return { text: s, treffer, gekappt };
}

// ── Währungen ohne genau 2 Nachkommastellen (Vertrag 2a; gleiche Tabelle wie A:plattformbericht-betrag.js, ein Test vergleicht beide) ─────────
export const WAEHRUNG_STELLEN_TABELLE = Object.freeze({
  null: Object.freeze(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'UYI', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']),
  drei: Object.freeze(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']),
  unsicher: Object.freeze(['HUF', 'TWD']), // ISO nennt 2 Stellen, Stripe rechnet in ganzen Einheiten
});
// { stellen, pruefen } oder null (kein ISO-Code der Form ABC in Großbuchstaben)
export function waehrungsStellen(code) {
  const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(c) || c !== code) return null;
  if (WAEHRUNG_STELLEN_TABELLE.null.includes(c)) return { stellen: 0, pruefen: true };
  if (WAEHRUNG_STELLEN_TABELLE.drei.includes(c)) return { stellen: 3, pruefen: true };
  if (WAEHRUNG_STELLEN_TABELLE.unsicher.includes(c)) return { stellen: 2, pruefen: true };
  return { stellen: 2, pruefen: false };
}

// ── Zusatzspalten ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TYP_REGEX = {};
for (const [typ, t] of Object.entries(POSITIVLISTE.typen)) if (t.regex) TYP_REGEX[typ] = new RegExp(t.regex);
const FILTER_ALLE = WERTFILTER_NAMEN;
function typFilter(typ) {
  const f = POSITIVLISTE.typen[typ].filter || [];
  return f.includes('alle') ? FILTER_ALLE : f;
}
// Ein Zusatzwert: Ergebnis { ok: true, wert, nachgefiltert } oder { ok: false }.
function zusatzWert(typ, roh) {
  if (typeof roh !== 'string') return { ok: false };
  const T = POSITIVLISTE.typen[typ];
  if (!T) return { ok: false };
  const s = roh.replace(/\p{Cc}+/gu, ' ').trim();
  if (s === '') return { ok: false };
  if (typ === 'text') {
    if (punkte(s) > T.max_zeichen) return { ok: false };
    const f = wertfilter(s, typFilter('text'));
    if (f.treffer === 0 && !f.gekappt) return { ok: true, wert: s, nachgefiltert: false };
    const w = f.text.replace(/\p{Cc}+/gu, ' ').trim();
    return w === '' ? { ok: false } : { ok: true, wert: w, nachgefiltert: true };
  }
  if (!TYP_REGEX[typ].test(s)) return { ok: false };
  const namen = typFilter(typ);
  if (namen.length || typ === 'id') {
    const mitIban = typ === 'id' ? [...namen] : namen; // Typ id: regex_email und regex_iban_ganz (aus der Liste der Daten)
    if (mitIban.length && wertfilter(s, mitIban).treffer > 0) return { ok: false }; // ein Treffer macht den Wert ungültig (Typverletzung)
  }
  return { ok: true, wert: s, nachgefiltert: false };
}

// ── Zeilen ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SALDO_WIRKUNG = ['debit', 'credit', 'memo'];
// ctx: { profil_id, zusatz_version }. Ergebnis { ok: true, zeilen (Kopien, mit WAEHRUNG_STELLEN ergänzt), werte_nachgefiltert } oder { ok: false, fehler }.
export function zeilenFormPruefen(zeilen, ctx) {
  if (!Array.isArray(zeilen)) return { ok: false, fehler: fe('FORM', 'zeilen') };
  const profilListe = POSITIVLISTE.profile[ctx && ctx.profil_id] ?? (ctx && ctx.ungeprueft === true && Object.hasOwn(POSITIVLISTE_V6_PROFILE, ctx.profil_id) ? POSITIVLISTE_V6_PROFILE[ctx.profil_id] : null);
  const spalten = profilListe ? profilListe.spalten : null;
  const maxSchluessel = POSITIVLISTE.max_schluessel;
  const aus = [];
  let nachgefiltert = 0;
  for (let i = 0; i < zeilen.length; i++) {
    const z = zeilen[i];
    const F = (feld) => ({ ok: false, fehler: fe('FORM', feld, i) });
    if (!istObj(z)) return F('zeile');
    const fremdesFeld = nurSchluessel(z, ZEILEN_SCHLUESSEL);
    if (fremdesFeld !== undefined) return { ok: false, fehler: unbekannt(feldName(fremdesFeld), i) };
    const k = { ...z };
    // Beträge und Kennungen
    for (const f of ['brutto_cent', 'gebuehr_cent', 'netto_cent']) if (!ganz(z[f]) || Math.abs(z[f]) > BETRAG_MAX) return F(f);
    if (typeof z.ref !== 'string' || !REF.test(z.ref)) return F('ref');
    for (const f of ['bezug_ref', 'auszahlung_ref', 'objekt_ref']) if (z[f] !== undefined && z[f] !== null && (typeof z[f] !== 'string' || !REF.test(z[f]))) return F(f);
    if (typeof z.z !== 'string' || !HEX32.test(z.z)) return F('z');
    if (typeof z.waehrung !== 'string' || !/^[A-Z]{3}$/.test(z.waehrung)) return F('waehrung');
    if (!ARTEN.includes(z.art)) return F('art');
    if (typeof z.art_roh !== 'string' || z.art_roh.length > 60) return F('art_roh');
    if (typeof z.zeit_utc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(z.zeit_utc) || Number.isNaN(Date.parse(z.zeit_utc))) return F('zeit_utc');
    if (typeof z.tag !== 'string' || !istTag(z.tag)) return F('tag');
    if (typeof z.profil_id !== 'string') return F('profil_id');
    if (!ganz(z.profil_version) || z.profil_version < 1) return F('profil_version');
    if (z.saldo_wirkung !== undefined && !SALDO_WIRKUNG.includes(z.saldo_wirkung)) return F('saldo_wirkung');
    if (z.saldo_cent !== undefined && (!ganz(z.saldo_cent) || Math.abs(z.saldo_cent) > BETRAG_MAX)) return F('saldo_cent');
    if (z.steuer_einbehalt_cent !== undefined && (!ganz(z.steuer_einbehalt_cent) || Math.abs(z.steuer_einbehalt_cent) > BETRAG_MAX)) return F('steuer_einbehalt_cent');
    // Parser-Code: nur die sieben (null gilt als fehlend); ART_UNBEKANNT nur mit art sonstiges
    if (z.pruefen !== undefined && z.pruefen !== null && !PARSER_CODES.includes(z.pruefen)) return F('pruefen');
    if (z.pruefen === 'ART_UNBEKANNT' && z.art !== 'sonstiges') return F('pruefen');
    // verschachtelte Objekte
    if (z.fremd !== undefined) {
      if (!istObj(z.fremd)) return F('fremd');
      if (nurSchluessel(z.fremd, ['waehrung', 'betrag_cent']) !== undefined) return { ok: false, fehler: unbekannt('fremd', i) };
      if (typeof z.fremd.waehrung !== 'string' || !/^[A-Z]{3}$/.test(z.fremd.waehrung) || !ganz(z.fremd.betrag_cent) || Math.abs(z.fremd.betrag_cent) > BETRAG_MAX) return F('fremd');
    }
    if (z.land !== undefined) {
      if (!istObj(z.land)) return F('land');
      if (nurSchluessel(z.land, ['code', 'quelle']) !== undefined) return { ok: false, fehler: unbekannt('land', i) };
      if (typeof z.land.code !== 'string' || !/^[A-Z]{2}$/.test(z.land.code) || !['kaeufer_paypal', 'karte', 'adresse'].includes(z.land.quelle)) return F('land');
    }
    // Texte mit Wertfilter (zweite Verteidigung, Vertrag 4.4)
    if (z.artikel !== undefined) {
      if (typeof z.artikel !== 'string' || punkte(z.artikel) > 80) return F('artikel');
      const f = wertfilter(z.artikel, FILTER_ALLE);
      if (f.treffer > 0 || f.gekappt) { nachgefiltert++; k.artikel = f.text; }
    }
    if (z.rechnung_nr !== undefined) {
      if (typeof z.rechnung_nr !== 'string' || punkte(z.rechnung_nr) > 40) return F('rechnung_nr');
      if (wertfilter(z.rechnung_nr, ['regex_email']).treffer > 0) { nachgefiltert++; delete k.rechnung_nr; }
    }
    // Zusatzspalten
    if (z.zusatz !== undefined) {
      if (!istObj(z.zusatz)) return F('zusatz');
      const schluessel = Object.keys(z.zusatz);
      if (schluessel.length > maxSchluessel || schluessel.some((s) => s.length > 60)) return F('zusatz');
      const neu = {};
      for (const s of schluessel) {
        const typ = spalten && Object.hasOwn(spalten, s) ? spalten[s] : null;
        if (!typ) return { ok: false, fehler: unbekannt('zusatz', i) }; // nicht in der Positivliste des Profils: ablehnen, nie streichen
        const w = zusatzWert(typ, z.zusatz[s]);
        if (!w.ok) return F('zusatz');
        if (w.nachgefiltert) nachgefiltert++;
        neu[s] = w.wert;
      }
      k.zusatz = neu;
    }
    // WAEHRUNG_STELLEN setzt die Formprüfung selbst (vor dem Plan); STATUS_* gehen in der Rangfolge vor, niedrigere Codes weichen (keine Regel ändert den Code)
    const st = waehrungsStellen(z.waehrung);
    if (st && st.pruefen && k.pruefen !== 'STATUS_FEHLT' && k.pruefen !== 'STATUS_UNBEKANNT') k.pruefen = 'WAEHRUNG_STELLEN';
    if (k.pruefen === null) delete k.pruefen;
    aus.push(k);
  }
  return { ok: true, zeilen: aus, werte_nachgefiltert: nachgefiltert };
}

// ── Anfragen ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const BASIS = ['userId', 'token', 'anfrage_id', 'aktion']; // userId und token setzt der Router aus dem geprüften Token
const VORSCHAU = ['plattform', 'konto_ref', 'profil_id', 'profil_version', 'datei_sha256', 'datei_groesse', 'tag', 'teil', 'teile', 'zeilen', 'summen_app', 'zeitzone_datei', 'auszahlungen', 'zusatz_version', 'spalten', 'saldo_vor_cent', 'pruefstufe', 'kopf_quelle'];
const BUCHEN = [...VORSCHAU, 'original', 'tage_erwartet', 'zeitraum', 'tage_ausnehmen', 'bestaetigungen', 'zeilen_gesamt', 'app_version', 'kern_version'];
const FELDER = {
  vorschau: VORSCHAU,
  buchen: BUCHEN,
  nachtrag: ['plattform', 'konto_ref', 'import_id', 'tag', 'z', 'bestritten', 'bestaetigungen'],
  auszahlung_bank: ['plattform', 'konto_ref', 'auszahlung_ref', 'bank', 'zugeordnet_durch', 'nutzer_bestaetigt'],
  monat_vollstaendig: ['plattform', 'konto_ref', 'monat', 'vollstaendig', 'import_ids', 'offene_punkte_bestaetigt'],
  zurueckziehen: ['plattform', 'konto_ref', 'import_id', 'tag', 'grund'],
  einstellungen: ['plattform', 'original_archiv', 'hinweis_version', 'erinnerung_mail', 'erinnerung_hinweis_version', 'erinnerung_hinweis_gesehen', 'ku_13b_hinweis_bestaetigt', 'ku_13b_hinweis_version', 'ungeprueft_hinweis_bestaetigt', 'ungeprueft_hinweis_version',
    'regeln_setzen', 'regeln_loeschen', 'konto_ref_liste'],
};
export const AKTIONEN = Object.freeze(Object.keys(FELDER));
const PFLICHT = {
  vorschau: ['plattform', 'profil_id', 'profil_version', 'datei_sha256', 'datei_groesse', 'tag', 'zeilen', 'summen_app', 'zusatz_version', 'spalten'],
  buchen: ['plattform', 'profil_id', 'profil_version', 'datei_sha256', 'datei_groesse', 'tag', 'zeilen', 'summen_app', 'zusatz_version', 'spalten', 'original', 'tage_erwartet', 'zeitraum', 'zeilen_gesamt', 'app_version', 'kern_version'],
  nachtrag: ['plattform', 'import_id', 'tag', 'z', 'bestritten'],
  auszahlung_bank: ['plattform', 'auszahlung_ref', 'bank', 'zugeordnet_durch', 'nutzer_bestaetigt'],
  monat_vollstaendig: ['plattform', 'monat', 'vollstaendig', 'import_ids'],
  zurueckziehen: ['plattform', 'import_id', 'tag'],
  einstellungen: [],
};
const PLATTFORM_FELDER = ['original_archiv', 'hinweis_version', 'ku_13b_hinweis_bestaetigt', 'ku_13b_hinweis_version', 'ungeprueft_hinweis_bestaetigt', 'ungeprueft_hinweis_version', 'regeln_setzen', 'regeln_loeschen', 'konto_ref_liste'];
const KONTO_FELDER = ['erinnerung_mail', 'erinnerung_hinweis_version', 'erinnerung_hinweis_gesehen'];

const text = (s, max) => typeof s === 'string' && s.length >= 1 && s.length <= max;

function summenAppPruefen(m) {
  if (!istObj(m)) return fe('FORM', 'summen_app');
  for (const [key, v] of Object.entries(m)) {
    if (!istObj(v)) return fe('FORM', 'summen_app');
    if (nurSchluessel(v, ['n', 'brutto_cent', 'gebuehr_cent', 'netto_cent']) !== undefined) return unbekannt('summen_app');
    void key;
  }
  return null;
}
function spaltenPruefen(s) {
  if (!istObj(s)) return fe('FORM', 'spalten');
  if (nurSchluessel(s, ['gesamt', 'rollen', 'zusatz', 'ignoriert', 'zusatz_verworfen', 'kopf_sha256']) !== undefined) return unbekannt('spalten');
  for (const f of ['gesamt', 'rollen', 'zusatz', 'ignoriert', 'zusatz_verworfen']) if (!ganz(s[f]) || s[f] < 0) return fe('FORM', 'spalten');
  if (typeof s.kopf_sha256 !== 'string' || !HEX64.test(s.kopf_sha256)) return fe('FORM', 'spalten');
  if (s.gesamt !== s.rollen + s.zusatz + s.ignoriert) return fe('FORM', 'spalten'); // Vertrag 4.5: gesamt = rollen + zusatz + ignoriert
  return null;
}
function auszahlungenPruefen(l) {
  if (!Array.isArray(l) || l.length > AUSZAHLUNGEN_MAX) return fe('FORM', 'auszahlungen');
  for (const a of l) {
    if (!istObj(a)) return fe('FORM', 'auszahlungen');
    if (nurSchluessel(a, ['auszahlung_ref', 'datum', 'betrag_cent', 'waehrung']) !== undefined) return unbekannt('auszahlungen');
    if (typeof a.auszahlung_ref !== 'string' || !REF.test(a.auszahlung_ref) || !istTag(a.datum) || !ganz(a.betrag_cent) || Math.abs(a.betrag_cent) > BETRAG_MAX || typeof a.waehrung !== 'string' || !/^[A-Z]{3}$/.test(a.waehrung)) return fe('FORM', 'auszahlungen');
  }
  return null;
}
function tageListe(l, feld) {
  if (!Array.isArray(l) || l.length > TAGE_MAX || l.some((t) => !istTag(t))) return fe('FORM', feld);
  return null;
}
function bestaetigungenPruefen(b) {
  if (!istObj(b)) return fe('FORM', 'bestaetigungen');
  if (nurSchluessel(b, ['gebuehr_steuerart', 'einnahme_fehlt', 'erstattung_tag', 'rueckbuchungen', 'einnahme_satz']) !== undefined) return unbekannt('bestaetigungen');
  if (einnahmeSatzFormFehler(b.einnahme_satz) !== null) return fe('FORM', 'bestaetigungen'); // Vertrag v8: Satzfrage (Wert und Fassung aus fester Liste)
  if (b.gebuehr_steuerart !== undefined) {
    const g = b.gebuehr_steuerart;
    if (!istObj(g)) return fe('FORM', 'bestaetigungen');
    if (nurSchluessel(g, ['wert', 'hinweis_version', 'gebuehr_summe_cent']) !== undefined) return unbekannt('bestaetigungen');
    if (!STEUERARTEN.includes(g.wert) || !text(g.hinweis_version, 40) || !ganz(g.gebuehr_summe_cent) || g.gebuehr_summe_cent < 0) return fe('FORM', 'bestaetigungen');
  }
  for (const f of ['einnahme_fehlt', 'erstattung_tag']) if (b[f] !== undefined && typeof b[f] !== 'boolean') return fe('FORM', 'bestaetigungen');
  if (b.rueckbuchungen !== undefined) {
    if (!Array.isArray(b.rueckbuchungen) || b.rueckbuchungen.length > 40) return fe('FORM', 'bestaetigungen');
    for (const r of b.rueckbuchungen) {
      if (!istObj(r)) return fe('FORM', 'bestaetigungen');
      if (nurSchluessel(r, ['z', 'bestritten']) !== undefined) return unbekannt('bestaetigungen');
      if (typeof r.z !== 'string' || !HEX32.test(r.z) || !(r.bestritten === true || r.bestritten === false || r.bestritten === null)) return fe('FORM', 'bestaetigungen');
    }
  }
  return null;
}
// Zeilen der Datei, die die App nicht lesen konnte (Version 6 Abschnitt 2a, lokal_pruefen): nur Zahl, Zeilennummer und Code, nie Inhalt (Vertrag v7 Nachtrag 02.12.2026)
export const NICHT_GELESEN_MAX = 400;
function lokalNichtGelesenPruefen(l) {
  if (!istObj(l)) return fe('FORM', 'lokal_nicht_gelesen');
  if (nurSchluessel(l, ['anzahl', 'zeilen']) !== undefined) return unbekannt('lokal_nicht_gelesen');
  if (!ganz(l.anzahl) || l.anzahl < 0 || l.anzahl > 10 ** 7 || !Array.isArray(l.zeilen) || l.zeilen.length > NICHT_GELESEN_MAX || l.zeilen.length > l.anzahl) return fe('FORM', 'lokal_nicht_gelesen');
  for (const x of l.zeilen) {
    if (!istObj(x) || nurSchluessel(x, ['zeile_nr', 'code']) !== undefined) return fe('FORM', 'lokal_nicht_gelesen');
    if (!ganz(x.zeile_nr) || x.zeile_nr < 1 || x.zeile_nr > 10 ** 7 || !LOKAL_CODES.includes(x.code)) return fe('FORM', 'lokal_nicht_gelesen');
  }
  return null;
}
function originalPruefen(o) {
  if (!istObj(o)) return fe('FORM', 'original');
  if (nurSchluessel(o, ['modus', 'original_sha256', 'archiv_sha256', 'archiv_pfad', 'archiv_groesse']) !== undefined) return unbekannt('original');
  if (o.modus !== 'kontolux' && o.modus !== 'selbst') return fe('FORM', 'original');
  if (typeof o.original_sha256 !== 'string' || !HEX64.test(o.original_sha256)) return fe('FORM', 'original');
  if (o.archiv_sha256 !== undefined && (typeof o.archiv_sha256 !== 'string' || !HEX64.test(o.archiv_sha256))) return fe('FORM', 'original');
  if (o.archiv_pfad !== undefined && (typeof o.archiv_pfad !== 'string' || o.archiv_pfad.length > 200)) return fe('FORM', 'original');
  if (o.archiv_groesse !== undefined && (!ganz(o.archiv_groesse) || o.archiv_groesse < 0)) return fe('FORM', 'original');
  return null;
}
function regelPruefen(r, plattform, tab = PLATTFORMEN) {
  if (!istObj(r)) return false;
  if (nurSchluessel(r, ['regel_id', 'ziel', 'art_roh', 'vorzeichen', 'profil_id', 'profil_version']) !== undefined) return false;
  return typeof r.regel_id === 'string' && /^[0-9a-f]{24}$/.test(r.regel_id) && REGEL_ZIELE.includes(r.ziel) && typeof r.art_roh === 'string' && r.art_roh.length <= 60 && /^[a-z0-9 _./:-]*$/.test(r.art_roh)
    && ['+', '-', '0'].includes(r.vorzeichen) && r.profil_id === tab[plattform] && ganz(r.profil_version) && r.profil_version >= 1
    // Version 6, M2: Wiederverkäufer (Digistore24, CopeCart): keine Regel mit Ziel verkauf oder erstattung (kein Einnahme- oder Korrekturbeleg, bis die Verknüpfung mit der Gutschrift gebaut ist)
    && !(Object.hasOwn(PROFIL_V6_NACH_ID, r.profil_id) && PROFIL_V6_NACH_ID[r.profil_id].wiederverkaeufer === true && (r.ziel === 'verkauf' || r.ziel === 'erstattung'));
}

/**
 * Prüft eine Anfrage vollständig (Positivliste der Felder, Typen, Zeilen). Ergebnis { ok: true, aktion, anfrage (bereinigte Kopie: Zeilen mit WAEHRUNG_STELLEN, Standardwerte),
 * werte_nachgefiltert } oder { ok: false, fehler: { code, feld?, zeile? } }. Der Router hat userId und token gesetzt.
 */
export function anfrageFormPruefen(body, opts = {}) {
  const tab = opts && opts.ungeprueft === true ? PLATTFORMEN_ALLE : PLATTFORMEN; // Version 6: Freigabe der fünf ungeprüften Profile (Schalter, Standard aus)
  if (!istObj(body)) return { ok: false, fehler: fe('FORM', 'body') };
  const aktion = body.aktion;
  // Klärungsweg P5b (Vertrag v7): die Aktionen zeile_vorschau, zeile_entscheiden und zeilen_ausnehmen gibt es nur bei eingeschaltetem Schalter bericht_zeilen_entscheiden (opts.zeilen); sonst AKTION_UNBEKANNT wie in v6
  const zeilenAktion = opts && opts.zeilen === true && typeof aktion === 'string' && AKTIONEN_ZEILEN.includes(aktion) && (aktion !== 'zeile_zuruecknehmen' || opts.einzel === true); // PHASE2-L2 Punkt 3: Einzelrücknahme nur mit Schalter p5b_einzelruecknahme
  if (typeof aktion !== 'string' || (!Object.hasOwn(FELDER, aktion) && !zeilenAktion)) return { ok: false, fehler: fe('AKTION_UNBEKANNT') };
  // Nachlesung BS (Auftrag 3): buchen kennt lokal_nicht_gelesen nur mit eingeschaltetem bericht_zeilen_entscheiden; sonst SCHLUESSEL_UNBEKANNT wie in v6
  const schluessel = [...BASIS, ...(zeilenAktion ? FELDER_ZEILEN_AKTIONEN[aktion] : FELDER[aktion]), ...(aktion === 'buchen' && opts && opts.zeilen === true ? ['lokal_nicht_gelesen'] : [])];
  const fremd = nurSchluessel(body, schluessel);
  if (fremd !== undefined) return { ok: false, fehler: unbekannt(feldName(fremd)) };
  const nein = (fehler) => ({ ok: false, fehler });
  if (typeof body.anfrage_id !== 'string' || !ANFRAGE_ID.test(body.anfrage_id)) return nein(fe('FORM', 'anfrage_id'));
  for (const f of (zeilenAktion ? PFLICHT_ZEILEN_AKTIONEN[aktion] : PFLICHT[aktion])) if (body[f] === undefined || body[f] === null) return nein(fe('FORM', f));
  const a = { ...body };
  if (aktion !== 'einstellungen') {
    if (typeof a.plattform !== 'string' || !Object.hasOwn(tab, a.plattform)) return nein(fe('FORM', 'plattform'));
    if (a.konto_ref === undefined) a.konto_ref = 'standard';
    if (typeof a.konto_ref !== 'string' || !KONTO_REF.test(a.konto_ref)) return nein(fe('FORM', 'konto_ref'));
  }
  let nachgefiltert = 0;
  if (aktion === 'vorschau' || aktion === 'buchen') {
    if (!Array.isArray(a.zeilen) || a.zeilen.length > ZEILEN_MAX) return nein(fe('FORM', 'zeilen'));
    if (a.profil_id !== tab[a.plattform]) return nein(fe('FORM', 'profil_id'));
    if (!ganz(a.profil_version) || a.profil_version < 1) return nein(fe('FORM', 'profil_version'));
    // Version 6 (Vertrag 4.9, 7.1): der Worker hält die Prüfstufe und die Kopfherkunft je Profil; die Anfrage muss sie wiederholen (Abweichung ist FORM, kein stilles Annehmen).
    // Stripe und PayPal: kein Feld nötig (v5); pruefstufe 'geprueft' ist erlaubt, 'ungeprueft' und kopf_quelle sind es nicht.
    const v6 = Object.hasOwn(PROFIL_V6_NACH_ID, a.profil_id) ? PROFIL_V6_NACH_ID[a.profil_id] : null;
    if (v6) {
      if (a.pruefstufe !== v6.pruefstufe) return nein(fe('FORM', 'pruefstufe'));
      if (a.kopf_quelle !== v6.kopf_quelle) return nein(fe('FORM', 'kopf_quelle'));
      if (a.profil_version !== v6.profil_version) return nein(fe('FORM', 'profil_version'));
    } else {
      if (a.pruefstufe !== undefined && a.pruefstufe !== 'geprueft') return nein(fe('FORM', 'pruefstufe'));
      if (a.kopf_quelle !== undefined) return nein(fe('FORM', 'kopf_quelle'));
    }
    if (typeof a.datei_sha256 !== 'string' || !HEX64.test(a.datei_sha256)) return nein(fe('FORM', 'datei_sha256'));
    if (!ganz(a.datei_groesse) || a.datei_groesse < 0) return nein(fe('FORM', 'datei_groesse'));
    if (!istTag(a.tag)) return nein(fe('FORM', 'tag'));
    if (a.teil === undefined) a.teil = 1;
    if (a.teile === undefined) a.teile = 1;
    if (!ganz(a.teile) || a.teile < 1 || a.teile > 200) return nein(fe('FORM', 'teile'));
    if (!ganz(a.teil) || a.teil < 1 || a.teil > a.teile) return nein(fe('FORM', 'teil'));
    if (a.zeitzone_datei !== undefined && a.zeitzone_datei !== 'utc' && a.zeitzone_datei !== 'europe_berlin') return nein(fe('FORM', 'zeitzone_datei'));
    if (!ganz(a.zusatz_version) || a.zusatz_version < 1 || !ZUSATZ_VERSIONEN.includes(a.zusatz_version)) return nein(fe('FORM', 'zusatz_version'));
    const s = summenAppPruefen(a.summen_app); if (s) return nein(s);
    const sp = spaltenPruefen(a.spalten); if (sp) return nein(sp);
    if (a.auszahlungen !== undefined) { const f = auszahlungenPruefen(a.auszahlungen); if (f) return nein(f); }
    if (a.saldo_vor_cent !== undefined && (!istObj(a.saldo_vor_cent) || Object.entries(a.saldo_vor_cent).some(([w, v]) => !/^[A-Z]{3}$/.test(w) || !ganz(v) || Math.abs(v) > BETRAG_MAX))) return nein(fe('FORM', 'saldo_vor_cent'));
    if (aktion === 'buchen') {
      const o = originalPruefen(a.original); if (o) return nein(o);
      const te = tageListe(a.tage_erwartet, 'tage_erwartet'); if (te) return nein(te);
      if (a.tage_erwartet.length === 0 || !a.tage_erwartet.includes(a.tag)) return nein(fe('FORM', 'tage_erwartet'));
      if (!istObj(a.zeitraum) || nurSchluessel(a.zeitraum, ['von', 'bis']) !== undefined) return nein(istObj(a.zeitraum) ? unbekannt('zeitraum') : fe('FORM', 'zeitraum'));
      if (!istTag(a.zeitraum.von) || !istTag(a.zeitraum.bis) || a.zeitraum.von > a.zeitraum.bis) return nein(fe('FORM', 'zeitraum'));
      if (a.tage_ausnehmen !== undefined) { const t = tageListe(a.tage_ausnehmen, 'tage_ausnehmen'); if (t) return nein(t); }
      if (a.bestaetigungen !== undefined) { const b = bestaetigungenPruefen(a.bestaetigungen); if (b) return nein(b); }
      if (!ganz(a.zeilen_gesamt) || a.zeilen_gesamt < 0) return nein(fe('FORM', 'zeilen_gesamt'));
      if (!text(a.app_version, 40)) return nein(fe('FORM', 'app_version'));
      if (!text(a.kern_version, 40)) return nein(fe('FORM', 'kern_version'));
      if (a.lokal_nicht_gelesen !== undefined) { const l = lokalNichtGelesenPruefen(a.lokal_nicht_gelesen); if (l) return nein(l); }
    }
    const z = zeilenFormPruefen(a.zeilen, { profil_id: a.profil_id, zusatz_version: a.zusatz_version, ungeprueft: opts && opts.ungeprueft === true });
    if (!z.ok) return nein(z.fehler);
    a.zeilen = z.zeilen;
    nachgefiltert = z.werte_nachgefiltert;
  } else if (zeilenAktion) {
    const f = zeilenAnfragePruefen(aktion, a, { HEX32, istTag, bestaetigungenPruefen });
    if (f) return nein(f);
  } else if (aktion === 'nachtrag') {
    if (typeof a.import_id !== 'string' || !HEX32.test(a.import_id)) return nein(fe('FORM', 'import_id'));
    if (!istTag(a.tag)) return nein(fe('FORM', 'tag'));
    if (typeof a.z !== 'string' || !HEX32.test(a.z)) return nein(fe('FORM', 'z'));
    if (a.bestritten !== true && a.bestritten !== false) return nein(fe('FORM', 'bestritten'));
    if (a.bestaetigungen !== undefined) {
      if (!istObj(a.bestaetigungen)) return nein(fe('FORM', 'bestaetigungen'));
      if (nurSchluessel(a.bestaetigungen, ['erstattung_tag']) !== undefined) return nein(unbekannt('bestaetigungen'));
      if (typeof a.bestaetigungen.erstattung_tag !== 'boolean') return nein(fe('FORM', 'bestaetigungen'));
    }
  } else if (aktion === 'zurueckziehen') {
    if (typeof a.import_id !== 'string' || !HEX32.test(a.import_id)) return nein(fe('FORM', 'import_id'));
    if (!istTag(a.tag)) return nein(fe('FORM', 'tag'));
    // optional (Paket Bericht-Storno, BI N3): Grund des Rückzugs wie beim Kassen-Storno 5 bis 300 Zeichen (nach Trim), keine Steuerzeichen; steht als storno_grund am Gegenbeleg
    if (a.grund !== undefined && (typeof a.grund !== 'string' || a.grund.trim().length < 5 || a.grund.trim().length > 300 || /[\u0000-\u001f\u007f]/.test(a.grund))) return nein(fe('FORM', 'grund'));
  } else if (aktion === 'auszahlung_bank') {
    if (typeof a.auszahlung_ref !== 'string' || !REF.test(a.auszahlung_ref)) return nein(fe('FORM', 'auszahlung_ref'));
    if (!istObj(a.bank)) return nein(fe('FORM', 'bank'));
    if (nurSchluessel(a.bank, ['datum', 'betrag_cent', 'fingerabdruck']) !== undefined) return nein(unbekannt('bank'));
    if (!istTag(a.bank.datum) || !ganz(a.bank.betrag_cent) || Math.abs(a.bank.betrag_cent) > BETRAG_MAX || typeof a.bank.fingerabdruck !== 'string' || !/^[A-Za-z0-9]{1,32}$/.test(a.bank.fingerabdruck)) return nein(fe('FORM', 'bank'));
    if (a.zugeordnet_durch !== 'automatisch' && a.zugeordnet_durch !== 'nutzer') return nein(fe('FORM', 'zugeordnet_durch'));
    if (a.nutzer_bestaetigt !== true) return nein(fe('FORM', 'nutzer_bestaetigt'));
  } else if (aktion === 'monat_vollstaendig') {
    if (typeof a.monat !== 'string' || !MONAT.test(a.monat)) return nein(fe('FORM', 'monat'));
    if (typeof a.vollstaendig !== 'boolean') return nein(fe('FORM', 'vollstaendig'));
    if (!Array.isArray(a.import_ids) || a.import_ids.length > 10 || a.import_ids.some((x) => typeof x !== 'string' || !HEX32.test(x))) return nein(fe('FORM', 'import_ids'));
    if (a.offene_punkte_bestaetigt !== undefined && a.offene_punkte_bestaetigt !== true) return nein(fe('FORM', 'offene_punkte_bestaetigt'));
  } else if (aktion === 'einstellungen') {
    const gesetzt = FELDER.einstellungen.filter((f) => f !== 'plattform' && body[f] !== undefined);
    if (!gesetzt.length) return nein(fe('FORM', 'einstellungen'));
    if (gesetzt.some((f) => PLATTFORM_FELDER.includes(f))) {
      if (typeof a.plattform !== 'string' || !Object.hasOwn(tab, a.plattform)) return nein(fe('FORM', 'plattform'));
    } else if (a.plattform !== undefined && (typeof a.plattform !== 'string' || !Object.hasOwn(tab, a.plattform))) return nein(fe('FORM', 'plattform'));
    if (a.original_archiv !== undefined) {
      if (a.original_archiv !== 'kontolux' && a.original_archiv !== 'selbst') return nein(fe('FORM', 'original_archiv'));
      if (!text(a.hinweis_version, 40)) return nein(fe('FORM', 'hinweis_version'));
    } else if (a.hinweis_version !== undefined) return nein(fe('FORM', 'hinweis_version'));
    if (a.ku_13b_hinweis_bestaetigt !== undefined) {
      if (a.ku_13b_hinweis_bestaetigt !== true) return nein(fe('FORM', 'ku_13b_hinweis_bestaetigt'));
      if (!text(a.ku_13b_hinweis_version, 40)) return nein(fe('FORM', 'ku_13b_hinweis_version'));
    } else if (a.ku_13b_hinweis_version !== undefined) return nein(fe('FORM', 'ku_13b_hinweis_version'));
    // Version 6: Opt-in für ungeprüfte Profile (nur true, nur Fassungen aus der festen Liste, nur für die fünf Plattformen)
    if (a.ungeprueft_hinweis_bestaetigt !== undefined) {
      if (a.ungeprueft_hinweis_bestaetigt !== true) return nein(fe('FORM', 'ungeprueft_hinweis_bestaetigt'));
      if (typeof a.ungeprueft_hinweis_version !== 'string' || !UNGEPRUEFT_FASSUNGEN.includes(a.ungeprueft_hinweis_version)) return nein(fe('FORM', 'ungeprueft_hinweis_version'));
      if (!Object.hasOwn(PLATTFORMEN_V6, a.plattform)) return nein(fe('FORM', 'ungeprueft_hinweis_bestaetigt'));
    } else if (a.ungeprueft_hinweis_version !== undefined) return nein(fe('FORM', 'ungeprueft_hinweis_version'));
    if (a.erinnerung_mail !== undefined && typeof a.erinnerung_mail !== 'boolean') return nein(fe('FORM', 'erinnerung_mail'));
    if (a.erinnerung_hinweis_version !== undefined && (typeof a.erinnerung_hinweis_version !== 'string' || a.erinnerung_hinweis_version.length > 40 || !Object.hasOwn(ERINNERUNG_FASSUNGEN, a.erinnerung_hinweis_version))) return nein(fe('FORM', 'erinnerung_hinweis_version'));
    if (a.erinnerung_mail === true && a.erinnerung_hinweis_version === undefined) return nein(fe('FORM', 'erinnerung_hinweis_version'));
    if (a.erinnerung_mail === undefined && a.erinnerung_hinweis_version !== undefined) return nein(fe('FORM', 'erinnerung_hinweis_version')); // ohne Schalter wirkungslos
    if (a.erinnerung_hinweis_gesehen !== undefined && a.erinnerung_hinweis_gesehen !== true) return nein(fe('FORM', 'erinnerung_hinweis_gesehen'));
    if (a.regeln_setzen !== undefined && (!Array.isArray(a.regeln_setzen) || a.regeln_setzen.length > 50)) return nein(fe('FORM', 'regeln_setzen'));
    if (a.regeln_setzen !== undefined) for (const r of a.regeln_setzen) if (!regelPruefen(r, a.plattform, tab)) return nein(istObj(r) && nurSchluessel(r, ['regel_id', 'ziel', 'art_roh', 'vorzeichen', 'profil_id', 'profil_version']) !== undefined ? unbekannt('regeln_setzen') : fe('FORM', 'regeln_setzen'));
    if (a.regeln_loeschen !== undefined && (!Array.isArray(a.regeln_loeschen) || a.regeln_loeschen.length > 50 || a.regeln_loeschen.some((x) => typeof x !== 'string' || !/^[0-9a-f]{24}$/.test(x)))) return nein(fe('FORM', 'regeln_loeschen'));
    if (a.konto_ref_liste !== undefined && (!Array.isArray(a.konto_ref_liste) || a.konto_ref_liste.length < 1 || a.konto_ref_liste.length > 5 || a.konto_ref_liste.some((x) => typeof x !== 'string' || !KONTO_REF.test(x)))) return nein(fe('FORM', 'konto_ref_liste'));
  }
  return { ok: true, aktion, anfrage: a, werte_nachgefiltert: nachgefiltert };
}

export const KONTO_FELDER_EINSTELLUNGEN = KONTO_FELDER;
export const PLATTFORM_FELDER_EINSTELLUNGEN = PLATTFORM_FELDER;
