// regel/plattformbericht-plan.js: Stufe 3, B6 (Schritt S8): Plan-Modul für den Bericht-Import (Stripe, PayPal). REINE FUNKTION: kein Netz, kein Firestore, keine Uhr.
// Wahrheit ist der Datenvertrag Version 5 (docs/plattformbericht-vertrag.md; Version 5 ändert den Plan nicht, B9 verdrahtet ihn). Nachzug auf Version 4: steuer_einbehalt_cent, ZUSATZBETRAG aus zusatz, hinweise GEBUEHR_BEI_PRUEFEN, sieben Parser-Codes, Dubletten mit saldo_wirkung und kleinstem kanonischem JSON, RC_EINGANG_AUS, gegenpartei.land, kein Rückgabe-Schalter, Storno-Rechnungsnummer PBS-. Korrektur nach Gegenlesung AW: Gebühr je Steuerart, fail-closed bei fehlendem Kontext, eindeutige Rechnungsnummer, Regel-Erstattungen im Budget, reihenfolgeunabhängige Saldenkette. Der Endpunkt (B9) liest vorher, was der Plan braucht (Deckung,
// Altbestand, Tagesindex, Einstellungen, Festschreibung) und übergibt es als Parameter; der Plan liest nie selbst. Verdrahtet ist er seit B9 in regel/plattformbericht.js (Schalter bericht_import,
// Standard aus). Mit allen Schaltern aus bleibt das Verhalten byte-gleich.
//
// EINGABE planBilden(e):
//   e = { uid, plattform ('stripe'|'paypal'), konto_ref ('standard'), tag (Berliner Tag aller Zeilen), teil, teile, profil_id, profil_version, datei_sha256,
//         zeilen[] (normalisierte Zeilen, Vertrag Abschnitt 2; die Reihenfolge ist ohne Bedeutung), summen_app (PFLICHT außer bei deckungBenoetigt), saldo_vor_cent (optional, { WAEHRUNG: Saldo vor der ersten Zeile }), auszahlungen[] ({ auszahlung_ref, datum, betrag_cent, waehrung }),
//         bestaetigungen ({ gebuehr_steuerart, einnahme_fehlt, erstattung_tag, rueckbuchungen[] }), tage_ausnehmen[],
//         kontext: { steuerstatus ('regel'|'ku'), regeln (Map regel_id -> Regel), deckung (Map z -> { ergebnis, quelle, beleg_id?, paket_id?, betrag_cent? }),
//                    gebuehr_altbestand (Liste ref: Beleg stripe_fee_<ref> vorhanden), index ({ zeilen: Map z16 -> '<p>:<s>', pakete_anzahl }),
//                    festschreibung ({ festgeschrieben, zeitraum }), korrektur (Map z -> { grund } aus korrekturBauen),
//                    einstellungen ({ gebuehr_steuerart (Wert in profil/settings), ku_13b_hinweis_bestaetigt_am, ku_13b_goldentest_gruen, rc_eingang (Kern-Option des Kontos, für RC_13B_EU Pflicht) }),
//                    paket_zaehler_start (1), grenzen ({ paket_bytes, paket_zeilen, unteranfragen_max }) } }
// AUSGABE: Plan (siehe planBilden): Klassen je Zeile, Belege (Sammelbelege), Pakete (ohne sig), Tagesindex-Einträge, Tagesbewegung, Vorschau-Teile (Vertrag 7.2),
//   Pflicht-Kontext (sonst FORM mit feld 'kontext.*' bzw. 'summen_app', nichts wird geschrieben): index { zeilen, pakete_anzahl }, festschreibung { festgeschrieben }, steuerstatus, gebuehr_altbestand (Stripe).
//   Fehler (FORM, SUMME_ABWEICHUNG, BUDGET_ERSCHOEPFT, FESTGESCHRIEBEN), Hinweise (u. a. GEBUEHR_BEI_PRUEFEN je Prüfen-Code und Währung), Budgetformel U.
// Abgrenzung: Kein "ignorieren" bei Saldowirkung, keine Teilbuchung unsicherer Zeilen, keine Beträge in Logs (der Plan loggt nie).
import { kanonisch, sha256Hex } from './gemeinsam.js';
import { PROFILE_V6 } from './plattformbericht-profile-v6-daten.js';
import { PROFILE_UNGEPRUEFT } from './plattformbericht-profile-etsy-daten.js'; // Zweig etsy (Vertrag v9): Namen, Profilzuordnung und Prüfstufe auch für Etsy; Prüfspalten-Tabelle bleibt bei v6 (Etsy hat keine)

export const PLAN_VERTRAG_VERSION = 6; // = vertrag_version der Vertragsdatei (Test). Version 6 nimmt die fünf ungeprüften Profile auf (Abschnitt 4.9); das Verhalten für Stripe und PayPal ist unverändert.
export const UNTERANFRAGEN_MAX = 400; // PLATTFORMBERICHT_UNTERANFRAGEN_MAX (Vertrag Abschnitt 11)
export const PAKET_BYTES_MAX = 700000;
export const PAKET_ZEILEN_MAX = 2000;
export const ZEILEN_MAX = 2000;
export const KORREKTUR_ZEILEN_MAX = 40;
export const BEISPIELE_MAX = 20;
const BETRAG_MAX = 10 ** 12;

export const ARTEN = Object.freeze(['verkauf', 'erstattung', 'gebuehr', 'rueckbuchung', 'rueckbuchung_zurueck', 'umrechnung', 'auszahlung', 'auszahlung_zurueck', 'sonstiges']);
export const REGEL_ZIELE = Object.freeze(['gebuehr', 'auszahlung', 'verkauf', 'erstattung', 'umrechnung', 'ohne_wirkung']);
// Anzeigenamen: Stripe und PayPal wie in Version 5; die fünf Profile der Version 6 (Abschnitt 4.9) tragen ihren Namen in den Daten.
const PLATTFORMEN = { stripe: 'Stripe', paypal: 'PayPal', ...Object.fromEntries(Object.entries(PROFILE_UNGEPRUEFT).map(([p, d]) => [p, d.anzeige])) };
// Abbildung Steuerart -> Kern-Eingabe (Vertrag Abschnitt 8, Kern bleibt unverändert)
export const STEUERARTEN = Object.freeze({
  RC_13B_EU: { steuerwahl: 'reverse_charge_eu', steuerfall: 'E_13B_EU_DL' },
  STEUERFREI_LAUT_ANBIETER: { steuerwahl: 'ohne_ust_ausgewiesen', steuerfall: 'E_INLAND_OHNE_VORSTEUER' },
  DE_UST_AUSGEWIESEN: { steuerwahl: 'inland_19', steuerfall: 'E_INLAND_VORSTEUER' },
  UNKLAR: { steuerwahl: 'weiss_nicht', steuerfall: 'UNBEKANNT' },
});
export const steuerartZuKern = (wert) => (Object.prototype.hasOwnProperty.call(STEUERARTEN, wert) ? STEUERARTEN[wert] : null);

// Sitzland des Anbieters je Plattformprofil (Vertrag Abschnitt 8, AU Q18 B-1, Frage O15): gegenpartei.land der § 13b-Gebühr. Daten, nicht Code-Verzweigung.
export const ANBIETER_LAND = Object.freeze({ stripe_payout_itemized: 'IE', paypal_aktivitaet: 'LU' });
const PROFIL_PLATTFORM = Object.freeze({ stripe_payout_itemized: 'stripe', paypal_aktivitaet: 'paypal', ...Object.fromEntries(Object.entries(PROFILE_UNGEPRUEFT).map(([p, d]) => [d.profil_id, p])) });
// Version 6: ein Profil mit Prüfstufe 'ungeprueft' (Daten, Abschnitt 4.9); Stripe und PayPal stehen dort nicht.
const UNGEPRUEFT = Object.freeze(Object.fromEntries(Object.values(PROFILE_UNGEPRUEFT).filter((d) => d.pruefstufe === 'ungeprueft').map((d) => [d.profil_id, d])));
// Die sieben Parser-Codes, die in der Anfrage zulässig sind (Vertrag Abschnitt 2a); jeder andere Code ist FORM (feld pruefen).
export const PARSER_CODES = Object.freeze(['STATUS_FEHLT', 'STATUS_UNBEKANNT', 'WAEHRUNG_STELLEN', 'SALDO_ABWEICHUNG', 'OBJEKT_REF_FEHLT', 'ZEILE_MEHRDEUTIG', 'ART_UNBEKANNT']);
// Zusatzspalten je Profil, deren Wert ungleich 0 die Zeile unter Prüfen stellt (ZUSATZBETRAG; Vertrag 4.2 pruefen_wenn_ungleich_null, Daten).
export const ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL = Object.freeze({
  stripe_payout_itemized: Object.freeze([]),
  paypal_aktivitaet: Object.freeze(['campaign fee', 'credit transactional fee', 'installment fee', 'sales tax', 'tip']),
  // Version 6 (Daten aus Abschnitt 4.9): Shopify vat und gst, SumUp tip amount und vat amount; Mollie, Digistore24 und CopeCart führen keine Steuerspalte. Ein Test hält die Tabelle gleich den Daten.
  ...Object.fromEntries(Object.values(PROFILE_V6).map((d) => [d.profil_id, Object.freeze([...d.positivliste.pruefen_wenn_ungleich_null])])),
});
const BETRAG_TEXT = /^-?[0-9]{1,12}([.][0-9]{1,6})?$/; // Typ betrag der Zusatzspalten (Vertrag 4.1)
const NULL_TEXT = /^-?0+([.]0+)?$/;

const DISPUTE_MUSTER = /dispute|chargeback|streit|rueckbuch/; // ohne reversal: Stripe partial_capture_reversal ist keine Streitgebühr (AW N-B6-4)
const REF_MUSTER = /^[A-Za-z0-9_-]{1,64}$/;
const Z_MUSTER = /^[0-9a-f]{32}$/;
const TAG_MUSTER = /^\d{4}-\d{2}-\d{2}$/;
const INDEX_MUSTER = /^(\d+):([gopfw])$/;

const istObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const ganz = (n) => Number.isSafeInteger(n);
const sortiert = (a) => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
const vergleiche = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Unteranfragen eines Aufrufs mit Z Zeilen, G Zeilen mit Gebührenbetrag und K Korrektur-/Rückbuchungszeilen (Vertrag Abschnitt 11, H5). */
export function unteranfragenBudget(Z, G, K) {
  return 8 + 2 * Math.ceil(Z / 30) + Math.ceil(G / 50) + 10 + 3 * K;
}

const BERLIN_TAG = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Berliner Kalendertag eines UTC-Zeitpunkts (JJJJ-MM-TTThh:mm:ssZ); null bei ungültigem Wert. */
export function berlinTag(zeitUtc) {
  if (typeof zeitUtc !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(zeitUtc)) return null;
  const ms = Date.parse(zeitUtc);
  return Number.isFinite(ms) ? BERLIN_TAG.format(new Date(ms)) : null;
}

// ── IDs (Vertrag Abschnitte 2, 5, 8, 10) ──────────────────────────────────────────────────────────────────────────────────────────────
// Vorzeichen für z: nach netto, bei netto 0 nach brutto, sonst 0. Für regel_id ohne die Brutto-Ausnahme.
const vorzeichenZ = (netto, brutto) => (netto > 0 ? '+' : netto < 0 ? '-' : brutto > 0 ? '+' : brutto < 0 ? '-' : '0');
const vorzeichenRegel = (netto) => (netto > 0 ? '+' : netto < 0 ? '-' : '0');
export async function zeilenSchluessel({ plattform, konto_ref, ref, waehrung, brutto_cent, netto_cent }) {
  return (await sha256Hex([plattform, konto_ref, ref, waehrung, vorzeichenZ(netto_cent, brutto_cent)].join('|'))).slice(0, 32);
}
export async function importId({ uid, datei_sha256, profil_id, profil_version }) {
  return (await sha256Hex([uid, datei_sha256, profil_id, profil_version].join('|'))).slice(0, 32);
}
export async function regelId({ plattform, profil_id, profil_version, art_roh, netto_cent }) {
  return (await sha256Hex([plattform, profil_id, profil_version, art_roh, vorzeichenRegel(netto_cent)].join('|'))).slice(0, 24);
}
// generation (B15 M1): Zahl der Rückzüge des Tages (zurueckgezogen_pakete des Tagesindex); 0 = bisheriges Schema, byte-gleich. Ab 1 hängt `|g<n>` an, damit ein zurückgezogener Tag neu gebucht werden kann.
export async function belegIdBilden({ uid, plattform, konto_ref, tag, bericht_art, steuerschluessel, land, waehrung, zs, generation = 0 }) {
  const g = Number.isInteger(generation) && generation > 0 ? `|g${generation}` : '';
  return 'beleg_pb_' + (await sha256Hex([uid, plattform, konto_ref, tag, bericht_art, steuerschluessel, land, waehrung, sortiert(zs).join(',')].join('|') + g)).slice(0, 32);
}

// Storno-Gegenbeleg (Aktion zurueckziehen, Vertrag 7.7 und 8): ID beleg_pbs_<sha256(uid|beleg_id|storno)[0:32]>, Rechnungsnummer PBS-<JJJJMMTT>-<ID[10:22]> (eindeutig je Beleg, nie gleich einer PB-Nummer).
export async function stornoBelegId({ uid, beleg_id }) {
  if (typeof uid !== 'string' || !uid || typeof beleg_id !== 'string' || !/^beleg_pb_[0-9a-f]{32}$/.test(beleg_id)) return null;
  return 'beleg_pbs_' + (await sha256Hex([uid, beleg_id, 'storno'].join('|'))).slice(0, 32);
}
export function stornoRechnungsnr({ storno_beleg_id, datum }) {
  if (typeof storno_beleg_id !== 'string' || !/^beleg_pbs_[0-9a-f]{32}$/.test(storno_beleg_id) || typeof datum !== 'string' || !TAG_MUSTER.test(datum)) return null;
  return `PBS-${datum.replace(/-/g, '')}-${storno_beleg_id.slice(10, 22)}`;
}

// ── Gebühr einer Zeile (Vertrag Abschnitt 3, H4) ──────────────────────────────────────────────────────────────────────────────────────
/** Gebührenbetrag in Cent: bei Gebührenzeilen -netto, sonst -gebuehr_cent. Positiv = Gebühr, negativ = Gebührenrückgabe. */
export const gebuehrBetragCent = (z, art = z.art) => {
  const b = art === 'gebuehr' ? -z.netto_cent : -z.gebuehr_cent;
  return b === 0 ? 0 : b; // kein -0
};
function gebuehrArt(z, betrag, art) {
  if (DISPUTE_MUSTER.test(String(z.art_roh || ''))) return 'streit';
  return art === 'gebuehr' ? 'sonstige' : 'transaktion';
}
/** Stripe: in der Gebühr einbehaltene Steuer (Zeilenfeld steuer_einbehalt_cent, Vertrag Abschnitt 2); fehlt das Feld, gilt 0. */
const steuerEinbehalt = (z) => z.steuer_einbehalt_cent !== undefined && z.steuer_einbehalt_cent !== 0;
/** PayPal: eine der Zusatzspalten aus pruefen_wenn_ungleich_null ist ungleich 0 oder kein lesbarer Betragstext (vorsichtig: gilt als ungleich 0). */
function zusatzBetrag(z, profilId) {
  const spalten = ZUSATZ_PRUEFEN_WENN_UNGLEICH_NULL[profilId] || [];
  if (!spalten.length || !istObj(z.zusatz)) return false;
  return spalten.some((k) => {
    if (!Object.prototype.hasOwnProperty.call(z.zusatz, k)) return false;
    const v = z.zusatz[k];
    return !(typeof v === 'string' && BETRAG_TEXT.test(v) && NULL_TEXT.test(v));
  });
}
const nullZeile = (z) => z.brutto_cent === 0 && z.gebuehr_cent === 0 && z.netto_cent === 0;
const istFremd = (z) => istObj(z.fremd);

// ── Formprüfung (nur, was der Plan zum Rechnen braucht; die Positivliste prüft der Endpunkt, B9) ───────────────────────────────────────
function formFehler(e, sammler) {
  const fe = (feld, zeile) => ({ code: 'FORM', feld, ...(zeile === undefined ? {} : { zeile }) });
  if (!istObj(e)) return fe('eingabe');
  if (typeof e.uid !== 'string' || !e.uid) return fe('uid');
  if (!Object.prototype.hasOwnProperty.call(PLATTFORMEN, e.plattform)) return fe('plattform');
  if (typeof e.konto_ref !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(e.konto_ref)) return fe('konto_ref');
  if (typeof e.tag !== 'string' || !TAG_MUSTER.test(e.tag) || berlinTag(`${e.tag}T12:00:00Z`) !== e.tag) return fe('tag');
  if (!ganz(e.teil) || !ganz(e.teile) || e.teil < 1 || e.teile < e.teil || e.teile > 200) return fe('teil');
  if (typeof e.profil_id !== 'string' || PROFIL_PLATTFORM[e.profil_id] !== e.plattform) return fe('profil_id'); // ohne bekanntes Profil gäbe es kein Anbieterland (gegenpartei.land)
  if (!ganz(e.profil_version) || e.profil_version < 1) return fe('profil_version');
  if (typeof e.datei_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.datei_sha256)) return fe('datei_sha256');
  if (!Array.isArray(e.zeilen)) return fe('zeilen');
  if (e.zeilen.length > ZEILEN_MAX) return fe('zeilen');
  if (e.zusatz_version !== undefined && (!ganz(e.zusatz_version) || e.zusatz_version < 1)) return fe('zusatz_version');
  if (e.saldo_vor_cent !== undefined && (!istObj(e.saldo_vor_cent) || Object.entries(e.saldo_vor_cent).some(([w, v]) => !/^[A-Z]{3}$/.test(w) || !ganz(v)))) return fe('saldo_vor_cent');
  // Fail-closed (AW H-B6-2): fehlt ein Pflicht-Kontext, lehnt der Plan ab, statt die unsichere Variante zu buchen. deckungBenoetigt (sammler) läuft vor dem Lesen von
  // deckung, Gebühr-Altbestand, Festschreibung und Steuerstatus und braucht nur den Tagesindex (er bestimmt, welche Zeilen gelesen werden).
  const ctx = istObj(e.kontext) ? e.kontext : {};
  const ix = ctx.index;
  if (!istObj(ix) || !istObj(ix.zeilen) || !ganz(ix.pakete_anzahl) || ix.pakete_anzahl < 0 || (ix.generation !== undefined && (!ganz(ix.generation) || ix.generation < 0))) return fe('kontext.index');
  if (!sammler) {
    if (!istObj(ctx.festschreibung) || typeof ctx.festschreibung.festgeschrieben !== 'boolean') return fe('kontext.festschreibung');
    if (!['regel', 'ku', 'kleinunternehmer'].includes(ctx.steuerstatus)) return fe('kontext.steuerstatus');
    if (e.plattform === 'stripe' && !Array.isArray(ctx.gebuehr_altbestand)) return fe('kontext.gebuehr_altbestand');
  }
  return null;
}
async function zeileFehler(z, i, e) {
  const fe = (feld) => ({ code: 'FORM', feld, zeile: i });
  if (!istObj(z)) return fe('zeile');
  if (Object.prototype.hasOwnProperty.call(z, 'extra')) return fe('extra'); // entfallen in Version 4 (zusatz); der Endpunkt meldet SCHLUESSEL_UNBEKANNT, der Plan liest daraus nichts
  if (z.steuer_einbehalt_cent !== undefined && (!ganz(z.steuer_einbehalt_cent) || Math.abs(z.steuer_einbehalt_cent) > BETRAG_MAX)) return fe('steuer_einbehalt_cent');
  if (z.zusatz !== undefined && !istObj(z.zusatz)) return fe('zusatz');
  if (z.pruefen !== undefined && z.pruefen !== null && !PARSER_CODES.includes(z.pruefen)) return fe('pruefen'); // nur die sieben Parser-Codes (SUMMENPROBE_ZEILE ist ein reiner App-Code)
  for (const f of ['brutto_cent', 'gebuehr_cent', 'netto_cent']) if (!ganz(z[f]) || Math.abs(z[f]) > BETRAG_MAX) return fe(f);
  if (z.brutto_cent + z.gebuehr_cent !== z.netto_cent) return fe('netto_cent');
  if (typeof z.ref !== 'string' || !REF_MUSTER.test(z.ref)) return fe('ref');
  for (const f of ['bezug_ref', 'auszahlung_ref', 'objekt_ref']) if (z[f] !== undefined && z[f] !== null && (typeof z[f] !== 'string' || !REF_MUSTER.test(z[f]))) return fe(f);
  if (typeof z.waehrung !== 'string' || !/^[A-Z]{3}$/.test(z.waehrung)) return fe('waehrung');
  if (typeof z.z !== 'string' || !Z_MUSTER.test(z.z) || z.z !== (await zeilenSchluessel({ plattform: e.plattform, konto_ref: e.konto_ref, ref: z.ref, waehrung: z.waehrung, brutto_cent: z.brutto_cent, netto_cent: z.netto_cent }))) return fe('z');
  if (!ARTEN.includes(z.art)) return fe('art');
  if (typeof z.art_roh !== 'string') return fe('art_roh');
  if (z.pruefen === 'ART_UNBEKANNT' && z.art !== 'sonstiges') return fe('pruefen'); // widersprüchlich: keine Regel darf eine bekannte Art übersteuern (AW N-B6-1)
  if (berlinTag(z.zeit_utc) === null) return fe('zeit_utc');
  if (z.tag !== e.tag || berlinTag(z.zeit_utc) !== z.tag) return fe('tag');
  if (z.profil_id !== e.profil_id) return fe('profil_id');
  if (z.profil_version !== e.profil_version) return fe('profil_version');
  if (z.fremd !== undefined && (!istObj(z.fremd) || typeof z.fremd.waehrung !== 'string' || !/^[A-Z]{3}$/.test(z.fremd.waehrung) || !ganz(z.fremd.betrag_cent) || z.fremd.waehrung === z.waehrung)) return fe('fremd');
  if (z.saldo_cent !== undefined && !ganz(z.saldo_cent)) return fe('saldo_cent');
  if (z.saldo_wirkung !== undefined && !['debit', 'credit', 'memo'].includes(z.saldo_wirkung)) return fe('saldo_wirkung');
  return null;
}

