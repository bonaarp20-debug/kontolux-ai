// regel/satzquelle.js: Steuersatz je Plattformbeleg (Fundament F0, docs/roadmap-endspurt/03-reparaturen-steuersaetze.md Teil 1, Schnittstelle
// docs/roadmap-endspurt/06-satzquelle-schnittstelle.md im App-Repo). Gebaut 06.12.2026; eingebaut in worker.js (Schritt 2, Zweig satz-einbau, steuerfallFuerPlattformBeleg,
// Schnittstelle zur App docs/roadmap-endspurt/10-schnittstelle-satz-einbau.md).
//
// Eine Stelle entscheidet je Plattformbeleg, WOHER der Umsatzsteuersatz kommt:
//   'plattform'        Satz laut Plattform (ein Satz oder gemischt), nur wenn die Angaben vollständig und schlüssig sind
//   'einstellung'      Satz aus der Integrationseinstellung, nur wenn die Plattform GAR NICHTS zur Steuer sagt (oder ihr Steuerbetrag die Einstellung auf den Cent bestätigt)
//   'kleinunternehmer' keine Umsatzsteuer (Kleinunternehmer am Leistungstag); Plattformsätze werden nie übernommen, ausgewiesene Steuer ergibt einen Hinweis (§ 14c)
//   'original'         Erstattung: Satz bzw. Aufteilung der ursprünglichen Zahlung
//   'offen'            kein Satz, mit Grund. Nie raten: Widerspruch, fehlende oder unbekannte Angabe heißt offen.
// Die vollständige Entscheidungstabelle steht bei satzEntscheiden und erstattungSatzEntscheiden. Die allgemeinen Prüfungen für Positionen (Summe auf den Cent, Rundung je
// Satzgruppe, Satzliste nach Datum) liegen hier und werden von regel/mischsatz-b.js (Shopify-Adapter, Variante B) mitgenutzt; dort bleibt nur, was allein Shopify betrifft.
//
// Reine Funktionen bis auf den Leser satzPlattformSchalterAn am Ende (fail-closed). Kein Import aus worker.js. Nichts hier wirft nach außen.
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht } from './firestore.js';
import { istObjekt, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv } from './gemeinsam.js';
import { effektiverKernModus, envModus, kernEnvFuerKonto } from './kern-modus.js';
import { profilBereit } from './schreibweg-v2.js';

// Schalter: fehlt, nicht lesbar oder ungleich 'an' = aus (featureAktiv, nicht in FEATURE_STANDARD). Setzt Feature 'plattform' voraus (nur dann gibt es plattform_daten).
// Aus = worker.js arbeitet byte-gleich wie heute (mwstSettingAnwenden). Ohne AGB-Bindung wie mischsatz (die Bindung trägt plattform). Nur im Worker gelesen; kein Eintrag in FEATURES_*.
export const FEATURE_SATZ_PLATTFORM = 'satz_plattform';
// Fassung der Entscheidungsregeln. Steht in plattform_daten.satz_quelle.version; ändern sich die Regeln, wird sie erhöht (alte Belege bleiben lesbar).
export const SATZQUELLE_VERSION = 1;
// Neuer Wert der Integrationseinstellung (offene Entscheidung 4 im Bauplan): "Plattformsatz übernehmen, sonst fragen". Heute speichert worker.js ihn noch nicht (Einbau F1/F2).
export const MWST_SETTING_PLATTFORM = 'plattform';

export const ARTEN = Object.freeze(['plattform', 'einstellung', 'kleinunternehmer', 'original', 'offen']);
// Gründe, die einen Beleg offen lassen (Code -> kurze Erklärung für Entwickler; Texte für Nutzer: satzQuelleText)
export const GRUENDE_OFFEN = Object.freeze({
  plattformdaten_fehlen: 'plattform_daten fehlen oder sind kein Objekt',
  auslandskunde: 'Kunde im Ausland (heutiger Weg: Klärung, OSS)',
  fremdwaehrung: 'Betrag nicht in Euro (heutiger Weg: fremdwaehrungAnwenden)',
  channel_liable: 'Plattform schuldet die Steuer selbst (Managed Markets)',
  datum_fehlt: 'Leistungstag fehlt oder ist ungültig',
  satzliste_datum: 'am Leistungstag galten nicht 19/7 % (oder vor 2007)',
  keine_einstellung: 'Plattform sagt nichts und in der Integration ist kein Satz gewählt (R2)',
  plattform_ohne_satz: 'Einstellung "Plattformsatz übernehmen", aber die Plattform schickt keinen Satz',
  keine_bei_regel: 'Einstellung "keine USt", aber regelbesteuert am Leistungstag (nie zu wenig USt)',
  summe: 'Positionen ergeben nicht den Betrag auf den Cent oder sind unvollständig',
  negativ: 'negative Position',
  null_prozent: 'Position mit 0 % bzw. 0 € Steuer',
  saetze: 'Satz außerhalb von 19 und 7 %',
  rundung: 'Steuer einer Satzgruppe passt nicht zum Satz (Rundung zu groß)',
  widerspruch_steuerbetrag: 'Steuerbetrag oder Satzliste der Plattform widerspricht den Positionen',
  satz_abweichend: 'Plattform meldet einen anderen Satz als die Einstellung 19/7',
  gemischt_ohne_kern: 'Mischbestellung, aber Kern nicht an bzw. Profil nicht bestätigt (Variante A)',
  adapter_sperre: 'plattformeigene Sperre für Mischbestellungen (z. B. Shopify Zahlart)',
  steuer_null: 'Plattform meldet 0 € Steuer, Einstellung 19/7',
  steuer_passt_nicht: 'Steuerbetrag der Plattform passt nicht zur Einstellung',
  steuer_mehrdeutig: 'Steuerbetrag passt zu 19 und zu 7 % (Kleinbetrag)',
  angabe_unlesbar: 'Steuerangabe der Plattform vorhanden, aber nicht lesbar',
  positionen_fehlen: 'Plattform nennt Sätze, aber keine Positionen',
  ku_firmenkunde: 'Kleinunternehmer, Firmenkunde, Plattform weist Steuer aus (Schalter ku_firmenkunde aus)',
  original_fehlt: 'Erstattung ohne geprüftes Original',
  original_ohne_satz: 'Original hat keinen bestimmten Satz',
  teilerstattung_gemischt: 'Teilerstattung eines gemischten Originals ohne Positionsangabe',
  erstattung_zu_hoch: 'Erstattung höher als das Original',
  widerspruch_original: 'Sätze der Erstattung passen nicht zum Original',
  statuswechsel: 'Kleinunternehmer-Status heute anders als beim Original',
  regel_teilweise: 'Produktregeln gelten nur für einen Teil der Produkte und weichen von der Einstellung ab (Saetze C, F7)',
  regeln_unlesbar: 'Zahlung mit Produktkennungen, aber die Produktregeln des Nutzers waren nicht lesbar (Saetze C, F7)',
});
// Codes der Adapter-Sperre, die gespeichert werden dürfen (grund 'sperre_<code>'); alles andere wird 'adapter_sperre'
export const ADAPTER_SPERREN = Object.freeze(['zahlart', 'abo', 'befreit', 'paket', 'sku', 'versand_satz', 'inklusive_unklar']);
// Gründe, die keinen offenen Beleg bedeuten (Qualifier zur Art)
export const GRUENDE_ZU_ART = Object.freeze({
  plattform: ['einzelsatz', 'mischsatz', 'erstattung_positionen'],
  einstellung: ['plattform_ohne_angabe', 'pruefsignal_bestaetigt', 'wiederverkaeufer', 'produktregel'], // produktregel: Saetze C (F7), vom Nutzer bestätigte Regel je Produkt
  kleinunternehmer: ['ku', 'ku_steuer_ausgewiesen', 'ku_firma_14c'],
  original: ['wie_original', 'anteilig_einzelsatz', 'voll_mischsatz'],
});
export const HINWEIS_CODES = Object.freeze(['einstellung_passt_nicht_status', 'gutschrift_pruefen', 'land_fehlt']);

