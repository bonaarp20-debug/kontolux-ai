// regel/fremd-klaeren.js: Klärungsweg P6, Fremdwährung (Konzept docs/klaerung-p6-konzept.md, Bericht docs/klaerung-p6-bericht.md). Keine Steuer- oder Rechtsberatung: Kontolux rechnet, der Nutzer bestätigt.
// Nutzeraktion POST /migration { aktion: 'beleg_fremd_klaeren', anfrage_id, beleg_id, update_time?, modus?: 'vorschau', bestaetigt, angaben { rechnungsdatum, leistungsdatum?, positionen? [{ satz_bp, betrag_cent }],
// kurs? }, kurs_bestaetigt, kurs_eigener_bestaetigt?, kurs_abweichung_bestaetigt?, abweichung_bestaetigt?, datum_abweichung_bestaetigt?, nur_nutzerwerte?, ku_warnung_bestaetigt? }.
// Fälle: F1 Einnahme in Fremdwährung mit mehreren Sätzen (fremd.status 'mischsatz'): der Nutzer gibt die Fremdwährungsbeträge je Satz (19/7 %) an, Summe = Kundenbetrag auf den kleinsten Betrag.
// F2 Kurs fehlt in der Tabelle (fremd.status 'vorlaeufig_kurs_fehlt', Monat nicht in config/ust_kurse_JJJJ): der Nutzer trägt den veröffentlichten BMF-Monatskurs ein (nur für beendete Monate,
// die Tabelle hat Vorrang, Z3), mit Zusatzbestätigung über 5 % Abweichung zu den Vergleichswerten oder ohne Vergleichswert (Z1). F7 Altbelege ohne Feld fremd (nur Hinweistext): das Feld wird aus
// Text und Betrag nachgebildet (beide müssen passen). Umgerechnet wird immer nach dem BMF-Monatskurs (§ 16 Abs. 6 UStG, J3), nie nach dem Euro-Betrag der Plattform (Z2): der bleibt Kontrollzahl.
// Rechnung: Kursmonat aus dem Kern (fremdKursMonat: Soll = Leistungsmonat, Ist = Zahlungsmonat), fremdUmrechnen je Position, Kern-Beleg mit Positionen je Satz und EINER Zahlung über den Euro-Betrag,
// validiereBeleg streng, Gegenprobe Drift-Wächter und alleWirkungen mit der Kern-Option fremdwaehrung (der Kern darf den Beleg nicht ausschließen), Festschreibung neu und alt.
// Geschrieben wird in EINEM Schreibvorgang mit updateTime-Vorbedingung samt Audit (nur IDs und Zähler). Schalter klaerung_fremd (Standard aus), zusätzlich klaerungsdialog und die Kern-Option
// fremdwaehrung des Kontos; fehlt eines: 503, nichts geschrieben. Die Rücknahme (beleg_fremd_klaerung_zuruecknehmen) prüft die Schalter nicht (Notaus sperrt den Rückweg nie). Kern unverändert.
import * as Steuerkern from '../steuerkern/index.js';
import {
  antwort, fehlerAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, featureAusAntwort, jetztIso, schichtFuer, regelFehler,
  listeAlle, kernOptionenFuerKontoLaden, ANFRAGE_ID_MUSTER, FEATURE_KLAERUNGSDIALOG, FEATURE_FREMDWAEHRUNG, FEATURE_KLAERUNG_FREMD,
} from './gemeinsam.js';
import { schreibe, FirestoreFehler, BudgetFehler } from './firestore.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { aktuellPfad } from './steuerprofil.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { legacyHash } from './drift.js';
import { klaerungsGrundlage, klaerungEingabe } from './klaerung.js';
import { altFestMonate, altMonateSperren } from './klaerung-altmonat.js';
import { saetzeAm } from './mischsatz-b.js';
import { plattformDatenDesBelegs } from './plattform-signatur.js';
import { BMF_WAEHRUNGEN, AUSGESETZT, kursLesen } from './ust-kurse.js';
import { kundenbetragCent, kategorieFuerSatz } from './fremd-feld.js';
import { buchungstextNachUmrechnung, nachtragVorpruefung, nachtragBerechnen, KLAERLISTE, kursOffenMerken } from './kurs-nachtrag.js';
import { kundenlandLage, KUNDENLAND_FORM } from './kundenland.js';

export const FREMD_KLAEREN_AKTION = 'beleg_fremd_klaeren';
export const FREMD_ZURUECK_AKTION = 'beleg_fremd_klaerung_zuruecknehmen';
export const KLAERUNG_ART_FREMD = 'klaerung_fremd';
// Z1: Schwelle der Zusatzbestätigung beim selbst eingetragenen Kurs (technische Vorsicht wie der Kern-Hinweis W_KURSDIFFERENZ_GROSS, keine Rechtsaussage)
export const KURS_SCHWELLE_PROZENT = 5;
const QUELLEN = Object.freeze(['shopify_webhook', 'mollie_webhook', 'stripe_webhook', 'paypal_webhook']); // wie regel/beleg-klaeren.js (klärbare Quellen)
const DOK_ID_MUSTER = /^[A-Za-z0-9_.-]{1,200}$/;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const KURS_TEXT = /^\d{1,6}(\.\d{1,6})?$/;
const WAEHRUNG = /^[A-Z]{3}$/;
const CENT_MAX = 1000000000;
const SCHLUESSEL = ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'angaben', 'bestaetigt', 'modus', 'nur_nutzerwerte', 'kurs_bestaetigt', 'kurs_eigener_bestaetigt', 'kurs_abweichung_bestaetigt',
  'abweichung_bestaetigt', 'datum_abweichung_bestaetigt', 'ku_warnung_bestaetigt', 'token',
  'kundenland_bestaetigt']; // Welle A B2 (06.12.2026): Klärweg „Kundenland angeben“
const BESTAETIGUNGEN = ['nur_nutzerwerte', 'kurs_bestaetigt', 'kurs_eigener_bestaetigt', 'kurs_abweichung_bestaetigt', 'abweichung_bestaetigt', 'datum_abweichung_bestaetigt', 'ku_warnung_bestaetigt', 'kundenland_bestaetigt'];
const ANGABEN_SCHLUESSEL = ['rechnungsdatum', 'leistungsdatum', 'positionen', 'kurs', 'kundenland'];
// Welle A B2: Teil des Buchungstexts, wenn der Nutzer das fehlende Kundenland als Deutschland angegeben hat
export const KUNDENLAND_DE_TEXT = 'Kundenland Deutschland von dir angegeben';
// Phase 2 W10 (CK L1 3.1–3.4, Kern -30 K1.5, Schalter tageskurs_antrag, fehlt = aus): Umrechnung nach dem Tageskurs, den das Finanzamt gestatten kann (§ 16 Abs. 6 S. 3 UStG).
// angaben.tageskurs { nachweis_beleg_id } (Beleg mit Bankmitteilung oder Kurszettel, UStAE 16.4 Abs. 2 S. 1) mit angaben.kurs; Pflichtbestätigung tageskurs_nachweis_bestaetigt.
// Antrag je Währung in users/{uid}/tageskurs_gestattung/{WÄHRUNG} (regel/tageskurs.js). Wartet er, wird gebucht, aber der Kern rechnet nicht (fremd ohne gestattung: tageskurs_ohne_gestattung).
export const FEATURE_TAGESKURS = 'tageskurs_antrag';
export const TAGESKURS_GESTATTUNG_PFAD = (uid, w) => `users/${uid}/tageskurs_gestattung/${w}`;
const TK_SCHLUESSEL = ['tageskurs_nachweis_bestaetigt'];
const POSITION_SCHLUESSEL = ['satz_bp', 'betrag_cent'];
const NIE_DETAILS = Object.freeze(['mahnung', 'fa_kategorie_mit_satz']);
// Hinweise anderer Klärungswege, die nach der Umrechnung nicht mehr stimmen (wie regel/beleg-klaeren.js HINWEIS_PRAEFIXE)
const HINWEIS_PRAEFIXE = ['Mehrere Steuersätze in dieser Bestellung:', 'Steuersatz offen:', 'Sätze laut', 'Möglicherweise doppelt:', 'Prüfung auf Doppelzählung nicht möglich'];
// Schlussfixrunde (CD-Hinweis 8): der Satz stammt beim Einzelsatz aus der Satz-Einstellung der Integration (fremd-feld.js), nicht sicher aus einer Angabe der Plattform; der Text sagt das so.
export const KU_WARNUNG_FREMD = 'ACHTUNG: Für diesen Verkauf ist Umsatzsteuer hinterlegt (aus den Angaben der Plattform oder aus deiner Satz-Einstellung der Integration). Steht diese Umsatzsteuer gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Prüfe bei der Plattform, ob sie Umsatzsteuer berechnet, und stelle sie dort ab.';
// Nachlesung BW, N4: nachgebildeter Beleg (F7, Betrag nur aus dem Text): ob die Plattform Steuer berechnet hat, ist nicht bekannt
export const KU_WARNUNG_FREMD_UNBEKANNT = 'ACHTUNG: Ob die Plattform bei diesem Verkauf Umsatzsteuer berechnet hat, ist Kontolux nicht bekannt. Steht Umsatzsteuer gesondert auf einer Rechnung in deinem Namen, schuldest du sie als Kleinunternehmer eventuell nach § 14c UStG (unberechtigter Steuerausweis, Stand 02.12.2026). Kontolux rechnet diese Steuer nicht aus und meldet sie nicht (Kz 69). Schau bei der Plattform nach und stelle die Steuer dort ab, falls sie berechnet wird.';
const FREMD_SATZ_FALL = Object.freeze({ 1900: 'A_INLAND_19', 700: 'A_INLAND_7' });
const MONATSNAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const ganz = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const nichtLeer = (s) => typeof s === 'string' && s.trim().length > 0;
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const berlinTag = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(iso));
const datumText = (t) => `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)}`;
const satzText = (bp) => (bp % 100 ? String(bp / 100).replace('.', ',') : String(bp / 100));
const fremdText = (cent, w) => `${(cent / 100).toFixed(2).replace('.', ',')} ${w}`;
const nein = (grund, extra = {}) => ({ code: 'abgelehnt', grund, ...extra });
const monatVor = (m) => { const j = Number(m.slice(0, 4)); const mm = Number(m.slice(5, 7)); return mm === 1 ? `${j - 1}-12` : `${j}-${String(mm - 1).padStart(2, '0')}`; };
const monatNach = (m) => { const j = Number(m.slice(0, 4)); const mm = Number(m.slice(5, 7)); return mm === 12 ? `${j + 1}-01` : `${j}-${String(mm + 1).padStart(2, '0')}`; };

