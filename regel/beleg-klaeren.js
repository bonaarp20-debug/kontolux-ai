// regel/beleg-klaeren.js: Klärungsweg P2 (Projekt Integrationen, Konzept docs/integrationen-analyse/BO-klaerungsweg-konzept.md, Abschnitt 2 und P2; Vertrag docs/klaerung-p2-vertrag.md).
// Nutzeraktion POST /migration { aktion: 'beleg_klaeren', anfrage_id, beleg_id, update_time?, angaben, bestaetigt: true } (Speicherweg des Klärungsdialogs, Variante E).
// Der Nutzer bestätigt für einen offenen Webhook-Beleg (Mischbestellung 'gemischt', Satz offen, Satz weicht ab) die Beträge je Satz (19 und 7 %) und das Datum. Der Worker traut dem
// Browser nur diese Angaben und prüft alles selbst: Besitz (Pfad users/{geprüfte UID}), Schalter 'klaerungsdialog' (fehlt oder nicht lesbar = aus, 503), Beleg offen und klärbar
// (Einnahme, Quelle ohne Wiederverkäufer, Inland, Euro, keine USt-IdNr., Plattformdaten mit gültiger Signatur), Summe gleich Brutto auf den Cent, Rundung höchstens 1 Cent je Satz,
// Satzliste am Tag (19/7), Datum (Berliner Tag, nicht in der Zukunft), Status Regelbesteuerung am Leistungstag, Kern-Ergebnis (normalisiereEingabe plus validiereBeleg streng, keine
// Blocker), Festschreibung (neu und alt). Nichts wird geraten: fehlt etwas, bleibt der Beleg offen und nichts wird geschrieben.
// Geschrieben wird in EINEM Schreibvorgang mit updateTime-Vorbedingung: steuer (Positionen je Satz, Muster Kassenbuch und Variante B, Beleg-Steuerwahl inland_19), schema_version 2, die
// Altfelder mwst_satz ('gemischt' bei mehreren Sätzen, kassenbelegAltfelder), betrag_netto, datum (Rechnungsdatum, für den Drift-Wächter), buchungstext (Offen-Hinweis ersetzt durch den
// Vermerk 'Von dir bestätigt am ...'), ust_unklar gelöscht, legacy_hash neu; dazu im selben commit der Audit-Eintrag (Aktion beleg_klaeren, nur IDs und Zähler).
// Daten für die Rücknahme: steuer.migration.klaerung { art 'klaerungsdialog', legacy_vorher { mwst_satz, betrag_netto, datum, ust_unklar, buchungstext }, vorher_schema_version, vorher_steuer }.
// Die Gegenaktion ist beleg_klaerung_zuruecknehmen (unten, Vertrag Abschnitt 11). Der Steuerkern wird nicht geändert.
import * as Steuerkern from '../steuerkern/index.js';
import {
  antwort, fehlerAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, featureAusAntwort, jetztIso, schichtFuer, regelFehler,
  listeAlle, ANFRAGE_ID_MUSTER, FEATURE_KLAERUNGSDIALOG, FEATURE_K3_NULL_TEIL, FEATURE_STEUERFREI_SPENDE,
} from './gemeinsam.js';
import { schreibe, FirestoreFehler, BudgetFehler, zeitstempel } from './firestore.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { aktuellPfad } from './steuerprofil.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { legacyHash } from './drift.js';
import { klaerungsGrundlage, klaerungEingabe } from './klaerung.js';
import { altFestMonate, altMonateSperren } from './klaerung-altmonat.js';
import { saetzeAm } from './mischsatz-b.js';
import { istFremdwaehrungstext } from './erstattung-korrektur.js';
import { plattformDatenDesBelegs } from './plattform-signatur.js';
import { berichtSammelbelegPruefen, sammelbelegAktiv, sammelbelegDoppelt, istBerichtPraefix, GESPERRT_GRUENDE, DOPPELT_HINWEIS } from './klaerung-bericht.js';
import { STEUERARTEN, ANBIETER_LAND } from './plattformbericht-plan.js';
import { FEATURE_GLOBAL_E, GLOBAL_E_JA_TEXT, GLOBAL_E_JA_TEXT_W9, ohneGlobalEHinweis, globalEFremd } from './global-e.js'; // Phase 2 Global-e
const PROFIL_VON_PLATTFORM = Object.freeze({ stripe: 'stripe_payout_itemized', paypal: 'paypal_aktivitaet' }); // Sitz des Anbieters je Plattform (Daten des Plans)

export const BELEG_KLAEREN_AKTION = 'beleg_klaeren';
export const KLAERUNG_ART = 'klaerungsdialog';
export const ZURUECK_AKTION = 'beleg_klaerung_zuruecknehmen';
const DOK_ID_MUSTER = /^[A-Za-z0-9_.-]{1,200}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const SCHLUESSEL = ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'angaben', 'bestaetigt', 'modus', 'versand', 'nur_nutzerwerte', 'ku_warnung_bestaetigt', 'abweichung_bestaetigt', 'datum_abweichung_bestaetigt', 'land_unbekannt_bestaetigt', 'einzelbelege_ok', 'doppelt_anderer_verkauf_bestaetigt', 'anbieter_ausland_bestaetigt', 'token']; // token setzt der Router bei jedem geschützten Pfad
const ANGABEN_SCHLUESSEL = ['rechnungsdatum', 'leistungsdatum', 'positionen', 'ku_einnahme', 'kategorie', 'gebuehr_steuerart'];
// Phase 2 W6 (K3-W, BP-k3 4.1, Schalter k3_null_teil, fehlt = aus): 0-%-Teil einer Bestellung als eigener Beleg <id>_n0 (Mehrzweck-Gutschein § 3 Abs. 15 UStG oder § 12 Abs. 3 UStG)
const K3_SCHLUESSEL = ['mehrzweck_bestaetigt', 'paragraf_12_3_bestaetigt', 'einloesung_ueber_verkauf_bestaetigt']; // Integration CS S-7: Bestätigung „Gutscheine außerhalb verkauft“
// Phase 2 W9 (K7, CK L2, Kern -30 K1.4, Schalter ausland_ware, fehlt = aus): „Ware ins Ausland“ (ig. Lieferung Kz 41, Ausfuhr Kz 43), nur Regelbesteuerung, mit Pflichtbestätigungen
const AW_SCHLUESSEL = ['nachweis_bestaetigt', 'zm_bestaetigt', 'global_e_bestaetigt']; // CU S-1: global_e_bestaetigt nur an Belegen mit Global-e-Marke verdacht
const AW_ANGABEN = ['art', 'land', 'kunde_ust_id', 'eigene_ust_id', 'betrag_cent'];
export const FEATURE_AUSLAND_WARE = 'ausland_ware';
const AW_ARTEN = Object.freeze({
  ig_lieferung: { steuerfall: 'A_IG_LIEFERUNG', kz: 41, nachweis: 'gelangensnachweis', lage: 'eu', text: 'steuerfreie Lieferung in ein anderes EU-Land (Kz 41), Gelangensnachweis liegt vor, Zusammenfassende Meldung gibst du ab' },
  ausfuhr: { steuerfall: 'A_AUSFUHR', kz: 43, nachweis: 'ausfuhrnachweis', lage: 'drittland', text: 'steuerfreie Ausfuhr (Kz 43), Ausfuhrnachweis liegt vor' },
});
const USTID_TEXT = /^[A-Za-z0-9 .-]{4,20}$/;
const ustIdNorm = (x) => String(x).replace(/[\s.\-]/g, '').toUpperCase();
const UST_ID_EU_FORMAT = /^(AT|BE|BG|CY|CZ|DK|EE|EL|ES|FI|FR|HR|HU|IE|IT|LT|LU|LV|MT|NL|PL|PT|RO|SE|SI|SK|XI)[0-9A-Z+*]{2,12}$/; // gleich Kern wirkung.js UST_ID_EU (Paritätstest p2-w9)
const KANAL_EINLOESUNG = 'gutschein_einloesung'; // Kern K2.1 (tabellen.js KANAL_GUTSCHEIN_EINLOESUNG)
const NULL_ARTEN = Object.freeze({ gutschein_mehrzweck: { steuerwahl: 'gutschein_mehrzweck', steuerfall: 'A_GUTSCHEIN_MEHRZWECK', text: 'Gutschein-Verkauf (Mehrzweck)', wirkung: 'keine_voranmeldung' }, paragraf_12_3: { steuerwahl: 'inland_0_pv', steuerfall: 'A_INLAND_0_PV', text: 'Verkauf mit 0 % nach § 12 Abs. 3 UStG', wirkung: 'kz_87' },
  // PHASE2-L2 K2.4 (CK L5, Schalter steuerfrei_spende zusätzlich zu k3_null_teil): steuerfreier Umsatz nach § 4 Nr. 8 bis 29 UStG (Kz 48, Kern steuerfrei48Fehlt), nur mit Nummer und Bestätigung
  steuerfrei_4_8_29: { steuerwahl: 'steuerfrei_4_8_29', steuerfall: 'A_STEUERFREI_4_8_29', text: 'Steuerfreier Umsatz nach § 4 Nr. 8 bis 29 UStG', wirkung: 'kz_48', k24: true },
  // Durchlaufende Spende (§ 10 Abs. 1 S. 5 UStG, UStAE 10.4 Abs. 1-2; § 4 Abs. 3 S. 2 EStG): kein eigener Beleg; der Teil scheidet aus (Original gekürzt), nur mit beiden Bestätigungen
  spende_durchlaufend: { steuerwahl: null, steuerfall: null, text: 'Durchlaufende Spende', wirkung: 'keine', k24: true, durchlaufend: true },
});
const K24_SCHLUESSEL = ['steuerfrei_bestaetigt', 'spende_name_betrag_bekannt', 'spende_kein_eigener_anspruch']; // PHASE2-L2 K2.4
export const SPENDE_TEXT_VERSION = 'k24-1'; // Fassung der zwei Bestätigungstexte (UStAE 10.4 Abs. 2 S. 1) im Dialog
const STEUERFREI_NUMMER = /^(8|9|1[0-9]|2[0-9])[a-z]?$/; // gleich Kern wirkung.js STEUERFREI_NUMMER
export const MEHRZWECK_TEXT_VERSION = 'k3-1'; // Fassung des Bestätigungstextes im Dialog (A5); steht mit dem Datum am Dokument (bestaetigung_mehrzweck, Kern K2.1)
export const geschwisterId = (id) => `${id}_n0`;
// P5a Teil 2: Steuerarten, die ein Gebührenbeleg aus dem Bericht beim Klären annimmt (Reverse Charge und UNKLAR nicht)
const GEBUEHR_STEUERARTEN = Object.freeze(['DE_UST_AUSGEWIESEN', 'STEUERFREI_LAUT_ANBIETER']);
// Klärungsweg P3: erlaubte Einnahme-Kategorien (nur Namen aus der Kategorieliste des Kerns, richtung 'einnahme'); Regelbesteuerung 19/7 %, Kleinunternehmer steuerfrei. Alles andere (auch OSS, Kasse, USt-Durchlauf) nie.
const KATEGORIEN_REGEL = Object.freeze({ 'Einnahmen 19%': 1900, 'Einnahmen 7%': 700 });
const KATEGORIE_KU = 'Einnahmen steuerfrei';
const istEinnahmeKategorie = (name) => Steuerkern.KATEGORIEN.some((k) => k.name === name && k.richtung === 'einnahme');
const POSITION_SCHLUESSEL = ['satz_bp', 'brutto_cent', 'ust_cent', 'netto_cent'];
const CENT_MAX = 1000000000;
// Quellen ohne Wiederverkäufer (Digistore24, CopeCart, Ablefy: eigene Frage, BM 2.2) und ohne SumUp (Kasse)
const QUELLEN = Object.freeze(['shopify_webhook', 'mollie_webhook', 'stripe_webhook', 'paypal_webhook']);
export const KLAER_QUELLEN = QUELLEN; // nur für diese Quellen läuft die Doppelt-Prüfung beim Webhook (andere Belege wären danach nicht klärbar)
// Offen-Gründe des Kerns, die diese Klärung auflöst (Satz fehlt, Satz mehrdeutig, Steuerfall nicht gewählt, Datum fehlt im Kern-Modus an)
const GRUENDE = Object.freeze(['satz_fehlt', 'mwst_keine_mehrdeutig', 'steuerfall_nicht_gewaehlt', 'datum_fehlt']);
const NIE_DETAILS = Object.freeze(['mahnung', 'fa_kategorie_mit_satz']);
const FORMAL = /^PF_(SCHEMA|STEUER|CENT|SUMME|BETRAG_ZU_GROSS|DATUM_FORMAT|SATZ|POSITIONEN|BELEG_ART|RICHTUNG|STEUERFALL)/;
const HINWEIS_PRAEFIXE = ['Mehrere Steuersätze in dieser Bestellung:', 'Steuersatz offen:', 'Sätze laut', 'Shopify hat deinem Kunden Umsatzsteuer', 'Der Kunde ist ein Unternehmen:', 'Möglicherweise doppelt:', 'Prüfung auf Doppelzählung nicht möglich'];
const KU_WARNUNG = 'ACHTUNG: Hat der Shop deinem Kunden Umsatzsteuer berechnet und steht sie gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Bitte die Steuer im Shop ausschalten.'; // Nachlesung BW, H2: Anknüpfung an den Steuerausweis wie P6
// P5a Teil 2 (Punkt 8): Warntext für Berichtszahlungen (nicht „Shop“); im Vertrag Abschnitt 17 wortgleich
export const KU_WARNUNG_BERICHT = 'ACHTUNG: Steht bei einer dieser Zahlungen Umsatzsteuer gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Bitte stelle die Steuer bei der Plattform ab.';
const nichtLeer = (s) => typeof s === 'string' && s.trim().length > 0;
const ganz = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const berlinTag = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(iso));
const datumText = (t) => `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)}`;
const satzText = (bp) => (bp % 100 ? String(bp / 100).replace('.', ',') : String(bp / 100));
const euro = (c) => `${(c / 100).toFixed(2).replace('.', ',')} €`;

// ---------------------------------------------------------------------------------------------
// Versand-Vorschlag (K1): bezahlter Versand mit nur einem Satz in einer Mischbestellung wird anteilig nach Warenwert (brutto) auf die Sätze der Ware verteilt (UStAE 14.5 Abs. 21).
// Nur ein Vorschlag: der Nutzer bestätigt oder ändert ihn im Dialog; der Worker schreibt nichts daraus. Cent-Rundung nach größtem Rest (Gleichstand: höherer Satz zuerst), Summe genau.
// versand: { versand_brutto_cent, ware: [{ satz_bp, brutto_cent }] } (gleiche Sätze werden zusammengefasst). Ergebnis { vorschlag: true, positionen: [{ satz_bp, brutto_cent }] } oder null (ungültig).
// ---------------------------------------------------------------------------------------------
export function versandVorschlag(eingabe) {
  const e = istObjekt(eingabe) ? eingabe : {};
  const v = e.versand_brutto_cent;
  if (!ganz(v, 0, CENT_MAX) || !Array.isArray(e.ware) || e.ware.length === 0 || e.ware.length > 10) return null;
  const jeSatz = new Map();
  for (const w of e.ware) {
    if (!istObjekt(w) || !ganz(w.satz_bp, 0, 10000) || !ganz(w.brutto_cent, 1, CENT_MAX)) return null;
    jeSatz.set(w.satz_bp, (jeSatz.get(w.satz_bp) || 0) + w.brutto_cent);
  }
  if (v === 0) return { vorschlag: true, positionen: [] };
  const summe = [...jeSatz.values()].reduce((a, b) => a + b, 0);
  const zeilen = [...jeSatz.entries()].map(([satz_bp, ware]) => ({ satz_bp, ware, anteil: Math.floor((v * ware) / summe), rest: (v * ware) % summe }));
  let uebrig = v - zeilen.reduce((a, z) => a + z.anteil, 0);
  for (const z of [...zeilen].sort((a, b) => b.rest - a.rest || b.satz_bp - a.satz_bp)) { if (uebrig <= 0) break; z.anteil += 1; uebrig -= 1; }
  return { vorschlag: true, positionen: zeilen.sort((a, b) => b.satz_bp - a.satz_bp).map((z) => ({ satz_bp: z.satz_bp, brutto_cent: z.anteil })) };
}