// Gespeichertes Feld plattform_daten.satz_quelle (abschließende Feldliste; Signatur über plattform_daten deckt es mit ab)
export const SATZ_QUELLE_SCHLUESSEL = Object.freeze(['version', 'art', 'grund', 'saetze']);

const SATZ_REGEL = 1900;
const SATZ_ERMAESSIGT = 700;
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const PLATTFORM_NAMEN = Object.freeze({ shopify: 'Shopify', mollie: 'Mollie', stripe: 'Stripe', paypal: 'PayPal', ablefy: 'Ablefy', sumup: 'SumUp', digistore24: 'Digistore24', copecart: 'CopeCart' });
// Quellen, die nur einen Steuerbetrag ohne Satz liefern und bei denen 0 € nicht von "nicht übermittelt" zu unterscheiden ist: Stripe amount_tax ist 0 ohne Stripe Tax.
// Dort gilt 0 € als "keine Angabe", nicht als 0 %. PayPal seit Saetze C (08.12.2026, F5) nicht mehr: regel/plattform.js liefert mit Schalter satz_plattform kein
// plattform_steuer, wenn tax_total fehlt, und steuer_cent 0 nur, wenn PayPal ausdrücklich 0,00 schickt (dann offen steuer_null bei Einstellung 19/7).
const NULL_HEISST_NICHTS = Object.freeze(['stripe']);
// Plattformen, in denen der Händler die Steuer selbst einstellt (Shop-System). Bei den übrigen kommt die Steuer vom Shop, der die Zahlung anlegt (Text ku_steuer_ausgewiesen).
const STEUER_IM_SHOP = Object.freeze(['shopify', 'ablefy', 'sumup']); // sumup: Saetze C, der Händler legt den Satz in der SumUp-Artikelliste fest

const arr = (x) => (Array.isArray(x) ? x : []);
const ganz = Number.isSafeInteger;

// ---------------------------------------------------------------------------------------------
// Allgemeine Prüfungen (aus regel/mischsatz-b.js hierher gezogen, gelten für alle Plattformen)
// ---------------------------------------------------------------------------------------------
// Satzliste datumsabhängig (BN2): 1.1.2007 bis 30.6.2020 und ab 1.1.2021 gilt 19/7, 1.7. bis 31.12.2020 galt 16/5. Vor 2007 keine Liste (null).
export function saetzeAm(tag) {
  if (typeof tag !== 'string' || !TAG.test(tag) || !Steuerkern.istDatum(tag)) return null;
  if (tag >= '2021-01-01') return [1900, 700];
  if (tag >= '2020-07-01') return [1600, 500];
  if (tag >= '2007-01-01') return [1900, 700];
  return null;
}

// Leistungstag: null = in Ordnung (19/7 gelten und der Kern kann rechnen), sonst Grund.
export function tagPruefen(tag) {
  if (typeof tag !== 'string' || !TAG.test(tag) || !Steuerkern.istDatum(tag)) return 'datum_fehlt';
  const liste = saetzeAm(tag);
  return liste && liste[0] === SATZ_REGEL && liste[1] === SATZ_ERMAESSIGT ? null : 'satzliste_datum';
}

const nullzeile = (p) => p.brutto_cent === 0 && p.netto_cent === 0 && p.ust_cent === 0;
// Positionen ({ satz_bp, brutto_cent, netto_cent, ust_cent }, regel/plattform.js) gegen den gebuchten Betrag. Nullzeilen (kostenloser Versand) zählen nicht.
// Reihenfolge der Gründe wie bisher in mischsatz-b.js: summe, negativ, summe, null_prozent, saetze. Ergebnis { ok: true, echte } oder { ok: false, grund }.
export function positionenPruefen(positionen, bruttoCent) {
  if (!Array.isArray(positionen)) return { ok: false, grund: 'summe' };
  const echte = positionen.filter((p) => istObjekt(p) && !nullzeile(p));
  if (!echte.length || !ganz(bruttoCent) || echte.reduce((a, p) => a + (ganz(p.brutto_cent) ? p.brutto_cent : NaN), 0) !== bruttoCent) return { ok: false, grund: 'summe' };
  for (const p of echte) {
    if (![p.satz_bp, p.brutto_cent, p.netto_cent, p.ust_cent].every(ganz)) return { ok: false, grund: 'summe' };
    if (p.brutto_cent < 0 || p.netto_cent < 0 || p.ust_cent < 0) return { ok: false, grund: 'negativ' };
    if (p.netto_cent + p.ust_cent !== p.brutto_cent) return { ok: false, grund: 'summe' };
  }
  if (echte.some((p) => p.satz_bp === 0)) return { ok: false, grund: 'null_prozent' }; // Gutschein, steuerfreie Position: nie ein steuerfreier Erlös ohne Klärung (Satz über 0 mit 0 € Steuer fängt rundungPruefen)
  if (echte.some((p) => p.satz_bp !== SATZ_REGEL && p.satz_bp !== SATZ_ERMAESSIGT)) return { ok: false, grund: 'saetze' }; // auch addierte Sätze zweier Steuerzeilen (26 %), 20 % AT, 5,5 %
  return { ok: true, echte };
}

// Rundung je Satzgruppe: die Plattform rundet je Zeile, der Kern aus der Gruppe. Höchstens ceil(n/2) Cent Unterschied bei n Zeilen dieser Gruppe (jede Zeile höchstens 0,5 Cent),
// mindestens 1 Cent. zeilenJeSatz: { [satz_bp]: Anzahl Zeilen } vom Adapter; fehlt die Angabe, gilt 1 Zeile (strengste Toleranz). null = in Ordnung, sonst 'rundung'.
export function rundungPruefen(echte, zeilenJeSatz = null) {
  for (const p of arr(echte)) {
    const n = istObjekt(zeilenJeSatz) && ganz(zeilenJeSatz[p.satz_bp]) && zeilenJeSatz[p.satz_bp] > 0 ? zeilenJeSatz[p.satz_bp] : 1;
    const toleranz = Math.max(1, Math.ceil(n / 2));
    let kern;
    try { kern = Steuerkern.ustAusBrutto(p.brutto_cent, p.satz_bp); } catch { return 'rundung'; }
    if (!ganz(kern) || Math.abs(p.ust_cent - kern) > toleranz) return 'rundung';
  }
  return null;
}