// ---------------------------------------------------------------------------------------------
// Kurse (rein, ganzzahlig in Millionstel)
// ---------------------------------------------------------------------------------------------
function millionstel(kurs) {
  if (typeof kurs !== 'string' || !KURS_TEXT.test(kurs)) return null;
  const [a, b = ''] = kurs.split('.');
  const k = Number(a + b.padEnd(6, '0'));
  return Number.isSafeInteger(k) && k > 0 ? k : null;
}
const ausMillionstel = (k) => `${Math.floor(k / 1000000)}.${String(k % 1000000).padStart(6, '0')}`;

// Eingabe eines Kurses (Komma oder Punkt) -> Dezimaltext mit Punkt oder null. Nie eine Zahl (der Kern verwirft einen Kurs als Zahl, AL N3).
export function kursTextLesen(x) {
  if (typeof x !== 'string') return null;
  const t = x.trim().replace(',', '.');
  return KURS_TEXT.test(t) && millionstel(t) !== null ? t : null;
}

// Euro-Brutto der Plattform-Gutschrift vor einer gesondert ausgewiesenen Gebühr (wie steuerkern/wirkung.js plattformBrutto)
function plattformBrutto(pl) {
  if (!istObjekt(pl)) return null;
  if (ganz(pl.euro_brutto_cent, 1, CENT_MAX)) return pl.euro_brutto_cent;
  if (ganz(pl.euro_netto_cent, 0, CENT_MAX) && ganz(pl.gebuehr_euro_cent, 0, CENT_MAX) && pl.euro_netto_cent + pl.gebuehr_euro_cent > 0) return pl.euro_netto_cent + pl.gebuehr_euro_cent;
  return null;
}
// Kurs, den die Plattform tatsächlich angewendet hat (Kundenbetrag / Euro-Gutschrift vor Gebühr), sechs Nachkommastellen; nur Vergleichswert, nie Buchungsgrundlage (Z2)
export function kursAusPlattform(f) {
  if (!istObjekt(f) || !ganz(f.betrag_cent, 1, CENT_MAX)) return null;
  const pb = plattformBrutto(f.plattform);
  if (pb === null) return null;
  const k = Math.round((f.betrag_cent * 1000000) / pb);
  return Number.isSafeInteger(k) && k > 0 ? ausMillionstel(k) : null;
}

// Vergleich eines selbst eingetragenen Kurses: werte [{ art, kurs }]. Zusatzbestätigung, wenn kein Vergleichswert da ist oder einer um mehr als KURS_SCHWELLE_PROZENT abweicht.
export function kursVergleich(kurs, werte) {
  const k = millionstel(kurs);
  const liste = (Array.isArray(werte) ? werte : []).filter((w) => istObjekt(w) && millionstel(w.kurs) !== null).map((w) => {
    const v = millionstel(w.kurs);
    const diff = k > v ? k - v : v - k;
    return { art: w.art, kurs: w.kurs, abweichung_bp: Math.round((diff * 10000) / v), _ueber: diff * 100 > KURS_SCHWELLE_PROZENT * v };
  });
  const noetig = k === null || liste.length === 0 || liste.some((w) => w._ueber);
  return { noetig, werte: liste.map(({ _ueber, ...w }) => w) }; // eslint-disable-line no-unused-vars
}

// ---------------------------------------------------------------------------------------------
// Rechenhilfe (rein): Fremdwährungsbetrag je Satz in Euro nach einem Monatskurs. Für den Klärungsweg und für Berichtszeilen in Fremdwährung (F6, nur zum Abschreiben, nie gebucht).
// eingabe { waehrung, kurs (Dezimaltext), positionen [{ satz_bp 1900|700|0, betrag_cent }], art? 'brutto'|'netto' }. Ergebnis { waehrung, kurs, euro_cent, netto_cent, ust_cent, positionen
// [{ satz_bp, fremd_cent, brutto_cent, netto_cent, ust_cent }] } oder { fehler: 'waehrung_nicht_unterstuetzt' | 'waehrung_ausgesetzt' | 'kurs_ungueltig' | 'positionen_ungueltig' }.
// Gerundet wird je Position kaufmännisch auf den Cent (Kern fremdUmrechnen), die Summe ist die Summe der Positionen.
// ---------------------------------------------------------------------------------------------
export function fremdEuroBerechnen(eingabe) {
  const e = istObjekt(eingabe) ? eingabe : {};
  const w = e.waehrung;
  if (typeof w === 'string' && AUSGESETZT.includes(w)) return { fehler: 'waehrung_ausgesetzt' };
  if (typeof w !== 'string' || !WAEHRUNG.test(w) || !BMF_WAEHRUNGEN.includes(w)) return { fehler: 'waehrung_nicht_unterstuetzt' };
  if (millionstel(e.kurs) === null) return { fehler: 'kurs_ungueltig' };
  const pos = e.positionen;
  if (!Array.isArray(pos) || pos.length < 1 || pos.length > 3 || !pos.every((p) => istObjekt(p) && [1900, 700, 0].includes(p.satz_bp) && ganz(p.betrag_cent, 1, CENT_MAX))) return { fehler: 'positionen_ungueltig' };
  const art = e.art === 'netto' ? 'netto' : 'brutto';
  const f = { version: 1, waehrung: w, betrag_cent: pos.reduce((a, p) => a + p.betrag_cent, 0), art, kurs: e.kurs, kurs_quelle: 'bmf_monat', status: 'endgueltig', positionen: pos.map((p) => ({ satz_bp: p.satz_bp, betrag_cent: p.betrag_cent })) };
  const u = Steuerkern.fremdUmrechnen(f, pos[0].satz_bp);
  if (!u) return { fehler: 'kurs_ungueltig' };
  return {
    waehrung: w, kurs: e.kurs, euro_cent: u.euro_cent, netto_cent: u.netto_cent, ust_cent: u.ust_cent,
    positionen: pos.map((p, i) => ({ satz_bp: p.satz_bp, fremd_cent: p.betrag_cent, brutto_cent: u.positionen_euro[i].netto_cent + u.positionen_euro[i].ust_cent, netto_cent: u.positionen_euro[i].netto_cent, ust_cent: u.positionen_euro[i].ust_cent })),
  };
}

// ---------------------------------------------------------------------------------------------
// Vorbelegung der Fremdwährungsbeträge je Satz aus den Plattformdaten (nur mit gültiger Signatur, nur wenn belastbar): Positionen nur 19/7 %, Summe genau der Kundenbetrag (Positionen in der
// Fremdwährung, z. B. Mollie-Zeilen) oder genau der Euro-Betrag der Plattform (Positionen in Shop-Euro, z. B. Shopify shop_money: anteilig auf den Kundenbetrag, größter Rest, Gleichstand höherer Satz).
// Nur ein Vorschlag; gebucht wird, was der Nutzer bestätigt. Ergebnis { quelle: 'plattform_fremd' | 'plattform_euro_anteile', positionen [{ satz_bp, betrag_cent }] } oder null.
// ---------------------------------------------------------------------------------------------
export function vorbelegungFremd(dok, pdGueltig, fremdFeld) {
  const d = istObjekt(dok) ? dok : {};
  const f = istObjekt(fremdFeld) ? fremdFeld : d.fremd;
  if (pdGueltig !== true || !istObjekt(f) || !ganz(f.betrag_cent, 1, CENT_MAX)) return null;
  const pd = istObjekt(d.plattform_daten) ? d.plattform_daten : null;
  const ps = pd && istObjekt(pd.plattform_steuer) ? pd.plattform_steuer : null;
  if (!ps || ps.summe_passt === false || !Array.isArray(ps.positionen) || !ps.positionen.length) return null;
  const je = new Map();
  for (const p of ps.positionen) {
    if (!istObjekt(p) || ![1900, 700].includes(p.satz_bp) || !ganz(p.brutto_cent, 1, CENT_MAX)) return null;
    je.set(p.satz_bp, (je.get(p.satz_bp) || 0) + p.brutto_cent);
  }
  const zeilen = [...je.entries()].map(([satz_bp, c]) => ({ satz_bp, c })).sort((a, b) => b.satz_bp - a.satz_bp);
  const summe = zeilen.reduce((a, z) => a + z.c, 0);
  if (summe === f.betrag_cent) return { quelle: 'plattform_fremd', positionen: zeilen.map((z) => ({ satz_bp: z.satz_bp, betrag_cent: z.c })) };
  const pb = plattformBrutto(f.plattform);
  if (pb === null || summe !== pb) return null;
  const v = f.betrag_cent;
  const teile = zeilen.map((z) => ({ satz_bp: z.satz_bp, anteil: Math.floor((v * z.c) / summe), rest: (v * z.c) % summe }));
  let uebrig = v - teile.reduce((a, t) => a + t.anteil, 0);
  for (const t of [...teile].sort((a, b) => b.rest - a.rest || b.satz_bp - a.satz_bp)) { if (uebrig <= 0) break; t.anteil += 1; uebrig -= 1; }
  if (teile.some((t) => t.anteil <= 0)) return null;
  return { quelle: 'plattform_euro_anteile', positionen: teile.map((t) => ({ satz_bp: t.satz_bp, betrag_cent: t.anteil })) };
}