// Klärungsweg P3 (K1): Versand und Ware aus den (geprüften) Plattformdaten. pd = plattform_daten mit gültiger Signatur, betragCent = Brutto des Belegs.
// Ware je Satz = gespeicherte Positionen (Ware plus Versand) minus Versandanteil. Nur ein Vorschlag, wenn es etwas zu entscheiden gibt: genau ein Versandsatz (19 oder 7 %), Betrag > 0,
// Positionen ergeben genau den Betrag des Belegs, Versand passt in seinen Satz, Ware nur in 19/7 %, und die Ware liegt nicht allein im Satz des Versands. Sonst null (nie raten).
export function versandAusPlattform(pd, betragCent) {
  const ps = istObjekt(pd) && istObjekt(pd.plattform_steuer) ? pd.plattform_steuer : null;
  if (!ps || !Array.isArray(ps.positionen) || !Array.isArray(ps.versand) || ps.versand.length !== 1 || !ganz(betragCent, 1, CENT_MAX)) return null;
  const v = ps.versand[0];
  if (!istObjekt(v) || !ganz(v.brutto_cent, 1, CENT_MAX) || (v.satz_bp !== 1900 && v.satz_bp !== 700)) return null;
  const pos = ps.positionen;
  if (pos.length < 1 || pos.length > 10 || !pos.every((p) => istObjekt(p) && ganz(p.satz_bp, 0, 10000) && ganz(p.brutto_cent, 0, CENT_MAX))) return null;
  if (new Set(pos.map((p) => p.satz_bp)).size !== pos.length || pos.reduce((a, p) => a + p.brutto_cent, 0) !== betragCent) return null;
  const ware = pos.map((p) => ({ satz_bp: p.satz_bp, brutto_cent: p.satz_bp === v.satz_bp ? p.brutto_cent - v.brutto_cent : p.brutto_cent })).filter((w) => w.brutto_cent !== 0);
  if (!pos.some((p) => p.satz_bp === v.satz_bp) || ware.some((w) => w.brutto_cent < 0 || (w.satz_bp !== 1900 && w.satz_bp !== 700))) return null;
  if (ware.length === 0 || (ware.length === 1 && ware[0].satz_bp === v.satz_bp)) return null;
  return { versand_brutto_cent: v.brutto_cent, versand_satz_bp: v.satz_bp, ware: ware.sort((a, b) => b.satz_bp - a.satz_bp) };
}