// Mollie: Zeilen je Satz (für rundungPruefen). vatRate ist Text "19.00"; Zeilen mit Betrag 0 zählen nicht.
export function mollieZeilenJeSatz(payment) {
  const z = {};
  for (const l of arr(payment && payment.lines)) {
    if (!istObjekt(l)) continue;
    const betrag = Number(l.totalAmount && l.totalAmount.value);
    if (Number.isFinite(betrag) && betrag === 0) continue;
    const n = Number(String(l.vatRate ?? '').replace(',', '.'));
    if (String(l.vatRate ?? '').trim() === '' || !Number.isFinite(n)) continue;
    const bp = Math.round(n * 100);
    z[bp] = (z[bp] || 0) + 1;
  }
  return z;
}

// Mollie-Adapter: Sperre für Mischbestellungen (Gegenstück zu mischsatz-b.js shopifyAdapterSperre). Gebucht wird mit dem Zahltag als Leistungstag; das passt nur bei
// Zahlarten, die vor der Lieferung bezahlt werden. Kauf auf Rechnung bzw. Ratenkauf (Klarna, Billie, in3, Riverty) und unbekannte Zahlarten: 'zahlart'. Gerade diese
// Zahlarten verlangen bei Mollie lines (docs.mollie.com/reference/create-payment), deshalb die Liste der erlaubten statt der verbotenen Zahlarten.
export const MOLLIE_ZAHLARTEN_VORAB = Object.freeze(['creditcard', 'paypal', 'applepay', 'ideal', 'bancontact', 'eps', 'giropay', 'sofort', 'przelewy24', 'kbc', 'belfius', 'twint', 'blik', 'trustly', 'banktransfer']);
export function mollieAdapterSperre(payment) {
  const m = istObjekt(payment) && typeof payment.method === 'string' ? payment.method.trim().toLowerCase() : '';
  return MOLLIE_ZAHLARTEN_VORAB.includes(m) ? null : 'zahlart';
}

// ---------------------------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------------------------
const altfeld = (bp) => (bp === SATZ_REGEL ? '19' : bp === SATZ_ERMAESSIGT ? '7' : null);
const settingBp = (s) => (s === '19' ? SATZ_REGEL : s === '7' ? SATZ_ERMAESSIGT : null);
const nameVon = (plattform) => (Object.hasOwn(PLATTFORM_NAMEN, plattform) ? PLATTFORM_NAMEN[plattform] : 'der Plattform');
const euro = (cent) => `${Math.floor(Math.abs(cent) / 100).toLocaleString('de-DE')},${String(Math.abs(cent) % 100).padStart(2, '0')} €`;

function ergebnis(art, grund, extra = {}) {
  const saetze = Array.isArray(extra.saetze) ? extra.saetze : [];
  const r = {
    art, grund: grund || null,
    mwst_satz: extra.mwst_satz !== undefined ? extra.mwst_satz : null,
    saetze,
    positionen: extra.positionen || null,
    netto_cent: ganz(extra.netto_cent) ? extra.netto_cent : null,
    ust_cent: ganz(extra.ust_cent) ? extra.ust_cent : null,
    brutto_cent: ganz(extra.brutto_cent) ? extra.brutto_cent : null,
    kern_positionen: extra.kern_positionen === true,
    hinweise: [...new Set(arr(extra.hinweise).filter((h) => HINWEIS_CODES.includes(h)))],
    ausgewiesene_steuer_cent: ganz(extra.ausgewiesene_steuer_cent) && extra.ausgewiesene_steuer_cent > 0 ? extra.ausgewiesene_steuer_cent : null,
  };
  r.satz_quelle = satzQuelleFeld(r);
  return r;
}
const offen = (grund, extra = {}) => ergebnis('offen', grund, { mwst_satz: 'keine', ...extra });

function positionenAusgabe(echte, plattform, zusatz = 'laut') {
  const sortiert = [...echte].sort((a, b) => b.satz_bp - a.satz_bp);
  return sortiert.map((p) => ({ bez: `Umsatz ${p.satz_bp / 100} % (${zusatz} ${nameVon(plattform)})`, satz_bp: p.satz_bp, brutto_cent: p.brutto_cent, netto_cent: p.netto_cent, ust_cent: p.ust_cent }));
}
const summeVon = (pos, k) => pos.reduce((a, p) => a + p[k], 0);

// Weist die Plattform Steuer aus? (verallgemeinert kuSteuerAusgewiesen: Steuerbetrag, Positionen oder Steuerzeilen über 0). Ergebnis: Cent oder 0.
export function ausgewieseneSteuerCent(ps) {
  if (!istObjekt(ps)) return 0;
  if (ganz(ps.steuer_cent) && ps.steuer_cent > 0) return ps.steuer_cent;
  const pos = arr(ps.positionen).filter(istObjekt).filter((p) => ganz(p.ust_cent) && p.ust_cent > 0).reduce((a, p) => a + p.ust_cent, 0);
  if (pos > 0) return pos;
  return arr(ps.zeilen).filter(istObjekt).filter((z) => ganz(z.steuer_cent) && z.steuer_cent > 0).reduce((a, z) => a + z.steuer_cent, 0);
}

function waehrungFremd(waehrung, daten) {
  const w = (x) => (typeof x === 'string' && x.trim() ? x.trim().toUpperCase() : null);
  const a = w(waehrung); const b = w(daten.waehrung);
  return (a && a !== 'EUR') || (b && b !== 'EUR') || !!w(daten.waehrung_kunde);
}