// ── Summenprobe (Übertragungsprobe: summen_app gegen Nachrechnung) ──────────────────────────────────────────────────────────────────────
function summenNachrechnen(zeilen) {
  const m = {};
  for (const z of zeilen) {
    const k = `${z.art}|${z.waehrung}`;
    const s = (m[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 });
    s.n += 1; s.brutto_cent += z.brutto_cent; s.gebuehr_cent += z.gebuehr_cent; s.netto_cent += z.netto_cent;
  }
  return m;
}
function summenProbe(app, rechnerisch) {
  if (app === null || app === undefined) return { ok: true, abweichung_cent: 0, geprueft: false };
  if (!istObj(app)) return { ok: false, abweichung_cent: 0, geprueft: true };
  let ok = true; let abw = 0;
  for (const k of new Set([...Object.keys(app), ...Object.keys(rechnerisch)])) {
    const a = app[k]; const r = rechnerisch[k];
    if (!istObj(a) || !r) { ok = false; abw += Math.abs(Number(a && a.netto_cent) || 0) + Math.abs(r ? r.netto_cent : 0); continue; }
    for (const f of ['n', 'brutto_cent', 'gebuehr_cent', 'netto_cent']) if (a[f] !== r[f]) ok = false;
    abw += Math.abs((Number(a.netto_cent) || 0) - r.netto_cent);
  }
  return ok ? { ok: true, abweichung_cent: 0 } : { ok: false, abweichung_cent: abw };
}

// ── Dateiprobe (prüft die Datei, nicht nur die Übertragung; Vertrag Abschnitt 5, Prüfregel 2) ───────────────────────────────────────────
// Stripe: netto der Auszahlungszeile = -betrag_cent der Auszahlung laut Datei. PayPal: Saldenkette je Währung, UNABHÄNGIG von der Reihenfolge der Zeilen
// (AW M-B6-4): Jede Zeile ist eine Kante "Saldo vor der Zeile -> Saldo nach der Zeile" (Memo-Zeilen ändern den Saldo nicht). Die Kette stimmt, wenn alle Kanten
// einen zusammenhängenden Weg ergeben (Euler-Weg: Gradbedingung und Zusammenhang). Der Anfang des Weges hat keinen Vorgänger in diesem Aufruf: Seine Zeilen
// gelten als unbelegt, außer saldo_vor_cent (Saldo vor der ersten Zeile je Währung, aus der Vorzeile der Datei) belegt den Anfang.
function paypalKette(zeilen, saldoVor) {
  const proWaehrung = {};
  for (const z of zeilen) if (ganz(z.saldo_cent)) (proWaehrung[z.waehrung] ||= []).push(z);
  let kette = true; const unbelegt = new Set();
  for (const [w, liste] of Object.entries(proWaehrung)) {
    const kanten = liste.map((z) => ({ z, von: z.saldo_cent - (z.saldo_wirkung === 'memo' ? 0 : z.netto_cent), nach: z.saldo_cent }));
    const grad = new Map(); const elter = new Map();
    const find = (x) => { while (elter.get(x) !== x) { elter.set(x, elter.get(elter.get(x))); x = elter.get(x); } return x; };
    for (const k of kanten) {
      for (const n of [k.von, k.nach]) { if (!grad.has(n)) { grad.set(n, 0); elter.set(n, n); } }
      grad.set(k.von, grad.get(k.von) + 1); grad.set(k.nach, grad.get(k.nach) - 1); // Saldo aus (+1) minus ein (-1)
      elter.set(find(k.von), find(k.nach));
    }
    const starts = [...grad].filter(([, g]) => g === 1).map(([n]) => n);
    const enden = [...grad].filter(([, g]) => g === -1).length;
    const abweichend = [...grad].filter(([, g]) => g !== 0 && g !== 1 && g !== -1).length;
    const wurzeln = new Set([...grad.keys()].map(find));
    let ok = abweichend === 0 && starts.length <= 1 && enden === starts.length && wurzeln.size === 1;
    const vor = saldoVor[w];
    if (ok && ganz(vor)) ok = starts.length ? vor === starts[0] : grad.has(vor);
    if (!ok) { kette = false; continue; }
    if (!ganz(vor)) for (const k of kanten) if (!starts.length || k.von === starts[0]) unbelegt.add(k.z);
  }
  return { kette, belegt: (z) => ganz(z.saldo_cent) && kette && !unbelegt.has(z) };
}
function dateiProbe(zeilen, auszahlungen, plattform, saldoVor) {
  const markiert = zeilen.some((z) => z.pruefen === 'SUMMENPROBE_ZEILE' || z.pruefen === 'SALDO_ABWEICHUNG');
  const liste = Array.isArray(auszahlungen) ? auszahlungen.filter(istObj) : [];
  const betragVon = (ref, waehrung) => { const a = liste.find((x) => x.auszahlung_ref === ref && (x.waehrung === undefined || x.waehrung === waehrung)); return a && ganz(a.betrag_cent) ? a.betrag_cent : null; };
  if (plattform === 'stripe') {
    const zeileGruen = (z) => { const b = betragVon(z.auszahlung_ref, z.waehrung); return b !== null && z.netto_cent === -b; };
    const auszZeilen = zeilen.filter((z) => z.art === 'auszahlung' && z.auszahlung_ref);
    const global = !markiert && auszZeilen.every(zeileGruen);
    return { global, zeile: (z) => !markiert && zeileGruen(z) };
  }
  const k = paypalKette(zeilen, istObj(saldoVor) ? saldoVor : {});
  return { global: !markiert && k.kette, zeile: (z) => !markiert && k.belegt(z) };
}

// ── Regel prüfen (Vertrag Abschnitt 5, Prüfregeln 1 bis 5) ────────────────────────────────────────────────────────────────────────────
function regelPruefen(z, ziel, probe, uebertragungOk) {
  switch (ziel) {
    case 'auszahlung': {
      const mindert = (z.saldo_wirkung === undefined || z.saldo_wirkung === 'debit') && z.netto_cent < 0;
      return mindert && probe.zeile(z) && uebertragungOk ? null : 'REGEL_AUSZAHLUNG_ABGELEHNT';
    }
    case 'gebuehr': return z.netto_cent < 0 ? null : 'REGEL_VORZEICHEN';
    case 'verkauf': return z.brutto_cent > 0 ? null : 'REGEL_VORZEICHEN';
    case 'erstattung': return !(z.brutto_cent < 0) ? 'REGEL_VORZEICHEN' : z.objekt_ref ? null : 'OBJEKT_REF_FEHLT'; // Regelzeile ohne objekt_ref (Vertrag 5 Nr. 3, AW M-B5-5)
    case 'ohne_wirkung': return (z.saldo_wirkung === 'memo' || nullZeile(z)) && probe.global && uebertragungOk ? null : 'REGEL_VORZEICHEN';
    default: return null; // umrechnung
  }
}