// ---------------------------------------------------------------------------------------------
// Eingabe (rein): Form der Anfrage. Ergebnis null oder Fehlercode (400).
// ---------------------------------------------------------------------------------------------
export function eingabeFehler(body, { k3 = false, aw = false, k24 = false } = {}) {
  if (body.aktion !== BELEG_KLAEREN_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, [...SCHLUESSEL, ...(k3 ? K3_SCHLUESSEL : []), ...(aw ? AW_SCHLUESSEL : []), ...(k3 && k24 ? K24_SCHLUESSEL : [])])) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  const vorschau = body.modus === 'vorschau';
  if (body.modus !== undefined && !vorschau) return 'MODUS_UNGUELTIG';
  if (!vorschau && body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  for (const kf of ['nur_nutzerwerte', 'ku_warnung_bestaetigt', 'abweichung_bestaetigt', 'datum_abweichung_bestaetigt', 'land_unbekannt_bestaetigt', 'einzelbelege_ok', 'doppelt_anderer_verkauf_bestaetigt', 'anbieter_ausland_bestaetigt', ...(k3 ? K3_SCHLUESSEL : []), ...(aw ? AW_SCHLUESSEL : []), ...(k3 && k24 ? K24_SCHLUESSEL : [])]) if (body[kf] !== undefined && typeof body[kf] !== 'boolean') return 'ANGABEN_UNGUELTIG';
  const a = body.angaben;
  if (!istObjekt(a) || !nurSchluessel(a, [...ANGABEN_SCHLUESSEL, ...(k3 ? ['null_teil', 'einloesung_cent'] : []), ...(aw ? ['ausland_ware'] : [])])) return 'ANGABEN_UNGUELTIG';
  if (a.einloesung_cent !== undefined && (!ganz(a.einloesung_cent, 1, CENT_MAX) || a.gebuehr_steuerart !== undefined)) return 'ANGABEN_UNGUELTIG'; // W7
  const nt = a.null_teil;
  if (nt !== undefined && nt !== null && istObjekt(nt) && nt.nummer !== undefined && (!k24 || typeof nt.nummer !== 'string' || nt.nummer.length > 4)) return 'ANGABEN_UNGUELTIG'; // PHASE2-L2 K2.4
  if (nt !== undefined && (!istObjekt(nt) || !nurSchluessel(nt, ['art', 'brutto_cent', ...(k24 ? ['nummer'] : [])]) || typeof nt.art !== 'string' || nt.art.length > 40 || !ganz(nt.brutto_cent, 1, CENT_MAX) || a.ku_einnahme !== undefined || a.gebuehr_steuerart !== undefined)) return 'ANGABEN_UNGUELTIG';
  if (a.ku_einnahme !== undefined && (a.ku_einnahme !== true || a.positionen !== undefined)) return 'ANGABEN_UNGUELTIG'; // K2: Kleinunternehmer-Einnahme hat keine Sätze
  if (a.gebuehr_steuerart !== undefined) return typeof a.gebuehr_steuerart === 'string' && a.gebuehr_steuerart.length <= 40 && Object.keys(a).length === 1 ? versandFehler(body) : 'ANGABEN_UNGUELTIG'; // Gebührenbeleg: nur die Steuerart
  if (typeof a.rechnungsdatum !== 'string' || !TAG.test(a.rechnungsdatum)) return 'ANGABEN_UNGUELTIG';
  if (a.leistungsdatum !== undefined && (typeof a.leistungsdatum !== 'string' || !TAG.test(a.leistungsdatum))) return 'ANGABEN_UNGUELTIG';
  if (a.kategorie !== undefined && (typeof a.kategorie !== 'string' || a.kategorie === '' || a.kategorie.length > 60)) return 'ANGABEN_UNGUELTIG';
  if (a.ausland_ware !== undefined) { // W9: nur Art, Land, USt-IdNr. (Kunde, eigene) und bei Global-e der Betrag; keine Sätze, keine Kategorie, kein anderer Sonderweg
    const w = a.ausland_ware;
    if (!istObjekt(w) || !nurSchluessel(w, AW_ANGABEN) || !Object.hasOwn(AW_ARTEN, w.art) || typeof w.land !== 'string' || !/^[A-Z]{2}$/.test(w.land)) return 'ANGABEN_UNGUELTIG';
    for (const k of ['kunde_ust_id', 'eigene_ust_id']) if (w[k] !== undefined && (typeof w[k] !== 'string' || !USTID_TEXT.test(w[k]))) return 'ANGABEN_UNGUELTIG';
    if (w.betrag_cent !== undefined && !ganz(w.betrag_cent, 1, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
    if (['positionen', 'ku_einnahme', 'null_teil', 'einloesung_cent', 'kategorie'].some((k) => a[k] !== undefined) || body.versand !== undefined) return 'ANGABEN_UNGUELTIG';
    return null;
  }
  if (a.ku_einnahme === true) return versandFehler(body);
  if (!Array.isArray(a.positionen) || a.positionen.length < (nt !== undefined ? 0 : 1) || a.positionen.length > (nt !== undefined ? 2 : 3)) return 'ANGABEN_UNGUELTIG';
  for (const p of a.positionen) {
    if (!istObjekt(p) || !nurSchluessel(p, POSITION_SCHLUESSEL) || !ganz(p.satz_bp, 0, 10000) || !ganz(p.brutto_cent, 1, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
    for (const k of ['ust_cent', 'netto_cent']) if (p[k] !== undefined && !ganz(p[k], 0, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
  }
  return versandFehler(body);
}
function versandFehler(body) {
  if (body.versand !== undefined && versandVorschlag({ versand_brutto_cent: istObjekt(body.versand) ? body.versand.brutto_cent : undefined, ware: istObjekt(body.versand) ? body.versand.ware : undefined }) === null) return 'VERSAND_UNGUELTIG';
  return null;
}

// Hinweise der Variante A und der Satz-Offen-Fälle aus dem Buchungstext nehmen (Teile durch ' · ' getrennt)
function textOhneOffenHinweis(text) {
  return String(text || '').split(' · ').filter((t) => t !== '' && !HINWEIS_PRAEFIXE.some((p) => t.startsWith(p)));
}
function vermerk(heute, positionen) {
  const teile = positionen.map((p) => `${satzText(p.satz_bp)} % (${euro(p.brutto_cent)} brutto)`);
  return `Von dir bestätigt am ${datumText(heute)}: ${teile.length > 1 ? `${teile.slice(0, -1).join(', ')} und ${teile[teile.length - 1]}` : teile[0]}`;
}
// Endspurt H1 (Welle A, 06.12.2026): Abweichungen zur Plattform, die wirklich etwas abweichen, gleich wie die App (regel/klaerungsdialog-logik.js echteAbweichungen). Keine Abweichung:
// gleiche Beträge je Satz, und eine 0-%-Position der Plattform, die der Nutzer als eigenen Teil (null_teil) in genau dieser Höhe bucht. Nur für den Vermerk im Buchungstext;
// klaerung.abweichungen, Vorschau und Audit behalten die volle Liste.
export function echteAbweichungen(liste, nullTeil) {
  if (!Array.isArray(liste)) return [];
  const nb = istObjekt(nullTeil) && Number.isSafeInteger(nullTeil.brutto_cent) ? nullTeil.brutto_cent : null;
  return liste.filter((a) => {
    if (!istObjekt(a) || !Number.isSafeInteger(a.satz_bp)) return false;
    if (a.satz_bp === 0 && nb !== null && a.plattform_brutto_cent === nb && !(a.nutzer_brutto_cent > 0)) return false;
    const gleich = (x, y) => (Number.isSafeInteger(x) ? x : null) === (Number.isSafeInteger(y) ? y : null);
    return !(gleich(a.plattform_brutto_cent, a.nutzer_brutto_cent) && gleich(a.plattform_ust_cent, a.nutzer_ust_cent));
  });
}
// Vermerk mit Brutto je Satz (Plattform und Nutzer), nach Satz absteigend wie die Liste
function abweichungVermerk(echte) {
  const teile = echte.map((a) => `${satzText(a.satz_bp)} %: Brutto laut Plattform ${Number.isSafeInteger(a.plattform_brutto_cent) ? euro(a.plattform_brutto_cent) : 'keine Angabe'}, dein Wert ${euro(Number.isSafeInteger(a.nutzer_brutto_cent) ? a.nutzer_brutto_cent : 0)}`);
  return `abweichend von den Angaben der Plattform (${teile.join('; ')})`;
}
const nein = (grund, extra = {}) => ({ code: 'abgelehnt', grund, ...extra });
// Integration (Kern-Wunsch CS S-7): Saldo der Mehrzweck-Gutscheine des Kontos, wie der Kern ihn rechnet (CX H-2):
//  - verkauft: Belege mit Steuerfall A_GUTSCHEIN_MEHRZWECK, die der Kern als Verkauf nimmt (Tagesabschluss der Kasse …_gm, oder Rechnung/Quittung mit bestaetigung_mehrzweck
//    am Dokument, beleg.js/wirkung.js mehrzweckBestaetigt); Storno-/Korrekturbelege und die von einem Kassen-Storno aufgehobenen Originale zählen nicht.
//  - eingelöst: Zahlungen mit Kanal gutschein_einloesung an Belegen mit der Markierung gutschein_einloesung (ohne den Beleg selbst, er wird neu geklärt) und Einlösungen in der
//    Kasse (Kanal gutschein_mehrzweck am Tagesabschluss, steuerkern/kasse.js), ohne stornierte Kassentage.
// Gelöschte zählen nicht. Die Abfragen lesen nur die nötigen Felder (select); Kassenbelege nur Tagesabschlüsse und Stornos (CY S-1). Mehr als GUTSCHEIN_ABFRAGE_MAX Treffer oder ein Lesefehler: UNBEKANNT.
const GUTSCHEIN_ABFRAGE_MAX = 2000;
// CY S-1: Ist der Saldo nicht bestimmbar (mehr Treffer als GUTSCHEIN_ABFRAGE_MAX, Lesefehler), fällt die Prüfung nicht still weg: der Nutzer bestätigt wie bei einer Einlösung über
// dem Verkauf (Rückfrage mit saldo_unbekannt, nie eine Sperre).
const UNBEKANNT = Object.freeze({ unbekannt: true });
const GUTSCHEIN_FELDER = Object.freeze(['deleted', 'storniert', 'betrag', 'bestaetigung_mehrzweck', 'quelle', 'steuer']);
async function gutscheinSaldo(fs, uid, id) {
  const ff = (feld, wert) => ({ fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: wert } });
  const q = (...filter) => ({ from: [{ collectionId: 'dokumente' }], select: { fields: GUTSCHEIN_FELDER.map((f) => ({ fieldPath: f })) }, where: filter.length === 1 ? filter[0] : { compositeFilter: { op: 'AND', filters: filter } }, limit: GUTSCHEIN_ABFRAGE_MAX + 1 });
  const kasse = (art) => q(ff('quelle', { stringValue: 'kasse' }), ff('steuer.beleg_art', { stringValue: art })); // CY S-1: nur Tagesabschlüsse und Stornos der Kasse, nicht alle Kassenbelege
  try {
    const [vk, el, ka, ks] = await Promise.all([fs.runQuery(`users/${uid}`, q(ff('steuer.steuerfall', { stringValue: 'A_GUTSCHEIN_MEHRZWECK' }))), fs.runQuery(`users/${uid}`, q(ff('gutschein_einloesung', { booleanValue: true }))), fs.runQuery(`users/${uid}`, kasse('tagesabschluss')), fs.runQuery(`users/${uid}`, kasse('storno'))]);
    if ([vk, el, ka, ks].some((l) => l.length > GUTSCHEIN_ABFRAGE_MAX)) return UNBEKANNT;
    const lebt = (t) => istObjekt(t.daten) && t.daten.deleted !== true && istObjekt(t.daten.steuer);
    const idVon = (t) => String(t.pfad).split('/').pop();
    const gegen = (t) => ['storno', 'korrektur'].includes(t.daten.steuer.beleg_art);
    // Kassen-Stornos (eigener Beleg, das Original bleibt unverändert bezahlt; Kern: spiegelnd zu 0)
    const aufgehoben = new Set([...vk, ...ks].filter((t) => lebt(t) && gegen(t) && istObjekt(t.daten.steuer.bezug) && typeof t.daten.steuer.bezug.storniert_beleg_id === 'string').map((t) => t.daten.steuer.bezug.storniert_beleg_id));
    const zaehlt = (t) => lebt(t) && !gegen(t) && !aufgehoben.has(idVon(t)) && !(t.daten.quelle === 'kasse' && t.daten.storniert === true);
    const verkauft_cent = vk.filter((t) => zaehlt(t) && (t.daten.steuer.beleg_art === 'tagesabschluss' || Steuerkern.mehrzweckBestaetigt(t.daten.bestaetigung_mehrzweck)))
      .reduce((a, t) => a + Math.max(0, Steuerkern.euroZuCent(Number(t.daten.betrag)) || 0), 0);
    const summeKanal = (t, kanal) => (Array.isArray(t.daten.steuer.zahlungen) ? t.daten.steuer.zahlungen : []).filter((z) => z && z.kanal === kanal && z.status !== 'rueckgaengig' && Number.isSafeInteger(z.betrag_cent) && z.betrag_cent > 0).reduce((b, z) => b + z.betrag_cent, 0);
    const eingeloest_cent = el.filter((t) => lebt(t) && String(t.pfad) !== dokPfad(uid, id)).reduce((a, t) => a + summeKanal(t, KANAL_EINLOESUNG), 0)
      + ka.filter((t) => zaehlt(t) && t.daten.steuer.beleg_art === 'tagesabschluss').reduce((a, t) => a + summeKanal(t, 'gutschein_mehrzweck'), 0);
    return { verkauft_cent, eingeloest_cent };
  } catch { return UNBEKANNT; }
}
const nullBestaetigungDok = (b) => (b && b.bestaetigung_mehrzweck ? { bestaetigung_mehrzweck: b.bestaetigung_mehrzweck } : b && b.steuerfrei_nummer ? { steuerfrei_nummer: b.steuerfrei_nummer, bestaetigung: b.bestaetigung } : {}); // PHASE2-L2 K2.4: Nummer und Bestätigung am Dokument
// W6: Zahlungen des Belegs auf einen Teil umlegen: nur eindeutig (genau eine Zahlung über den ganzen Betrag oder keine), sonst null (nie geraten)
function zahlungenFuerTeil(zahlungen, brutto, teil) {
  const z = Array.isArray(zahlungen) ? zahlungen : [];
  if (!z.length) return [];
  if (z.length !== 1 || z[0].betrag_cent !== brutto) return null;
  return [{ ...z[0], betrag_cent: teil }];
}

// ---------------------------------------------------------------------------------------------
// Entscheidung (rein, kein Netz). kontext: { profil, zeit, anfrage_id, festPerioden, kernOptionen, pdGrund, updateTimeErwartet, vorschau }
// Ergebnis: { code: 'geklaert' | 'bereits_geklaert' | 'vorschau', write?, steuer?, ... } oder { code: 'abgelehnt', grund }.
// ---------------------------------------------------------------------------------------------
export function klaerungBauen(uid, id, dok, angaben, kontext) {
  const { k3 = false, mehrzweckBestaetigt = false, p123Bestaetigt = false, geschwister = null, einlSaldo = null, einlUeberBestaetigt = false } = kontext; // Phase 2 W6; Integration CS S-7
  const { k24 = false, steuerfreiBestaetigt = false, spendeNameBetrag = false, spendeKeinAnspruch = false } = kontext; // PHASE2-L2 K2.4
  const { awAn = false, awNachweis = false, awZm = false, awGlobalE = false } = kontext; // Phase 2 W9; CU S-1
  const satzfrage = istObjekt(kontext.satzfrage) ? kontext.satzfrage : null; // Vereinfachter Berichtsimport (Vertrag v8): Antwort auf die Satzfrage beim Buchen, nur über deps des Workers, nie aus dem Body
  const aw = angaben.ausland_ware !== undefined ? angaben.ausland_ware : null;
  const awArt = aw ? AW_ARTEN[aw.art] : null;
  const { profil, zeit, anfrage_id: anfrageId, festPerioden = [], kernOptionen, pdGrund = null, updateTimeErwartet = null, vorschau = false, nurNutzerwerte = false, kuBestaetigt = false, abweichungBestaetigt = false, datumAbweichungBestaetigt = false, landBestaetigt = false, bericht: berichtPruefung = null, doppelt = null, doppeltAnderer = false, anbieterBestaetigt = false } = kontext;
  const ku = angaben.ku_einnahme === true;
  const warn14 = istBerichtPraefix(id) ? KU_WARNUNG_BERICHT : KU_WARNUNG;
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const gespeichert = istObjekt(d.steuer) ? d.steuer : null;
  // P5a: ein ECHTER Bericht-Sammelbeleg „fehlt im Webhook“ (Prüfung des Aufrufers: regel/klaerung-bericht.js) darf trotz seiner Sperre geklärt werden; die Sperre selbst bleibt unangetastet
  const bericht = istObjekt(berichtPruefung) ? berichtPruefung : null;
  const berichtOk = !!bericht && bericht.ok === true && istBerichtPraefix(id) && bericht.tag === d.bezahlt_am && d.bericht_art === bericht.art
    && Array.isArray(d.gesperrt_durch) && d.gesperrt_durch.length === 1 && d.gesperrt_durch[0] === 'plattformbericht' && !(gespeichert && gespeichert.gesperrt === true);
  if (d.gesperrt === true || (gespeichert && gespeichert.gesperrt === true)) {
    if (bericht && bericht.ok !== true && typeof bericht.grund === 'string') return nein(bericht.grund, { ...(GESPERRT_GRUENDE.includes(bericht.grund) ? { gesperrt: true } : {}), ...(Number.isSafeInteger(bericht.anzahl) ? { anzahl: bericht.anzahl } : {}) });
    if (!berichtOk) return nein('beleg_gesperrt', { gesperrt: true });
  }
  // Idempotenz: dieselbe Anfrage hat diesen Beleg geklärt und der Kern bestätigt das gespeicherte steuer als gültig
  const k = gespeichert && istObjekt(gespeichert.migration) && istObjekt(gespeichert.migration.klaerung) ? gespeichert.migration.klaerung : null;
  const g = klaerungsGrundlage(id, d, profil);
  if (d.schema_version === 2 && k && k.art === KLAERUNG_ART && nichtLeer(anfrageId) && k.anfrage_id === anfrageId && !g.code && g.quelle === 'v2' && !vorschau) return { code: 'bereits_geklaert' };
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert'); // nach der Idempotenz: eine Wiederholung nach Netzabbruch trägt die alte update_time
  const einnahmeOk = berichtOk && bericht.art === 'einnahme';
  const geb = berichtOk && bericht.art === 'gebuehr';
  if (angaben.gebuehr_steuerart !== undefined && !geb) return nein('steuerart_nur_bei_gebuehr');
  if (geb) {
    if (d.gebuehr_steuerart !== 'UNKLAR') return nein('nicht_offen'); // nur Gebühren, deren Steuerart offen blieb
    if (angaben.gebuehr_steuerart === undefined) return nein('gebuehr_steuerart_fehlt');
    if (!GEBUEHR_STEUERARTEN.includes(angaben.gebuehr_steuerart)) return nein('steuerart_nicht_unterstuetzt');
  }
  // P5a Teil 2: eine als „möglicherweise doppelt“ offen gelassene Zahlung ist erst klärbar, wenn der Sammelbeleg nicht mehr wirkt (Rücknahme, Rückzug, gelöscht)
  const markeObj = istObjekt(kontext.marke) ? kontext.marke : d.moeglicherweise_doppelt; // erneut geprüfte Marke „Prüfung nicht möglich“ oder die gespeicherte
  const doppeltMarke = istObjekt(markeObj) && typeof markeObj.sammelbeleg_id === 'string';
  const doppeltNetz = doppeltMarke && markeObj.art === 'netz'; // Marke nur über Tag und Betrag: der Nutzer kann bestätigen, dass es ein anderer Verkauf ist
  const doppeltAktiv = doppeltMarke && (!istObjekt(doppelt) || doppelt.aktiv !== false);
  if (doppeltAktiv && !doppeltNetz) return nein('einzelbeleg_doppelt');
  if (doppeltAktiv && doppeltNetz && !vorschau && doppeltAnderer !== true) return nein('doppelt_bestaetigung_fehlt');
  // Klärbar: Einnahme von einer Plattform ohne Wiederverkäufer, nicht gelöscht, keine Erstattung, Euro, Inland
  if (d.typ !== (geb ? 'rechnung_eingehend' : 'rechnung_ausgehend')) return nein('keine_einnahme');
  // W9: nur mit Schalter, nie am Bericht-Sammelbeleg; Global-e (Marke verdacht): Käufer ist Global-e, der Betrag darf auf die Zahlung von Global-e geändert werden
  const geVerdacht = istObjekt(d.global_e) && d.global_e.status === 'verdacht';
  if (aw && (!awAn || !awArt)) return nein('ausland_ware_nicht_unterstuetzt');
  if (aw && berichtOk) return nein('ausland_ware_nicht_bei_bericht');
  if (aw && aw.betrag_cent !== undefined && !geVerdacht) return nein('betrag_nur_bei_global_e');
  if (!QUELLEN.includes(d.quelle) && !(berichtOk && d.quelle === `plattformbericht_${bericht.plattform}`)) return nein('quelle_nicht_unterstuetzt');
  if (d.deleted === true || d.storniert === true) return nein('beleg_geloescht');
  if (d.erstattung === true || d.erstattung_status !== undefined) return nein('erstattung');
  if (istObjekt(d.fremd) || istFremdwaehrungstext(d.buchungstext) || (!aw && d.ust_unklar === true && !ku && !berichtOk && !doppeltMarke && d.pruefung_doppelt_unmoeglich !== true)) return nein('fremdwaehrung_oder_unklar'); // beim Sammelbeleg spiegelt ust_unklar nur UNBEKANNT
  // Plattformdaten ohne gültige Signatur (Altbelege): nicht ablehnen, aber nur Nutzerwerte (keine Vorbelegung, keine Ausschlüsse aus ungeprüften Daten) und nur mit ausdrücklicher Bestätigung
  if (pdGrund && !vorschau && nurNutzerwerte !== true) return nein('nur_nutzerwerte_bestaetigung_fehlt', { pd_grund: pdGrund });
  const pd = !pdGrund && istObjekt(d.plattform_daten) ? d.plattform_daten : null;
  // S4: ungeprüfte Plattformdaten mit Hinweis auf Ausland, Fremdwährung, Firmenkunde oder channel_liable: nur Warnung (Entscheidung Jona: Klärung bleibt zulässig)
  const roh = pdGrund && istObjekt(d.plattform_daten) ? d.plattform_daten : null;
  const gpRoh = roh && istObjekt(roh.gegenpartei) ? roh.gegenpartei : {};
  const hinweisAusland = !!roh && ((roh.fall !== undefined && roh.fall !== 'inland') || (typeof roh.waehrung === 'string' && roh.waehrung !== '' && roh.waehrung.toUpperCase() !== 'EUR')
    || (istObjekt(roh.plattform_steuer) && roh.plattform_steuer.channel_liable === true) || (typeof gpRoh.ust_id === 'string' && gpRoh.ust_id !== '') || (gpRoh.land_rechnung && gpRoh.land_rechnung !== 'DE'));
  if (pd) {
    const gp = istObjekt(pd.gegenpartei) ? pd.gegenpartei : {};
    if (!aw && pd.fall !== undefined && pd.fall !== 'inland') return nein('ausland'); // W9: Auslandskunde, USt-IdNr. und Rechnungsland sind hier gerade der Fall
    if (typeof pd.waehrung === 'string' && pd.waehrung && pd.waehrung.toUpperCase() !== 'EUR') return nein('fremdwaehrung_oder_unklar');
    if (istObjekt(pd.plattform_steuer) && pd.plattform_steuer.channel_liable === true) return nein('channel_liable');
    // M2: Kleinunternehmer-Einnahme (K2) mit deutscher USt-IdNr. und Rechnungsland DE ist klärbar; sonst bleibt die USt-IdNr. eine Sperre
    if (!aw && typeof gp.ust_id === 'string' && gp.ust_id && !(ku && gp.land_rechnung === 'DE')) return nein('firmenkunde_ust_id');
    if (!aw && gp.land_rechnung && gp.land_rechnung !== 'DE') return nein('ausland');
  }
  // P5a: Zahlungen aus dem Ausland rechnet dieser Weg nicht; ohne Land im Bericht nur mit ausdrücklicher Bestätigung (unten)
  if (einnahmeOk && bericht.land !== 'DE' && bericht.land !== '-') return nein('ausland');
  if (g.code) return nein('kern_fehler');
  const s = g.steuer;
  if (s.steuerfall !== 'UNBEKANNT' || s.wirkungslos === true || istObjekt(s.oss)) return nein('nicht_offen');
  if (s.beleg_art !== 'rechnung' && s.beleg_art !== 'quittung') return nein('nicht_offen');
  if ((typeof s.unbekannt_grund === 'string' && !GRUENDE.includes(s.unbekannt_grund)) || NIE_DETAILS.includes(s.unbekannt_detail) || (berichtOk && s.unbekannt_grund !== 'steuerfall_nicht_gewaehlt')) return nein('grund_nicht_klaerbar');
  const bruttoBeleg = Steuerkern.euroZuCent(Number(d.betrag));
  if (!Number.isSafeInteger(bruttoBeleg) || bruttoBeleg <= 0 || (istObjekt(s.summe) && Number.isSafeInteger(s.summe.brutto_cent) && s.summe.brutto_cent !== bruttoBeleg)) return nein('brutto_unklar');
  const brutto = aw && aw.betrag_cent !== undefined ? aw.betrag_cent : bruttoBeleg; // W9 Global-e: was Global-e zahlt
  // W9: Pflichtangaben wie der Kern (wirkung.js auslandWareFehlt), mit eigenem Grund; der Kern prüft unten noch einmal nach
  const awUid = aw && aw.kunde_ust_id !== undefined ? ustIdNorm(aw.kunde_ust_id) : null;
  if (aw) {
    let lage = null;
    try { lage = Steuerkern.anbieterLage(aw.land); } catch { lage = null; }
    if (lage !== awArt.lage) return nein(awArt.lage === 'eu' ? 'ausland_ware_land_nicht_eu' : 'ausland_ware_land_nicht_drittland');
    if (awArt.lage === 'eu') {
      if (!awUid) return nein('ausland_ware_ust_id_fehlt');
      if (awUid.startsWith('DE')) return nein('ausland_ware_ust_id_deutsch');
      if (aw.eigene_ust_id === undefined) return nein('ausland_ware_eigene_ust_id_fehlt');
      // CU H-5: eigene USt-IdNr. deutsch. Die Kunden-USt-IdNr. muss aus einem ANDEREN EU-Mitgliedstaat sein (§ 6a Abs. 1 S. 1 Nr. 4 UStG), nicht zwingend aus dem Bestimmungsland
      // (Global-e etwa nutzt eine eigene). Präfix also ein EU-Land außer DE; Griechenland schreibt EL (GR ist kein gültiges Präfix).
      if (!ustIdNorm(aw.eigene_ust_id).startsWith('DE')) return nein('ausland_ware_eigene_ust_id_nicht_deutsch');
      const pfx = awUid.slice(0, 2);
      let pfxLage = null;
      try { pfxLage = pfx === 'GR' ? null : Steuerkern.anbieterLage(pfx === 'EL' ? 'GR' : pfx); } catch { pfxLage = null; }
      if (pfxLage !== 'eu') return nein('ausland_ware_ust_id_land');
      // Integration (Kern-Wunsch CS S-1, H-9): Format wie der Kern (wirkung.js UST_ID_EU, eigene DE + 9 Ziffern), schon in der Vorschau statt erst bei der Gegenprobe
      if (!UST_ID_EU_FORMAT.test(awUid) || !/\d/.test(awUid)) return nein('ausland_ware_ust_id_ungueltig');
      if (!/^DE\d{9}$/.test(ustIdNorm(aw.eigene_ust_id))) return nein('ausland_ware_eigene_ust_id_ungueltig');
    }
  }

  // Angaben des Nutzers
  const heute = berlinTag(zeit);
  const re = geb ? bericht.tag : angaben.rechnungsdatum;
  const le = geb ? bericht.tag : (angaben.leistungsdatum || re);
  if (![re, le].every((t) => TAG.test(t) && Steuerkern.istDatum(t) && t <= heute)) return nein('datum_ungueltig');
  // P5a Teil 2: Rechnungs- und Leistungstag sind frei wählbar (bis heute); liegen sie in einem anderen Voranmeldungszeitraum als der Zahltag, verlangt der Worker die Bestätigung (unten).
  // Der Rückzug bildet das Wirkdatum des Gegenbelegs aus dem Leistungstag des Originals (plattformbericht-aktionen.js stornoSteuer), damit der Kern das Paar weiter aufhebt.
  // Phase 2 W6 (K3-W): 0-%-Teil (null_teil) nur mit Schalter; Art, Pflichtbestätigung, Summe; Geschwister darf noch nicht existieren (nie überschreiben)
  const nt = angaben.null_teil !== undefined ? angaben.null_teil : null;
  const ntArt = nt ? NULL_ARTEN[nt.art] : null;
  if (nt && !k3) return nein('null_prozent_nicht_unterstuetzt');
  if (nt && !ntArt) return nein('null_art_unzulaessig');
  if (nt && ntArt.k24 && !k24) return nein('null_art_unzulaessig'); // PHASE2-L2 K2.4: nur mit Schalter steuerfrei_spende
  const ntNummer = nt && nt.art === 'steuerfrei_4_8_29' && typeof nt.nummer === 'string' ? nt.nummer.trim().toLowerCase() : null;
  if (nt && nt.art === 'steuerfrei_4_8_29' && !(ntNummer && STEUERFREI_NUMMER.test(ntNummer))) return nein('steuerfrei_nummer_fehlt');
  if (nt && nt.art !== 'steuerfrei_4_8_29' && nt.nummer !== undefined) return nein('null_art_unzulaessig');
  const nurNull = !!nt && Array.isArray(angaben.positionen) && angaben.positionen.length === 0;
  const spende = !!nt && ntArt.durchlaufend === true; // PHASE2-L2 K2.4: durchlaufende Spende, kein eigener Beleg
  if (spende && nurNull) return nein('spende_ganze_bestellung');
  const restBrutto = nt ? brutto - nt.brutto_cent : brutto;
  if (nt && (nurNull ? restBrutto !== 0 : restBrutto <= 0)) return nein('summe_passt_nicht');
  if (nt && !vorschau && nt.art === 'gutschein_mehrzweck' && mehrzweckBestaetigt !== true) return nein('mehrzweck_bestaetigung_fehlt');
  if (nt && !vorschau && nt.art === 'paragraf_12_3' && p123Bestaetigt !== true) return nein('paragraf_12_3_bestaetigung_fehlt');
  if (nt && !vorschau && nt.art === 'steuerfrei_4_8_29' && steuerfreiBestaetigt !== true) return nein('steuerfrei_bestaetigung_fehlt');
  // UStAE 10.4 Abs. 2 S. 1: durchlaufend nur, wenn Name und Betrag gegenseitig bekannt sind und du keinen eigenen Anspruch hast; fehlt eine Bestätigung: Prüfen mit Weg (App), nichts gebucht
  if (spende && !vorschau && (spendeNameBetrag !== true || spendeKeinAnspruch !== true)) return nein('spende_bestaetigung_fehlt');
  if (nt && !nurNull && !spende && geschwister) return nein('geschwister_vorhanden');
  // Phase 2 W7 (K3-E, BP-k3 3.10): Teil der Bestellung, den der Kunde mit einem schon als Mehrzweck-Verkauf gebuchten Gutschein bezahlt hat (Angabe des Nutzers, nie geraten).
  // Zahlung mit Kanal gutschein_einloesung (Kern K2.1): Umsatzsteuer wie eine Zahlung, kein zweiter EÜR-Zufluss (§ 3 Abs. 15 UStG; § 11 Abs. 1 EStG).
  const einl = angaben.einloesung_cent !== undefined ? angaben.einloesung_cent : null;
  if (einl !== null && !k3) return nein('einloesung_unzulaessig');
  if (einl !== null && nurNull) return nein('einloesung_unzulaessig');
  if (einl !== null && einl > restBrutto) return nein('einloesung_zu_hoch');
  // Integration (Kern-Wunsch CS S-7): Einlösungen höchstens die gebuchten Mehrzweck-Gutschein-Verkäufe (alle Jahre, nur der Worker sieht sie). Ausweg statt Sackgasse:
  // Gutscheine, die vor Kontolux oder außerhalb verkauft und dort als Erlös erfasst wurden, bestätigt der Nutzer (einloesung_ueber_verkauf_bestaetigt). Ohne Saldo (Abfrage zu groß) keine Prüfung.
  const saldoUnbekannt = einl !== null && !!einlSaldo && einlSaldo.unbekannt === true; // CY S-1: nie still ohne Prüfung
  const einlUeber = einl !== null && !!einlSaldo && (saldoUnbekannt || einlSaldo.eingeloest_cent + einl > einlSaldo.verkauft_cent);
  const einlInfo = saldoUnbekannt ? { saldo_unbekannt: true } : einlUeber ? { verkauft_cent: einlSaldo.verkauft_cent, eingeloest_cent: einlSaldo.eingeloest_cent } : null;
  if (einlUeber && !vorschau && einlUeberBestaetigt !== true) return nein('einloesung_ueber_verkauf', einlInfo);
  const keinePos = ku || geb || nurNull || !!aw;
  const pos = keinePos ? [] : angaben.positionen;
  const kernPos = [];
  const sortiert = [...pos].sort((a, b) => b.satz_bp - a.satz_bp);
  if (!keinePos) {
  const liste = saetzeAm(le);
  const listeRe = saetzeAm(re);
  if (!liste || !listeRe || liste[0] !== 1900 || liste[1] !== 700 || listeRe[0] !== 1900 || listeRe[1] !== 700) return nein('satzliste_datum');
  if (pos.some((p) => p.satz_bp === 0)) return nein('null_prozent_nicht_unterstuetzt');
  if (new Set(pos.map((p) => p.satz_bp)).size !== pos.length) return nein('satz_doppelt');
  if (pos.some((p) => p.satz_bp !== 1900 && p.satz_bp !== 700)) return nein('satz_unzulaessig');
  if (pos.reduce((a, p) => a + p.brutto_cent, 0) !== restBrutto) return nein('summe_passt_nicht');
  for (const p of sortiert) {
    const kern = Steuerkern.ustAusBrutto(p.brutto_cent, p.satz_bp);
    if (!Number.isSafeInteger(kern)) return nein('kern_ungueltig');
    const ust = p.ust_cent === undefined ? kern : p.ust_cent;
    if (Math.abs(ust - kern) > 1) return nein('rundung');
    if (ust > p.brutto_cent) return nein('summe_passt_nicht');
    if (p.netto_cent !== undefined && p.netto_cent !== p.brutto_cent - ust) return nein('netto_passt_nicht');
    kernPos.push({ bez: `Umsatz ${satzText(p.satz_bp)} % (von dir bestätigt)`, netto_cent: p.brutto_cent - ust, ust_cent: ust, satz_bp: p.satz_bp });
  }
  }
  let status = null;
  try { status = Steuerkern.statusAm(profil, le).status; } catch { status = null; }
  if (geb && status !== 'regel') return nein('status_nicht_regel'); // Gebührenbelege: nur Regelbesteuerung (Vorsteuer)
  if (ku && status !== 'ku') return nein('status_nicht_kleinunternehmer');
  if (!ku && status === 'ku') return nein('status_kleinunternehmer');
  if (!ku && status !== 'regel') return nein('status_nicht_regel');
  if (ku && !vorschau && kuBestaetigt !== true) return nein('ku_warnung_bestaetigung_fehlt');
  // Kategorie (P3): nur aus der Whitelist der Einnahme-Kategorien (nie freier Text); bei Regelbesteuerung muss der Satz der Kategorie unter den Positionen vorkommen
  const kat = angaben.kategorie;
  if (kat !== undefined) {
    if (geb) return nein('kategorie_unzulaessig');
    if (!(ku ? kat === KATEGORIE_KU : Object.prototype.hasOwnProperty.call(KATEGORIEN_REGEL, kat)) || !istEinnahmeKategorie(kat)) return nein('kategorie_unzulaessig');
    if (!ku && !pos.some((p) => p.satz_bp === KATEGORIEN_REGEL[kat])) return nein('kategorie_passt_nicht_zum_satz');
  }

  // Kern: Beträge, Zahlungen und Beleg-Art aus dem Beleg, Positionen und Daten vom Nutzer
  const kernLauf = (re2, le2) => {
    const steuerwahl = aw ? aw.art : geb ? STEUERARTEN[angaben.gebuehr_steuerart].steuerwahl : ku ? 'ku' : nurNull ? ntArt.steuerwahl : (sortiert.length === 1 && sortiert[0].satz_bp === 700 ? 'inland_7' : 'inland_19');
    const ein = { ...klaerungEingabe(id, s, steuerwahl), rechnungsdatum: re2, leistungsdatum: le2, ...(kat !== undefined ? { kategorie: kat } : {}) };
    delete ein.leistung;
    if (!keinePos) { ein.positionen = kernPos; delete ein.betrag; }
    if (nt && !nurNull) { const z = zahlungenFuerTeil(ein.zahlungen, brutto, restBrutto); if (!z) throw new Error('zahlungen'); ein.zahlungen = z; }
    if (einl !== null) {
      const z = Array.isArray(ein.zahlungen) && ein.zahlungen.length === 1 ? ein.zahlungen[0] : null;
      if (!z || z.betrag_cent !== restBrutto) throw new Error('zahlungen');
      ein.zahlungen = [...(restBrutto - einl > 0 ? [{ ...z, betrag_cent: restBrutto - einl }] : []), { ...z, betrag_cent: einl, kanal: KANAL_EINLOESUNG }];
    }
    if (nurNull) Object.assign(ein, nullEingabe);
    if (aw) {
      const { land: _l, ust_id: _u, gebiet: _g, ...gpRest } = istObjekt(ein.gegenpartei) ? ein.gegenpartei : {}; // eslint-disable-line no-unused-vars
      ein.gegenpartei = { ...gpRest, land: aw.land, ...(awUid ? { ust_id: awUid } : {}) };
      ein.betrag = { cent: brutto, art: 'brutto' };
      if (brutto !== bruttoBeleg) { const z = zahlungenFuerTeil(ein.zahlungen, bruttoBeleg, brutto); if (!z) throw new Error('zahlungen'); ein.zahlungen = z; }
    }
    return Steuerkern.normalisiereEingabe(ein, { profil, stichtag: heute });
  };
  const nullBestaetigung = !nt || spende ? {} : nt.art === 'gutschein_mehrzweck' ? { bestaetigung_mehrzweck: { datum: heute, text_version: MEHRZWECK_TEXT_VERSION } } : nt.art === 'steuerfrei_4_8_29' ? { steuerfrei_nummer: ntNummer, bestaetigung: { steuerfrei_4_8_29: true, datum: heute } } : { bestaetigung_12_abs_3: true };
  const nullEingabe = nullBestaetigung.steuerfrei_nummer ? {} : nullBestaetigung; // K2.4: Nummer und Bestätigung nur am Dokument (Kern liest sie dort)
  let r;
  try { r = kernLauf(re, le); } catch (err) { return nein(err && err.message === 'zahlungen' ? 'zahlungen_unklar' : 'kern_fehler'); }
  const neu = r && r.beleg;
  const erwartet = aw ? awArt.steuerfall : geb ? STEUERARTEN[angaben.gebuehr_steuerart].steuerfall : ku ? 'A_KU' : nurNull ? ntArt.steuerfall : sortiert.length === 1 && sortiert[0].satz_bp === 700 ? 'A_INLAND_7' : 'A_INLAND_19';
  if (!neu || !istObjekt(neu.steuer) || neu.steuer.steuerfall !== erwartet || (r.pflichtfeld_fehler || []).length) return nein('kern_ungueltig');
  const np = Array.isArray(neu.steuer.positionen) ? neu.steuer.positionen : [];
  if ((!keinePos && np.length !== kernPos.length) || !istObjekt(neu.steuer.summe) || neu.steuer.summe.brutto_cent !== (nurNull ? brutto : restBrutto)) return nein('kern_ungueltig');
  let v;
  try { v = Steuerkern.validiereBeleg(neu, { modus: 'streng', stichtag: heute }); } catch { return nein('kern_fehler'); }
  if (((v && v.blocker) || []).length) return nein('kern_ungueltig', { blocker: [...new Set(v.blocker.map((x) => x && x.code).filter((c) => typeof c === 'string'))].slice(0, 10) });
  // W6: Geschwister <id>_n0 mit dem 0-%-Teil (gleicher Kern-Weg, Steuerfall nur mit der Bestätigung am Dokument)
  const sid = geschwisterId(id);
  let neuG = null;
  if (nt && !nurNull && !spende) {
    try {
      const z = zahlungenFuerTeil(klaerungEingabe(sid, s, ntArt.steuerwahl).zahlungen, brutto, nt.brutto_cent);
      if (!z) return nein('zahlungen_unklar');
      const einG = { ...klaerungEingabe(sid, s, ntArt.steuerwahl), rechnungsdatum: re, leistungsdatum: le, betrag: { cent: nt.brutto_cent, art: 'brutto' }, zahlungen: z, ...nullEingabe };
      delete einG.leistung; delete einG.kategorie;
      const rg = Steuerkern.normalisiereEingabe(einG, { profil, stichtag: heute });
      neuG = rg && rg.beleg;
      if (!neuG || !istObjekt(neuG.steuer) || neuG.steuer.steuerfall !== ntArt.steuerfall || (rg.pflichtfeld_fehler || []).length || !istObjekt(neuG.steuer.summe) || neuG.steuer.summe.brutto_cent !== nt.brutto_cent) return nein('kern_ungueltig');
      const vg = Steuerkern.validiereBeleg(neuG, { modus: 'streng', stichtag: heute });
      if (((vg && vg.blocker) || []).length) return nein('kern_ungueltig', { blocker: [...new Set(vg.blocker.map((x) => x && x.code).filter((c) => typeof c === 'string'))].slice(0, 10) });
    } catch { return nein('kern_fehler'); }
  }
  const gruppe = nt && !nurNull && !spende ? { id, gesamt_cent: brutto, teile: [id, sid] } : null;
  // PHASE2-L2 K2.4: durchlaufende Spende am Original (Daten, nie im Steuerteil); das Original zählt nur den Rest (Rücknahme stellt alles her)
  const spendeDok = spende ? { betrag: restBrutto / 100, spende_durchlaufend: { brutto_cent: nt.brutto_cent, gesamt_cent: brutto, datum: heute, text_version: SPENDE_TEXT_VERSION, name_betrag_bekannt: true, kein_eigener_anspruch: true } } : {};
  // W9: Daten am Dokument (Kern -30 FELDER_KERN30: bestaetigung, eigene_ust_id), nie im Steuerteil
  const awDok = aw ? { bestaetigung: { [awArt.nachweis]: true, datum: heute }, ...(aw.eigene_ust_id !== undefined && awArt.lage === 'eu' ? { eigene_ust_id: ustIdNorm(aw.eigene_ust_id) } : {}) } : {};

  // Plattform-Vorbelegung (nur mit gültiger Signatur gelesen): Abweichungen je Satz zur Plattform (für Vermerk und Audit-Daten, nie zum Ablehnen)
  const plattformPos = !ku && pd && istObjekt(pd.plattform_steuer) && Array.isArray(pd.plattform_steuer.positionen) ? pd.plattform_steuer.positionen.filter((p) => istObjekt(p) && Number.isSafeInteger(p.satz_bp)) : [];
  const abweichungen = [];
  let ustNiedriger = false;
  if (plattformPos.length) {
    const ustVon = (satz) => np.filter((p) => p.satz_bp === satz).reduce((a2, p) => a2 + p.ust_cent, 0);
    for (const p of np) {
      const q = plattformPos.find((x) => x.satz_bp === p.satz_bp);
      const nb = p.netto_cent + p.ust_cent;
      if (!q || q.brutto_cent !== nb) abweichungen.push({ satz_bp: p.satz_bp, plattform_brutto_cent: q ? q.brutto_cent : null, nutzer_brutto_cent: nb, plattform_ust_cent: q && Number.isSafeInteger(q.ust_cent) ? q.ust_cent : null, nutzer_ust_cent: p.ust_cent, ust_niedriger: !!q && Number.isSafeInteger(q.ust_cent) && q.ust_cent - p.ust_cent > 1 });
    }
    for (const q of plattformPos) if (!np.some((p) => p.satz_bp === q.satz_bp) && q.brutto_cent > 0) abweichungen.push({ satz_bp: q.satz_bp, plattform_brutto_cent: q.brutto_cent, nutzer_brutto_cent: null, plattform_ust_cent: Number.isSafeInteger(q.ust_cent) ? q.ust_cent : null, nutzer_ust_cent: 0, ust_niedriger: Number.isSafeInteger(q.ust_cent) && q.ust_cent - ustVon(q.satz_bp) > 1 });
    // M1: Liegt die Steuer des Nutzers je Satz mehr als 1 Cent unter der signierten Plattformsteuer (zu niedrige Umsatzsteuer), ist eine ausdrückliche Bestätigung nötig (BO 2.4)
    ustNiedriger = abweichungen.some((x) => x.ust_niedriger);
  }
  // S2: Rechnungs- oder Leistungsdatum in einem anderen Voranmeldungszeitraum als Bestell- oder Zahltag: Pflichtbestätigung
  let datumAbweichung = false;
  const plTag = pd && istObjekt(pd.leistung) && pd.leistung.herkunft === 'bestelldatum' ? pd.leistung.datum : null;
  const referenz = [plTag, d.bezahlt_am].find((t) => typeof t === 'string' && TAG.test(t) && Steuerkern.istDatum(t)) || null;
  if (!ku && referenz && (re !== referenz || le !== referenz)) {
    try {
      const refNeu = kernLauf(referenz, referenz).beleg;
      const ustP = (b2) => wirkPerioden(b2, profil, kernOptionen).filter((x) => x.startsWith('ust-')).join(',');
      datumAbweichung = !!refNeu && ustP(refNeu) !== ustP(neu);
    } catch { datumAbweichung = true; }
  }
  const landUnbekannt = einnahmeOk && bericht.land === '-';
  // S5: Gebühren mit „deutsche Umsatzsteuer“ bei einem Anbieter mit Sitz im Ausland (Stripe IE, PayPal LU): praktisch nie richtig, deshalb nur mit eigener Bestätigung
  const anbieterLand = geb && angaben.gebuehr_steuerart === 'DE_UST_AUSGEWIESEN' ? (ANBIETER_LAND[PROFIL_VON_PLATTFORM[bericht.plattform]] || null) : null;
  const anbieterAusland = !!anbieterLand && anbieterLand !== 'DE';
  const ergebnisPos = np.map((p) => ({ satz_bp: p.satz_bp ?? null, netto_cent: p.netto_cent, ust_cent: p.ust_cent, brutto_cent: p.netto_cent + p.ust_cent }));
  // Festschreibung: nie in einen festgeschriebenen oder gerade gesperrten Zeitraum hinein ändern (auch die Vorschau meldet es schon)
  if (festPerioden.length) {
    const vorher = wirkPerioden({ steuer: s }, profil, kernOptionen);
    const nachher = wirkPerioden({ ...neu, ...(nurNull ? nullBestaetigungDok(nullBestaetigung) : {}), ...awDok, ...(gruppe ? { klaerung_gruppe: { ...gruppe, rolle: 'rest' } } : {}) }, profil, kernOptionen);
    const geschw = neuG ? wirkPerioden({ ...neuG, ...nullBestaetigungDok(nullBestaetigung), klaerung_gruppe: { ...gruppe, rolle: 'null', art: nt.art } }, profil, kernOptionen) : []; // W6: beide Teile, nie halb
    if ([...vorher, ...nachher, ...geschw].some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  }
  if (vorschau) return { code: 'vorschau', vorschau: { steuerfall: neu.steuer.steuerfall, positionen: ergebnisPos, summe: neu.steuer.summe, rechnungsdatum: re, leistungsdatum: le, abweichungen_zur_plattform: abweichungen, quelle_vorbelegung: plattformPos.length ? 'plattform' : null, nur_nutzerwerte: !!pdGrund, ...(kat !== undefined ? { kategorie: kat } : {}),
    abweichung_bestaetigung_noetig: ustNiedriger, datum_abweichung_bestaetigung_noetig: datumAbweichung, ...(anbieterAusland ? { anbieter_land: anbieterLand, anbieter_ausland_bestaetigung_noetig: true } : {}), ...(doppeltAktiv && doppeltNetz ? { doppelt_bestaetigung_noetig: true } : {}), ...(einnahmeOk && bericht.netzNoetig ? { einzelbelege_bestaetigung_noetig: true } : {}), ...(einnahmeOk ? { bericht: { tag: bericht.tag, land: bericht.land, zahlungen: bericht.zahlungen, land_bestaetigung_noetig: landUnbekannt } } : {}), ...(datumAbweichung ? { referenz_datum: referenz } : {}), ...(hinweisAusland ? { hinweis_ausland_ungeprueft: true } : {}), ...(geb ? { gebuehr_steuerart: angaben.gebuehr_steuerart } : {}), ...(ku ? { ku_einnahme: true, warnung_14c: warn14 } : {}),
    ...(einl !== null ? { einloesung_cent: einl, ...(einlUeber ? { einloesung_ueber_verkauf: einlInfo, bestaetigung_einloesung_noetig: true } : {}) } : {}),
    ...(aw ? { ausland_ware: { art: aw.art, kz: awArt.kz, bestaetigungen_noetig: [...(awArt.lage === 'eu' ? ['nachweis_bestaetigt', 'zm_bestaetigt'] : ['nachweis_bestaetigt']), ...(geVerdacht ? ['global_e_bestaetigt'] : [])], ...(geVerdacht ? { global_e: true, betrag_cent: brutto } : {}) } } : {}),
    ...(nt ? { null_teil: { steuerfall: ntArt.steuerfall, brutto_cent: nt.brutto_cent, wirkung: ntArt.wirkung, geschwister: !nurNull && !spende, ...(spende ? { bestaetigungen_noetig: ['spende_name_betrag_bekannt', 'spende_kein_eigener_anspruch'] } : nt.art === 'steuerfrei_4_8_29' ? { nummer: ntNummer, bestaetigungen_noetig: ['steuerfrei_bestaetigt'] } : {}) } } : {}) } };
  if (aw && awNachweis !== true) return nein('nachweis_bestaetigung_fehlt'); // W9: Gelangens- bzw. Ausfuhrnachweis (§ 6a Abs. 3, § 6 Abs. 4 UStG)
  if (aw && awArt.lage === 'eu' && awZm !== true) return nein('zm_bestaetigung_fehlt'); // W9: ohne ZM entfällt die Steuerfreiheit (§ 4 Nr. 1 Buchst. b UStG)
  // CU S-1 (Entscheidung Hauptsitzung 04.12., CK 5 Stufe C, CR Variante K): an Global-e steuerfrei nur von Hand mit Nachweis und ausdrücklicher Bestätigung, dass laut Vertrag Global-e
  // der Käufer ist, du selbst versendest (Nachweis auf deinen Namen) und bei einer EU-Lieferung die USt-IdNr. die von Global-e aus einem anderen EU-Land ist; nie aus dem „Ja“ heraus
  if (aw && geVerdacht && awGlobalE !== true) return nein('global_e_bestaetigung_fehlt');
  if (landUnbekannt && landBestaetigt !== true) return nein('land_bestaetigung_fehlt');
  if (anbieterAusland && anbieterBestaetigt !== true) return nein('anbieter_ausland_bestaetigung_fehlt', { anbieter_land: anbieterLand });
  if (ustNiedriger && abweichungBestaetigt !== true) return nein('abweichung_bestaetigung_fehlt', { abweichungen });
  if (datumAbweichung && datumAbweichungBestaetigt !== true) return nein('datum_abweichung_bestaetigung_fehlt', { referenz_datum: referenz });

  // Schreibvorgang: steuer plus Altfelder in einem Zug
  const m = istObjekt(s.migration) ? s.migration : { flags: [], hinweise: [] };
  const vorherWert = (kf) => (d[kf] === undefined ? null : d[kf]);
  const steuerOhne = {
    ...neu.steuer,
    steuerfall_herkunft: 'nutzer',
    herkunft: { ...(istObjekt(s.herkunft) ? s.herkunft : {}), weg: einl !== null ? 'klaerungsdialog' : g.migriert ? 'migration' : (g.quelle === 'v2' && istObjekt(d.steuer.herkunft) && nichtLeer(d.steuer.herkunft.weg) ? d.steuer.herkunft.weg : 'klaerungsdialog'), kern_version: Steuerkern.KERN_VERSION },
  };
  let alt;
  if (geb) { const lf = Steuerkern.legacyFelder({ schema_version: 2, id, steuer: steuerOhne }); alt = { mwst_satz: lf.mwst_satz, betrag_netto: lf.betrag_netto }; } // Gebühr: einzelner Eingangsbeleg wie im Bericht-Plan
  else alt = Steuerkern.kassenbelegAltfelder(steuerOhne);
  const abwEcht = echteAbweichungen(abweichungen, nt); // Endspurt H1
  const buchungstext = [...textOhneOffenHinweis(aw ? ohneGlobalEHinweis(d.buchungstext) : d.buchungstext), aw ? `Von dir bestätigt am ${datumText(heute)}: ${awArt.text}${geVerdacht ? ' (Käufer Global-e)' : ''}` : ku ? `Von dir bestätigt am ${datumText(heute)}: als Kleinunternehmer-Einnahme gebucht. ${warn14}` : geb ? `Von dir bestätigt am ${datumText(heute)}: Gebühren ${angaben.gebuehr_steuerart === 'DE_UST_AUSGEWIESEN' ? 'mit deutscher Umsatzsteuer (19 %)' : 'ohne Umsatzsteuer (steuerfrei laut Anbieter)'}` : (nurNull ? `Von dir bestätigt am ${datumText(heute)}: ${ntArt.text}` : vermerk(heute, ergebnisPos)), ...(nt && !nurNull && !spende ? [`0-%-Teil ${euro(nt.brutto_cent)} als eigener Beleg`] : []), ...(spende ? [`davon ${euro(nt.brutto_cent)} durchlaufende Spende (zählt nicht, von dir bestätigt)`] : []), ...(einl !== null ? [`davon ${euro(einl)} mit einem schon gebuchten Gutschein bezahlt`] : []), ...(abwEcht.length ? [abweichungVermerk(abwEcht)] : []), ...(pdGrund ? ['Beträge von dir eingegeben'] : [])].join(' · ');
  // W6: Original gekürzt auf den Rest (betrag ist Altfeld im Fingerabdruck), Gruppe und Bestätigung als Daten am Dokument (nie im Steuerteil)
  const dokNeu = { ...(gruppe ? { betrag: restBrutto / 100, klaerung_gruppe: { ...gruppe, rolle: 'rest' } } : {}), ...spendeDok, ...(nurNull ? nullBestaetigungDok(nullBestaetigung) : {}), ...awDok,
    ...(aw && brutto !== bruttoBeleg ? { betrag: brutto / 100 } : {}), ...(aw && geVerdacht ? { global_e: { ...d.global_e, status: 'ausland_ware', ...(brutto !== bruttoBeleg ? { betrag_cent: brutto } : {}) } } : {}) };
  const neuLegacy = { mwst_satz: alt.mwst_satz, betrag_netto: alt.betrag_netto, datum: re, ...(kat !== undefined ? { kategorie: kat } : {}), ...dokNeu };
  const dNeu = { ...d, ...neuLegacy };
  delete dNeu.ust_unklar;
  const klaerung = {
    art: KLAERUNG_ART, steuerwahl: steuerOhne.steuerfall, ...(aw ? { ausland_ware: { art: aw.art, kz: awArt.kz, nachweis_bestaetigt: true, ...(awArt.lage === 'eu' ? { zm_bestaetigt: true } : {}) } } : {}), ...(pdGrund ? { nur_nutzerwerte: true, pd_grund: pdGrund } : {}), ...(ku ? { ku_einnahme: true } : {}), am: zeit, vorher: s.unbekannt_grund || null, anfrage_id: anfrageId || null, quelle: g.quelle, bestaetigt_von_nutzer: true,
    quelle_vorbelegung: plattformPos.length ? 'plattform' : null, abweichungen, ...(ustNiedriger ? { abweichung_bestaetigt: true } : {}), ...(datumAbweichung ? { datum_abweichung_bestaetigt: true, referenz_datum: referenz } : {}), ...(hinweisAusland ? { hinweis_ausland_ungeprueft: true } : {}),
    ...(berichtOk ? { bericht_sammelbeleg: true, bericht_tag: bericht.tag, ...(landUnbekannt ? { land_unbekannt_bestaetigt: true } : {}), ...(geb ? { gebuehr_steuerart_gewaehlt: angaben.gebuehr_steuerart } : {}), ...(anbieterAusland ? { anbieter_ausland_bestaetigt: true, anbieter_land: anbieterLand } : {}), ...(einnahmeOk && bericht.netzBestaetigt ? { einzelbelege_bestaetigt: true } : {}) } : {}),
    ...(doppeltAktiv && doppeltNetz ? { doppelt_anderer_verkauf_bestaetigt: true } : {}),
    ...(satzfrage && einnahmeOk ? { bericht_satzfrage: { wert: satzfrage.wert, text_version: satzfrage.text_version, am: satzfrage.am } } : {}),
    legacy_vorher: { mwst_satz: vorherWert('mwst_satz'), betrag_netto: vorherWert('betrag_netto'), datum: vorherWert('datum'), ust_unklar: vorherWert('ust_unklar'), buchungstext: vorherWert('buchungstext'), ...(kat !== undefined ? { kategorie: vorherWert('kategorie') } : {}), ...Object.fromEntries(Object.keys(dokNeu).map((f) => [f, vorherWert(f)])) },
    vorher_schema_version: d.schema_version === 2 ? 2 : 1,
    ...(gespeichert ? { vorher_steuer: gespeichert } : {}),
  };
  const steuer = { ...steuerOhne, migration: { ...m, legacy_hash: legacyHash(dNeu), klaerung } };
  // Gegenprobe wie bei der Sammelklärung: Drift-Wächter 'ok' und der Kern liest genau diesen Steuerfall
  const probe = { ...dNeu, schema_version: 2, steuer, id, buchungstext };
  try {
    if (Steuerkern.driftStatus(probe) !== 'ok') return nein('drift_gegenprobe');
    const gelesen = Steuerkern.belegFuerKern(probe, profil);
    if (!gelesen || gelesen.quelle !== 'v2' || !gelesen.beleg || gelesen.beleg.steuer.steuerfall !== steuer.steuerfall) return nein('drift_gegenprobe');
    if (nurNull && nt.art === 'steuerfrei_4_8_29') { // PHASE2-L2 K2.4: Kz 48 nur, wenn der Kern rechnet
      const aus = Steuerkern.belegWirkungen(gelesen.beleg, profil).find((w) => w.status === 'ausgeschlossen');
      if (aus) return nein(typeof aus.hinweis_detail === 'string' && aus.hinweis_detail.startsWith('steuerfrei_') ? aus.hinweis_detail : 'kern_schliesst_aus');
    }
    if (aw) { // W9: der Kern rechnet Kz 41/43 nur mit allen Pflichtangaben; schließt er aus, wird nichts geschrieben
      const aus = Steuerkern.belegWirkungen(gelesen.beleg, profil).find((w) => w.status === 'ausgeschlossen');
      if (aus) return nein(typeof aus.hinweis_detail === 'string' && aus.hinweis_detail.startsWith('ausland_ware_') ? aus.hinweis_detail : 'kern_schliesst_aus');
    }
  } catch { return nein('drift_gegenprobe'); }
  const zahlungsrefs = einnahmeOk && Array.isArray(bericht.refs) && bericht.refs.length ? bericht.refs : null; // Teil 2: Verweise für den Abgleich späterer Webhook-Belege (Index array-contains)
  const zahlungsnetz = einnahmeOk && Array.isArray(bericht.netz) && bericht.netz.length ? bericht.netz : null;
  const felder = { steuer, schema_version: 2, ...neuLegacy, buchungstext, ...(einl !== null ? { gutschein_einloesung: true } : {}), ...(zahlungsrefs ? { bericht_zahlungsrefs: zahlungsrefs } : {}), ...(zahlungsnetz ? { bericht_zahlungsnetz: zahlungsnetz } : {}) };
  const maske = ['steuer', 'schema_version', 'mwst_satz', 'betrag_netto', 'datum', 'buchungstext', 'gutschein_einloesung', ...(zahlungsrefs ? ['bericht_zahlungsrefs'] : []), ...(zahlungsnetz ? ['bericht_zahlungsnetz'] : []), ...(kat !== undefined ? ['kategorie'] : []), ...('ust_unklar' in d ? ['ust_unklar'] : []), ...Object.keys(dokNeu)];
  let write;
  try { write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime }); } catch { return nein('kern_fehler'); }
  // W6: Geschwister anlegen (exists: false: ein paralleler Aufruf oder Fremdzustand lässt den ganzen Commit scheitern)
  let geschwisterWrite = null;
  if (neuG) {
    const legG = { typ: d.typ, quelle: d.quelle, ...(d.absender !== undefined ? { absender: d.absender } : {}), ...(d.rechnungsnr !== undefined ? { rechnungsnr: d.rechnungsnr } : {}), bezahlt: d.bezahlt === true, ...(d.bezahlt_am !== undefined ? { bezahlt_am: d.bezahlt_am } : {}),
      createdAt: zeit, betrag: nt.brutto_cent / 100, datum: re, klaerung_gruppe: { ...gruppe, rolle: 'null', art: nt.art }, ...nullBestaetigungDok(nullBestaetigung),
      // Gate 1 Teil 2: Name für das Belegarchiv (sonst „Eingehende Rechnung“) und Zeit der Bestellung (Teil desselben Vorgangs; der Klärungszeitpunkt steht im Audit)
      name: `${ntArt.text} · ${typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 150) : `Bestellung ${d.rechnungsnr || id}`}` };
    if (typeof d.createdAt === 'string' && !Number.isNaN(Date.parse(d.createdAt))) legG.createdAt = new Date(Date.parse(d.createdAt)).toISOString();
    const stG0 = { ...neuG.steuer, steuerfall_herkunft: 'nutzer', herkunft: { ...(istObjekt(neuG.steuer.herkunft) ? neuG.steuer.herkunft : {}), weg: 'klaerungsdialog', kern_version: Steuerkern.KERN_VERSION } };
    const altG = Steuerkern.kassenbelegAltfelder(stG0);
    const btG = `${ntArt.text} aus Bestellung ${d.rechnungsnr || id}, von dir bestätigt am ${datumText(heute)}`;
    const dG = { ...legG, mwst_satz: altG.mwst_satz, betrag_netto: altG.betrag_netto, buchungstext: btG };
    const stG = { ...stG0, migration: { flags: [], hinweise: [], legacy_hash: legacyHash(dG), klaerung: { art: 'klaerungsdialog_teil', gruppe_id: id, anfrage_id: anfrageId || null } } };
    const probeG = { ...dG, schema_version: 2, steuer: stG, id: sid };
    try {
      if (Steuerkern.driftStatus(probeG) !== 'ok') return nein('drift_gegenprobe');
      const gl = Steuerkern.belegFuerKern(probeG, profil);
      if (!gl || gl.quelle !== 'v2' || !gl.beleg || gl.beleg.steuer.steuerfall !== ntArt.steuerfall) return nein('drift_gegenprobe');
      if (nt.art === 'steuerfrei_4_8_29') { const aus = Steuerkern.belegWirkungen(gl.beleg, profil).find((w) => w.status === 'ausgeschlossen'); if (aus) return nein(typeof aus.hinweis_detail === 'string' && aus.hinweis_detail.startsWith('steuerfrei_') ? aus.hinweis_detail : 'kern_schliesst_aus'); } // PHASE2-L2 K2.4
      geschwisterWrite = schreibe.anlegen(dokPfad(uid, sid), { ...dG, createdAt: zeitstempel(dG.createdAt), schema_version: 2, steuer: stG }); // KASSE-P1b: echter Zeitstempel (App liest .toDate())
    } catch { return nein('kern_fehler'); }
  }
  return { code: 'geklaert', geschwisterWrite, geschwister_id: neuG ? sid : null, geschwister_steuerfall: neuG ? ntArt.steuerfall : null, write, sperrDok: dok, steuerfall: steuer.steuerfall, saetze: ergebnisPos.map((p) => p.satz_bp), abweichungen: abweichungen.length, abweichungenListe: abweichungen, ku, pdGrund, hinweisAusland, bericht: berichtOk, warnung14: warn14, satzfrage: satzfrage && einnahmeOk ? satzfrage.wert : null };
}

// ---------------------------------------------------------------------------------------------
// Gegenaktion (Rücknahme): POST /migration { aktion: 'beleg_klaerung_zuruecknehmen', anfrage_id, beleg_id, update_time?, bestaetigt: true }.
// Stellt aus steuer.migration.klaerung (art 'klaerungsdialog') den Vorzustand her: Altfelder aus legacy_vorher (null = Feld gelöscht), steuer aus vorher_steuer (fehlt = Feld gelöscht),
// schema_version (vorher_schema_version 1 = Feld gelöscht). Nur wenn der Beleg seit der Klärung nicht verändert wurde (legacy_hash des Belegs passt noch; sonst 'beleg_veraendert',
// Änderungen des Nutzers werden nie überschrieben), kein gesperrter Wirkzeitraum (neu und alt), updateTime-Vorbedingung. Wiederholung: der Beleg trägt danach keine Klärungsmarke mehr,
// ein zweiter Aufruf ist 409 nicht_geklaert und ändert nichts (die App behandelt das als erledigt). Gleicher Schalter wie die Klärung.
// ---------------------------------------------------------------------------------------------
export function ruecknahmeFehler(body) {
  if (body.aktion !== ZURUECK_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'bestaetigt', 'token'])) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  if (body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  return null;
}

export function ruecknahmeBauen(uid, id, dok, kontext) {
  const { profil, festPerioden = [], kernOptionen, updateTimeErwartet = null, bericht: berichtPruefung = null, geschwister = null } = kontext;
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const st = istObjekt(d.steuer) ? d.steuer : null;
  const k = st && istObjekt(st.migration) && istObjekt(st.migration.klaerung) ? st.migration.klaerung : null;
  if (!k || k.art !== KLAERUNG_ART || !istObjekt(k.legacy_vorher)) return nein('nicht_geklaert');
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert'); // nach nicht_geklaert: eine Wiederholung nach Netzabbruch trägt die alte update_time
  // P5a: Sammelbeleg aus einem Bericht: nur mit bestandener Prüfung (echt, Tag nicht zurückgezogen, kein Gegenbeleg, keine Korrektur); die Sperre bleibt, die Rücknahme schreibt sie nicht an
  const bericht = istObjekt(berichtPruefung) ? berichtPruefung : null;
  const berichtOk = !!bericht && bericht.ok === true && istBerichtPraefix(id) && bericht.tag === d.bezahlt_am && d.bericht_art === bericht.art
    && Array.isArray(d.gesperrt_durch) && d.gesperrt_durch.length === 1 && d.gesperrt_durch[0] === 'plattformbericht' && st.gesperrt !== true;
  if (d.gesperrt === true || st.gesperrt === true) {
    if (bericht && bericht.ok !== true && typeof bericht.grund === 'string') return nein(bericht.grund, { ...(GESPERRT_GRUENDE.includes(bericht.grund) ? { gesperrt: true } : {}), ...(Number.isSafeInteger(bericht.anzahl) ? { anzahl: bericht.anzahl } : {}) });
    if (!berichtOk) return nein('beleg_gesperrt', { gesperrt: true });
  }
  if (typeof st.migration.legacy_hash !== 'string' || legacyHash(d) !== st.migration.legacy_hash) return nein('beleg_veraendert');
  const vorher = istObjekt(k.vorher_steuer) ? k.vorher_steuer : null;
  // Gegenlesung BT (S1): die Marke liegt im vom Client schreibbaren Steuerteil; Merkmale, die nur der Worker setzt (wirkungslos, gesperrt), nie aus ihr übernehmen
  if (vorher && (vorher.wirkungslos === true || vorher.gesperrt === true || typeof vorher.steuerfall !== 'string')) return nein('marke_ungueltig');
  if (festPerioden.length) {
    const ps = [...wirkPerioden({ steuer: st }, profil, kernOptionen), ...(vorher ? wirkPerioden({ schema_version: 2, steuer: vorher }, profil, kernOptionen) : [])];
    if (ps.some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  }
  const lv = k.legacy_vorher;
  // Phase 2 W6 (BP-k3 3.7): Klärung mit 0-%-Teil: das Geschwister (klaerung_gruppe.teile) muss unverändert sein (Gruppe, Betrag, legacy_hash), sonst gruppe_veraendert; fehlt es, wird
  // nur das Original hergestellt (Audit geschwister_fehlt). Seine Zeiträume zählen bei der Festschreibung mit. Gelöscht wird es im selben Commit (Vorbedingung updateTime).
  const gruppe = istObjekt(d.klaerung_gruppe) && Object.hasOwn(lv, 'klaerung_gruppe') ? d.klaerung_gruppe : null;
  const sid = gruppe && Array.isArray(gruppe.teile) ? gruppe.teile.find((t) => t !== id) : null;
  let geschwisterWrite = null;
  let gSteuer = null;
  if (gruppe) {
    if (gruppe.id !== id || typeof sid !== 'string') return nein('gruppe_veraendert');
    if (geschwister && istObjekt(geschwister.daten)) {
      const gd = geschwister.daten;
      const gg = istObjekt(gd.klaerung_gruppe) ? gd.klaerung_gruppe : null;
      const gs = istObjekt(gd.steuer) ? gd.steuer : null;
      const gk = gs && istObjekt(gs.migration) && istObjekt(gs.migration.klaerung) ? gs.migration.klaerung : null;
      const cent = (x) => Steuerkern.euroZuCent(Number(x));
      if (!gg || gg.id !== id || gg.rolle !== 'null' || gg.gesamt_cent !== gruppe.gesamt_cent || !gk || gk.art !== 'klaerungsdialog_teil' || gk.gruppe_id !== id
        || typeof gs.migration.legacy_hash !== 'string' || legacyHash(gd) !== gs.migration.legacy_hash || cent(gd.betrag) + cent(d.betrag) !== gruppe.gesamt_cent
        || gd.deleted === true || gd.storniert === true || gs.gesperrt === true || gs.wirkungslos === true) return nein('gruppe_veraendert');
      gSteuer = gs;
      try { geschwisterWrite = schreibe.loeschen(dokPfad(uid, sid), { updateTime: geschwister.updateTime }); } catch { return nein('kern_fehler'); }
    }
  }
  if (gSteuer && festPerioden.length && wirkPerioden({ ...geschwister.daten, id: sid }, profil, kernOptionen).some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  const felder = {};
  const mitKategorie = Object.prototype.hasOwnProperty.call(lv, 'kategorie'); // nur Klärungen mit gewählter Kategorie (P3) stellen sie wieder her; ältere Marken lassen sie unberührt
  const w6Felder = ['betrag', 'klaerung_gruppe', 'bestaetigung_mehrzweck', 'global_e', 'fremd', 'bestaetigung', 'eigene_ust_id', 'spende_durchlaufend', 'steuerfrei_nummer'].filter((f) => Object.hasOwn(lv, f)); // W6: nur Klärungen mit 0-%-Teil; Global-e: Betrag, Marke, fremd
  const maske = ['steuer', 'schema_version', 'mwst_satz', 'betrag_netto', 'datum', 'buchungstext', 'ust_unklar', 'gutschein_einloesung', ...(mitKategorie ? ['kategorie'] : []), ...(k.bericht_sammelbeleg === true ? ['bericht_zahlungsrefs', 'bericht_zahlungsnetz'] : []), ...w6Felder]; // Felder ohne Wert in 'felder' werden gelöscht
  for (const f of ['mwst_satz', 'betrag_netto', 'datum', 'buchungstext', 'ust_unklar', ...(mitKategorie ? ['kategorie'] : []), ...w6Felder]) if (lv[f] !== null && lv[f] !== undefined) felder[f] = lv[f];
  if (vorher) felder.steuer = vorher;
  if (k.vorher_schema_version === 2) felder.schema_version = 2;
  let write;
  try { write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime }); } catch { return nein('kern_fehler'); }
  return { code: 'zurueckgenommen', write, dok, vorher_steuerfall: typeof st.steuerfall === 'string' ? st.steuerfall : null, geschwisterWrite, ...(gruppe ? { geschwister_id: sid, geschwister_fehlt: !geschwisterWrite } : {}) };
}

// Festschreibungen (neu) und alte Monatsabschlüsse lesen; nur aufrufen, wenn geschrieben werden soll
async function sperrenLaden(fs, uid) {
  const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
  const festPerioden = liste.dokumente.filter((x) => ['festgeschrieben', 'sperre_laeuft'].includes(x.daten && x.daten.status)).map((x) => String(x.pfad).split('/').pop());
  const altFest = await altFestMonate(fs, uid);
  return { festPerioden, altFest: altFest.monate.length || altFest.unvollstaendig ? altFest : null };
}
const altGesperrt = (e, id, dok, altFest) => !altFest || altMonateSperren([{ id, write: e.write, code: e.code }], [id], () => dok, altFest)[0].write;

// schalterPflicht false: nur die Rücknahme (Notaus sperrt den Rückweg nie, Vertrag Abschnitt 15). Besitz, Profil und Beleg werden trotzdem geprüft.
async function gemeinsamLesen(body, deps, cors, schalterPflicht = true) {
  const uid = body.userId;
  const fs = await schichtFuer(deps);
  const docs = await fs.batchGet([aktuellPfad(uid), CONFIG_PFAD, kopfPfad(uid), dokPfad(uid, body.beleg_id)]);
  const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
  if (schalterPflicht && featureAktiv(config, FEATURE_KLAERUNGSDIALOG) !== true) return { antwort: featureAusAntwort(cors) }; // fail-closed: fehlt, 'aus' oder nicht lesbar = 503
  const profil = docs.get(aktuellPfad(uid))?.daten;
  if (!profilBereit(profil)) return { antwort: fehlerAntwort(409, 'PROFIL_NICHT_BESTAETIGT', cors) };
  const dok = docs.get(dokPfad(uid, body.beleg_id));
  if (!dok) return { antwort: fehlerAntwort(404, 'BELEG_FEHLT', cors) };
  return { fs, docs, profil, dok };
}
function abgelehntAntwort(e, cors) {
  if (e.code === 'fehlt') return fehlerAntwort(404, 'BELEG_FEHLT', cors);
  if (e.gesperrt) return fehlerAntwort(409, 'GESPERRT', cors, { grund: e.grund });
  return fehlerAntwort(409, 'KLAERUNG_ABGELEHNT', cors, { grund: e.grund, ...(Number.isSafeInteger(e.verkauft_cent) ? { verkauft_cent: e.verkauft_cent, eingeloest_cent: e.eingeloest_cent } : {}), ...(e.saldo_unbekannt === true ? { saldo_unbekannt: true } : {}), ...(e.blocker ? { blocker: e.blocker } : {}), ...(e.pd_grund ? { pd_grund: e.pd_grund } : {}), ...(Number.isSafeInteger(e.anzahl) ? { anzahl: e.anzahl } : {}), ...(typeof e.anbieter_land === 'string' ? { anbieter_land: e.anbieter_land } : {}), ...(e.abweichungen ? { abweichungen: e.abweichungen } : {}), ...(e.referenz_datum ? { referenz_datum: e.referenz_datum } : {}) });
}
function fehlerBehandlung(err, name, cors) {
  if (err instanceof FirestoreFehler && (err.klasse === 'PARALLEL' || err.art === 'konflikt')) return fehlerAntwort(409, 'PARALLELER_AUFRUF', cors);
  if (err instanceof BudgetFehler) return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
  return regelFehler(err, name, cors);
}

export async function regelBelegKlaerungZuruecknehmen(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = ruecknahmeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  try {
    const l = await gemeinsamLesen(body, deps, cors, false);
    if (l.antwort) return l.antwort;
    const bericht = await berichtSammelbelegPruefen({ fs: l.fs, env, uid, id, daten: l.dok.daten }); // null bei allen anderen Belegen
    if (bericht && bericht.schluessel_fehlt) return fehlerAntwort(503, 'PLATTFORM_SCHLUESSEL_FEHLT', cors);
    const kontext = { profil: l.profil, festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, bericht };
    // W6: Geschwister des 0-%-Teils mitlesen (nur wenn das Original eine Gruppe trägt)
    const kg = istObjekt(l.dok.daten.klaerung_gruppe) && Array.isArray(l.dok.daten.klaerung_gruppe.teile) ? l.dok.daten.klaerung_gruppe.teile.find((t) => t !== id) : null;
    if (typeof kg === 'string' && DOK_ID_MUSTER.test(kg)) kontext.geschwister = (await l.fs.batchGet([dokPfad(uid, kg)])).get(dokPfad(uid, kg)) || null;
    let e = ruecknahmeBauen(uid, id, l.dok, kontext);
    if (e.code === 'zurueckgenommen') {
      const sp = await sperrenLaden(l.fs, uid);
      kontext.festPerioden = sp.festPerioden;
      if (sp.festPerioden.length) e = ruecknahmeBauen(uid, id, l.dok, kontext);
      if (e.code === 'zurueckgenommen' && !altGesperrt(e, id, l.dok, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
      if (e.code === 'zurueckgenommen' && kontext.geschwister && !altGesperrt(e, kg, kontext.geschwister, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true }); // CU H-4: auch das Geschwister
    }
    if (e.code === 'zurueckgenommen') {
      // S7: eine Erstattung, die auf diesen Beleg verweist (ursprung_id oder Korrekturbezug), würde ins Leere zeigen: keine Rücknahme
      pruefe: for (const ziel of [id, ...(e.geschwister_id ? [e.geschwister_id] : [])]) { // W6: auch das Geschwister
        for (const feld of ['ursprung_id', 'steuer.bezug.korrigiert_beleg_id']) {
          const q = { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: ziel } } }, limit: 1 };
          const treffer = await l.fs.runQuery(`users/${uid}`, q);
          if (treffer.some((t) => String(t.pfad) !== dokPfad(uid, ziel) && String(t.pfad) !== dokPfad(uid, id) && (!e.geschwister_id || String(t.pfad) !== dokPfad(uid, e.geschwister_id)))) { e = nein('erstattung_verknuepft'); break pruefe; }
        }
      }
    }
    if (e.code !== 'zurueckgenommen') return abgelehntAntwort(e, cors);
    const audit = await auditSchreibvorgaenge(uid, l.docs.get(kopfPfad(uid)), {
      aktion: 'beleg_klaerung_zuruecknehmen', ziel: body.anfrage_id, vorher: { steuer: l.dok.daten.steuer, mwst_satz: l.dok.daten.mwst_satz ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: 'beleg_klaerung_zuruecknehmen', beleg_id: id, vorher_steuerfall: e.vorher_steuerfall, ...(e.geschwister_id ? { geschwister_id: e.geschwister_id, ...(e.geschwister_fehlt ? { geschwister_fehlt: true } : {}) } : {}) },
    });
    await l.fs.commit([e.write, ...(e.geschwisterWrite ? [e.geschwisterWrite] : []), ...audit.writes]);
    return antwort({ ok: true, code: 'zurueckgenommen', beleg_id: id }, 200, cors);
  } catch (err) { return fehlerBehandlung(err, 'beleg_klaerung_zuruecknehmen', cors); }
}

// ---------------------------------------------------------------------------------------------
// Handler Klärung
// ---------------------------------------------------------------------------------------------
export async function regelBelegKlaeren(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = eingabeFehler(body);
  // Phase 2 W6/W9: null_teil, ausland_ware und ihre Bestätigungen nur mit Schalter k3_null_teil bzw. ausland_ware; ohne Schalter dieselbe 400-Antwort wie bisher (Reihenfolge der Prüfungen unverändert)
  if (fehler && eingabeFehler(body, { k3: true, aw: true, k24: true }) !== null) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  const vorschau = body.modus === 'vorschau';
  try {
    if (fehler) {
      const f0 = await schichtFuer(deps);
      const c0 = (await f0.batchGet([CONFIG_PFAD])).get(CONFIG_PFAD);
      const cf0 = configFuerKonto(configBereinigen(c0?.daten), uid);
      if (eingabeFehler(body, { k3: featureAktiv(cf0, FEATURE_K3_NULL_TEIL) === true, aw: featureAktiv(cf0, FEATURE_AUSLAND_WARE) === true, k24: featureAktiv(cf0, FEATURE_STEUERFREI_SPENDE) === true }) !== null) return fehlerAntwort(400, fehler, cors);
    }
    const l = await gemeinsamLesen(body, deps, cors);
    if (l.antwort) return l.antwort;
    const { fs, docs, profil, dok } = l;
    const cfg = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
    const k3 = featureAktiv(cfg, FEATURE_K3_NULL_TEIL) === true;
    const awAn = featureAktiv(cfg, FEATURE_AUSLAND_WARE) === true; // W9
    const k24 = k3 && featureAktiv(cfg, FEATURE_STEUERFREI_SPENDE) === true; // PHASE2-L2 K2.4
    const mitNull = k3 && istObjekt(body.angaben) && body.angaben.null_teil !== undefined;
    const geschwister = mitNull ? ((await fs.batchGet([dokPfad(uid, geschwisterId(id))])).get(dokPfad(uid, geschwisterId(id))) || null) : null;
    const pd = await plattformDatenDesBelegs(env, uid, id, dok.daten);
    const pdGrund = pd && !pd.ok ? pd.grund : null;
    const bericht = await berichtSammelbelegPruefen({ fs, env, uid, id, daten: dok.daten, einzelbelege: true, einzelbelegeOk: body.einzelbelege_ok === true, vorschau }); // P5a: null bei allen anderen Belegen
    if (bericht && bericht.schluessel_fehlt) return fehlerAntwort(503, 'PLATTFORM_SCHLUESSEL_FEHLT', cors);
    const dm = dok.daten.moeglicherweise_doppelt; // Teil 2: Zahlung, die als möglicherweise doppelt offen gelassen wurde
    let marke = null;
    let doppelt = istObjekt(dm) && typeof dm.sammelbeleg_id === 'string' ? { aktiv: await sammelbelegAktiv(fs, uid, dm.sammelbeleg_id) } : null;
    // Teil 4: Marke „Prüfung nicht möglich“: beim Klären wird die Prüfung nachgeholt und ein Treffer wie eine Marke behandelt
    if (!doppelt && dok.daten.pruefung_doppelt_unmoeglich === true) {
      const dd = dok.daten;
      const nach = await sammelbelegDoppelt({ fs, uid, plattformRef: dd.plattform_ref, plattformRefAlt: dd.plattform_ref_alt, bezahltAm: typeof dd.bezahlt_am === 'string' ? dd.bezahlt_am : null, betragCent: istObjekt(dd.fremd) ? null : Steuerkern.euroZuCent(Number(dd.betrag)) });
      if (nach && nach.fehler) return fehlerAntwort(409, 'KLAERUNG_ABGELEHNT', cors, { grund: 'doppelt_pruefung_nicht_moeglich' });
      if (nach) { marke = nach; doppelt = { aktiv: true }; }
    }
    if (pdGrund === 'schluessel_fehlt') return fehlerAntwort(503, 'PLATTFORM_SCHLUESSEL_FEHLT', cors); // S3: Signatur da, Schlüssel fehlt im Worker: fail-closed, nicht 'nur Nutzerwerte'
    const kontext = { profil, zeit, anfrage_id: body.anfrage_id, festPerioden: [], kernOptionen: undefined, pdGrund, updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, vorschau,
      nurNutzerwerte: body.nur_nutzerwerte === true, kuBestaetigt: body.ku_warnung_bestaetigt === true, abweichungBestaetigt: body.abweichung_bestaetigt === true, datumAbweichungBestaetigt: body.datum_abweichung_bestaetigt === true, landBestaetigt: body.land_unbekannt_bestaetigt === true, bericht, doppelt, marke, doppeltAnderer: body.doppelt_anderer_verkauf_bestaetigt === true, anbieterBestaetigt: body.anbieter_ausland_bestaetigt === true,
      k3, mehrzweckBestaetigt: k3 && body.mehrzweck_bestaetigt === true, p123Bestaetigt: k3 && body.paragraf_12_3_bestaetigt === true, geschwister,
      k24, steuerfreiBestaetigt: k24 && body.steuerfrei_bestaetigt === true, spendeNameBetrag: k24 && body.spende_name_betrag_bekannt === true, spendeKeinAnspruch: k24 && body.spende_kein_eigener_anspruch === true,
      awAn, awNachweis: awAn && body.nachweis_bestaetigt === true, awZm: awAn && body.zm_bestaetigt === true, awGlobalE: awAn && body.global_e_bestaetigt === true,
      satzfrage: istObjekt(deps.berichtSatzfrage) ? deps.berichtSatzfrage : null, // Vertrag v8: nur der Bericht-Import setzt das (regel/plattformbericht-satz.js)
      einlSaldo: k3 && istObjekt(body.angaben) && Number.isSafeInteger(body.angaben.einloesung_cent) ? await gutscheinSaldo(fs, uid, id) : null, einlUeberBestaetigt: k3 && body.einloesung_ueber_verkauf_bestaetigt === true };
    let e = klaerungBauen(uid, id, dok, body.angaben, kontext);
    let versand = body.versand ? versandVorschlag({ versand_brutto_cent: body.versand.brutto_cent, ware: body.versand.ware }) : null;
    // K1 (P3): ohne Zutun des Aufrufers aus den signierten Plattformdaten (nur Vorschau, nur ein Vorschlag, nie gebucht)
    if (!body.versand && vorschau && !pdGrund && istObjekt(dok.daten.plattform_daten)) {
      const va = versandAusPlattform(dok.daten.plattform_daten, Steuerkern.euroZuCent(Number(dok.daten.betrag)));
      const vv = va ? versandVorschlag({ versand_brutto_cent: va.versand_brutto_cent, ware: va.ware }) : null;
      if (vv) versand = { ...vv, quelle: 'plattform', versand: { satz_bp: va.versand_satz_bp, brutto_cent: va.versand_brutto_cent }, ware: va.ware };
    }
    if (e.code === 'geklaert' || e.code === 'vorschau') {
      const sp = await sperrenLaden(fs, uid);
      kontext.festPerioden = sp.festPerioden;
      if (sp.festPerioden.length) e = klaerungBauen(uid, id, dok, body.angaben, kontext);
      if ((e.code === 'geklaert' || e.code === 'vorschau') && !altGesperrt({ code: 'geklaert', write: e.write || {} }, id, dok, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
    }
    if (e.code === 'abgelehnt' || e.code === 'fehlt') return abgelehntAntwort(e, cors);
    if (e.code === 'bereits_geklaert') return antwort({ ok: true, code: 'bereits_geklaert', beleg_id: id }, 200, cors);
    if (e.code === 'vorschau') return antwort({ ok: true, code: 'vorschau', beleg_id: id, update_time: dok.updateTime, vorschau: e.vorschau, ...(versand ? { versand_vorschlag: versand } : {}) }, 200, cors);
    const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
      aktion: 'beleg_klaeren', ziel: body.anfrage_id, vorher: { steuer: istObjekt(dok.daten.steuer) ? dok.daten.steuer : null, mwst_satz: dok.daten.mwst_satz ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: 'beleg_klaeren', beleg_id: id, steuerfall: e.steuerfall, saetze: e.saetze, abweichungen: e.abweichungen, ...(e.ku ? { ku_einnahme: true } : {}), ...(e.pdGrund ? { nur_nutzerwerte: true } : {}), ...(e.bericht ? { bericht_sammelbeleg: true } : {}), ...(e.satzfrage ? { bericht_satzfrage: e.satzfrage } : {}), ...(e.geschwister_id ? { geschwister_id: e.geschwister_id, geschwister_steuerfall: e.geschwister_steuerfall } : {}) },
    });
    await fs.commit([e.write, ...(e.geschwisterWrite ? [e.geschwisterWrite] : []), ...audit.writes]); // W6: Original, Geschwister und Audit in einem Commit
    return antwort({ ok: true, code: 'geklaert', beleg_id: id, steuerfall: e.steuerfall, abweichungen: e.abweichungenListe, ...(e.hinweisAusland ? { hinweis_ausland_ungeprueft: true } : {}), ...(e.ku ? { warnung_14c: e.warnung14 } : {}), ...(versand ? { versand_vorschlag: versand } : {}), ...(e.geschwister_id ? { geschwister_id: e.geschwister_id, geschwister_steuerfall: e.geschwister_steuerfall } : {}) }, 200, cors);
  } catch (err) { return fehlerBehandlung(err, 'beleg_klaeren', cors); }
}

// ---------------------------------------------------------------------------------------------
// Phase 2 Global-e (CR Variante K, Schalter global_e, fehlt = aus): POST /migration { aktion: 'global_e_entscheiden', anfrage_id, beleg_id, update_time?, entscheidung: 'kein' | 'ja',
// betrag_cent? (nur 'ja': was Global-e dir zahlt; vorbelegt mit dem Shopify-Betrag), bestaetigt: true }. Nur an Belegen mit Marke global_e.status 'verdacht' (regel/global-e.js).
// 'kein': normaler Weg wie ohne Erkennung (Hinweis und offen-Marke weg; ein v2-Steuerteil wird aus den Altfeldern neu gebildet wie bei der Umstellung).
// 'ja': vorsichtig in Deutschland versteuert (19 %, 7 % nur bei Ware zu 7 %; Kleinunternehmer ohne USt), Betrag = Zahlung von Global-e; Rücknahme über beleg_klaerung_zuruecknehmen.
// Steuerfrei (Ausfuhr, EU-Lieferung) nur mit Nachweis über den Klärungsweg „Ware ins Ausland“ (W9/A7), nie hier.
// ---------------------------------------------------------------------------------------------
export const GLOBAL_E_AKTION = 'global_e_entscheiden';
export function globalEEingabeFehler(body) {
  if (body.aktion !== GLOBAL_E_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'entscheidung', 'betrag_cent', 'bestaetigt', 'token'])) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  if (body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  if (body.entscheidung !== 'kein' && body.entscheidung !== 'ja') return 'ENTSCHEIDUNG_UNGUELTIG';
  if (body.betrag_cent !== undefined && (body.entscheidung !== 'ja' || !ganz(body.betrag_cent, 1, CENT_MAX))) return 'BETRAG_UNGUELTIG';
  return null;
}
export function globalEBauen(uid, id, dok, body, kontext) {
  const { profil, zeit, festPerioden = [], updateTimeErwartet = null } = kontext;
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const ge0 = istObjekt(d.global_e) ? d.global_e : null;
  // CU H-2: dieselbe Anfrage (anfrage_id) nach einem Netzfehler noch einmal: nichts schreiben, 200
  if (ge0 && ge0.anfrage_id === body.anfrage_id && ge0.status === (body.entscheidung === 'ja' ? 'ja' : 'nein')) return { code: 'bereits_entschieden' };
  // CU H-1: nach „Kein Global-e“ (Fehlklick) bleibt „Ja, Global-e“ möglich, solange der Beleg danach nicht anders geklärt ist (sonst erst zurücknehmen)
  const neinKorrektur = !!ge0 && ge0.status === 'nein' && body.entscheidung === 'ja';
  if (!ge0 || (ge0.status !== 'verdacht' && !neinKorrektur)) return nein('kein_global_e_verdacht');
  if (neinKorrektur && istObjekt(d.steuer) && istObjekt(d.steuer.migration) && istObjekt(d.steuer.migration.klaerung)) return nein('erst_zuruecknehmen');
  const ge = { ...ge0, anfrage_id: body.anfrage_id || null };
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert');
  if (d.deleted === true || d.storniert === true || d.typ !== 'rechnung_ausgehend') return nein('beleg_geloescht');
  if (d.gesperrt === true || (istObjekt(d.steuer) && d.steuer.gesperrt === true)) return nein('beleg_gesperrt', { gesperrt: true });
  const g = klaerungsGrundlage(id, d, profil);
  if (g.code) return nein('kern_fehler');
  const s = g.steuer;
  const heute = berlinTag(zeit);
  const text = ohneGlobalEHinweis(d.buchungstext);
  // CU M-1: Fremdwährung (Marke, Text oder Feld fremd). Die Erkennung läuft vor der Sofortsperre (writeBelegAsAdmin), ust_unklar_vorher fehlt dort: „kein“ lässt ust_unklar dann stehen.
  const fremd = ge.fremdwaehrung === true || globalEFremd(d);
  if (body.entscheidung === 'kein') {
    const bleibtUnklar = ge.ust_unklar_vorher === true || fremd;
    const neuLegacy = { global_e: { ...ge, status: 'nein' }, buchungstext: text, ...(bleibtUnklar ? { ust_unklar: true } : {}) };
    const dNeu = { ...d, ...neuLegacy };
    if (!bleibtUnklar) delete dNeu.ust_unklar;
    const felder = { ...neuLegacy };
    const maske = ['global_e', 'buchungstext', 'ust_unklar'];
    if (d.schema_version === 2) {
      // Steuerteil aus den neuen Altfeldern wie bei der Umstellung (Kern migrationsPlan); passt er nicht, bleibt der Beleg ohne Steuerteil (v1, der Kern liest die Altfelder)
      let st = null;
      try {
        const { steuer: _alt, schema_version: _sv, ...ohne } = dNeu; // eslint-disable-line no-unused-vars
        const e = Steuerkern.migrationsPlan([{ ...ohne, id }], profil, { kern_version: Steuerkern.KERN_VERSION }).plan.eintraege[0];
        if (e && e.aktion === 'schreiben' && e.schreibe && istObjekt(e.schreibe.steuer)) st = { ...e.schreibe.steuer, migration: { ...(istObjekt(e.schreibe.steuer.migration) ? e.schreibe.steuer.migration : { flags: [], hinweise: [] }), legacy_hash: legacyHash(ohne) } };
        if (st && Steuerkern.driftStatus({ ...ohne, schema_version: 2, steuer: st, id }) !== 'ok') st = null;
      } catch { st = null; }
      if (st) { felder.steuer = st; felder.schema_version = 2; }
      maske.push('steuer', 'schema_version');
    }
    if (festPerioden.length) {
      const ps = [...wirkPerioden({ steuer: s }, profil), ...(felder.steuer ? wirkPerioden({ schema_version: 2, steuer: felder.steuer }, profil) : [])];
      if (ps.some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
    }
    let write;
    try { write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime }); } catch { return nein('kern_fehler'); }
    return { code: 'entschieden', write, entscheidung: 'kein', steuerfall: felder.steuer ? felder.steuer.steuerfall : null };
  }
  // 'ja': vorsichtig in Deutschland
  const tag = TAG.test(String(d.bezahlt_am || '')) ? d.bezahlt_am : (TAG.test(String(s.rechnungsdatum || '')) ? s.rechnungsdatum : null);
  if (!tag || !Steuerkern.istDatum(tag) || tag > heute) return nein('datum_ungueltig');
  let status = null;
  try { status = Steuerkern.statusAm(profil, tag).status; } catch { status = null; }
  if (status !== 'regel' && status !== 'ku') return nein('status_nicht_regel');
  const ku = status === 'ku';
  const sieben = !ku && String(d.mwst_satz) === '7';
  if (fremd && body.betrag_cent === undefined) return nein('fremdwaehrung_betrag_noetig'); // CU M-1: nie einen Betrag in Fremdwährung als Euro buchen
  const betrag = body.betrag_cent !== undefined ? body.betrag_cent : (Number.isSafeInteger(ge.betrag_shop_cent) && ge.betrag_shop_cent > 0 ? ge.betrag_shop_cent : Steuerkern.euroZuCent(Number(d.betrag)));
  if (!Number.isSafeInteger(betrag) || betrag <= 0) return nein('brutto_unklar');
  const steuerwahl = ku ? 'ku' : sieben ? 'inland_7' : 'inland_19';
  const erwartet = ku ? 'A_KU' : sieben ? 'A_INLAND_7' : 'A_INLAND_19';
  let neu;
  try {
    const ein = { ...klaerungEingabe(id, s, steuerwahl), rechnungsdatum: tag, leistungsdatum: tag, betrag: { cent: betrag, art: 'brutto' }, zahlungen: d.bezahlt === true ? [{ datum: tag, betrag_cent: betrag, art: 'zahlung', kanal: 'plattform' }] : [] };
    delete ein.leistung;
    const r = Steuerkern.normalisiereEingabe(ein, { profil, stichtag: heute });
    neu = r && r.beleg;
    if (!neu || !istObjekt(neu.steuer) || neu.steuer.steuerfall !== erwartet || (r.pflichtfeld_fehler || []).length || neu.steuer.summe.brutto_cent !== betrag) return nein('kern_ungueltig');
    const v = Steuerkern.validiereBeleg(neu, { modus: 'streng', stichtag: heute });
    if (((v && v.blocker) || []).length) return nein('kern_ungueltig');
  } catch { return nein('kern_fehler'); }
  if (festPerioden.length && [...wirkPerioden({ steuer: s }, profil), ...wirkPerioden(neu, profil)].some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  const steuerOhne = { ...neu.steuer, steuerfall_herkunft: 'nutzer', herkunft: { ...(istObjekt(neu.steuer.herkunft) ? neu.steuer.herkunft : {}), weg: 'klaerungsdialog', kern_version: Steuerkern.KERN_VERSION } };
  const alt = Steuerkern.kassenbelegAltfelder(steuerOhne);
  const textJa = fremd ? text.split(' · ').filter((t) => !(t.includes('nicht in Euro umgerechnet'))).join(' · ') : text; // CU M-1: Fremdwährungshinweise raus (Betrag in Euro vom Nutzer)
  const buchungstext = [textJa, `${kontext.awAn === true ? GLOBAL_E_JA_TEXT_W9 : GLOBAL_E_JA_TEXT} (${datumText(heute)})`].filter(Boolean).join(' · ');
  const neuLegacy = { mwst_satz: alt.mwst_satz, betrag_netto: alt.betrag_netto, datum: tag, betrag: betrag / 100, global_e: { ...ge, status: 'ja', betrag_cent: betrag } };
  const dNeu = { ...d, ...neuLegacy, buchungstext };
  delete dNeu.ust_unklar; delete dNeu.fremd; delete dNeu.steuer; delete dNeu.schema_version;
  const vorherWert = (f) => (d[f] === undefined ? null : d[f]);
  const felderVorher = ['mwst_satz', 'betrag_netto', 'datum', 'ust_unklar', 'buchungstext', 'betrag', 'global_e', ...(d.fremd !== undefined ? ['fremd'] : [])];
  const klaerung = { art: KLAERUNG_ART, steuerwahl: erwartet, global_e: true, am: zeit, vorher: s.unbekannt_grund || null, anfrage_id: body.anfrage_id || null, quelle: g.quelle, bestaetigt_von_nutzer: true,
    legacy_vorher: Object.fromEntries(felderVorher.map((f) => [f, vorherWert(f)])), vorher_schema_version: d.schema_version === 2 ? 2 : 1, ...(istObjekt(d.steuer) ? { vorher_steuer: d.steuer } : {}) };
  const steuer = { ...steuerOhne, migration: { flags: [], hinweise: [], legacy_hash: legacyHash(dNeu), klaerung } };
  try {
    const probe = { ...dNeu, schema_version: 2, steuer, id };
    if (Steuerkern.driftStatus(probe) !== 'ok') return nein('drift_gegenprobe');
    const gl = Steuerkern.belegFuerKern(probe, profil);
    if (!gl || gl.quelle !== 'v2' || !gl.beleg || gl.beleg.steuer.steuerfall !== erwartet) return nein('drift_gegenprobe');
  } catch { return nein('drift_gegenprobe'); }
  const felder = { steuer, schema_version: 2, ...neuLegacy, buchungstext };
  const maske = ['steuer', 'schema_version', 'mwst_satz', 'betrag_netto', 'datum', 'betrag', 'global_e', 'buchungstext', 'ust_unklar', ...(d.fremd !== undefined ? ['fremd'] : [])];
  let write;
  try { write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime }); } catch { return nein('kern_fehler'); }
  return { code: 'entschieden', write, entscheidung: 'ja', steuerfall: erwartet, tag };
}
export async function regelGlobalEEntscheiden(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = globalEEingabeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  try {
    const l = await gemeinsamLesen(body, deps, cors, false);
    if (l.antwort) return l.antwort;
    if (featureAktiv(configFuerKonto(configBereinigen(l.docs.get(CONFIG_PFAD)?.daten), uid), FEATURE_GLOBAL_E) !== true) return featureAusAntwort(cors);
    const kontext = { profil: l.profil, zeit, festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null,
      awAn: featureAktiv(configFuerKonto(configBereinigen(l.docs.get(CONFIG_PFAD)?.daten), uid), FEATURE_AUSLAND_WARE) === true }; // W9: Text nennt den Weg
    let e = globalEBauen(uid, id, l.dok, body, kontext);
    if (e.code === 'bereits_entschieden') return antwort({ ok: true, code: 'bereits_entschieden', beleg_id: id }, 200, cors); // CU H-2
    if (e.code === 'entschieden') {
      const sp = await sperrenLaden(l.fs, uid);
      kontext.festPerioden = sp.festPerioden;
      if (sp.festPerioden.length) e = globalEBauen(uid, id, l.dok, body, kontext);
      if (e.code === 'entschieden' && !altGesperrt({ code: 'geklaert', write: e.write }, id, l.dok, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
      // CU H-4: auch der neue Stand (Datum der Buchung = bezahlt_am bzw. Rechnungsdatum)
      if (e.code === 'entschieden' && e.tag && !altGesperrt({ code: 'geklaert', write: e.write }, id, { ...l.dok, daten: { ...l.dok.daten, bezahlt_am: e.tag, datum: e.tag } }, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
    }
    if (e.code !== 'entschieden') return abgelehntAntwort(e, cors);
    const audit = await auditSchreibvorgaenge(uid, l.docs.get(kopfPfad(uid)), {
      aktion: GLOBAL_E_AKTION, ziel: body.anfrage_id, vorher: { steuer: istObjekt(l.dok.daten.steuer) ? l.dok.daten.steuer : null, global_e: l.dok.daten.global_e ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: GLOBAL_E_AKTION, beleg_id: id, entscheidung: e.entscheidung, steuerfall: e.steuerfall },
    });
    await l.fs.commit([e.write, ...audit.writes]);
    return antwort({ ok: true, code: 'entschieden', beleg_id: id, entscheidung: e.entscheidung, steuerfall: e.steuerfall }, 200, cors);
  } catch (err) { return fehlerBehandlung(err, GLOBAL_E_AKTION, cors); }
}