// ---------------------------------------------------------------------------------------------
// satzEntscheiden: Zahlung bzw. Einnahme (Typ rechnung_ausgehend)
// ---------------------------------------------------------------------------------------------
// Eingabe (alles optional außer daten, bruttoCent, tag):
//   daten              plattform_daten des Belegs (regel/plattform.js plattformAuswerten(...).daten); nur lesen
//   bruttoCent         gebuchter Betrag in Cent (Euro, positiv)
//   mwstSetting        Integrationseinstellung '19' | '7' | 'keine' | 'offen' | 'plattform' (neu) | fehlt
//   kuStatus           Kleinunternehmer am Leistungstag: true | false | null (Aufrufer: Steuerkern.istKleinunternehmerAm(profil, tag); null = kein bestätigtes Profil)
//   tag                Leistungstag JJJJ-MM-TT (heute plattform_daten.leistung.datum bzw. bezahlt_am)
//   waehrung           Währung des Belegs (sonst daten.waehrung)
//   reseller           Wiederverkäufer-Modell (Ablefy-Reseller; Digistore24, CopeCart): Kundensätze nie übernehmen
//   resellerSatzBp     Satz der Kundenrechnung der Plattform (nur für den Hinweis "Gutschrift prüfen")
//   mischsatzMoeglich  Kern-Modus 'an' UND bestätigtes Profil (UND bei Shopify die Freigabe): nur dann wird eine Mischbestellung aufgeteilt gebucht
//   adapterSperre      Code einer plattformeigenen Sperre für Mischbestellungen (Shopify: mischsatz-b.js shopifyAdapterSperre) oder null
//   zeilenJeSatz       { [satz_bp]: Anzahl Zeilen } für die Rundungstoleranz (Shopify: shopifyZeilenJeSatz, Mollie: mollieZeilenJeSatz)
//   kuFirmaBuchen      Schalter ku_firmenkunde (Firmenkunde eines Kleinunternehmers mit roter § 14c-Warnung buchen statt offen)
//   produktRegeln      { [schluessel]: satz_bp } bestätigte Regeln des Nutzers für diese Plattform (regel/satzregeln.js regelnFuer); Produkte: daten.produkte (F7)
//
// Entscheidungstabelle (erste zutreffende Zeile gilt):
//   E1  daten fehlt (und kein Wiederverkäufer)                         -> offen plattformdaten_fehlen
//   E2  daten.fall 'auslandskunde'                                     -> offen auslandskunde (heutiger Weg)
//   E3  Kleinunternehmer (kuStatus true; oder kuStatus null und Einstellung 'keine')
//        a  Plattform weist keine Steuer aus                           -> kleinunternehmer ku
//        b  Steuer ausgewiesen, Kunde kein Unternehmen ('nein')        -> kleinunternehmer ku_steuer_ausgewiesen (Hinweis: Steuer bei der Plattform ausschalten)
//        c  Steuer ausgewiesen, Firmenkunde oder unklar, Schalter an   -> kleinunternehmer ku_firma_14c (rote Warnung § 14c Abs. 1)
//        d  wie c, Schalter ku_firmenkunde aus                         -> offen ku_firmenkunde
//        Einstellung 19/7 trotz Kleinunternehmer: zusätzlich Hinweis einstellung_passt_nicht_status (A5)
//   E4  Wiederverkäufer: Einstellung 19/7 -> einstellung wiederverkaeufer (Hinweis gutschrift_pruefen, wenn resellerSatzBp 19/7 und anders);
//       'keine' bei Regelbesteuerung -> offen keine_bei_regel; sonst offen keine_einstellung
//   E5  Fremdwährung (Beleg, plattform_daten oder Kundenwährung)       -> offen fremdwaehrung (heutiger Weg)
//   E6  plattform_steuer.channel_liable true                           -> offen channel_liable
//   E7  Leistungstag fehlt/ungültig                                    -> offen datum_fehlt; 19/7 galten nicht -> offen satzliste_datum
//   E8  plattform_steuer fehlt ("Plattform sagt nichts"):
//        zuerst Produktregeln (F7, regelEntscheiden): keine Regel trifft -> weiter unten; alle Produkte mit Regel, Summe auf den Cent, ein Satz -> einstellung produktregel;
//          alle mit Regel, mehrere Sätze -> offen gemischt_ohne_kern; Summe passt nicht -> offen summe (außer die Regeln bestätigen nur die Einstellung);
//          nur ein Teil mit Regel und eine Regel weicht von der Einstellung 19/7 ab (oder Einstellung ohne Satz) -> offen regel_teilweise
//        Einstellung 19/7 -> einstellung plattform_ohne_angabe; 'plattform' -> offen plattform_ohne_satz;
//        'keine' (regelbesteuert) -> offen keine_bei_regel; fehlt/'offen'/unbekannt -> offen keine_einstellung
//   E9  Positionen vorhanden (ohne Nullzeilen):
//        Shopify mit summe_passt ungleich true -> offen summe; positionenPruefen (summe, negativ, null_prozent, saetze); Steuerbetrag bzw. Satzliste der Plattform
//        ungleich den Positionen -> offen widerspruch_steuerbetrag; rundungPruefen -> offen rundung
//        ein Satz:  Einstellung 19/7 und anderer Satz -> offen satz_abweichend; 'keine' (regelbesteuert) -> offen satz_abweichend;
//                   'offen'/fehlt/unbekannt -> offen keine_einstellung (Schritt 2); sonst (gleicher Satz oder 'plattform') plattform einzelsatz
//        gemischt:  adapterSperre -> offen sperre_<code> (mwst 'gemischt'); mischsatzMoeglich false -> offen gemischt_ohne_kern (mwst 'gemischt');
//                   sonst plattform mischsatz (kern_positionen true; Einstellung wird nicht gefragt, wie Variante B heute)
//   E10 nur Steuerbetrag, keine Sätze (PayPal tax_total, Stripe amount_tax): Prüfsignal
//        0 € bei PayPal/Stripe = keine Angabe -> wie E8; 0 € sonst bei 19/7 -> offen steuer_null
//        Einstellung 19/7 und Betrag = ustAusBrutto(brutto, Satz) ± 1 Cent und eindeutig -> einstellung pruefsignal_bestaetigt
//        passt auch zum anderen Satz -> offen steuer_mehrdeutig; passt nicht -> offen steuer_passt_nicht; andere Einstellung -> wie E8
//   E11 Sätze ohne Positionen                                          -> offen positionen_fehlen
//   E12 sonst (Angabe vorhanden, aber nicht lesbar)                    -> offen angabe_unlesbar
// Wirft nie; jeder interne Fehler ergibt offen angabe_unlesbar.
export function satzEntscheiden(eingabe = {}) {
  try { return entscheiden(istObjekt(eingabe) ? eingabe : {}); } catch { return offen('angabe_unlesbar'); }
}

function einstellungOhneAngabe(mwstSetting, kuStatus, plattform, extra = {}) {
  const bp = settingBp(mwstSetting);
  if (bp) return ergebnis('einstellung', extra.grund || 'plattform_ohne_angabe', { mwst_satz: mwstSetting, saetze: [bp], hinweise: extra.hinweise });
  if (mwstSetting === MWST_SETTING_PLATTFORM) return offen('plattform_ohne_satz', { hinweise: extra.hinweise });
  if (mwstSetting === 'keine' && kuStatus === false) return offen('keine_bei_regel', { hinweise: extra.hinweise });
  return offen('keine_einstellung', { hinweise: extra.hinweise });
}