/** Hilfe für den Endpunkt: für welche Zeilen braucht der Plan ein Deckungsergebnis (z) und für welche Gebühren den Altbestand (ref)? */
export async function deckungBenoetigt(e) {
  const sammler = { verkauf: [], erstattung: [], gebuehr_refs: [] };
  const roh = await planBilden(e, sammler);
  return roh.fehler.some((f) => f.code === 'FORM') ? { fehler: roh.fehler, verkauf: [], erstattung: [], gebuehr_refs: [] } : { verkauf: sortiert(sammler.verkauf), erstattung: sortiert(sammler.erstattung), gebuehr_refs: sortiert(sammler.gebuehr_refs) };
}

const frueh = (fehler, extra = {}) => ({
  ok: false, ergebnis: 'abgelehnt', schreibt: false, ausgenommen: false, fehler, zeilen_plan: [], belege: [], belege_geplant: [], pakete: [], index_pakete: [], index_eintraege: {},
  auszahlungen: [], auszahlungen_commit: [], gebuehren_offen: [], pruefen: [], regeln_angewandt: [], offene_rueckbuchungen: [], offene_wiedergutschriften: [], hinweise: [],
  tagesbewegung: { einnahmen_cent: 0, ausgaben_cent: 0, eintraege: [] }, ...extra,
});

const datumDe = (tag) => `${tag.slice(8, 10)}.${tag.slice(5, 7)}.${tag.slice(0, 4)}`;
const textBytes = (s) => new TextEncoder().encode(s).length;

/**
 * Baut den Plan eines Tages-Aufrufs. Asynchron nur wegen SHA-256 (crypto.subtle).
 * @returns Plan { ok, fehler[], ergebnis ('zu_buchen'|'nichts_zu_buchen'|'ausgenommen'|'abgelehnt'), schreibt, import_id, tag, monat, teil, teile, plattform, konto_ref,
 *   zeilen { gesamt, neu, schon_gebucht, dubletten, offen, pruefen }, zeilen_plan[], klassen, deckung, belege_geplant[], belege[], gebuehren_offen[], pruefen[], regeln_angewandt[],
 *   auszahlungen[], auszahlungen_commit[], summenprobe, dateiprobe, paket_vorschau, pakete[], index_pakete[], index_eintraege, tagesbewegung, gebuehr_erwartet, offene_rueckbuchungen[],
 *   offene_wiedergutschriften[], hinweise[], budget, konsistenz }
 */