// ---------------------------------------------------------------------------------------------
// F7: Feld fremd für Altbelege nachbilden (Einnahme mit dem Hinweis aus fremdwaehrungAnwenden, ohne Feld fremd). Text und Betrag am Beleg müssen denselben Fremdbetrag ergeben, die Währung muss auf
// der BMF-Liste stehen (zwei oder keine Nachkommastellen), eine signierte Plattformwährung (pdWaehrung { waehrung }) darf nicht widersprechen. Ergebnis Feld fremd (Status 'nachgebildet', nur intern) oder null.
// ---------------------------------------------------------------------------------------------
const HINWEIS_FREMD = /^Fremdwährung: (\d+)(?:,(\d+))? ([A-Z]{3}), nicht in Euro umgerechnet/;
export function fremdNachbilden(dok, pdWaehrung) {
  if (!istObjekt(dok) || dok.typ !== 'rechnung_ausgehend' || istObjekt(dok.fremd)) return null;
  const teil = String(dok.buchungstext || '').split(' · ').map((t) => HINWEIS_FREMD.exec(t)).find(Boolean);
  if (!teil) return null;
  const [, ganzTeil, nachkomma = '', w] = teil;
  if (!BMF_WAEHRUNGEN.includes(w) || (nachkomma.length !== 0 && nachkomma.length !== 2)) return null;
  const cent = Number(ganzTeil) * 100 + (nachkomma ? Number(nachkomma) : 0);
  if (!ganz(cent, 1, CENT_MAX) || kundenbetragCent(dok.betrag, nachkomma.length) !== cent) return null;
  if (istObjekt(pdWaehrung) && typeof pdWaehrung.waehrung === 'string' && pdWaehrung.waehrung !== '' && pdWaehrung.waehrung.toUpperCase() !== w) return null;
  return { version: 1, waehrung: w, betrag_cent: cent, art: 'brutto', kurs: null, kurs_quelle: 'bmf_monat', status: 'nachgebildet' };
}

// Gegenlesung BT (M3): würde der Kursnachtrag (Tageslauf) diesen Beleg mit dem Tabellenkurs umrechnen? Rein, ohne Netz (gleiche Prüfung wie regel/kurs-nachtrag.js). Festgeschriebene
// Zeiträume zählen als „ja“ (der Nachtrag legt dann einen Eintrag in der Klärliste an, dort steht der Weg).
export function nachtragWuerdeSchreiben(dok, id, profil, optionen, eintrag) {
  try {
    const v = nachtragVorpruefung(dok, id, profil);
    if (v.aktion !== 'kurs_holen' || !istObjekt(eintrag) || typeof eintrag.kurs !== 'string') return false;
    const r = nachtragBerechnen({ dok, id, profil, km: v.km, kurs: { kurs: eintrag.kurs, beleg: eintrag.beleg }, optionen });
    return r.aktion === 'schreiben' || r.aktion === 'klaerliste';
  } catch { return false; }
}