function entscheiden(e) {
  const { daten, bruttoCent, mwstSetting, kuStatus = null, tag, waehrung = null, reseller = false, resellerSatzBp = null,
    mischsatzMoeglich = false, adapterSperre = null, zeilenJeSatz = null, kuFirmaBuchen = false, produktRegeln = null } = e;
  // E1
  if (!istObjekt(daten) && reseller !== true) return offen('plattformdaten_fehlen');
  const d = istObjekt(daten) ? daten : {};
  const plattform = typeof d.plattform === 'string' ? d.plattform : null;
  const ps = istObjekt(d.plattform_steuer) ? d.plattform_steuer : null;
  const hinweise = d.fall === 'land_fehlt' ? ['land_fehlt'] : [];
  // E2
  if (d.fall === 'auslandskunde') return offen('auslandskunde');
  // E3 Kleinunternehmer (Status am Leistungstag geht vor; ohne bestätigtes Profil gilt die Einstellung 'keine' wie heute)
  const ku = kuStatus === true || (kuStatus !== false && mwstSetting === 'keine');
  if (ku) {
    const hw = settingBp(mwstSetting) ? ['einstellung_passt_nicht_status'] : [];
    const steuer = reseller === true ? 0 : ausgewieseneSteuerCent(ps);
    if (!(steuer > 0)) return ergebnis('kleinunternehmer', 'ku', { mwst_satz: 'keine', hinweise: hw });
    const unternehmer = istObjekt(d.gegenpartei) ? d.gegenpartei.unternehmer : undefined;
    if (unternehmer === 'nein') return ergebnis('kleinunternehmer', 'ku_steuer_ausgewiesen', { mwst_satz: 'keine', hinweise: hw, ausgewiesene_steuer_cent: steuer });
    if (kuFirmaBuchen === true) return ergebnis('kleinunternehmer', 'ku_firma_14c', { mwst_satz: 'keine', hinweise: hw, ausgewiesene_steuer_cent: steuer });
    return offen('ku_firmenkunde', { hinweise: hw, ausgewiesene_steuer_cent: steuer });
  }
  // E4 Wiederverkäufer: Kundensätze der Plattform betreffen die Leistung der Plattform an den Endkunden, nie die eigene
  if (reseller === true) {
    const bp = settingBp(mwstSetting);
    const gs = bp && ganz(resellerSatzBp) && (resellerSatzBp === SATZ_REGEL || resellerSatzBp === SATZ_ERMAESSIGT) && resellerSatzBp !== bp ? ['gutschrift_pruefen'] : [];
    return einstellungOhneAngabe(mwstSetting, kuStatus, plattform, { grund: 'wiederverkaeufer', hinweise: gs });
  }
  // E5, E6
  if (waehrungFremd(waehrung, d)) return offen('fremdwaehrung');
  if (ps && ps.channel_liable === true) return offen('channel_liable');
  // E7
  const tg = tagPruefen(tag);
  if (tg) return offen(tg);
  // E8 (mit Produktregeln F7 vor der Einstellung)
  if (!ps) {
    const rg = regelEntscheiden({ produkte: d.produkte, produktRegeln, bruttoCent, mwstSetting, hinweise });
    if (rg) return rg;
    return einstellungOhneAngabe(mwstSetting, kuStatus, plattform, { hinweise });
  }
  // E9
  const posRoh = arr(ps.positionen).filter(istObjekt);
  const posEcht = posRoh.filter((p) => !nullzeile(p));
  if (posEcht.length) {
    if (ps.quelle === 'shopify' && ps.summe_passt !== true) return offen('summe');
    const pr = positionenPruefen(posRoh, bruttoCent);
    if (!pr.ok) return offen(pr.grund, { mwst_satz: new Set(posEcht.map((p) => p.satz_bp)).size > 1 ? 'gemischt' : 'keine' });
    const echte = pr.echte;
    const ust = summeVon(echte, 'ust_cent');
    const posSaetze = [...new Set(echte.map((p) => p.satz_bp))].sort((a, b) => b - a);
    if (ganz(ps.steuer_cent) && ps.steuer_cent !== ust) return offen('widerspruch_steuerbetrag');
    const zeilenSaetze = arr(ps.zeilen).filter(istObjekt).filter((z) => ganz(z.steuer_cent) && z.steuer_cent > 0).map((z) => z.satz_bp);
    if (zeilenSaetze.length && (zeilenSaetze.some((s) => !posSaetze.includes(s)) || posSaetze.some((s) => !zeilenSaetze.includes(s)))) return offen('widerspruch_steuerbetrag');
    if (Array.isArray(ps.saetze) && ps.saetze.length && ps.saetze.filter((s) => s > 0).some((s) => !posSaetze.includes(s))) return offen('widerspruch_steuerbetrag');
    const gemischt = posSaetze.length > 1;
    const rd = rundungPruefen(echte, zeilenJeSatz);
    if (rd) return offen(rd, { mwst_satz: gemischt ? 'gemischt' : 'keine' });
    const positionen = positionenAusgabe(echte, plattform);
    const summen = { netto_cent: summeVon(echte, 'netto_cent'), ust_cent: ust, brutto_cent: bruttoCent };
    if (!gemischt) {
      const bp = posSaetze[0];
      const eingestellt = settingBp(mwstSetting);
      if (eingestellt && eingestellt !== bp) return offen('satz_abweichend', { saetze: posSaetze });
      if (mwstSetting === 'keine') return offen('satz_abweichend', { saetze: posSaetze }); // regelbesteuert mit Einstellung "keine": Widerspruch, nie still übernehmen
      // Schritt 2 (06.12.2026, Entscheidungslog "Buchen nur mit Einstellung Plattformsatz übernehmen"): "Keine Angabe" ('offen', R2) und fehlende Wahl bleiben offen wie heute
      if (!eingestellt && mwstSetting !== MWST_SETTING_PLATTFORM) return offen('keine_einstellung', { saetze: posSaetze });
      return ergebnis('plattform', 'einzelsatz', { mwst_satz: altfeld(bp), saetze: posSaetze, positionen, ...summen, hinweise });
    }
    if (adapterSperre) {
      const code = ADAPTER_SPERREN.includes(adapterSperre) ? `sperre_${adapterSperre}` : 'adapter_sperre';
      return offen(code, { mwst_satz: 'gemischt', saetze: posSaetze });
    }
    if (mischsatzMoeglich !== true) return offen('gemischt_ohne_kern', { mwst_satz: 'gemischt', saetze: posSaetze });
    return ergebnis('plattform', 'mischsatz', { mwst_satz: 'gemischt', saetze: posSaetze, positionen, ...summen, kern_positionen: true, hinweise });
  }
  // E10 Prüfsignal: nur ein Steuerbetrag
  const saetzeAngabe = arr(ps.saetze).filter((s) => ganz(s) && s > 0);
  if (!saetzeAngabe.length && ganz(ps.steuer_cent)) {
    const st = ps.steuer_cent;
    if (st === 0 && NULL_HEISST_NICHTS.includes(ps.quelle)) return einstellungOhneAngabe(mwstSetting, kuStatus, plattform, { hinweise });
    const bp = settingBp(mwstSetting);
    if (!bp) return einstellungOhneAngabe(mwstSetting, kuStatus, plattform, { hinweise });
    if (st === 0) return offen('steuer_null');
    if (!ganz(bruttoCent) || bruttoCent <= 0) return offen('summe');
    const erwartet = Steuerkern.ustAusBrutto(bruttoCent, bp);
    const anderer = Steuerkern.ustAusBrutto(bruttoCent, bp === SATZ_REGEL ? SATZ_ERMAESSIGT : SATZ_REGEL);
    if (Math.abs(st - erwartet) > 1) return offen('steuer_passt_nicht');
    if (Math.abs(st - anderer) <= 1) return offen('steuer_mehrdeutig');
    return ergebnis('einstellung', 'pruefsignal_bestaetigt', { mwst_satz: mwstSetting, saetze: [bp], hinweise });
  }
  // E11, E12
  if (saetzeAngabe.length) return offen(ps.quelle === 'shopify' && ps.summe_passt === false ? 'summe' : 'positionen_fehlen', { mwst_satz: saetzeAngabe.length > 1 ? 'gemischt' : 'keine' });
  return offen('angabe_unlesbar');
}