export async function planBilden(e, sammler = null) {
  const f0 = formFehler(e, sammler);
  if (f0) return frueh([f0]);
  const plattform = e.plattform; const konto_ref = e.konto_ref; const tag = e.tag; const uid = e.uid;
  const ctx = istObj(e.kontext) ? e.kontext : {};
  const einst = istObj(ctx.einstellungen) ? ctx.einstellungen : {};
  const best = istObj(e.bestaetigungen) ? e.bestaetigungen : {};
  const grenzen = istObj(ctx.grenzen) ? ctx.grenzen : {};
  const paketBytesMax = ganz(grenzen.paket_bytes) && grenzen.paket_bytes > 0 ? grenzen.paket_bytes : PAKET_BYTES_MAX;
  const paketZeilenMax = ganz(grenzen.paket_zeilen) && grenzen.paket_zeilen > 0 ? grenzen.paket_zeilen : PAKET_ZEILEN_MAX;
  const budgetMax = ganz(grenzen.unteranfragen_max) && grenzen.unteranfragen_max > 0 ? grenzen.unteranfragen_max : UNTERANFRAGEN_MAX;
  const ku = ctx.steuerstatus === 'ku' || ctx.steuerstatus === 'kleinunternehmer';
  const rohZeilen = e.zeilen;

  // 1. Form je Zeile
  const zf = await Promise.all(rohZeilen.map((z, i) => zeileFehler(z, i, e)));
  const ersterFehler = zf.find(Boolean);
  if (ersterFehler) return frueh([ersterFehler]);
  const index = istObj(ctx.index) ? ctx.index : {};
  const indexZeilen = istObj(index.zeilen) ? index.zeilen : {};
  for (const v of Object.values(indexZeilen)) if (typeof v !== 'string' || !INDEX_MUSTER.test(v)) return frueh([{ code: 'FORM', feld: 'index' }]);
  const rb = Array.isArray(best.rueckbuchungen) ? best.rueckbuchungen : [];
  const rueckAntwort = new Map();
  for (const r of rb) if (istObj(r) && typeof r.z === 'string' && (r.bestritten === true || r.bestritten === false || r.bestritten === null)) rueckAntwort.set(r.z, r.bestritten);
  if (best.gebuehr_steuerart !== undefined && (!istObj(best.gebuehr_steuerart) || steuerartZuKern(best.gebuehr_steuerart.wert) === null)) return frueh([{ code: 'FORM', feld: 'bestaetigungen.gebuehr_steuerart' }]);

  // 2. Regeln für ART_UNBEKANNT früh auflösen (Vertrag 5): Grenze der Korrekturzeilen und Budget zählen die Art NACH der Regel (AW M-B6-2)
  const regeln = istObj(ctx.regeln) ? ctx.regeln : {};
  // Klärungsweg P5b (Vertrag v7): Entscheidungen je Zeile (Schlüssel z). Ohne das Feld (v6) ändert sich nichts.
  const entscheidungen = istObj(ctx.entscheidungen) ? ctx.entscheidungen : null;
  const istUnbekannt = (z) => z.art === 'sonstiges' || z.pruefen === 'ART_UNBEKANNT';
  const regelCache = new Map();
  for (const z of rohZeilen) {
    if ((z.pruefen && z.pruefen !== 'ART_UNBEKANNT') || !istUnbekannt(z)) continue;
    const id = await regelId({ plattform, profil_id: e.profil_id, profil_version: z.profil_version, art_roh: z.art_roh, netto_cent: z.netto_cent });
    const r = Object.prototype.hasOwnProperty.call(regeln, id) ? regeln[id] : null;
    const gueltig = istObj(r) && REGEL_ZIELE.includes(r.ziel) && r.profil_id === e.profil_id && r.profil_version === z.profil_version && r.art_roh === z.art_roh && r.vorzeichen === vorzeichenRegel(z.netto_cent);
    if (gueltig) regelCache.set(z, { id, regel: r });
  }
  // wirksame Art für die Zählung: eine gültige Regel mit passendem Vorzeichen (sonst bleibt die Zeile unter Prüfen und bucht nichts)
  const artZaehlung = (z) => {
    const t = regelCache.get(z);
    if (!t) return z.art;
    if (t.regel.ziel === 'erstattung') return z.brutto_cent < 0 ? 'erstattung' : z.art;
    if (t.regel.ziel === 'gebuehr') return z.netto_cent < 0 ? 'gebuehr' : z.art;
    return z.art;
  };
  const Z = rohZeilen.length;
  const G = rohZeilen.filter((z) => artZaehlung(z) === 'gebuehr' || z.gebuehr_cent !== 0).length;
  const K = rohZeilen.filter((z) => { const a = artZaehlung(z); return a === 'erstattung' || a === 'rueckbuchung'; }).length;
  if (K > KORREKTUR_ZEILEN_MAX) return frueh([{ code: 'FORM', feld: 'zeilen' }]);
  // Übertragungsprobe ist Pflicht (Vertrag 7.2, AW M-B6-3); deckungBenoetigt läuft vor der Übertragung der Summen
  if (!sammler && !istObj(e.summen_app)) return frueh([{ code: 'FORM', feld: 'summen_app' }]);

  // 2b. Budget vorab (vor dem ersten Lesen des Endpunkts)
  const u = unteranfragenBudget(Z, G, K);
  const budget = { u, max: budgetMax, ok: u <= budgetMax };
  if (!budget.ok) return frueh([{ code: 'BUDGET_ERSCHOEPFT' }], { budget, tag, plattform, konto_ref });

  const importIdWert = await importId({ uid, datei_sha256: e.datei_sha256, profil_id: e.profil_id, profil_version: e.profil_version });
  const monat = tag.slice(0, 7);
  const fehler = [];

  // 3. Entdoppelung (Vertrag 2, "Doppelter Schlüssel"), DANN Summenprobe: summen_app läuft über die gesendeten, entdoppelten Zeilen (12 Nr. 23)
  const gruppen16 = new Map();
  for (const z of rohZeilen) { const k = z.z.slice(0, 16); if (!gruppen16.has(k)) gruppen16.set(k, []); gruppen16.get(k).push(z); }
  const zeilen = []; const mehrdeutig = new Set(); const fertig = new Set(); let dubletten = 0;
  // Dublette: gleiche Werte in Beträgen, ref, art, art_roh, zeit_utc, pruefen, saldo_cent und saldo_wirkung (wie in der App, AW N-B6-2, N-B5-6)
  const gleich = (a, b) => a.z === b.z && a.art === b.art && a.waehrung === b.waehrung && a.ref === b.ref && a.brutto_cent === b.brutto_cent && a.gebuehr_cent === b.gebuehr_cent && a.netto_cent === b.netto_cent
    && (a.pruefen ?? null) === (b.pruefen ?? null) && a.zeit_utc === b.zeit_utc && a.art_roh === b.art_roh && (a.saldo_cent ?? null) === (b.saldo_cent ?? null) && (a.saldo_wirkung ?? null) === (b.saldo_wirkung ?? null);
  // Es bleibt die Zeile, deren kanonisches JSON (Abschnitt 10.2) bytegenau (UTF-8) am kleinsten ist; Reihenfolge ohne Bedeutung
  const utf8 = (z) => new TextEncoder().encode(kanonisch(z));
  const bytesKleiner = (x, y) => { const n = Math.min(x.length, y.length); for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] < y[i]; return x.length < y.length; };
  const kleinste = (g) => { if (g.length === 1) return g[0]; const t = g.map((z) => [z, utf8(z)]); return t.reduce((m, c) => (bytesKleiner(c[1], m[1]) ? c : m))[0]; };
  for (const z of rohZeilen) {
    const k = z.z.slice(0, 16); const g = gruppen16.get(k);
    if (g.every((x) => gleich(x, g[0]))) {
      if (!fertig.has(k)) { fertig.add(k); zeilen.push(kleinste(g)); dubletten += g.length - 1; }
    } else { zeilen.push(z); mehrdeutig.add(z); }
  }
  const summenRech = summenNachrechnen(zeilen);
  const summenprobe = summenProbe(e.summen_app, summenRech);
  if (!summenprobe.ok) fehler.push({ code: 'SUMME_ABWEICHUNG', feld: 'summen_app' });

  // 4. Festschreibung dieses Tages
  const fest = istObj(ctx.festschreibung) && ctx.festschreibung.festgeschrieben === true;
  const ausnehmenListe = Array.isArray(e.tage_ausnehmen) ? e.tage_ausnehmen : [];
  const ausgenommen = ausnehmenListe.includes(tag);
  if (ausgenommen && !fest) return frueh([{ code: 'FORM', feld: 'tage_ausnehmen' }]);

  // 5. Index: schon erledigte Zeilen (g, o) werden nie neu geplant; p, f, w erneut
  const prior = (z) => { const m = INDEX_MUSTER.exec(indexZeilen[z.z.slice(0, 16)] || ''); return m ? m[2] : null; };
  const neuListe = []; let schonGebucht = 0;
  for (const z of zeilen) { const s = prior(z); if (s === 'g' || s === 'o') schonGebucht += 1; else neuListe.push(z); }

  // 6. Regeln für ART_UNBEKANNT (Vertrag 5): nur genau passende Regel, nur diese Kennung (früh aufgelöst, siehe 2.)
  const probe = dateiProbe(zeilen, e.auszahlungen, plattform, e.saldo_vor_cent);
  const uebertragungOk = summenprobe.ok && summenprobe.geprueft !== false;
  const regelTreffer = new Map();
  for (const z of neuListe) if (!mehrdeutig.has(z) && regelCache.has(z)) regelTreffer.set(z, regelCache.get(z));

  // 7. Klassifizieren
  const deckungMap = istObj(ctx.deckung) ? ctx.deckung : {};
  const altbestand = new Set(Array.isArray(ctx.gebuehr_altbestand) ? ctx.gebuehr_altbestand : []);
  const korrekturErg = istObj(ctx.korrektur) ? ctx.korrektur : {};
  const zaehlDeckung = { gedeckt: 0, moeglicherweise_gedeckt: 0, fehlt_im_webhook: 0, betrag_weicht_ab: 0 };
  const angewandt = new Map();

  const klassifiziere = (z) => {
    const c = { z, prior: prior(z), pruefen: null, pruefenS: 'p', main: null, mainDeckung: null, fee: null, partialFremd: false, art: z.art, regel: null, deckungGezaehlt: false };
    const pr = (code, s = 'p') => { c.pruefen = code; c.pruefenS = s; return c; };
    const ent = entscheidungen !== null && Object.hasOwn(entscheidungen, z.z) && istObj(entscheidungen[z.z]) ? entscheidungen[z.z] : null;
    c.ent = ent;
    if (ent && ent.art === 'nicht_buchen') { c.main = 'nicht_gebucht'; return c; } // von dir entschieden: keine Buchung (P5b)
    if (ent && ent.art === 'schon_erfasst') { // P5b, Gegenlesung BQ Muss 1: der Verkauf (die Erstattung, die Rückbuchung) steht im Beleg des Nutzers; die Gebühr der Zeile bucht Kontolux wie bei automatischer Deckung (außer Index f: schon gebucht)
      c.main = 'erfasst';
      const fb = ['verkauf', 'erstattung', 'rueckbuchung'].includes(z.art) && z.waehrung === 'EUR' ? gebuehrBetragCent(z, z.art) : 0;
      if (fb > 0 && c.prior !== 'f') {
        if (sammler && plattform === 'stripe') sammler.gebuehr_refs.push(z.ref);
        c.fee = { betrag: fb, gebuehr_art: gebuehrArt(z, fb, z.art), gedeckt: plattform === 'stripe' && altbestand.has(z.ref) };
      }
      return c;
    }
    if (mehrdeutig.has(z)) return pr('ZEILE_MEHRDEUTIG');
    if (z.pruefen && z.pruefen !== 'ART_UNBEKANNT') return pr(z.pruefen);
    let art = z.art;
    if (istUnbekannt(z)) {
      const t = regelTreffer.get(z);
      if (!t) return pr('ART_UNBEKANNT');
      const fehlerCode = regelPruefen(z, t.regel.ziel, probe, uebertragungOk);
      if (fehlerCode) { if (fehlerCode === 'OBJEKT_REF_FEHLT') zaehlDeckung.moeglicherweise_gedeckt += 1; return pr(fehlerCode); }
      art = t.regel.ziel; c.regel = t;
      const a = angewandt.get(t.id) || { regel_id: t.id, ziel: t.regel.ziel, anzahl: 0, summe_netto_cent: 0, angelegt_am: t.regel.angelegt_am ?? null };
      a.anzahl += 1; a.summe_netto_cent += z.netto_cent; angewandt.set(t.id, a);
    }
    c.art = art;
    if (steuerEinbehalt(z)) return pr('GEBUEHR_MIT_STEUER');
    if (zusatzBetrag(z, e.profil_id) && !(ent && ent.art === 'zusatz_geklaert')) return pr('ZUSATZBETRAG'); // PayPal-Gebühren-/Steuerspalten ungleich 0 (nach einer Regel für ART_UNBEKANNT, hinter Parser-Codes und GEBUEHR_MIT_STEUER)
    switch (art) {
      case 'auszahlung': case 'auszahlung_zurueck':
        if (z.gebuehr_cent !== 0) return pr('AUSZAHLUNG_MIT_GEBUEHR');
        c.main = 'auszahlung'; return c;
      case 'umrechnung':
        if (!c.regel) return pr('UMRECHNUNG');
        c.main = 'umrechnung'; return c;
      case 'ohne_wirkung': c.main = 'ohne_wirkung'; return c;
      case 'rueckbuchung_zurueck': return pr('WIEDERGUTSCHRIFT', 'w');
      default: break;
    }
    if (z.saldo_wirkung === 'memo' || nullZeile(z)) return pr('OHNE_SALDOWIRKUNG');
    if (z.waehrung !== 'EUR') return pr('FREMDWAEHRUNG');
    const betrag = gebuehrBetragCent(z, art);
    if (betrag < 0) return pr('GEBUEHR_RUECKGABE'); // Q28 = nein: ganze Zeile unter Prüfen, kein Rückgabebeleg
    const korrekturArt = art === 'erstattung' || art === 'rueckbuchung';
    if (korrekturArt && !z.objekt_ref) { zaehlDeckung.moeglicherweise_gedeckt += 1; return pr('OBJEKT_REF_FEHLT'); }
    // Gebührenteil (bis auf Altbestand und früher gebuchten Teil f)
    const feeBuchen = () => {
      if (betrag === 0 || c.prior === 'f') return;
      if (sammler && plattform === 'stripe' && betrag > 0) sammler.gebuehr_refs.push(z.ref);
      const gedeckt = plattform === 'stripe' && betrag > 0 && altbestand.has(z.ref);
      c.fee = { betrag, gebuehr_art: gebuehrArt(z, betrag, art), gedeckt };
    };
    if (istFremd(z) && art !== 'gebuehr') { // Verkaufs-/Erstattungsteil unter Prüfen, Gebührenteil wird gebucht (Y V3/K6)
      c.pruefen = 'FREMDWAEHRUNG'; c.partialFremd = true; feeBuchen();
      c.pruefenS = c.fee || c.prior === 'f' ? 'f' : 'p';
      return c;
    }
    if (art === 'gebuehr') { feeBuchen(); if (!c.fee && c.prior !== 'f') return pr('OHNE_SALDOWIRKUNG'); c.main = 'gebuehr'; return c; }
    // Deckung (verkauf, erstattung, rueckbuchung)
    const typ = art === 'verkauf' ? 'verkauf' : 'erstattung';
    if (sammler) sammler[typ].push(z.z);
    const d = deckungMap[z.z];
    const erg = istObj(d) ? d.ergebnis : null;
    if (sammler && !d) { feeBuchen(); return c; }
    if (erg === 'gedeckt') { zaehlDeckung.gedeckt += 1; c.main = 'gedeckt'; c.mainDeckung = d; feeBuchen(); return c; }
    if (erg === 'betrag_weicht_ab') { zaehlDeckung.betrag_weicht_ab += 1; return pr('BETRAG_WEICHT_AB'); }
    if (erg === 'moeglicherweise_gedeckt') { zaehlDeckung.moeglicherweise_gedeckt += 1; return pr('MOEGLICHERWEISE_GEDECKT'); }
    if (erg !== 'nicht_gedeckt') return pr('DECKUNG_FEHLT');
    if (art === 'verkauf') { zaehlDeckung.fehlt_im_webhook += 1; c.main = 'einnahme'; feeBuchen(); return c; }
    // Korrekturbeleg (Erstattung, Rückbuchung)
    const bestritten = art === 'rueckbuchung' ? (rueckAntwort.has(z.z) ? rueckAntwort.get(z.z) : null) : undefined;
    if (art === 'rueckbuchung' && bestritten === null) { c.main = 'korrektur_offen'; feeBuchen(); return c; }
    const kg = korrekturErg[z.z];
    // B15 Rest (02.12.2026): Korrektur nicht möglich (Original fehlt u. a.): der Korrekturteil steht unter Prüfen, der Gebührenteil wird gebucht wie in der Vorschau angekündigt (sonst SUMME_ABWEICHUNG für den ganzen Tag); Index f wie bei FREMDWAEHRUNG
    if (istObj(kg) && typeof kg.grund === 'string' && kg.grund) { c.pruefen = `KORREKTUR_${kg.grund.toUpperCase()}`; feeBuchen(); c.pruefenS = c.fee || c.prior === 'f' ? 'f' : 'p'; return c; }
    c.main = 'korrektur'; c.bestritten = bestritten; feeBuchen();
    return c;
  };
  const cs = neuListe.map(klassifiziere);

  // 8. Gebührengrund (eine Steuerart je Aufruf, gilt für Gebühren und Rückgaben gleichermaßen)
  const feeComps = cs.filter((c) => c.fee && !c.fee.gedeckt);
  const erwartet = { summe_cent: 0 }; // Vertrag 7.2: gebuehr_erwartet.summe_cent (Gebührenrückgaben stehen unter Prüfen und zählen nicht)
  for (const c of feeComps) erwartet.summe_cent += c.fee.betrag;
  const bs = best.gebuehr_steuerart;
  let feeGrund = null; let steuerart = null;
  if (!bs) feeGrund = 'GEBUEHR_STEUERART_FEHLT';
  else {
    steuerart = bs.wert;
    if (bs.gebuehr_summe_cent !== erwartet.summe_cent) fehler.push({ code: 'SUMME_ABWEICHUNG', feld: 'bestaetigungen.gebuehr_summe_cent' });
    if (einst.gebuehr_steuerart !== bs.wert) feeGrund = 'GEBUEHR_STEUERART_ABWEICHT';
    else if (bs.wert === 'RC_13B_EU' && !Object.hasOwn(ANBIETER_LAND, e.profil_id)) feeGrund = 'ANBIETER_LAND_FEHLT'; // Version 6: Sitzland des Anbieters unbelegt (die fünf neuen Profile): kein § 13b-Beleg ohne gegenpartei.land
    else if (bs.wert === 'RC_13B_EU' && einst.rc_eingang !== true) feeGrund = 'RC_EINGANG_AUS'; // Kern-Option rc_eingang aus: der Kern schriebe den Beleg ohne Summenwirkung (AU B-1); geht den KU-Sperren vor (7.3)
    else if (ku && bs.wert === 'RC_13B_EU') {
      if (!einst.ku_13b_hinweis_bestaetigt_am) feeGrund = 'KU_13B_HINWEIS_FEHLT';
      else if (einst.ku_13b_goldentest_gruen !== true) feeGrund = 'KU_13B_GOLDENTEST_OFFEN';
    }
  }
  const einnahmeOk = best.einnahme_fehlt === true;
  const erstattungOk = best.erstattung_tag === true;

  // Sperre je Zeile: hängt eine Teilbuchung an einer fehlenden Bestätigung, wartet die GANZE Zeile (weder Paket noch Index, Vertrag 7.3 Wirkung Nr. 1)
  const offenGrund = (c) => {
    if (c.fee && !c.fee.gedeckt && feeGrund) return feeGrund;
    if (c.main === 'einnahme' && !einnahmeOk) return 'BESTAETIGUNG_FEHLT';
    if (c.main === 'korrektur' && c.art === 'erstattung' && !erstattungOk) return 'BESTAETIGUNG_FEHLT';
    return null;
  };
  for (const c of cs) c.offen = offenGrund(c);

  const gebuehrenOffenMap = new Map();
  for (const c of feeComps) if (feeGrund) { const m = gebuehrenOffenMap.get(feeGrund) || { code: feeGrund, summe_cent: 0 }; m.summe_cent += c.fee.betrag; gebuehrenOffenMap.set(feeGrund, m); }
  const gebuehren_offen = [...gebuehrenOffenMap.values()].sort((a, b) => vergleiche(a.code, b.code));

  // 9. Belege: Kandidaten (Vorschau, alles was gebucht würde) und tatsächliche (nur nicht wartende Zeilen)
  const komponenten = (liste) => {
    const out = [];
    for (const c of liste) {
      const z = c.z;
      if (c.main === 'einnahme') out.push({ typ: 'einnahme', c, z: z.z, land: istObj(z.land) && typeof z.land.code === 'string' ? z.land.code : '-', cent: z.brutto_cent });
      if (c.main === 'korrektur' || c.main === 'korrektur_offen') out.push({ typ: 'korrektur', c, z: z.z, cent: Math.abs(z.brutto_cent), offen: c.main === 'korrektur_offen' });
      if (c.fee && !c.fee.gedeckt) out.push({ typ: 'fee', c, z: z.z, cent: c.fee.betrag, gebuehr_art: c.fee.gebuehr_art });
    }
    return out;
  };
  const gruppiere = async (comps, st) => {
    const m = new Map();
    for (const k of comps) {
      let key; let proto;
      if (k.typ === 'einnahme') { key = `e|${k.land}`; proto = { bericht_art: 'einnahme', gebuehr_art: null, steuerschluessel: 'einnahme/-/-/-', land: k.land }; }
      else if (k.typ === 'fee') { key = `f|${k.gebuehr_art}`; proto = { bericht_art: 'gebuehr', gebuehr_art: k.gebuehr_art, steuerschluessel: `gebuehr/${st || '-'}/${k.gebuehr_art}/-`, land: '-' }; }
      else { key = `k|${k.z}`; proto = { bericht_art: 'korrektur', gebuehr_art: null, steuerschluessel: 'korrektur/-/-/-', land: '-' }; }
      if (!m.has(key)) m.set(key, { ...proto, comps: [] });
      m.get(key).comps.push(k);
    }
    const liste = [...m.values()];
    for (const g of liste) {
      g.zs = sortiert([...new Set(g.comps.map((k) => k.z))]);
      g.summe_cent = g.comps.reduce((s, k) => s + k.cent, 0);
      g.anzahl = g.zs.length;
      g.beleg_id = g.bericht_art === 'gebuehr' && !st ? null : await belegIdBilden({ uid, plattform, konto_ref, tag, bericht_art: g.bericht_art, steuerschluessel: g.steuerschluessel, land: g.land, waehrung: 'EUR', zs: g.zs, generation: Number.isInteger(index.generation) ? index.generation : 0 });
    }
    return liste.sort((a, b) => vergleiche(a.bericht_art, b.bericht_art) || vergleiche(a.steuerschluessel, b.steuerschluessel) || vergleiche(a.land, b.land) || vergleiche(a.zs[0], b.zs[0]));
  };
  const grundOffen = (g) => {
    if (fest) return 'FESTGESCHRIEBEN';
    if (g.bericht_art === 'gebuehr') return feeGrund;
    if (g.bericht_art === 'einnahme') return einnahmeOk ? null : 'BESTAETIGUNG_FEHLT';
    const k = g.comps[0];
    if (k.offen) return 'BESTRITTEN_OFFEN';
    return k.c.art === 'erstattung' && !erstattungOk ? 'BESTAETIGUNG_FEHLT' : null;
  };
  const kandidaten = await gruppiere(komponenten(cs), steuerart);
  const belege_geplant = kandidaten.map((g) => { const grund = grundOffen(g); return { beleg_id: g.beleg_id, bericht_art: g.bericht_art, gebuehr_art: g.gebuehr_art, steuerschluessel: g.steuerschluessel, land: g.land, waehrung: 'EUR', anzahl: g.anzahl, summe_cent: g.summe_cent, buchbar: grund === null, grund_offen: grund }; });

  // Abbruch durch Fehler oder festgeschriebenen Tag: nichts wird geschrieben, die Vorschau bleibt
  const schreibtNichtGrund = fehler.length > 0 || fest;
  const nutzbar = schreibtNichtGrund ? [] : cs.filter((c) => !c.offen);
  const tatsaechlich = schreibtNichtGrund ? [] : (await gruppiere(komponenten(nutzbar), steuerart)).filter((g) => grundOffen(g) === null && !g.comps[0].offen);
  const gebucht = new Map(); // Komponente -> Beleg
  for (const g of tatsaechlich) for (const k of g.comps) { if (k.typ === 'fee') k.c.feeBeleg = g.beleg_id; else k.c.hauptBeleg = g.beleg_id; }

  // 10. Endzustand je Zeile (Klasse im Vertrag und Klasse des Plans)
  for (const c of cs) {
    const z = c.z;
    if (fest) { c.klasse = 'pruefen'; c.klasse_plan = 'pruefen'; c.pruefen = 'ZEITRAUM_FESTGESCHRIEBEN'; c.s = 'p'; c.verpackt = false; continue; }
    if (c.offen) { c.klasse = null; c.klasse_plan = null; c.s = null; c.verpackt = false; continue; }
    c.verpackt = !schreibtNichtGrund;
    if (c.pruefen) { c.klasse = 'pruefen'; c.klasse_plan = 'pruefen'; c.s = c.pruefenS === 'f' && !(c.fee || c.prior === 'f') ? 'p' : c.pruefenS; if (c.s === 'p' && c.prior === 'f') c.s = 'f'; }
    else if (c.main === 'gedeckt') { c.klasse = 'gedeckt'; c.klasse_plan = 'gedeckt'; c.s = 'g'; }
    else if (c.main === 'einnahme') { c.klasse = 'fehlt_im_webhook'; c.klasse_plan = 'verkauf'; c.s = 'g'; }
    else if (c.main === 'korrektur') { c.klasse = 'gebucht'; c.klasse_plan = 'erstattung'; c.s = 'g'; }
    else if (c.main === 'korrektur_offen') { c.klasse = 'offen'; c.klasse_plan = 'erstattung'; c.s = 'o'; }
    else if (c.main === 'auszahlung') { c.klasse = 'ohne_buchung'; c.klasse_plan = 'auszahlung'; c.s = 'g'; }
    else if (c.main === 'umrechnung') { c.klasse = 'ohne_buchung'; c.klasse_plan = 'umrechnung'; c.s = 'g'; }
    else if (c.main === 'ohne_wirkung') { c.klasse = 'ohne_buchung'; c.klasse_plan = 'ohne_wirkung'; c.s = 'g'; }
    else if (c.main === 'erfasst') { c.klasse = 'gedeckt'; c.klasse_plan = 'gedeckt'; c.s = 'g'; }
    else if (c.main === 'nicht_gebucht') { c.klasse = 'ohne_buchung'; c.klasse_plan = 'ohne_wirkung'; c.s = 'g'; }
    else if (c.main === 'gebuehr') { c.klasse = c.fee && c.fee.gedeckt ? 'gedeckt' : 'gebucht'; c.klasse_plan = c.fee && c.fee.gedeckt ? 'gedeckt' : 'gebuehr'; c.s = 'g'; }
    else { c.klasse = 'pruefen'; c.klasse_plan = 'pruefen'; c.pruefen = 'ART_UNBEKANNT'; c.s = 'p'; }
    // Zuordnung der Belege zur Zeile (beleg_id = Beleg, der die Zeile bucht, bei gedeckt der deckende Beleg; Gebührenteil zusätzlich gebuehr_beleg_id)
    c.beleg_id = c.hauptBeleg || (c.main === 'gedeckt' ? (c.mainDeckung && c.mainDeckung.beleg_id) || null : c.feeBeleg || null);
    if (c.main === 'gebuehr' && c.feeBeleg) c.beleg_id = c.feeBeleg;
    c.gebuehr_beleg_id = c.feeBeleg || null;
    if (c.main === 'erfasst') { c.beleg_id = Array.isArray(c.ent.beleg_ids) && c.ent.beleg_ids.length ? c.ent.beleg_ids[0] : null; c.gebuehr_beleg_id = c.feeBeleg || null; }
  }
  void gebucht;

  // 11. Pakete (kanonische JSONL), Teilung nach Bytes, Index
  const packbar = cs.filter((c) => c.verpackt);
  const gespeichert = packbar.map((c) => {
    const z = c.z;
    const o = { ...z, klasse: c.klasse, beleg_id: c.beleg_id ?? null, herkunft: 'bericht' };
    if (c.gebuehr_beleg_id) o.gebuehr_beleg_id = c.gebuehr_beleg_id;
    if (c.pruefen) o.pruefen = c.pruefen; else delete o.pruefen;
    if (c.ent) { o.entscheidung = c.ent.art; if (c.main === 'erfasst' && Array.isArray(c.ent.beleg_ids)) o.entscheidung_belege = [...c.ent.beleg_ids]; } // P5b: die Zeile trägt, dass der Nutzer entschieden hat
    return { c, o, text: kanonisch(o) + '\n' };
  }).sort((a, b) => vergleiche(a.o.z, b.o.z) || vergleiche(a.text, b.text));
  const start = ganz(ctx.paket_zaehler_start) && ctx.paket_zaehler_start >= 1 ? ctx.paket_zaehler_start : 1;
  const paketListe = []; let akt = null;
  for (const g of gespeichert) {
    const b = textBytes(g.text);
    if (!akt || akt.bytes + b > paketBytesMax || akt.eintraege.length >= paketZeilenMax) { akt = { eintraege: [], bytes: 0 }; paketListe.push(akt); }
    akt.eintraege.push(g); akt.bytes += b;
  }
  const belegSet = new Set(tatsaechlich.map((g) => g.beleg_id));
  const aufbewahrungBis = `${Number(tag.slice(0, 4)) + 10}-12-31`;
  const quelle12 = importIdWert.slice(0, 12);
  const datumKurz = tag.replace(/-/g, '');
  const pakete = [];
  for (let i = 0; i < paketListe.length; i++) {
    const p = paketListe[i];
    const text = p.eintraege.map((g) => g.text).join('');
    const summen = {};
    for (const g of p.eintraege) { const k = `${g.o.art}|${g.o.waehrung}`; const s = (summen[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); s.n += 1; s.brutto_cent += g.o.brutto_cent; s.gebuehr_cent += g.o.gebuehr_cent; s.netto_cent += g.o.netto_cent; }
    const ids = new Set();
    for (const g of p.eintraege) for (const id of [g.o.beleg_id, g.o.gebuehr_beleg_id]) if (id && belegSet.has(id)) ids.add(id);
    const id = `pp_${plattform}_${datumKurz}_${quelle12}_${e.teil}_${start + i}`;
    pakete.push({ id, plattform, konto_ref, tag, monat, import_id: importIdWert, herkunft: 'bericht', quelle_ref: importIdWert, teil: e.teil, zeilen: text, zeilen_anzahl: p.eintraege.length, sha256: await sha256Hex(text), ...(ganz(e.zusatz_version) ? { zusatz_version: e.zusatz_version } : {}), summen, beleg_ids: sortiert(ids), aufbewahrung_bis: aufbewahrungBis });
    for (const g of p.eintraege) g.c.paketPos = (ganz(index.pakete_anzahl) ? index.pakete_anzahl : 0) + i;
  }
  const index_eintraege = {};
  for (const g of gespeichert) index_eintraege[g.o.z.slice(0, 16)] = `${g.c.paketPos}:${g.c.s}`;
  const index_pakete = pakete.map((p) => ({ id: p.id, herkunft: 'bericht', quelle_ref: importIdWert }));

  // 12. Belege (Felder nach Vertrag Abschnitt 8)
  const name = PLATTFORMEN[plattform];
  const belege = tatsaechlich.map((g) => {
    const pids = pakete.filter((p) => p.beleg_ids.includes(g.beleg_id)).map((p) => p.id);
    const b = {
      beleg_id: g.beleg_id, bericht_art: g.bericht_art, gebuehr_art: g.gebuehr_art, gebuehr_steuerart: g.bericht_art === 'gebuehr' ? steuerart : null, steuerschluessel: g.steuerschluessel, land: g.land, waehrung: 'EUR',
      anzahl: g.anzahl, summe_cent: g.summe_cent, zeilen_z: g.zs, quelle: `plattformbericht_${plattform}`, name, absender: name, bezahlt_am: tag, aufbewahrung_bis: aufbewahrungBis,
      rechnungsnr: `PB-${datumKurz}-${importIdWert.slice(0, 6)}-${g.beleg_id.slice(9, 21)}`, // laufender Teil aus der Beleg-ID: eindeutig über Teil- und Folgeaufrufe (AW M-B6-1)
      bericht: { import_id: importIdWert, paket_ids: pids, zeilen_anzahl: g.anzahl, sha256: null },
      bewegung: { richtung: g.bericht_art === 'einnahme' ? 'einnahme' : 'ausgabe', cent: g.summe_cent },
    };
    if (g.bericht_art === 'gebuehr') {
      // Nur bei RC_13B_EU ist Netto = Gebühr (Vertrag 8). Sonst ist die Berichtsgebühr der Bruttobetrag (bei DE_UST_AUSGEWIESEN rechnet der Kern 19/119 heraus, AW H-B6-1).
      const k = steuerartZuKern(steuerart); b.kern = { steuerwahl: k.steuerwahl, steuerfall: k.steuerfall, ...(steuerart === 'RC_13B_EU' ? { netto_cent: g.summe_cent, gegenpartei: { land: ANBIETER_LAND[e.profil_id] } } : { brutto_cent: g.summe_cent }) };
      const t = { transaktion: 'Gebühren', sonstige: 'sonstige Gebühren', streit: 'Streitgebühren' }[g.gebuehr_art];
      b.buchungstext = `${name} ${t} ${datumDe(tag)}, ${g.anzahl} ${g.gebuehr_art === 'transaktion' ? 'Zahlungen' : 'Zeilen'}`;
    } else if (g.bericht_art === 'einnahme') {
      b.kern = { steuerwahl: 'weiss_nicht', steuerfall: 'UNBEKANNT', brutto_cent: g.summe_cent };
      b.buchungstext = `${name} Einnahmen laut Bericht ${datumDe(tag)}, ${g.anzahl} Zahlungen`;
    } else {
      const k = g.comps[0]; const z = k.c.z;
      b.bericht.z = g.zs[0];
      b.buchungstext = `${name} ${k.c.art === 'rueckbuchung' ? 'Rückbuchung' : 'Erstattung'} ${datumDe(tag)}`;
      b.korrektur = { art: k.c.art, cent: g.summe_cent, tag, bezug_ref: z.bezug_ref ?? null, objekt_ref: z.objekt_ref ?? null, plattform_ref: `${plattform}:${z.objekt_ref}`, bezug_plattform_ref: z.bezug_ref ? `${plattform}:${z.bezug_ref}` : null,
        ...(k.c.art === 'rueckbuchung' ? { bestritten: k.c.bestritten } : {}), basis: { erstattung: true, korrektur_art: k.c.art, plattform_ref: `${plattform}:${z.objekt_ref}`, datum: tag } };
    }
    return b;
  });
  for (const b of belege) b.bericht.sha256 = await sha256Hex(b.zeilen_z.join(','));

  // 13. Tagesbewegung (ein Inkrement je Richtung, je Beleg ein Eintrag tb_<beleg_id>)
  const tagesbewegung = { einnahmen_cent: 0, ausgaben_cent: 0, eintraege: [] };
  for (const b of belege) {
    if (b.bewegung.richtung === 'einnahme') tagesbewegung.einnahmen_cent += b.bewegung.cent; else tagesbewegung.ausgaben_cent += b.bewegung.cent;
    tagesbewegung.eintraege.push({ beleg_id: b.beleg_id, richtung: b.bewegung.richtung, cent: b.bewegung.cent });
  }

  // 14. Auszahlungen: Vorschau (alle neuen Zeilen) und Commit (nur Zeilen, die erstmals in den Index gelangen); Auszahlungszeilen zählen nie mit
  const summiere = (liste) => {
    const m = new Map();
    for (const c of liste) { const z = c.z; if (!z.auszahlung_ref || c.main === 'auszahlung' || z.art === 'auszahlung' || z.art === 'auszahlung_zurueck' || mehrdeutig.has(z)) continue; m.set(z.auszahlung_ref, (m.get(z.auszahlung_ref) || 0) + z.netto_cent); }
    return m;
  };
  const betraege = new Map((Array.isArray(e.auszahlungen) ? e.auszahlungen : []).filter((a) => istObj(a) && typeof a.auszahlung_ref === 'string' && ganz(a.betrag_cent)).map((a) => [a.auszahlung_ref, a.betrag_cent]));
  const auszahlungen = [...summiere(cs)].sort((a, b) => vergleiche(a[0], b[0])).map(([ref, s]) => { const b = betraege.has(ref) ? betraege.get(ref) : null; return { auszahlung_ref: ref, summe_netto_cent: s, betrag_cent: b, differenz_cent: b === null ? null : b - s }; });
  const auszahlungen_commit = schreibtNichtGrund ? [] : [...summiere(cs.filter((c) => c.verpackt && c.prior === null))].sort((a, b) => vergleiche(a[0], b[0])).map(([ref, s]) => ({ auszahlung_ref: ref, summe_netto_cent: s }));

  // 15. Konsistenz (Summe der Pakete = Summe der Belege), interne Probe
  const abw = [];
  for (const b of belege) {
    const comps = tatsaechlich.find((g) => g.beleg_id === b.beleg_id).comps;
    if (comps.reduce((s, k) => s + k.cent, 0) !== b.summe_cent) abw.push('BELEG_SUMME');
    for (const k of comps) if (!k.c.verpackt) abw.push('BELEG_OHNE_PAKET');
  }
  const einnahmeBelege = belege.filter((b) => b.bericht_art === 'einnahme').reduce((s, b) => s + b.summe_cent, 0);
  const einnahmePakete = gespeichert.filter((g) => g.c.main === 'einnahme' && g.c.hauptBeleg).reduce((s, g) => s + g.o.brutto_cent, 0);
  if (einnahmeBelege !== einnahmePakete) abw.push('EINNAHME_SUMME');
  const feeBelege = belege.filter((b) => b.bericht_art === 'gebuehr').reduce((s, b) => s + b.summe_cent, 0);
  const feePakete = gespeichert.filter((g) => g.c.fee && g.c.feeBeleg).reduce((s, g) => s + g.c.fee.betrag, 0);
  if (feeBelege !== feePakete) abw.push('GEBUEHR_SUMME');
  const korrBelege = belege.filter((b) => b.bericht_art === 'korrektur').reduce((s, b) => s + b.summe_cent, 0);
  const korrPakete = gespeichert.filter((g) => g.c.main === 'korrektur' && g.c.hauptBeleg).reduce((s, g) => s + Math.abs(g.o.brutto_cent), 0);
  if (korrBelege !== korrPakete) abw.push('KORREKTUR_SUMME');
  const konsistenz = { ok: abw.length === 0, abweichungen: sortiert(new Set(abw)) };
  if (!konsistenz.ok) fehler.push({ code: 'PLAN_INKONSISTENT' });

  // 16. Festschreibung als Fehler (nach Plan, damit die Vorschau die Belege zeigt)
  if (fest && !ausgenommen) fehler.push({ code: 'FESTGESCHRIEBEN', zeitraum: ctx.festschreibung.zeitraum ?? null, weg: 'entsperren', wege: ['entsperren', 'ausnehmen'] });

  // 17. Ausgabeteile der Vorschau
  const klassen = {};
  for (const z of zeilen) { const k = `${z.art}|${z.waehrung}`; const s = (klassen[k] ||= { n: 0, brutto_cent: 0, gebuehr_cent: 0, netto_cent: 0 }); s.n += 1; s.brutto_cent += z.brutto_cent; s.gebuehr_cent += z.gebuehr_cent; s.netto_cent += z.netto_cent; }
  const pruefenMap = new Map();
  for (const c of cs) if (c.pruefen) { const m = pruefenMap.get(c.pruefen) || { code: c.pruefen, anzahl: 0, beispiele: [] }; m.anzahl += 1; m.beispiele.push({ z: c.z.z, tag: c.z.tag, art_roh: c.z.art_roh, netto_cent: c.z.netto_cent }); pruefenMap.set(c.pruefen, m); }
  const pruefen = [...pruefenMap.values()].sort((a, b) => vergleiche(a.code, b.code)).map((m) => ({ ...m, beispiele: m.beispiele.sort((a, b) => vergleiche(a.z, b.z)).slice(0, BEISPIELE_MAX) }));
  const zeilen_plan = cs.map((c) => ({ z: c.z.z, art: c.z.art, klasse: c.klasse ?? null, klasse_plan: c.klasse_plan ?? null, s: c.s ?? null, pruefen: c.pruefen ?? null, beleg_id: c.beleg_id ?? null, gebuehr_beleg_id: c.gebuehr_beleg_id ?? null, verpackt: Boolean(c.verpackt), offen_grund: c.offen ?? null }));
  const hinweise = [];
  if (dubletten) hinweise.push({ code: 'DUBLETTEN', anzahl: dubletten });
  if (Object.hasOwn(UNGEPRUEFT, e.profil_id)) hinweise.push({ code: 'PROFIL_UNGEPRUEFT', pruefstufe: UNGEPRUEFT[e.profil_id].pruefstufe, kopf_quelle: UNGEPRUEFT[e.profil_id].kopf_quelle }); // Version 6: jede Buchung dieses Imports ist als zu prüfen gekennzeichnet (Endpunkt, Abschnitt 8)
  if (belege.some((b) => b.bericht_art === 'einnahme')) hinweise.push({ code: 'EINNAHME_STEUERFALL_UNBEKANNT', anzahl: belege.filter((b) => b.bericht_art === 'einnahme').length });
  const offeneRueck = cs.filter((c) => c.main === 'korrektur_offen' && !c.offen).map((c) => c.z.z).sort();
  if (offeneRueck.length) hinweise.push({ code: 'RUECKBUCHUNG_OFFEN', anzahl: offeneRueck.length });
  const offeneWieder = cs.filter((c) => c.pruefen === 'WIEDERGUTSCHRIFT').map((c) => c.z.z).sort();
  if (offeneWieder.length) hinweise.push({ code: 'WIEDERGUTSCHRIFT_OFFEN', anzahl: offeneWieder.length });
  // Gebühr bei Zeilen unter Prüfen (Vertrag 3, AW M-B6-5): keine Teilbuchung, aber ein Hinweis je Prüfen-Code und Währung (nur Index p oder w, nicht f; Rückgaben und Gebühr 0 zählen nicht; festgeschriebener Tag: FESTGESCHRIEBEN meldet es schon)
  const feeHinweise = new Map();
  if (!fest) for (const c of cs) {
    if (c.klasse !== 'pruefen' || (c.s !== 'p' && c.s !== 'w')) continue;
    const betrag = gebuehrBetragCent(c.z, c.art);
    if (betrag <= 0) continue;
    const k = `${c.pruefen}|${c.z.waehrung}`;
    const h = feeHinweise.get(k) || { code: 'GEBUEHR_BEI_PRUEFEN', pruefen_code: c.pruefen, waehrung: c.z.waehrung, anzahl: 0, summe_cent: 0 };
    h.anzahl += 1; h.summe_cent += betrag; feeHinweise.set(k, h);
  }
  hinweise.push(...[...feeHinweise.values()].sort((a, b) => vergleiche(a.pruefen_code, b.pruefen_code) || vergleiche(a.waehrung, b.waehrung)));
  const wartend = cs.filter((c) => c.offen).length;
  const schreibt = fehler.length === 0 && !ausgenommen && (pakete.length > 0 || belege.length > 0);
  const hart = fehler.length > 0;

  return {
    ok: fehler.length === 0,
    fehler,
    ergebnis: hart ? 'abgelehnt' : ausgenommen ? 'ausgenommen' : schreibt ? 'zu_buchen' : 'nichts_zu_buchen',
    schreibt, ausgenommen,
    import_id: importIdWert, tag, monat, teil: e.teil, teile: e.teile, plattform, konto_ref,
    zeilen: { gesamt: zeilen.length, neu: neuListe.length, schon_gebucht: schonGebucht, dubletten, offen: wartend, pruefen: cs.filter((c) => c.pruefen).length },
    zeilen_plan, klassen, deckung: zaehlDeckung,
    belege_geplant,
    belege: hart || ausgenommen ? [] : belege,
    gebuehren_offen,
    pruefen,
    regeln_angewandt: [...angewandt.values()].sort((a, b) => vergleiche(a.regel_id, b.regel_id)),
    auszahlungen,
    auszahlungen_commit: hart || ausgenommen ? [] : auszahlungen_commit,
    summenprobe: { ok: summenprobe.ok, abweichung_cent: summenprobe.abweichung_cent, ...(summenprobe.geprueft === false ? { geprueft: false } : {}) },
    dateiprobe: { gruen: probe.global },
    paket_vorschau: { pakete: pakete.length, bytes: pakete.reduce((s, p) => s + textBytes(p.zeilen), 0) },
    pakete: hart || ausgenommen ? [] : pakete,
    index_pakete: hart || ausgenommen ? [] : index_pakete,
    index_eintraege: hart || ausgenommen ? {} : index_eintraege,
    tagesbewegung: hart || ausgenommen ? { einnahmen_cent: 0, ausgaben_cent: 0, eintraege: [] } : tagesbewegung,
    gebuehr_erwartet: erwartet,
    offene_rueckbuchungen: offeneRueck,
    offene_wiedergutschriften: offeneWieder,
    hinweise,
    budget,
    konsistenz,
  };
}