// ---------------------------------------------------------------------------------------------
// Eingabe (rein): Form der Anfrage. Ergebnis null oder Fehlercode (400).
// ---------------------------------------------------------------------------------------------
// W10: Teil des Buchungstexts nach der Umrechnung mit Tageskurs (wartet oder gestattet); regel/tageskurs.js ersetzt ihn beim Nachtrag der Gestattung
const tagText = (t) => `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)}`;
export const TAGESKURS_TEXT_ANFANG = 'Umgerechnet aus ';
export function tageskursText(waehrung, betragCent, kurs, gst) {
  const basis = `${TAGESKURS_TEXT_ANFANG}${(betragCent / 100).toFixed(2).replace('.', ',')} ${waehrung} zum Tageskurs laut Bankmitteilung oder Kurszettel (1 EUR = ${String(kurs).replace('.', ',')} ${waehrung})`;
  if (gst.status === 'abgelehnt') return `${basis}, vom Finanzamt nicht gestattet; mit dem Kurs aus deinem Nachweis in der Voranmeldung (markiert)`; // PHASE2-L2 W-9 (CY M-3)
  return gst.status === 'gestattet' ? `${basis}, Gestattung des Finanzamts vom ${tagText(gst.gestattet_am)}` : `${basis}, wartet auf Zustimmung des Finanzamts (beantragt am ${tagText(gst.beantragt_am)}); bis dahin nicht in der Voranmeldung`;
}
export function eingabeFehler(body, { tk = false } = {}) {
  if (body.aktion !== FREMD_KLAEREN_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, tk ? [...SCHLUESSEL, ...TK_SCHLUESSEL] : SCHLUESSEL)) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  const vorschau = body.modus === 'vorschau';
  if (body.modus !== undefined && !vorschau) return 'MODUS_UNGUELTIG';
  if (!vorschau && body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  for (const k of tk ? [...BESTAETIGUNGEN, ...TK_SCHLUESSEL] : BESTAETIGUNGEN) if (body[k] !== undefined && typeof body[k] !== 'boolean') return 'ANGABEN_UNGUELTIG';
  const a = body.angaben;
  if (!istObjekt(a) || !nurSchluessel(a, tk ? [...ANGABEN_SCHLUESSEL, 'tageskurs'] : ANGABEN_SCHLUESSEL)) return 'ANGABEN_UNGUELTIG';
  if (a.tageskurs !== undefined && (!istObjekt(a.tageskurs) || !nurSchluessel(a.tageskurs, ['nachweis_beleg_id']) || typeof a.tageskurs.nachweis_beleg_id !== 'string' || !DOK_ID_MUSTER.test(a.tageskurs.nachweis_beleg_id))) return 'ANGABEN_UNGUELTIG';
  if (typeof a.rechnungsdatum !== 'string' || !TAG.test(a.rechnungsdatum)) return 'ANGABEN_UNGUELTIG';
  if (a.leistungsdatum !== undefined && (typeof a.leistungsdatum !== 'string' || !TAG.test(a.leistungsdatum))) return 'ANGABEN_UNGUELTIG';
  if (a.kurs !== undefined && (typeof a.kurs !== 'string' || a.kurs.length > 20)) return 'ANGABEN_UNGUELTIG';
  if (a.kundenland !== undefined && (typeof a.kundenland !== 'string' || !KUNDENLAND_FORM.test(a.kundenland))) return 'ANGABEN_UNGUELTIG'; // Welle A B2
  if (a.positionen !== undefined) {
    if (!Array.isArray(a.positionen) || a.positionen.length < 1 || a.positionen.length > 3) return 'ANGABEN_UNGUELTIG';
    for (const p of a.positionen) if (!istObjekt(p) || !nurSchluessel(p, POSITION_SCHLUESSEL) || !ganz(p.satz_bp, 0, 10000) || !ganz(p.betrag_cent, 1, CENT_MAX)) return 'ANGABEN_UNGUELTIG';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Entscheidung (rein, kein Netz). kontext: { profil, zeit, anfrage_id, optionen (Kern-Optionen des Kontos), festPerioden, pd (gültig signierte plattform_daten oder null), pdGrund, updateTimeErwartet,
// vorschau, kurse ({ monat, eintrag, vormonat, nachmonat } aus der Tabelle; fehlt er oder passt der Monat nicht: Ergebnis { code: 'kurs_lesen', monat, waehrung }), best { kurs, eigener, kursAbweichung,
// abweichung, datum, nurNutzerwerte, ku } }.
// Ergebnis: { code: 'geklaert' | 'bereits_geklaert' | 'vorschau' | 'kurs_lesen' | 'fehlt', ... } oder { code: 'abgelehnt', grund, ... }.
// ---------------------------------------------------------------------------------------------
export function fremdKlaerungBauen(uid, id, dok, angaben, kontext) {
  const { profil, zeit, anfrage_id: anfrageId, optionen, festPerioden = [], pd = null, pdGrund = null, updateTimeErwartet = null, vorschau = false, kurse = null, best = {} } = kontext;
  const { tkAn = false, gestattung = null, nachweisDa = false, ohneGAn = false } = kontext; // W10; PHASE2-L2 W-9 (CY M-3): ohneGAn = Schalter tageskurs_abgelehnt
  const tk = angaben.tageskurs !== undefined ? angaben.tageskurs : null;
  if (tk && !tkAn) return nein('tageskurs_nicht_unterstuetzt');
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const gespeichert = istObjekt(d.steuer) ? d.steuer : null;
  if (d.gesperrt === true || (gespeichert && gespeichert.gesperrt === true)) return nein('beleg_gesperrt', { gesperrt: true });
  const k = gespeichert && istObjekt(gespeichert.migration) && istObjekt(gespeichert.migration.klaerung) ? gespeichert.migration.klaerung : null;
  const g = klaerungsGrundlage(id, d, profil);
  if (d.schema_version === 2 && k && k.art === KLAERUNG_ART_FREMD && nichtLeer(anfrageId) && k.anfrage_id === anfrageId && !g.code && g.quelle === 'v2' && !vorschau) return { code: 'bereits_geklaert' };
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert');
  if (d.typ !== 'rechnung_ausgehend') return nein('keine_einnahme');
  if (!QUELLEN.includes(d.quelle)) return nein('quelle_nicht_unterstuetzt');
  if (d.deleted === true || d.storniert === true) return nein('beleg_geloescht');
  if (d.erstattung === true || d.erstattung_status !== undefined) return nein('erstattung');
  if (istObjekt(d.moeglicherweise_doppelt) && typeof d.moeglicherweise_doppelt.sammelbeleg_id === 'string') return nein('einzelbeleg_doppelt');
  // Feld fremd (oder F7: nachgebildet)
  let f = d.fremd;
  let nachgebildet = false;
  if (!istObjekt(f)) {
    f = fremdNachbilden(d, pd ? { waehrung: pd.waehrung } : null);
    if (!f) return nein('keine_fremdwaehrung');
    nachgebildet = true;
  } else {
    if (f.status === 'klaerung_managed_markets') return nein('managed_markets');
    if (f.status === 'oss_ezb' || f.kurs_quelle !== 'bmf_monat') return nein('oss_weg');
    if (f.status === 'endgueltig') return nein('nicht_offen');
    if (typeof f.waehrung === 'string' && AUSGESETZT.includes(f.waehrung)) return nein('waehrung_ausgesetzt'); // auch mit Tageskurs (W10): vorsichtig, ausgesetzt bleibt ausgesetzt
    if (!tk && (f.status === 'nicht_unterstuetzt' || typeof f.waehrung !== 'string' || !BMF_WAEHRUNGEN.includes(f.waehrung))) return nein('waehrung_nicht_unterstuetzt');
    if (!['mischsatz', 'vorlaeufig_kurs_fehlt', ...(tk ? ['nicht_unterstuetzt'] : [])].includes(f.status) || !Steuerkern.fremdGueltig(f) || !ganz(f.betrag_cent, 1, CENT_MAX)) return nein('fremd_ungueltig');
  }
  // Welle A (06.12.2026), DF Fund 3 + B2: Hat die Plattform kein Kundenland übermittelt (fall 'land_fehlt', Stripe-Normalfall), ist das kein „Kunde im Ausland“: Grund kundenland_fehlt.
  // Der Nutzer kann das Land angeben (angaben.kundenland, nichts vorausgewählt): DE → Inland-Weg mit Pflichtbestätigung, anderes EU-Land / Drittland → bleibt offen (eigener Grund).
  // Die Angabe gilt nur bei fehlendem Land, nie gegen ein Land der Plattform und nie ohne signierte Plattformdaten.
  const kl = angaben.kundenland !== undefined ? angaben.kundenland : null;
  const landFehlt = !!pd && pd.fall === 'land_fehlt';
  if (pd) {
    const gp = istObjekt(pd.gegenpartei) ? pd.gegenpartei : {};
    if (pd.fall !== undefined && pd.fall !== 'inland' && !landFehlt) return nein('ausland');
    if (istObjekt(pd.plattform_steuer) && pd.plattform_steuer.channel_liable === true) return nein('channel_liable');
    if (typeof gp.ust_id === 'string' && gp.ust_id) return nein('firmenkunde_ust_id');
    if (gp.land_rechnung && gp.land_rechnung !== 'DE') return nein('ausland');
  }
  if (kl !== null && !landFehlt) return nein('kundenland_nicht_noetig');
  if (landFehlt) {
    if (kl === null) return nein('kundenland_fehlt');
    const lage = kundenlandLage(kl);
    if (lage === null) return nein('kundenland_ungueltig');
    if (lage === 'eu') return nein('kundenland_eu', { kundenland: kl });
    if (lage === 'drittland') return nein('kundenland_drittland', { kundenland: kl });
  }
  const kundenlandDe = landFehlt && kl === 'DE';
  if (pdGrund && !vorschau && best.nurNutzerwerte !== true) return nein('nur_nutzerwerte_bestaetigung_fehlt', { pd_grund: pdGrund });
  if (g.code) return nein('kern_fehler');
  const s = g.steuer;
  if (s.steuerfall !== 'UNBEKANNT' || s.wirkungslos === true || istObjekt(s.oss) || (s.beleg_art !== 'rechnung' && s.beleg_art !== 'quittung')) return nein('nicht_offen');
  if (NIE_DETAILS.includes(s.unbekannt_detail)) return nein('grund_nicht_klaerbar');
  if (!istObjekt(s.summe) || s.summe.brutto_cent !== f.betrag_cent) return nein('brutto_unklar');
  const zs = (Array.isArray(s.zahlungen) ? s.zahlungen : []).filter((z) => istObjekt(z) && z.status !== 'rueckgaengig');
  if (zs.length !== 1 || !TAG.test(String(zs[0].datum)) || !Steuerkern.istDatum(zs[0].datum)) return nein('zahlung_unklar');

  // Daten und Status
  const heute = berlinTag(zeit);
  const re = angaben.rechnungsdatum;
  const le = angaben.leistungsdatum || re;
  if (![re, le].every((t) => TAG.test(t) && Steuerkern.istDatum(t) && t <= heute)) return nein('datum_ungueltig');
  let status = null;
  try { status = Steuerkern.statusAm(profil, le).status; } catch { status = null; }
  const ku = status === 'ku';
  if (!ku && status !== 'regel') return nein('status_nicht_regel');

  // Beträge je Satz in der Fremdwährung
  let fremdPos;
  if (ku) fremdPos = [{ satz_bp: 0, betrag_cent: f.betrag_cent }];
  else if (Array.isArray(angaben.positionen)) {
    const pos = angaben.positionen;
    const liste = saetzeAm(le); const listeRe = saetzeAm(re);
    if (!liste || !listeRe || liste[0] !== 1900 || liste[1] !== 700 || listeRe[0] !== 1900 || listeRe[1] !== 700) return nein('satzliste_datum');
    if (pos.some((p) => p.satz_bp === 0)) return nein('null_prozent_nicht_unterstuetzt');
    if (new Set(pos.map((p) => p.satz_bp)).size !== pos.length) return nein('satz_doppelt');
    if (pos.some((p) => p.satz_bp !== 1900 && p.satz_bp !== 700)) return nein('satz_unzulaessig');
    if (pos.reduce((a, p) => a + p.betrag_cent, 0) !== f.betrag_cent) return nein('summe_passt_nicht');
    fremdPos = [...pos].sort((a, b) => b.satz_bp - a.satz_bp).map((p) => ({ satz_bp: p.satz_bp, betrag_cent: p.betrag_cent }));
  } else if (!nachgebildet && (f.status === 'vorlaeufig_kurs_fehlt' || (tk && f.status === 'nicht_unterstuetzt')) && (f.satz_bp === 1900 || f.satz_bp === 700)) {
    const liste = saetzeAm(le);
    if (!liste || liste[0] !== 1900 || liste[1] !== 700) return nein('satzliste_datum');
    fremdPos = [{ satz_bp: f.satz_bp, betrag_cent: f.betrag_cent }];
  } else return nein('positionen_fehlen');

  // Kursmonat (Kern) und Kurs (Tabelle hat Vorrang, Z3)
  let km = null;
  try { km = Steuerkern.fremdKursMonat({ leistung: { von: le, bis: le }, zahlungen: [{ datum: zs[0].datum, betrag_cent: 1, status: 'aktiv' }] }, profil); } catch { km = null; }
  if (!km) return nein('kern_fehler');
  // W10: Tageskurs nur mit Antrag (wartet oder gestattet) für diese Währung ab dem Kursmonat; keine Tabelle, kein Vergleich (der Kurs steht im Nachweis)
  // PHASE2-L2 W-9 (CY M-3): nach der Ablehnung (Währung ohne BMF-Kurs, Schalter tageskurs_abgelehnt) wird ein neu oder erneut mit Tageskurs geklärter Beleg gleich markiert
  // (fremd.ohne_gestattung) und zählt wie die beim Schritt „abgelehnt“ markierten; er wartet nicht auf eine Gestattung, die es nicht gibt.
  const ohneG = !!tk && ohneGAn === true && istObjekt(gestattung) && gestattung.status === 'abgelehnt' && typeof f.waehrung === 'string' && !BMF_WAEHRUNGEN.includes(f.waehrung);
  const gst = tk && istObjekt(gestattung) && (['wartet_auf_zustimmung', 'gestattet'].includes(gestattung.status) || ohneG) ? gestattung : null;
  if (tk && !gst) return nein('tageskurs_nicht_beantragt');
  // CU M-3 (Entscheidung Hauptsitzung 04.12.): Für eine Währung MIT BMF-Monatskurs gilt bis zur Gestattung die gesetzliche Regel (§ 16 Abs. 6 S. 1 UStG): Monatskurs.
  // Ein wartender Tageskurs würde den Umsatz bis zur Gestattung aus der Voranmeldung nehmen (zu niedrig). Weg: ohne Tageskurs mit dem Monatskurs klären; nach der Gestattung
  // auf Wunsch zurücknehmen und mit Tageskurs neu klären.
  const tkGilt = !!gst && gst.status === 'gestattet' && km.monat >= (typeof gst.gilt_ab === 'string' ? gst.gilt_ab : String(gst.gestattet_am || '').slice(0, 7)); // CU H-9
  if (tk && !tkGilt && typeof f.waehrung === 'string' && BMF_WAEHRUNGEN.includes(f.waehrung)) return nein('tageskurs_erst_mit_gestattung', { kurs_monat: km.monat });
  if (tk && !ohneG && !(typeof gst.ab_monat === 'string' && gst.ab_monat <= km.monat)) return nein('tageskurs_monat_vor_beginn', { kurs_monat: km.monat });
  if (tk && nachweisDa !== true) return nein('nachweis_beleg_fehlt');
  if (!tk && (!istObjekt(kurse) || kurse.monat !== km.monat)) return { code: 'kurs_lesen', monat: km.monat, waehrung: f.waehrung };
  const eintrag = !tk && istObjekt(kurse.eintrag) ? kurse.eintrag : null;
  if (eintrag && eintrag.ausgesetzt === true) return nein('waehrung_ausgesetzt');
  const nutzerKurs = angaben.kurs !== undefined ? kursTextLesen(angaben.kurs) : null;
  if (angaben.kurs !== undefined && nutzerKurs === null) return nein('kurs_ungueltig');
  let kurs; let kursQuelle; let kursBeleg; let vergleich = null;
  if (tk) {
    if (nutzerKurs === null) return nein('kurs_eingabe_noetig', { kurs_monat: km.monat });
    kurs = nutzerKurs; kursQuelle = 'tageskurs';
    kursBeleg = { quelle: 'tageskurs', nachweis_beleg_id: tk.nachweis_beleg_id, eingegeben_am: zeit };
  } else if (eintrag && typeof eintrag.kurs === 'string') {
    // Gegenlesung BT (M3): „Kurs kommt automatisch“ nur, wenn der Nutzer keine eigenen Beträge je Satz angibt UND der Tageslauf diesen Beleg wirklich umrechnen würde; sonst klärt dieser Weg mit dem Tabellenkurs
    if (!nachgebildet && f.status === 'vorlaeufig_kurs_fehlt' && !Array.isArray(angaben.positionen) && nachtragWuerdeSchreiben(d, id, profil, optionen, eintrag)) return nein('kurs_automatisch', { kurs_monat: km.monat });
    if (nutzerKurs !== null && millionstel(nutzerKurs) !== millionstel(eintrag.kurs)) return nein('kurs_tabelle_abweichend', { kurs_monat: km.monat });
    kurs = eintrag.kurs; kursQuelle = 'tabelle';
    kursBeleg = { quelle: 'tabelle', ...(istObjekt(eintrag.beleg) ? eintrag.beleg : {}) };
  } else {
    if (km.monat >= heute.slice(0, 7)) return nein('kurs_monat_offen', { kurs_monat: km.monat }); // vor dem Monatsende gibt es keinen BMF-Kurs
    const werte = [['vormonat', kurse.vormonat], ['nachmonat', kurse.nachmonat], ['plattform', kursAusPlattform(f)]].filter(([, x]) => typeof x === 'string').map(([art, x]) => ({ art, kurs: x }));
    if (nutzerKurs === null) return nein('kurs_eingabe_noetig', { kurs_monat: km.monat, kurs_vergleich: werte });
    kurs = nutzerKurs; kursQuelle = 'nutzer';
    kursBeleg = { quelle: 'nutzer', eingegeben_am: zeit };
    vergleich = kursVergleich(kurs, werte);
  }

  // Umrechnung (Kern) und neues Feld fremd
  const mehrere = fremdPos.length > 1;
  const { status: _st, satz_bp: _sb, positionen: _po, ...fRest } = f; // eslint-disable-line no-unused-vars
  const tkGestattet = !!tk && gst.status === 'gestattet' && km.monat >= (typeof gst.gilt_ab === 'string' ? gst.gilt_ab : String(gst.gestattet_am || '').slice(0, 7)); // CU H-9: erst ab gilt_ab
  if (tk) { fRest.kurs_quelle = 'tageskurs_gestattet'; delete fRest.gestattung; }
  const fNeu = { ...fRest, ...(ohneG ? { ohne_gestattung: { datum: heute, nachweis_beleg_id: tk.nachweis_beleg_id } } : {}), ...(tkGestattet ? { gestattung: { datum: gst.gestattet_am, nachweis_beleg_id: tk.nachweis_beleg_id, ...(typeof gst.gilt_ab === 'string' ? { gilt_ab: gst.gilt_ab } : {}) } } : {}), kurs, kurs_monat: km.monat, kurs_bezug: km.bezug, kurs_beleg: kursBeleg, status: 'endgueltig', ...(mehrere ? { positionen: fremdPos } : { satz_bp: fremdPos[0].satz_bp }), ...(nachgebildet ? { nachgebildet: true } : {}) };
  const u = Steuerkern.fremdUmrechnen(fNeu, ku ? 0 : fremdPos[0].satz_bp);
  if (!u) return nein('kern_fehler');
  fNeu.euro_cent = u.euro_cent;
  const steuerwahl = ku ? 'ku' : (!mehrere && fremdPos[0].satz_bp === 700 ? 'inland_7' : 'inland_19');
  const erwartet = ku ? 'A_KU' : (mehrere ? 'A_INLAND_19' : FREMD_SATZ_FALL[fremdPos[0].satz_bp]);
  const kat = mehrere ? null : (kategorieFuerSatz(ku ? 0 : fremdPos[0].satz_bp) || {}).kategorie || null;
  const kernPos = ku ? [] : fremdPos.map((p, i) => ({ bez: `Umsatz ${satzText(p.satz_bp)} % (umgerechnet aus ${fremdText(p.betrag_cent, f.waehrung)})`, netto_cent: u.positionen_euro[i].netto_cent, ust_cent: u.positionen_euro[i].ust_cent, satz_bp: p.satz_bp }));
  const kernLauf = (re2, le2) => {
    const ein = { ...klaerungEingabe(id, s, steuerwahl), rechnungsdatum: re2, leistungsdatum: le2, zahlungen: [{ datum: zs[0].datum, betrag_cent: u.euro_cent, art: zs[0].art || 'zahlung', ...(zs[0].kanal ? { kanal: zs[0].kanal } : {}) }] };
    delete ein.leistung;
    if (kat) ein.kategorie = kat;
    if (ku) ein.betrag = { cent: u.euro_cent, art: 'brutto' }; else { ein.positionen = kernPos; delete ein.betrag; }
    return Steuerkern.normalisiereEingabe(ein, { profil, stichtag: heute });
  };
  let r;
  try { r = kernLauf(re, le); } catch { return nein('kern_fehler'); }
  const neu = r && r.beleg;
  if (!neu || !istObjekt(neu.steuer) || neu.steuer.steuerfall !== erwartet || (r.pflichtfeld_fehler || []).length || !istObjekt(neu.steuer.summe) || neu.steuer.summe.brutto_cent !== u.euro_cent) return nein('kern_ungueltig');
  if (!ku && (!Array.isArray(neu.steuer.positionen) || neu.steuer.positionen.length !== kernPos.length)) return nein('kern_ungueltig');
  let v;
  try { v = Steuerkern.validiereBeleg(neu, { modus: 'streng', stichtag: heute }); } catch { return nein('kern_fehler'); }
  if (((v && v.blocker) || []).length) return nein('kern_ungueltig', { blocker: [...new Set(v.blocker.map((x) => x && x.code).filter((c) => typeof c === 'string'))].slice(0, 10) });
  const km2 = Steuerkern.fremdKursMonat(neu.steuer, profil);
  if (!km2 || km2.monat !== km.monat) return nein('kern_fehler');

  // Abweichung zur Plattform (signierte Vorbelegung): weniger 19 % als die Plattform meldet = zu niedrige Steuer, nur mit Bestätigung
  const vb = pd ? vorbelegungFremd(d, true, f) : null;
  const anteil19 = (liste) => liste.filter((p) => p.satz_bp === 1900).reduce((a, p) => a + p.betrag_cent, 0);
  const abweichung = !ku && !!vb && anteil19(fremdPos) < anteil19(vb.positionen);
  // Datum in einem anderen Voranmeldungszeitraum als die Zahlung: Pflichtbestätigung
  const referenz = typeof d.bezahlt_am === 'string' && TAG.test(d.bezahlt_am) && Steuerkern.istDatum(d.bezahlt_am) ? d.bezahlt_am : null;
  let datumAbweichung = false;
  if (referenz && (re !== referenz || le !== referenz)) {
    try {
      const refNeu = kernLauf(referenz, referenz).beleg;
      const ustP = (b2) => wirkPerioden(b2, profil, optionen).filter((x) => x.startsWith('ust-')).join(',');
      datumAbweichung = !refNeu || ustP(refNeu) !== ustP(neu);
    } catch { datumAbweichung = true; }
  }
  // Festschreibung: nie in einen festgeschriebenen oder gerade gesperrten Zeitraum hinein ändern
  if (festPerioden.length) {
    const ps = [...wirkPerioden({ steuer: s }, profil, optionen), ...wirkPerioden(neu, profil, optionen)];
    if (ps.some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  }
  const pb = plattformBrutto(f.plattform);
  const ergebnisPos = fremdPos.map((p, i) => ({ satz_bp: p.satz_bp, fremd_cent: p.betrag_cent, brutto_cent: u.positionen_euro[i].netto_cent + u.positionen_euro[i].ust_cent, netto_cent: u.positionen_euro[i].netto_cent, ust_cent: u.positionen_euro[i].ust_cent }));
  // Nachlesung BW, N4: die Pflichtbestätigung § 14c gilt, sobald die Plattform Umsatzsteuer berechnet haben kann: Mischsatz, Einzelsatz mit Satz über 0 und nachgebildeter Beleg (Steuer unbekannt, eigener Wortlaut).
  // Bei Satz 0 hat die Plattform keine Steuer berechnet: keine Warnung (der Text wäre falsch). Wie P2 (beleg-klaeren.js E7/K2), die bei jeder KU-Klärung fragt.
  const kuWarnung = ku && (f.status === 'mischsatz' || nachgebildet || (Number.isSafeInteger(f.satz_bp) && f.satz_bp > 0));
  const kuWarnText = nachgebildet ? KU_WARNUNG_FREMD_UNBEKANNT : KU_WARNUNG_FREMD;
  if (vorschau) {
    return { code: 'vorschau', vorschau: {
      steuerfall: neu.steuer.steuerfall, waehrung: f.waehrung, fremd_betrag_cent: f.betrag_cent, kurs, kurs_monat: km.monat, kurs_bezug: km.bezug, kurs_quelle: kursQuelle,
      positionen: ergebnisPos, summe: neu.steuer.summe, rechnungsdatum: re, leistungsdatum: le, plattform_euro_cent: pb, kursdifferenz_cent: pb === null ? null : pb - u.euro_cent,
      vorbelegung: vb, nur_nutzerwerte: !!pdGrund, ...(vergleich ? { kurs_vergleich: vergleich.werte } : {}), ...(nachgebildet ? { nachgebildet: true } : {}),
      kurs_eigener_bestaetigung_noetig: kursQuelle === 'nutzer', ...(tk ? { tageskurs: { nachweis_bestaetigung_noetig: true, wartet_auf_zustimmung: !tkGestattet && !ohneG, ...(ohneG ? { ohne_gestattung: true } : {}), ...(tkGestattet ? { gestattet_am: gst.gestattet_am } : { beantragt_am: gst.beantragt_am }) } } : {}), kurs_abweichung_bestaetigung_noetig: !!vergleich && vergleich.noetig, abweichung_bestaetigung_noetig: abweichung,
      datum_abweichung_bestaetigung_noetig: datumAbweichung, ...(datumAbweichung ? { referenz_datum: referenz } : {}), ...(ku ? { ku_einnahme: true } : {}), ...(kuWarnung ? { ku_warnung_noetig: true, warnung_14c: kuWarnText } : {}),
      ...(kundenlandDe ? { kundenland: 'DE', kundenland_bestaetigung_noetig: true } : {}),
    } };
  }
  if (tk && best.tageskursNachweis !== true) return nein('tageskurs_nachweis_bestaetigung_fehlt', { kurs_monat: km.monat }); // W10: Bankmitteilung oder Kurszettel liegt vor
  if (best.kurs !== true) return nein('kurs_bestaetigung_fehlt', { kurs_monat: km.monat });
  if (kursQuelle === 'nutzer' && best.eigener !== true) return nein('kurs_eigener_bestaetigung_fehlt', { kurs_monat: km.monat });
  if (vergleich && vergleich.noetig && best.kursAbweichung !== true) return nein('kurs_abweichung_bestaetigung_fehlt', { kurs_monat: km.monat, kurs_vergleich: vergleich.werte });
  if (kuWarnung && best.ku !== true) return nein('ku_warnung_bestaetigung_fehlt');
  if (abweichung && best.abweichung !== true) return nein('abweichung_bestaetigung_fehlt');
  if (datumAbweichung && best.datum !== true) return nein('datum_abweichung_bestaetigung_fehlt', { referenz_datum: referenz });
  if (kundenlandDe && best.kundenland !== true) return nein('kundenland_bestaetigung_fehlt'); // Welle A B2

  // Schreibvorgang: steuer, Altfelder in Euro und fremd in einem Zug
  const m = istObjekt(s.migration) ? s.migration : { flags: [], hinweise: [] };
  const vorherWert = (kf) => (d[kf] === undefined ? null : d[kf]);
  const steuerOhne = {
    ...neu.steuer, steuerfall_herkunft: 'nutzer',
    herkunft: { ...(istObjekt(s.herkunft) ? s.herkunft : {}), weg: g.migriert ? 'migration' : (g.quelle === 'v2' && istObjekt(d.steuer) && istObjekt(d.steuer.herkunft) && nichtLeer(d.steuer.herkunft.weg) ? d.steuer.herkunft.weg : 'klaerung_fremd'), kern_version: Steuerkern.KERN_VERSION },
  };
  const alt = Steuerkern.kassenbelegAltfelder(steuerOhne);
  const teileText = (fremdPos.length > 1 || !ku) ? fremdPos.map((p) => `${satzText(p.satz_bp)} % (${fremdText(p.betrag_cent, f.waehrung)})`) : [];
  const vermerk = ku ? `Von dir bestätigt am ${datumText(heute)}: als Kleinunternehmer-Einnahme gebucht${kuWarnung ? `. ${kuWarnText}` : ''}`
    : `Von dir bestätigt am ${datumText(heute)}: ${teileText.length > 1 ? `${teileText.slice(0, -1).join(', ')} und ${teileText[teileText.length - 1]}` : teileText[0]}`;
  const umgerechnet = buchungstextNachUmrechnung(d.buchungstext, { waehrung: f.waehrung, betragCent: f.betrag_cent, kurs, monat: km.monat }).split(' · ');
  if (kursQuelle === 'nutzer') umgerechnet[umgerechnet.length - 1] += ', von dir eingetragen';
  if (tk) umgerechnet[umgerechnet.length - 1] = tageskursText(f.waehrung, f.betrag_cent, kurs, gst);
  const buchungstext = [...umgerechnet.filter((t) => t !== '' && !HINWEIS_PRAEFIXE.some((p) => t.startsWith(p))), vermerk, ...(abweichung ? ['abweichend von den Angaben der Plattform'] : []), ...(pdGrund ? ['Beträge von dir eingegeben'] : []), ...(kundenlandDe ? [KUNDENLAND_DE_TEXT] : [])].join(' · ');
  const neuLegacy = { betrag: u.euro_cent / 100, betrag_netto: alt.betrag_netto, mwst_satz: alt.mwst_satz, datum: re, ...(kat ? { kategorie: kat } : {}) };
  const dNeu = { ...d, ...neuLegacy, fremd: fNeu, buchungstext };
  delete dNeu.ust_unklar;
  const klaerung = {
    art: KLAERUNG_ART_FREMD, steuerwahl: steuerOhne.steuerfall, am: zeit, vorher: s.unbekannt_grund || null, anfrage_id: anfrageId || null, quelle: g.quelle, bestaetigt_von_nutzer: true,
    kurs, kurs_monat: km.monat, kurs_quelle: kursQuelle, ...(tk ? { tageskurs_wartet: !tkGestattet } : {}), ...(nachgebildet ? { nachgebildet: true } : {}), ...(ku ? { ku_einnahme: true } : {}), ...(pdGrund ? { nur_nutzerwerte: true, pd_grund: pdGrund } : {}),
    ...(vergleich && vergleich.noetig ? { kurs_abweichung_bestaetigt: true } : {}), ...(abweichung ? { abweichung_bestaetigt: true } : {}), ...(datumAbweichung ? { datum_abweichung_bestaetigt: true, referenz_datum: referenz } : {}),
    ...(kundenlandDe ? { kundenland: { land: 'DE', quelle: 'nutzer', bestaetigt: true } } : {}),
    legacy_vorher: { betrag: vorherWert('betrag'), betrag_netto: vorherWert('betrag_netto'), mwst_satz: vorherWert('mwst_satz'), datum: vorherWert('datum'), ust_unklar: vorherWert('ust_unklar'), buchungstext: vorherWert('buchungstext'), kategorie: vorherWert('kategorie'), fremd: vorherWert('fremd') },
    vorher_schema_version: d.schema_version === 2 ? 2 : 1,
    ...(gespeichert ? { vorher_steuer: gespeichert } : {}),
  };
  const steuer = { ...steuerOhne, migration: { ...m, legacy_hash: legacyHash(dNeu), klaerung } };
  // Gegenprobe: Drift-Wächter 'ok', der Kern liest genau diesen Steuerfall und schließt den Beleg mit der Option fremdwaehrung nicht aus
  const probe = { ...dNeu, schema_version: 2, steuer, id };
  try {
    if (Steuerkern.driftStatus(probe) !== 'ok') return nein('drift_gegenprobe');
    const gelesen = Steuerkern.belegFuerKern(probe, profil, optionen);
    if (!gelesen || gelesen.quelle !== 'v2' || !gelesen.beleg || gelesen.beleg.steuer.steuerfall !== steuer.steuerfall || !istObjekt(gelesen.beleg.fremd)) return nein('drift_gegenprobe');
    const ws = Steuerkern.alleWirkungen([gelesen.beleg], profil, optionen);
    if (tk && !tkGestattet && !ohneG) { // W10: wartet der Antrag, schließt der Kern genau aus diesem Grund aus (gerechnet würde sonst ohne Gestattung); mit Gestattung gerechnet wie sonst
      const ohne = Steuerkern.alleWirkungen([{ ...gelesen.beleg, fremd: { ...gelesen.beleg.fremd, gestattung: { datum: heute, nachweis_beleg_id: tk.nachweis_beleg_id } } }], profil, optionen);
      if (!ws.some((w) => w.status === 'ausgeschlossen') || ohne.some((w) => w.status === 'ausgeschlossen') || !ohne.some((w) => w.status === 'berechnet' && (w.welt === 'ust' || w.welt === 'euer'))) return nein('kern_schliesst_aus');
    } else if (!ws.length || ws.some((w) => w.status === 'ausgeschlossen') || !ws.some((w) => w.status === 'berechnet' && (w.welt === 'ust' || w.welt === 'euer'))) return nein('kern_schliesst_aus');
  } catch { return nein('drift_gegenprobe'); }
  const felder = { steuer, schema_version: 2, ...neuLegacy, buchungstext, fremd: fNeu };
  const maske = ['steuer', 'schema_version', 'betrag', 'betrag_netto', 'mwst_satz', 'datum', 'buchungstext', 'fremd', ...(kat ? ['kategorie'] : []), ...('ust_unklar' in d ? ['ust_unklar'] : [])];
  let write;
  try {
    write = schreibe.aendern(dokPfad(uid, id), felder, maske, { updateTime: dok.updateTime });
    write.update.fields.betrag = { doubleValue: neuLegacy.betrag }; // Beträge wie Webhooks und Kursnachtrag als doubleValue
    write.update.fields.betrag_netto = { doubleValue: neuLegacy.betrag_netto };
  } catch { return nein('kern_fehler'); }
  return { code: 'geklaert', write, steuerfall: steuer.steuerfall, saetze: fremdPos.length, kursQuelle, nachgebildet, ...(kundenlandDe ? { kundenland: 'DE' } : {}), ...(tk ? { wartet: !tkGestattet && !ohneG, ...(ohneG ? { ohne_gestattung: true } : {}) } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Rücknahme: POST /migration { aktion: 'beleg_fremd_klaerung_zuruecknehmen', anfrage_id, beleg_id, update_time?, bestaetigt: true }. Stellt aus steuer.migration.klaerung (art 'klaerung_fremd')
// Altfelder (null = Feld gelöscht), fremd, Steuerteil und Schema wieder her. Nicht nach späterer Bearbeitung (legacy_hash und Kurs am Feld fremd), nicht in festgeschriebenen Zeiträumen, nicht bei
// verknüpfter Erstattung. Prüft die Schalter nicht. Ein zweiter Aufruf ist 409 nicht_geklaert (die App behandelt das als erledigt).
// ---------------------------------------------------------------------------------------------
export function ruecknahmeFehler(body) {
  if (body.aktion !== FREMD_ZURUECK_AKTION) return 'AKTION_UNBEKANNT';
  if (!nurSchluessel(body, ['userId', 'aktion', 'anfrage_id', 'beleg_id', 'update_time', 'bestaetigt', 'token'])) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (typeof body.beleg_id !== 'string' || !DOK_ID_MUSTER.test(body.beleg_id)) return 'BELEG_ID_UNGUELTIG';
  if (body.update_time !== undefined && (typeof body.update_time !== 'string' || body.update_time.length > 40)) return 'UPDATE_TIME_UNGUELTIG';
  if (body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  return null;
}

const RUECK_FELDER = ['betrag', 'betrag_netto', 'mwst_satz', 'datum', 'buchungstext', 'ust_unklar', 'kategorie', 'fremd'];
export function fremdRuecknahmeBauen(uid, id, dok, kontext) {
  const { profil, festPerioden = [], optionen, updateTimeErwartet = null } = kontext;
  if (!dok || !istObjekt(dok.daten)) return { code: 'fehlt' };
  const d = dok.daten;
  const st = istObjekt(d.steuer) ? d.steuer : null;
  const k = st && istObjekt(st.migration) && istObjekt(st.migration.klaerung) ? st.migration.klaerung : null;
  if (!k || k.art !== KLAERUNG_ART_FREMD || !istObjekt(k.legacy_vorher)) return nein('nicht_geklaert');
  if (updateTimeErwartet && updateTimeErwartet !== dok.updateTime) return nein('beleg_geaendert');
  if (d.gesperrt === true || st.gesperrt === true) return nein('beleg_gesperrt', { gesperrt: true });
  if (typeof st.migration.legacy_hash !== 'string' || legacyHash(d) !== st.migration.legacy_hash) return nein('beleg_veraendert');
  if (!istObjekt(d.fremd) || d.fremd.status !== 'endgueltig' || d.fremd.kurs !== k.kurs || d.fremd.kurs_monat !== k.kurs_monat) return nein('beleg_veraendert');
  const vorher = istObjekt(k.vorher_steuer) ? k.vorher_steuer : null;
  // Gegenlesung BT (S1): die Marke liegt im vom Client schreibbaren Steuerteil; Merkmale, die nur der Worker setzt (wirkungslos, gesperrt), nie aus ihr übernehmen
  if (vorher && (vorher.wirkungslos === true || vorher.gesperrt === true || typeof vorher.steuerfall !== 'string')) return nein('marke_ungueltig');
  if (festPerioden.length) {
    const ps = [...wirkPerioden({ steuer: st }, profil, optionen), ...(vorher ? wirkPerioden({ schema_version: 2, steuer: vorher }, profil, optionen) : [])];
    if (ps.some((p) => festPerioden.includes(p))) return nein('zeitraum_festgeschrieben', { gesperrt: true });
  }
  const lv = k.legacy_vorher;
  const felder = {};
  for (const f of RUECK_FELDER) if (lv[f] !== null && lv[f] !== undefined) felder[f] = lv[f];
  if (vorher) felder.steuer = vorher;
  if (k.vorher_schema_version === 2) felder.schema_version = 2;
  let write;
  try {
    write = schreibe.aendern(dokPfad(uid, id), felder, ['steuer', 'schema_version', ...RUECK_FELDER], { updateTime: dok.updateTime });
    for (const f of ['betrag', 'betrag_netto']) if (typeof felder[f] === 'number' && Number.isFinite(felder[f])) write.update.fields[f] = { doubleValue: felder[f] };
  } catch { return nein('kern_fehler'); }
  return { code: 'zurueckgenommen', write, vorher_steuerfall: typeof st.steuerfall === 'string' ? st.steuerfall : null };
}

// ---------------------------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------------------------
async function sperrenLaden(fs, uid) {
  const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
  const festPerioden = liste.dokumente.filter((x) => ['festgeschrieben', 'sperre_laeuft'].includes(x.daten && x.daten.status)).map((x) => String(x.pfad).split('/').pop());
  const altFest = await altFestMonate(fs, uid);
  return { festPerioden, altFest: altFest.monate.length || altFest.unvollstaendig ? altFest : null };
}
const altGesperrt = (e, id, dok, altFest) => !altFest || altMonateSperren([{ id, write: e.write, code: e.code }], [id], () => dok, altFest)[0].write;

// schalterPflicht false: nur die Rücknahme (Notaus sperrt den Rückweg nie). Kern-Optionen werden trotzdem gelesen (Zeiträume der Wirkung).
async function lesen(body, deps, cors, schalterPflicht) {
  const uid = body.userId;
  const fs = await schichtFuer(deps);
  const docs = await fs.batchGet([aktuellPfad(uid), CONFIG_PFAD, kopfPfad(uid), dokPfad(uid, body.beleg_id)]);
  const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
  if (schalterPflicht && !(featureAktiv(config, FEATURE_KLAERUNG_FREMD) && featureAktiv(config, FEATURE_KLAERUNGSDIALOG) && featureAktiv(config, FEATURE_FREMDWAEHRUNG))) return { antwort: featureAusAntwort(cors) };
  const optionen = config ? await kernOptionenFuerKontoLaden(uid, config, { fs }) : undefined;
  if (schalterPflicht && !(optionen && optionen.regeln && optionen.regeln.fremdwaehrung === true)) return { antwort: featureAusAntwort(cors) }; // Kern-Option fremdwaehrung des Kontos (Zustimmung)
  const profil = docs.get(aktuellPfad(uid))?.daten;
  if (!profilBereit(profil)) return { antwort: fehlerAntwort(409, 'PROFIL_NICHT_BESTAETIGT', cors) };
  const dok = docs.get(dokPfad(uid, body.beleg_id));
  if (!dok) return { antwort: fehlerAntwort(404, 'BELEG_FEHLT', cors) };
  return { fs, docs, profil, dok, optionen };
}
function abgelehntAntwort(e, cors) {
  if (e.code === 'fehlt') return fehlerAntwort(404, 'BELEG_FEHLT', cors);
  if (e.gesperrt) return fehlerAntwort(409, 'GESPERRT', cors, { grund: e.grund });
  const extra = {};
  for (const k of ['blocker', 'pd_grund', 'kurs_monat', 'kurs_vergleich', 'referenz_datum', 'kundenland']) if (e[k] !== undefined) extra[k] = e[k];
  return fehlerAntwort(409, 'KLAERUNG_ABGELEHNT', cors, { grund: e.grund, ...extra });
}
function fehlerBehandlung(err, name, cors) {
  if (err instanceof FirestoreFehler && (err.klasse === 'PARALLEL' || err.art === 'konflikt')) return fehlerAntwort(409, 'PARALLELER_AUFRUF', cors);
  if (err instanceof BudgetFehler) return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
  return regelFehler(err, name, cors);
}
// Kurse der Tabelle für den Monat und seine Nachbarn (Vergleichswerte); höchstens drei Lesungen, zwei Jahresdokumente
async function kurseLaden(fs, monat, waehrung) {
  const eintrag = await kursLesen({}, monat, waehrung, { fs });
  const nachbar = async (m) => { try { const k = await kursLesen({}, m, waehrung, { fs }); return k && typeof k.kurs === 'string' ? k.kurs : null; } catch (e) { if (e instanceof BudgetFehler) throw e; return null; } };
  if (eintrag && typeof eintrag.kurs === 'string') return { monat, eintrag, vormonat: null, nachmonat: null };
  return { monat, eintrag, vormonat: await nachbar(monatVor(monat)), nachmonat: await nachbar(monatNach(monat)) };
}

export async function regelBelegFremdKlaerungZuruecknehmen(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = ruecknahmeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  try {
    const l = await lesen(body, deps, cors, false);
    if (l.antwort) return l.antwort;
    const kontext = { profil: l.profil, optionen: l.optionen, festPerioden: [], updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null };
    let e = fremdRuecknahmeBauen(uid, id, l.dok, kontext);
    if (e.code === 'zurueckgenommen') {
      const sp = await sperrenLaden(l.fs, uid);
      kontext.festPerioden = sp.festPerioden;
      if (sp.festPerioden.length) e = fremdRuecknahmeBauen(uid, id, l.dok, kontext);
      if (e.code === 'zurueckgenommen' && !altGesperrt(e, id, l.dok, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
    }
    if (e.code === 'zurueckgenommen') {
      // eine Erstattung, die auf diesen Beleg verweist, würde ins Leere zeigen: keine Rücknahme
      for (const feld of ['ursprung_id', 'steuer.bezug.korrigiert_beleg_id']) {
        const q = { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: id } } }, limit: 1 };
        const treffer = await l.fs.runQuery(`users/${uid}`, q);
        if (treffer.some((t) => String(t.pfad) !== dokPfad(uid, id))) { e = nein('erstattung_verknuepft'); break; }
      }
    }
    if (e.code !== 'zurueckgenommen') return abgelehntAntwort(e, cors);
    const audit = await auditSchreibvorgaenge(uid, l.docs.get(kopfPfad(uid)), {
      aktion: FREMD_ZURUECK_AKTION, ziel: body.anfrage_id, vorher: { steuer: l.dok.daten.steuer, mwst_satz: l.dok.daten.mwst_satz ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: FREMD_ZURUECK_AKTION, beleg_id: id, vorher_steuerfall: e.vorher_steuerfall },
    });
    await l.fs.commit([e.write, schreibe.loeschen(KLAERLISTE(uid, id)), ...audit.writes]); // Gegenlesung BT: ein Eintrag der Klärliste zu diesem Beleg ist danach erledigt
    return antwort({ ok: true, code: 'zurueckgenommen', beleg_id: id }, 200, cors);
  } catch (err) { return fehlerBehandlung(err, FREMD_ZURUECK_AKTION, cors); }
}

export async function regelBelegFremdKlaeren(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = eingabeFehler(body);
  if (fehler && eingabeFehler(body, { tk: true }) !== null) return fehlerAntwort(400, fehler, cors); // W10: ohne Schalter dieselbe 400-Antwort wie bisher
  const uid = body.userId;
  const id = body.beleg_id;
  const zeit = jetztIso(deps);
  const vorschau = body.modus === 'vorschau';
  try {
    if (fehler) {
      const f0 = await schichtFuer(deps);
      const c0 = (await f0.batchGet([CONFIG_PFAD])).get(CONFIG_PFAD);
      if (featureAktiv(configFuerKonto(configBereinigen(c0?.daten), uid), FEATURE_TAGESKURS) !== true) return fehlerAntwort(400, fehler, cors);
    }
    const l = await lesen(body, deps, cors, true);
    if (l.antwort) return l.antwort;
    const { fs, docs, profil, dok, optionen } = l;
    // W10: Schalter, Antrag der Währung und Nachweis-Beleg (nur mit angaben.tageskurs)
    const tkAn = featureAktiv(configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid), FEATURE_TAGESKURS) === true;
    const tkAng = tkAn && istObjekt(body.angaben.tageskurs) ? body.angaben.tageskurs : null;
    const tkW = tkAng && istObjekt(dok.daten.fremd) && typeof dok.daten.fremd.waehrung === 'string' && WAEHRUNG.test(dok.daten.fremd.waehrung) ? dok.daten.fremd.waehrung : null;
    const tkDocs = tkAng ? await fs.batchGet([...(tkW ? [TAGESKURS_GESTATTUNG_PFAD(uid, tkW)] : []), dokPfad(uid, tkAng.nachweis_beleg_id)]) : null;
    const nb = tkDocs ? tkDocs.get(dokPfad(uid, tkAng.nachweis_beleg_id)) : null;
    // CU H-9: Nachweis (Bankmitteilung, Kurszettel) darf keine Einnahme, Mahnung oder Stornobuchung sein
    if (nb && istObjekt(nb.daten) && ['rechnung_ausgehend', 'mahnung_ausgehend', 'storno'].includes(nb.daten.typ)) return abgelehntAntwort(nein('nachweis_beleg_ungeeignet'), cors);
    const pdErg = await plattformDatenDesBelegs(env, uid, id, dok.daten);
    if (pdErg && !pdErg.ok && pdErg.grund === 'schluessel_fehlt') return fehlerAntwort(503, 'PLATTFORM_SCHLUESSEL_FEHLT', cors);
    const pdGrund = pdErg && !pdErg.ok ? pdErg.grund : null;
    const pd = pdErg && pdErg.ok && istObjekt(dok.daten.plattform_daten) ? dok.daten.plattform_daten : null;
    const kontext = { profil, zeit, anfrage_id: body.anfrage_id, optionen, festPerioden: [], pd, pdGrund, updateTimeErwartet: typeof body.update_time === 'string' ? body.update_time : null, vorschau, kurse: null,
      tkAn, ohneGAn: tkAn && featureAktiv(configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid), 'tageskurs_abgelehnt') === true, gestattung: tkDocs && tkW ? (tkDocs.get(TAGESKURS_GESTATTUNG_PFAD(uid, tkW))?.daten || null) : null, nachweisDa: !!nb && istObjekt(nb.daten) && nb.daten.deleted !== true && tkAng.nachweis_beleg_id !== id,
      best: { tageskursNachweis: tkAn && body.tageskurs_nachweis_bestaetigt === true, kurs: body.kurs_bestaetigt === true, eigener: body.kurs_eigener_bestaetigt === true, kursAbweichung: body.kurs_abweichung_bestaetigt === true, abweichung: body.abweichung_bestaetigt === true, datum: body.datum_abweichung_bestaetigt === true, nurNutzerwerte: body.nur_nutzerwerte === true, ku: body.ku_warnung_bestaetigt === true, kundenland: body.kundenland_bestaetigt === true } };
    let e = fremdKlaerungBauen(uid, id, dok, body.angaben, kontext);
    if (e.code === 'kurs_lesen') {
      kontext.kurse = await kurseLaden(fs, e.monat, e.waehrung);
      e = fremdKlaerungBauen(uid, id, dok, body.angaben, kontext);
      if (e.code === 'kurs_lesen') e = nein('kern_fehler'); // nie im Kreis
    }
    if (e.code === 'geklaert' || e.code === 'vorschau') {
      const sp = await sperrenLaden(fs, uid);
      kontext.festPerioden = sp.festPerioden;
      if (sp.festPerioden.length) e = fremdKlaerungBauen(uid, id, dok, body.angaben, kontext);
      if ((e.code === 'geklaert' || e.code === 'vorschau') && !altGesperrt({ code: 'geklaert', write: e.write || {} }, id, dok, sp.altFest)) e = nein('zeitraum_festgeschrieben', { gesperrt: true });
    }
    if (e.code === 'abgelehnt' || e.code === 'fehlt') return abgelehntAntwort(e, cors);
    if (e.code === 'bereits_geklaert') return antwort({ ok: true, code: 'bereits_geklaert', beleg_id: id }, 200, cors);
    if (e.code === 'vorschau') return antwort({ ok: true, code: 'vorschau', beleg_id: id, update_time: dok.updateTime, vorschau: e.vorschau }, 200, cors);
    const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
      aktion: FREMD_KLAEREN_AKTION, ziel: body.anfrage_id, vorher: { steuer: istObjekt(dok.daten.steuer) ? dok.daten.steuer : null, mwst_satz: dok.daten.mwst_satz ?? null }, nachher: { beleg_id: id }, zeit,
      details: { weg: FREMD_KLAEREN_AKTION, beleg_id: id, steuerfall: e.steuerfall, saetze: e.saetze, kurs_quelle: e.kursQuelle, ...(e.nachgebildet ? { nachgebildet: true } : {}), ...(e.kundenland ? { kundenland: e.kundenland } : {}) },
    });
    await fs.commit([e.write, schreibe.loeschen(KLAERLISTE(uid, id)), ...audit.writes]); // Gegenlesung BT: ein Eintrag der Klärliste zu diesem Beleg ist danach erledigt
    // Nachlesung BW, N2 (b): ein selbst eingetragener Kurs wird im Tageslauf gegen den später veröffentlichten Monatskurs verglichen (S2). Dafür braucht das Konto den Merker, und die endgültigen Belege
    // müssen in diesem Monat (wieder) geprüft werden. Wirft nie (ein KV-Fehler steht nur im Protokoll).
    if (e.kursQuelle === 'nutzer') await kursOffenMerken(deps.kv || env.PROFIL_KV, uid, zeit, { neuPruefen: true });
    return antwort({ ok: true, code: 'geklaert', beleg_id: id, steuerfall: e.steuerfall, ...(e.wartet === true ? { wartet_auf_zustimmung: true } : {}), ...(e.ohne_gestattung === true ? { ohne_gestattung: true } : {}) }, 200, cors);
  } catch (err) { return fehlerBehandlung(err, FREMD_KLAEREN_AKTION, cors); }
}