// Wert für produktRegeln, wenn die Regeln nicht gelesen werden konnten (worker.js)
export const REGELN_UNLESBAR = 'unlesbar';
// SumUp: Artikel je Satz (für rundungPruefen), aus products[].vat_rate (Dezimalbruch)
export function sumupZeilenJeSatz(transaktion) {
  const z = {};
  for (const x of arr(transaktion && transaktion.products)) {
    if (!istObjekt(x)) continue;
    const n = Number(x.vat_rate);
    if (x.vat_rate === null || x.vat_rate === undefined || x.vat_rate === '' || !Number.isFinite(n) || n < 0 || n > 1) continue;
    const bp = Math.round(n * 10000);
    z[bp] = (z[bp] || 0) + 1;
  }
  return z;
}
// F7 Produktregeln (nur E8: die Plattform schickt keine Steuerangabe). null = keine Regel trifft zu (weiter mit der Einstellung). Rechnet keine Steuer, der Kern rechnet
// aus dem Brutto mit dem Satz der Regel (wie bei der Einstellung). Nie über den Kleinunternehmer-Status hinweg: E3 hat vorher entschieden.
function regelEntscheiden({ produkte, produktRegeln, bruttoCent, mwstSetting, hinweise }) {
  const liste = arr(produkte).filter((p) => istObjekt(p) && typeof p.schluessel === 'string');
  if (liste.length && produktRegeln === REGELN_UNLESBAR) return offen('regeln_unlesbar'); // Lesefehler: nie still die Einstellung, eine Regel könnte etwas anderes sagen
  if (!liste.length || !istObjekt(produktRegeln)) return null;
  const regelVon = (k) => (Object.hasOwn(produktRegeln, k) && (produktRegeln[k] === SATZ_REGEL || produktRegeln[k] === SATZ_ERMAESSIGT) ? produktRegeln[k] : null);
  const treffer = liste.map((p) => regelVon(p.schluessel));
  if (treffer.every((t) => t === null)) return null;
  const saetze = [...new Set(treffer.filter((t) => t !== null))].sort((a, b) => b - a);
  const eingestellt = settingBp(mwstSetting);
  const bestaetigtNur = eingestellt !== null && saetze.length === 1 && saetze[0] === eingestellt;
  if (treffer.some((t) => t === null)) return bestaetigtNur ? null : offen('regel_teilweise', { saetze });
  const summeOk = ganz(bruttoCent) && bruttoCent > 0 && liste.every((p) => ganz(p.brutto_cent) && p.brutto_cent >= 0) && liste.reduce((a, p) => a + p.brutto_cent, 0) === bruttoCent;
  if (!summeOk) return bestaetigtNur ? null : offen('summe', { saetze, mwst_satz: saetze.length > 1 ? 'gemischt' : 'keine' });
  if (saetze.length > 1) return offen('gemischt_ohne_kern', { mwst_satz: 'gemischt', saetze });
  return ergebnis('einstellung', 'produktregel', { mwst_satz: altfeld(saetze[0]), saetze, hinweise });
}

// ---------------------------------------------------------------------------------------------
// erstattungSatzEntscheiden: Erstattung bzw. Rückbuchung zu einer Zahlung
// ---------------------------------------------------------------------------------------------
// Eingabe:
//   daten         plattform_daten der Erstattung (Shopify: plattform_steuer.positionen aus refund_line_items; andere: meist ohne plattform_steuer)
//   bruttoCent    erstatteter Betrag in Cent (positiv)
//   original      Angaben des Originals NUR aus geprüftem plattform_daten (plattformDatenPruefen ok): { satz_quelle, positionen, brutto_cent }
//                 positionen = original plattform_steuer.positionen, brutto_cent = Betrag des Originals
//   kuStatus      Kleinunternehmer am Tag der Erstattung (true | false | null)
//   waehrung, zeilenJeSatz wie oben
// Entscheidungstabelle:
//   R1 original fehlt oder ohne satz_quelle                         -> offen original_fehlt
//   R2 Auslandskunde / Fremdwährung                                 -> offen auslandskunde / fremdwaehrung
//   R3 Betrag ungültig -> offen summe; höher als das Original (wenn bekannt) -> offen erstattung_zu_hoch
//   R4 Original kleinunternehmer: kuStatus false -> offen statuswechsel; sonst original wie_original (keine USt)
//      Original regelbesteuert, kuStatus true -> offen statuswechsel
//   R5 Original offen oder ohne Satz                                -> offen original_ohne_satz
//   R6 eigene Positionen der Plattform (Shopify refund_line_items) schlüssig (Summe, Rundung) und Sätze ⊆ Original -> plattform erstattung_positionen
//      Sätze nicht im Original -> offen widerspruch_original
//   R7 Original mit einem Satz                                      -> original anteilig_einzelsatz (USt = ustAusBrutto(Erstattung, Satz))
//   R8 Original gemischt: Erstattung = Original und Positionen des Originals schlüssig -> original voll_mischsatz (Positionen des Originals)
//      sonst                                                         -> offen teilerstattung_gemischt
export function erstattungSatzEntscheiden(eingabe = {}) {
  try { return erstattungEntscheiden(istObjekt(eingabe) ? eingabe : {}); } catch { return offen('angabe_unlesbar'); }
}

function erstattungEntscheiden(e) {
  const { daten, bruttoCent, original, kuStatus = null, waehrung = null, zeilenJeSatz = null } = e;
  const d = istObjekt(daten) ? daten : {};
  const plattform = typeof d.plattform === 'string' ? d.plattform : null;
  const o = istObjekt(original) ? original : null;
  const oq = o && istObjekt(o.satz_quelle) && ARTEN.includes(o.satz_quelle.art) ? o.satz_quelle : null;
  if (!oq) return offen('original_fehlt');
  if (d.fall === 'auslandskunde') return offen('auslandskunde');
  if (waehrungFremd(waehrung, d)) return offen('fremdwaehrung');
  if (!ganz(bruttoCent) || bruttoCent <= 0) return offen('summe');
  if (ganz(o.brutto_cent) && bruttoCent > o.brutto_cent) return offen('erstattung_zu_hoch');
  if (oq.art === 'kleinunternehmer') {
    if (kuStatus === false) return offen('statuswechsel');
    return ergebnis('original', 'wie_original', { mwst_satz: 'keine' });
  }
  if (kuStatus === true) return offen('statuswechsel');
  const oSaetze = arr(oq.saetze).filter((s) => s === SATZ_REGEL || s === SATZ_ERMAESSIGT);
  if (oq.art === 'offen' || !oSaetze.length) return offen('original_ohne_satz');
  // R6
  const ps = istObjekt(d.plattform_steuer) ? d.plattform_steuer : null;
  const eigene = ps ? arr(ps.positionen).filter(istObjekt) : [];
  if (eigene.some((p) => !nullzeile(p))) {
    const pr = positionenPruefen(eigene, bruttoCent);
    if (pr.ok) {
      const saetze = [...new Set(pr.echte.map((p) => p.satz_bp))].sort((a, b) => b - a);
      if (saetze.some((s) => !oSaetze.includes(s))) return offen('widerspruch_original', { saetze });
      if (!rundungPruefen(pr.echte, zeilenJeSatz)) {
        const positionen = positionenAusgabe(pr.echte, plattform);
        return ergebnis('plattform', 'erstattung_positionen', { mwst_satz: saetze.length > 1 ? 'gemischt' : altfeld(saetze[0]), saetze, positionen,
          netto_cent: summeVon(pr.echte, 'netto_cent'), ust_cent: summeVon(pr.echte, 'ust_cent'), brutto_cent: bruttoCent, kern_positionen: saetze.length > 1 });
      }
    }
    // Positionen passen nicht zum Geldbetrag (z. B. Versand oder Anpassung mit erstattet): weiter wie ohne eigene Angabe, aber nur ohne Widerspruch der Sätze
    const eigeneSaetze = [...new Set(eigene.filter((p) => !nullzeile(p) && ganz(p.satz_bp) && p.satz_bp > 0).map((p) => p.satz_bp))];
    if (eigeneSaetze.some((s) => !oSaetze.includes(s))) return offen('widerspruch_original', { saetze: eigeneSaetze });
  }
  // R7
  if (oSaetze.length === 1) {
    const bp = oSaetze[0];
    const ust = Steuerkern.ustAusBrutto(bruttoCent, bp);
    return ergebnis('original', 'anteilig_einzelsatz', { mwst_satz: altfeld(bp), saetze: [bp], netto_cent: bruttoCent - ust, ust_cent: ust, brutto_cent: bruttoCent,
      positionen: [{ bez: `Erstattung ${bp / 100} % (wie Original)`, satz_bp: bp, brutto_cent: bruttoCent, netto_cent: bruttoCent - ust, ust_cent: ust }] });
  }
  // R8
  if (ganz(o.brutto_cent) && bruttoCent === o.brutto_cent) {
    const pr = positionenPruefen(arr(o.positionen), o.brutto_cent);
    if (pr.ok) {
      const saetze = [...new Set(pr.echte.map((p) => p.satz_bp))].sort((a, b) => b - a);
      if (saetze.length === oSaetze.length && saetze.every((s) => oSaetze.includes(s))) {
        const positionen = positionenAusgabe(pr.echte, plattform, 'wie Original,');
        return ergebnis('original', 'voll_mischsatz', { mwst_satz: 'gemischt', saetze, positionen, netto_cent: summeVon(pr.echte, 'netto_cent'), ust_cent: summeVon(pr.echte, 'ust_cent'),
          brutto_cent: bruttoCent, kern_positionen: true });
      }
    }
  }
  return offen('teilerstattung_gemischt', { mwst_satz: 'gemischt', saetze: oSaetze });
}

// ---------------------------------------------------------------------------------------------
// Gespeichertes Feld und Texte
// ---------------------------------------------------------------------------------------------
// plattform_daten.satz_quelle aus einem Ergebnis (nur erlaubte Felder, saetze nur 19/7, leer entfällt).
export function satzQuelleFeld(r) {
  if (!istObjekt(r) || !ARTEN.includes(r.art)) return null;
  const f = { version: SATZQUELLE_VERSION, art: r.art };
  if (typeof r.grund === 'string' && /^[a-z0-9_]{1,40}$/.test(r.grund)) f.grund = r.grund;
  const s = [...new Set(arr(r.saetze).filter((x) => x === SATZ_REGEL || x === SATZ_ERMAESSIGT))].sort((a, b) => b - a);
  if (s.length) f.saetze = s;
  return f;
}
// Prüft ein gelesenes satz_quelle (z. B. am Original einer Erstattung). true nur bei genau der erlaubten Form.
export function satzQuelleGueltig(f) {
  if (!istObjekt(f)) return false;
  if (Object.keys(f).some((k) => !SATZ_QUELLE_SCHLUESSEL.includes(k))) return false;
  if (!ganz(f.version) || f.version < 1 || !ARTEN.includes(f.art)) return false;
  if (f.grund !== undefined && (typeof f.grund !== 'string' || !/^[a-z0-9_]{1,40}$/.test(f.grund))) return false;
  if (f.saetze !== undefined && (!Array.isArray(f.saetze) || !f.saetze.length || f.saetze.some((x) => x !== SATZ_REGEL && x !== SATZ_ERMAESSIGT))) return false;
  return true;
}

export const SATZQUELLE_TEXT_STAND = '06.12.2026';
// Laienverständliche Begründung je Grund (Satzteil ohne Punkt), eingesetzt hinter "Steuersatz offen:"
const OFFEN_KURZ = Object.freeze({
  plattformdaten_fehlen: () => 'Die Steuerangaben der Zahlung fehlen',
  channel_liable: (n) => `${n} führt die Steuer für diese Bestellung selbst ab`,
  datum_fehlt: () => 'Das Leistungsdatum fehlt',
  satzliste_datum: () => 'Am Leistungsdatum galten andere Steuersätze als 19 und 7 %',
  summe: (n) => `Die Positionen von ${n} ergeben nicht den gezahlten Betrag`,
  negativ: (n) => `${n} meldet eine Position mit negativem Betrag`,
  null_prozent: (n) => `${n} meldet eine Position ohne Umsatzsteuer`,
  saetze: (n) => `${n} meldet einen Satz außer 19 und 7 %`,
  rundung: (n) => `Steuer und Satz von ${n} passen nicht zusammen`,
  widerspruch_steuerbetrag: (n) => `Die Steuerangaben von ${n} widersprechen sich`,
  adapter_sperre: (n) => `Diese Bestellung mit mehreren Sätzen lässt sich nicht nach den Angaben von ${n} aufteilen`,
  steuer_null: (n) => `${n} meldet 0 € Umsatzsteuer, in der Integration ist ein Satz gewählt`,
  steuer_passt_nicht: (n) => `Der Steuerbetrag von ${n} passt nicht zum gewählten Satz`,
  steuer_mehrdeutig: (n) => `Der Steuerbetrag von ${n} ist zu klein, um den Satz zu erkennen`,
  angabe_unlesbar: (n) => `Die Steuerangaben von ${n} sind nicht lesbar`,
  positionen_fehlen: (n) => `${n} nennt Sätze, aber keine Beträge je Satz`,
  original_fehlt: () => 'Die ursprüngliche Zahlung ist nicht gefunden',
  original_ohne_satz: () => 'Die ursprüngliche Zahlung hat keinen bestimmten Satz',
  teilerstattung_gemischt: () => 'Die ursprüngliche Zahlung hatte mehrere Sätze, die Erstattung ist ein Teilbetrag',
  erstattung_zu_hoch: () => 'Die Erstattung ist höher als die ursprüngliche Zahlung',
  widerspruch_original: () => 'Der Satz der Erstattung passt nicht zur ursprünglichen Zahlung',
  statuswechsel: () => 'Dein Kleinunternehmer-Status hat sich seit der ursprünglichen Zahlung geändert',
  regel_teilweise: () => 'Für einen Teil der Produkte hast du einen anderen Satz gemerkt als in der Integration gewählt',
  regeln_unlesbar: () => 'Deine gemerkten Sätze für Produkte konnten gerade nicht gelesen werden',
});
const sperreText = (n) => OFFEN_KURZ.adapter_sperre(n);
// Kurzer Text für den Buchungstext bzw. die Belegansicht. Offene Belege beginnen mit "Steuersatz offen:" (SATZ_OFFEN_PRAEFIX in worker.js: DATEV und Kern behandeln sie wie "Satz offen").
// null = kein eigener Text (Auslandskunde, Fremdwährung und Variante A behalten ihre heutigen Texte; Einstellung ohne Angabe bleibt wie heute ohne Zusatz).
export function satzQuelleText(r, plattform) {
  if (!istObjekt(r)) return null;
  const n = nameVon(plattform);
  const s = (bp) => `${bp / 100} %`;
  switch (r.art === 'offen' ? r.grund : `${r.art}:${r.grund}`) {
    case 'plattform:einzelsatz': return `Satz laut ${n}: ${s(r.saetze[0])}.`;
    case 'plattform:mischsatz': return `Sätze laut ${n}: ${r.saetze.map(s).join(' und ')}, aufgeteilt nach den Beträgen von ${n} (Stand ${SATZQUELLE_TEXT_STAND}).`;
    case 'plattform:erstattung_positionen': return `Erstattung je Satz laut ${n}.`;
    case 'einstellung:pruefsignal_bestaetigt': return `Satz aus deiner Einstellung, Steuerbetrag von ${n} passt dazu.`;
    case 'einstellung:produktregel': return `Satz aus deiner Regel für dieses Produkt: ${s(r.saetze[0])}.`;
    case 'einstellung:wiederverkaeufer': return r.hinweise.includes('gutschrift_pruefen') ? `Satz aus deiner Einstellung. ${n} hat deinem Kunden einen anderen Satz berechnet: bitte die Gutschrift von ${n} prüfen (Stand ${SATZQUELLE_TEXT_STAND}).` : null;
    // Gegenlesung 06.12.: Bei Mollie, PayPal und Stripe legt der Shop des Händlers die Steuer der Zahlung fest, nicht die Zahlungsplattform
    case 'kleinunternehmer:ku_steuer_ausgewiesen': return `${n} hat deinem Kunden ${euro(r.ausgewiesene_steuer_cent)} Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. ${STEUER_IM_SHOP.includes(plattform) ? `Bitte die Steuer in ${n} ausschalten` : `Bitte die Steuer in deinem Shop ausschalten, der die Zahlungen an ${n} schickt`} (Stand ${SATZQUELLE_TEXT_STAND}).`;
    case 'kleinunternehmer:ku_firma_14c': return `Achtung, Steuer geschuldet: ${n} hat einem Unternehmen ${euro(r.ausgewiesene_steuer_cent)} Umsatzsteuer berechnet. Diesen Betrag schuldest du auch als Kleinunternehmer (§ 14c Abs. 1 UStG). Ausweg: Schick dem Kunden eine berichtigte Rechnung ohne Umsatzsteuer, in Kontolux über „Rechnung erstellen“ (Stand ${SATZQUELLE_TEXT_STAND}).`;
    case 'original:anteilig_einzelsatz': case 'original:wie_original': return 'Satz wie bei der ursprünglichen Zahlung.';
    case 'original:voll_mischsatz': return 'Sätze wie bei der ursprünglichen Zahlung (volle Erstattung).';
    case 'satz_abweichend': return `Steuersatz offen: ${n} meldet ${r.saetze.length ? s(r.saetze[0]) : 'einen anderen Satz'}, in der Integration ist ein anderer Satz gewählt. Bitte im Beleg den Satz wählen.`;
    case 'keine_einstellung': return 'Steuersatz offen: In der Integration ist kein Umsatzsteuersatz gewählt. Bitte im Beleg ergänzen.';
    case 'plattform_ohne_satz': return `Steuersatz offen: ${n} hat keinen Satz mitgeschickt. Bitte im Beleg den Satz wählen.`;
    case 'keine_bei_regel': return 'Steuersatz offen: In der Integration ist „keine Umsatzsteuer“ gewählt, du bist aber nicht Kleinunternehmer. Bitte im Beleg den Satz wählen.';
    case 'ku_firmenkunde': return `Steuersatz offen: ${n} hat einem Unternehmen Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. Der Beleg zählt vorerst nicht in Gewinn und Umsatz (Stand ${SATZQUELLE_TEXT_STAND}).`;
    case 'auslandskunde': case 'fremdwaehrung': case 'gemischt_ohne_kern': return null;
    case 'sperre_zahlart': case 'sperre_abo': case 'sperre_befreit': case 'sperre_paket': case 'sperre_sku': case 'sperre_versand_satz': case 'sperre_inklusive_unklar':
      return `Steuersatz offen: ${sperreText(n)}. Bitte im Beleg den Satz wählen.`;
    default:
      if (r.art !== 'offen') return null;
      return `Steuersatz offen: ${OFFEN_KURZ[r.grund] ? OFFEN_KURZ[r.grund](n) : `Die Steuerangaben von ${n} sind nicht eindeutig`}. Bitte im Beleg den Satz wählen.`;
  }
}

// ---------------------------------------------------------------------------------------------
// Leser (fail-closed: jeder Fehler = aus)
// ---------------------------------------------------------------------------------------------
export async function satzPlattformSchalterAn({ token, fetchFn, uid }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    return featureAktiv(configFuerKonto(configBereinigen(d ? d.daten : null), uid), FEATURE_SATZ_PLATTFORM) === true;
  } catch { return false; }
}

// Schalter aus einer schon gelesenen, bereinigten Konfiguration (Kontenliste angewandt). Rein, fail-closed.
export function satzPlattformInConfig(cfg, uid) {
  try { return featureAktiv(configFuerKonto(cfg, uid), FEATURE_SATZ_PLATTFORM) === true; } catch { return false; }
}

// Schritt 2 (Einbau): Zustand je Webhook mit höchstens EINER Unteranfrage, und keiner, wenn der Schalter aus ist.
//   cfg        bereinigte config/features aus dem Zwischenspeicher von plattformFeatureAn (regel/plattform.js plattformConfigAusCache); undefined = selbst lesen
// Ergebnis: { an: false } oder { an: true, kuFirmaBuchen, kernBereit, profil }. profil nur, wenn bestätigt (profilBereit); sonst null (kuStatus dann null).
// kernBereit = Kern-Modus 'an' für das Konto UND bestätigtes Profil (wie mischsatz-b.js mischsatzBBereit, ohne den Schalter mischsatz_b): nur dann werden Mischbestellungen
// aufgeteilt (Kern-Positionen). Fail-closed: Lesefehler der Konfiguration = aus; Lesefehler des Profils = an, aber ohne Profil (kein Mischsatz, Status unbekannt wie heute).
export async function satzKontextLaden({ env, token, fetchFn, uid, cfg }) {
  let c = cfg;
  try {
    if (c === undefined) {
      const fs0 = erzeugeSchicht({ token, fetchFn, budget: 1 });
      const d = await fs0.get(CONFIG_PFAD);
      c = configBereinigen(d ? d.daten : null);
    }
    const ck = configFuerKonto(c, uid);
    if (featureAktiv(ck, FEATURE_SATZ_PLATTFORM) !== true) return { an: false };
    const kuFirmaBuchen = featureAktiv(ck, 'ku_firmenkunde') === true;
    let profil = null;
    try {
      const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
      const pd = await fs.get(`users/${uid}/steuerprofil/aktuell`);
      const roh = pd ? pd.daten : null;
      profil = profilBereit(istObjekt(roh) && Array.isArray(roh.status_verlauf) ? roh : null) ? roh : null;
    } catch { profil = null; }
    const envK = kernEnvFuerKonto(env, uid);
    const kernBereit = !!profil && envModus(envK) === 'an' && effektiverKernModus(envK, c) === 'an';
    return { an: true, kuFirmaBuchen, kernBereit, profil };
  } catch { return { an: false }; }
}
// Kleinunternehmer am Tag aus dem Kontext: true | false | null (kein bestätigtes Profil, Tag ungültig oder Status unbekannt).
export function kuStatusAus(kontext, tag) {
  try {
    if (!istObjekt(kontext) || !kontext.profil || typeof tag !== 'string') return null;
    return Steuerkern.istKleinunternehmerAm(kontext.profil, tag);
  } catch { return null; }
}
