// regel/mischsatz-b.js: Mischsteuersätze, Variante B (Projekt Integrationen, Phase 1, Pakete 2 und 3; Entscheidungen docs/integrationen-analyse/BN3-entscheidungen-variante-b.md,
// Konzept docs/stufe-mischsatz-b-konzept.md). Bei einer Shopify-Bestellung mit 7 % und 19 % wird EIN Beleg gebucht: Altfeld mwst_satz 'gemischt' (wie Variante A),
// dazu im Kern-Modus 'an' ein Steuerteil mit einer Position je Satz (Netto und Steuer von Shopify), Bestelltag als Rechnungs- und Leistungsdatum und der Hinweis
// "Sätze laut Shopify". Alles, was nicht lückenlos zusammenpasst, bleibt Variante A (offen, nie ein Satz geraten).
// Der Steuerkern wird nicht geändert: normalisiereEingabe nimmt positionen [{ netto_cent, ust_cent, satz_bp }] samt Beleg-Steuerwahl schon heute an (Muster Kassenbuch).
//
// Alles hinter dem Schalter 'mischsatz_b' (config/features, fehlt oder nicht lesbar = aus, ohne AGB-Bindung, nur im Worker gelesen) UND der einmaligen Freigabe der Integration
// (webhook_secrets/shopify: mischsatz_b_bestaetigt_am plus mischsatz_b_hinweis_version, Muster ku_13b_hinweis_bestaetigt; die Oberfläche kommt in Paket 4) UND Feature
// 'plattform' (nur dort stehen die Positionen in plattform_daten) UND Kern-Modus 'an' mit bestätigtem Profil (sonst würde der Hinweis behaupten, was nicht gespeichert wird).
// Reine Funktionen bis auf die zwei Leser am Ende (fail-closed). Kein Import aus worker.js. Nichts hier wirft nach außen.
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht } from './firestore.js';
import { istObjekt, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, FEATURE_MISCHSATZ } from './gemeinsam.js';
import { effektiverKernModus, envModus, kernEnvFuerKonto } from './kern-modus.js';
import { profilBereit } from './schreibweg-v2.js';
import { zuCent, waehrungCode, kundenlandAusEvent } from './plattform.js';
import { shopifyChannelLiable } from './fremd-feld.js';

export const FEATURE_MISCHSATZ_B = 'mischsatz_b';
// Fassung des Hinweises, den die Oberfläche (Paket 4) der Freigabe zugrunde legt. Ändert sich der Text oder die Rechtslage, erhöht man die Fassung: alte Freigaben gelten dann nicht mehr.
export const MISCHSATZ_B_FREIGABE_VERSION = '2026-11-30-1';

// Texte (Stand 30.11.2026; die Rechtslage zu § 14c UStG und zur Versandaufteilung ändert sich, darum das Datum). Kurz, ohne Steuerberater-Wörter ("selbst machen").
export const MISCHSATZ_B_HINWEIS = 'Sätze laut Shopify übernommen: 7 % und 19 % (Stand 30.11.2026). Stimmt ein Satz nicht, ändere ihn in Shopify für künftige Bestellungen; für diese Bestellung gilt die von Shopify ausgewiesene Steuer. Bei Erstattungen zu dieser Bestellung bleibt die Umsatzsteuer vorerst voll stehen, bis die anteilige Erstattung möglich ist.';
export const KU_STEUER_HINWEIS = 'Shopify hat deinem Kunden Umsatzsteuer berechnet, obwohl du Kleinunternehmer bist. Bitte die Steuer in Shopify ausschalten (Stand 30.11.2026).';
export const KU_FIRMA_HINWEIS = 'Der Kunde ist ein Unternehmen: der Beleg bleibt offen und zählt vorerst nicht in Gewinn und Umsatz. Eine Klärung in Kontolux ist noch nicht möglich (Stand 30.11.2026).';

const SATZ_REGEL = 1900;
const SATZ_ERMAESSIGT = 700;
// Zahlarten, die vor der Lieferung bezahlt werden (Shopify Payments, PayPal). Alles andere (manuell = Rechnung, Nachnahme, Überweisung; Klarna; unbekannt) bleibt offen:
// bei Zahlung nach der Lieferung zählt der Monat der Lieferung (BN3 E2). Ein Rechnungskauf über Shopify Payments ist an der Nutzlast nicht erkennbar (offener Zweifel im Bericht).
const ZAHLARTEN_VORAB = Object.freeze(['shopify_payments', 'paypal']);
const nein = (grund) => ({ b: false, grund });
const TAG = /^\d{4}-\d{2}-\d{2}$/;

// Satzliste datumsabhängig (BN2): 1.1.2007 bis 30.6.2020 und ab 1.1.2021 gilt 19/7, 1.7. bis 31.12.2020 galt 16/5. Vor 2007 keine Liste (null).
export function saetzeAm(tag) {
  if (typeof tag !== 'string' || !TAG.test(tag) || !Steuerkern.istDatum(tag)) return null;
  if (tag >= '2021-01-01') return [1900, 700];
  if (tag >= '2020-07-01') return [1600, 500];
  if (tag >= '2007-01-01') return [1900, 700];
  return null;
}

// Freigabe der Integration: Zeitpunkt (ISO-Text) und aktuelle Fassung des Hinweises.
export function freigabeGueltig(bestaetigtAm, version) {
  return typeof bestaetigtAm === 'string' && /^\d{4}-\d{2}-\d{2}/.test(bestaetigtAm) && !Number.isNaN(Date.parse(bestaetigtAm)) && version === MISCHSATZ_B_FREIGABE_VERSION;
}

const arr = (x) => (Array.isArray(x) ? x : []);
const positiv = (x) => { const n = parseFloat(x); return Number.isFinite(n) && n > 0; };
const bpAusRate = (r) => { const n = Number(r); return Number.isFinite(n) ? Math.round(n * 10000) : null; };
// Sätze (Basispunkte) der Steuerzeilen mit Betrag über 0 einer Zeile
const saetzeDerZeile = (z) => [...new Set(arr(z && z.tax_lines).filter(istObjekt).filter((t) => positiv(t.price)).map((t) => bpAusRate(t.rate)).filter((x) => x !== null))];

function entscheiden(payload, daten, bezahltAm) {
  if (!istObjekt(payload) || !istObjekt(daten) || daten.plattform !== 'shopify') return nein('keine_daten');
  const ps = daten.plattform_steuer;
  if (!istObjekt(ps) || ps.quelle !== 'shopify') return nein('keine_daten');
  if (daten.fall !== 'inland') return nein('nicht_inland');
  if (waehrungCode(payload.currency) !== 'EUR' || (daten.waehrung && daten.waehrung !== 'EUR') || (payload.presentment_currency && waehrungCode(payload.presentment_currency) !== 'EUR')) return nein('fremdwaehrung');
  if (ps.channel_liable === true || shopifyChannelLiable(payload) === true) return nein('channel_liable');
  if (typeof payload.taxes_included !== 'boolean') return nein('inklusive_unklar');

  // Zahlart vor der Lieferung (BN3 E2), kein Abo, kein steuerbefreiter Kunde, kein Paket zum Festpreis, gleiche SKU nur mit einem Satz
  const namen = arr(payload.payment_gateway_names).map((x) => String(x || '').trim().toLowerCase().replace(/\s+/g, '_')).filter(Boolean);
  if (!namen.length || !namen.every((n) => ZAHLARTEN_VORAB.includes(n))) return nein('zahlart');
  const posten = arr(payload.line_items).filter(istObjekt);
  if (posten.some((li) => li.selling_plan_id != null || istObjekt(li.selling_plan_allocation)) || /subscription/i.test(String(payload.source_name || ''))) return nein('abo');
  const kunde = istObjekt(payload.customer) ? payload.customer : {};
  if (kunde.tax_exempt === true || payload.tax_exempt === true || arr(kunde.tax_exemptions).length > 0) return nein('befreit');
  if (posten.some((li) => arr(li.components).length > 0 || li.group_id != null || istObjekt(li.group) || li.bundle === true)) return nein('paket');
  const skuSaetze = new Map();
  for (const li of posten) {
    const sku = typeof li.sku === 'string' ? li.sku.trim().toLowerCase() : '';
    if (!sku) continue;
    const s = saetzeDerZeile(li);
    if (!s.length) continue;
    const m = skuSaetze.get(sku) || new Set();
    s.forEach((x) => m.add(x));
    skuSaetze.set(sku, m);
  }
  if ([...skuSaetze.values()].some((m) => m.size > 1)) return nein('sku');

  // Bestelltag: Rechnungs- und Leistungsdatum (BN3 E2). Muss der Zahltag des Belegs sein (heute stammt beides aus processed_at, die Probe fängt eine spätere Änderung an einer der beiden Stellen ab); die Satzliste muss dazu passen und vom Kern rechenbar sein (19/7).
  const tag = istObjekt(daten.leistung) && daten.leistung.herkunft === 'bestelldatum' ? daten.leistung.datum : null;
  if (typeof tag !== 'string' || !TAG.test(tag) || (typeof bezahltAm === 'string' && bezahltAm !== tag)) return nein('tag');
  const liste = saetzeAm(tag);
  if (!liste || liste[0] !== SATZ_REGEL || liste[1] !== SATZ_ERMAESSIGT) return nein('satzliste_datum');

  // Positionen: Shopify hat vollständig gerechnet (summe_passt) und die Summe trifft total_price auf den Cent
  if (ps.summe_passt !== true || !Array.isArray(ps.positionen)) return nein('summe'); // passt die Summe nicht, speichert plattform_daten gar keine Positionen
  const gesamt = zuCent(payload.total_price);
  const echte = ps.positionen.filter((p) => istObjekt(p) && !(p.brutto_cent === 0 && p.netto_cent === 0 && p.ust_cent === 0)); // kostenloser Versand: Nullzeile zählt nicht
  if (!echte.length || gesamt === null || echte.reduce((a, p) => a + (Number.isSafeInteger(p.brutto_cent) ? p.brutto_cent : NaN), 0) !== gesamt) return nein('summe');
  for (const p of echte) {
    if (![p.satz_bp, p.brutto_cent, p.netto_cent, p.ust_cent].every(Number.isSafeInteger)) return nein('summe');
    if (p.brutto_cent < 0 || p.netto_cent < 0 || p.ust_cent < 0) return nein('negativ');
    if (p.netto_cent + p.ust_cent !== p.brutto_cent) return nein('summe');
  }
  if (echte.some((p) => p.satz_bp === 0)) return nein('null_prozent'); // Gutschein, steuerfreie Position: kein steuerfreier Erlös ohne Klärung (BN3 E1)
  if (echte.some((p) => p.satz_bp !== SATZ_REGEL && p.satz_bp !== SATZ_ERMAESSIGT)) return nein('saetze'); // auch die addierten Sätze zweier Steuerzeilen einer Zeile (7 + 19 = 26 %)
  if (new Set(echte.map((p) => p.satz_bp)).size < 2) return nein('keine_mischung');

  // Versand (BN3 E4, Fixrunde M1): in einer Mischbestellung bleibt JEDER bezahlte Versand, der nur EINEN Satz trägt, offen. Der Versand teilt sich nach UStAE 14.5 Abs. 21 auf die Sätze der Ware auf;
  // ein einzelner Satz (19 % bei Steuer-Überschreibungen, aber auch nur 7 %) ließe den Anteil des anderen Satzes verschwinden (zu wenig Umsatzsteuer). Eine echte Aufteilung auf mehrere
  // Steuerzeilen (7 und 19) ist nicht gebaut (die gespeicherte Position addiert die Sätze einer Zeile, oben 'saetze'); ohne bezahlten Versand oder bei kostenlosem Versand greift B.
  for (const v of arr(payload.shipping_lines).filter(istObjekt)) {
    if (!positiv(v.price)) continue;
    if (saetzeDerZeile(v).length === 1) return nein('versand_satz');
  }

  // Rundung je Satzgruppe: Shopify rundet je Zeile, der Kern aus der Gruppe. Höchstens ceil(n/2) Cent Unterschied bei n Zeilen DIESER Gruppe (jede Zeile höchstens 0,5 Cent), sonst stimmen Satz und Steuer nicht zusammen.
  const alleZeilen = [...posten, ...arr(payload.shipping_lines).filter(istObjekt)];
  for (const p of echte) {
    const n = alleZeilen.filter((z) => saetzeDerZeile(z).includes(p.satz_bp)).length;
    const toleranz = Math.max(1, Math.ceil(n / 2));
    const kern = Steuerkern.ustAusBrutto(p.brutto_cent, p.satz_bp);
    if (!Number.isSafeInteger(kern) || Math.abs(p.ust_cent - kern) > toleranz) return nein('rundung');
  }

  const sortiert = [...echte].sort((a, b) => b.satz_bp - a.satz_bp);
  return {
    b: true,
    tag,
    saetze: sortiert.map((p) => p.satz_bp),
    positionen: sortiert.map((p) => ({ bez: `Umsatz ${p.satz_bp / 100} % (laut Shopify)`, netto_cent: p.netto_cent, ust_cent: p.ust_cent, satz_bp: p.satz_bp })),
    netto_cent: sortiert.reduce((a, p) => a + p.netto_cent, 0),
    ust_cent: sortiert.reduce((a, p) => a + p.ust_cent, 0),
    brutto_cent: gesamt,
  };
}

// Entscheidung je Bestellung. payload: Shopify-Bestellung, daten: plattform_daten (regel/plattform.js plattformAuswerten), bezahltAm: Zahltag des Belegs (optional).
// Ergebnis { b: true, positionen, tag, saetze, netto_cent, ust_cent, brutto_cent } oder { b: false, grund }. Wirft nie.
export function mischsatzBEntscheiden({ payload, daten, bezahltAm } = {}) {
  try { return entscheiden(payload, daten, bezahltAm); } catch { return nein('fehler'); }
}

// Kern-Eingabe ergänzen (schreibwegV2). Ohne Entscheidung dasselbe Objekt zurück (Rückfall unverändert).
export function mischsatzBEingabe(eingabe, b) {
  if (!istObjekt(eingabe) || !istObjekt(b) || !Array.isArray(b.positionen) || !b.positionen.length) return eingabe;
  return {
    ...eingabe,
    steuerwahl: 'inland_19', // Belegwahl wie beim Kassenbuch; die Kennzahl folgt dem Satz der Position (Kz 81 und 86)
    positionen: b.positionen.map((p) => ({ bez: p.bez, netto_cent: p.netto_cent, ust_cent: p.ust_cent, satz_bp: p.satz_bp })),
    rechnungsdatum: b.tag,
    leistungsdatum: b.tag,
  };
}

// Altfelder des Belegs: Hinweis von Variante A durch "Sätze laut Shopify" ersetzen, Plattform-Netto, Bestelltag als Rechnungsdatum (writeBelegAsAdmin schreibt datum nur dann).
// 'gemischt', keine Kategorie und kein Sachkonto bleiben wie in A. belegData.mischsatzB (nur im Speicher) steuert die Kern-Eingabe.
export function mischsatzBAnwenden(belegData, b, { aHinweis } = {}) {
  const teile = String(belegData.buchungstext || '').split(' · ').filter((t) => t !== '' && t !== aHinweis && t !== MISCHSATZ_B_HINWEIS);
  teile.push(MISCHSATZ_B_HINWEIS);
  belegData.buchungstext = teile.join(' · ');
  belegData.betrag_netto = b.netto_cent / 100;
  belegData.mwst_satz = 'gemischt';
  delete belegData.kategorie;
  delete belegData.sachkonto;
  belegData.mischsatzB = { positionen: b.positionen, tag: b.tag, saetze: b.saetze };
  return belegData;
}

// ---------------------------------------------------------------------------------------------
// E7: Kleinunternehmer, dem Shopify Umsatzsteuer ausweist (BN3): Einnahme bleibt Kleinunternehmer-Einnahme (kein Aufteilen), Hinweis "Steuer im Shop ausschalten".
// Ist ein Firmenkunde erkennbar (Firmenname, USt-IdNr., Steuerbefreiung am Kunden): Beleg offen (ust_unklar, Kern UNBEKANNT, keine Kategorie).
// ---------------------------------------------------------------------------------------------
export function kuSteuerAusgewiesen(payload) {
  const p = istObjekt(payload) ? payload : {};
  if (positiv(p.total_tax)) return true;
  const zeilen = [...arr(p.tax_lines), ...arr(p.line_items).flatMap((li) => arr(li && li.tax_lines)), ...arr(p.shipping_lines).flatMap((v) => arr(v && v.tax_lines))];
  return zeilen.some((t) => istObjekt(t) && positiv(t.price));
}
export function kuFirmenkunde(payload) {
  try { return kundenlandAusEvent('shopify', payload).unternehmer !== 'nein'; } catch { return true; } // im Zweifel offen
}
// Phase 2 W1 (Schalter ku_firmenkunde): in der Bestellung ausgewiesene Steuer in Cent. total_tax, sonst Steuerzeilen der Bestellung, sonst die der Positionen und des Versands. null = nicht lesbar.
export function kuAusgewiesenCent(payload) {
  const p = istObjekt(payload) ? payload : {};
  const t = positiv(p.total_tax) ? zuCent(p.total_tax) : null;
  if (Number.isSafeInteger(t) && t > 0) return t;
  const summe = (zeilen) => { const c = zeilen.filter(istObjekt).filter((z) => positiv(z.price)).map((z) => zuCent(z.price)); return c.length && c.every(Number.isSafeInteger) ? c.reduce((a, x) => a + x, 0) : null; };
  const kopf = summe(arr(p.tax_lines));
  if (kopf > 0) return kopf;
  const rest = summe([...arr(p.line_items).flatMap((li) => arr(li && li.tax_lines)), ...arr(p.shipping_lines).flatMap((v) => arr(v && v.tax_lines))]);
  return rest > 0 ? rest : null;
}
// Rote Warnung (Recht: CK-rechtsklaerung-phase2.md 1.1 und 1.3; Q docs/quellen/ustae-stand-2026-11-13-14c-1-und-14c-2.md 14c.1 Abs. 2 S. 1, Abs. 5 S. 1 bis 4; Q ustg-14c.md Abs. 1).
// Die Pflicht zur Voranmeldung behauptet der Text nicht (CK 1.2), der Weg zur Meldung kommt mit K1.3/A3 (Kz 69).
export const KU_FIRMA_14C_STAND = '04.12.2026';
export function kuFirma14cHinweis(steuerCent, tag) {
  if (!Number.isSafeInteger(steuerCent) || steuerCent <= 0 || typeof tag !== 'string' || !TAG.test(tag)) return null;
  const betrag = `${Math.floor(steuerCent / 100).toLocaleString('de-DE')},${String(steuerCent % 100).padStart(2, '0')} €`;
  const [j, m, t] = tag.split('-');
  return `Achtung, Steuer geschuldet: In dieser Bestellung vom ${t}.${m}.${j} an ein Unternehmen hat Shopify ${betrag} Umsatzsteuer ausgewiesen. Diesen Betrag schuldest du auch als Kleinunternehmer (§ 14c Abs. 1 UStG, UStAE 14c.1 Abs. 2 S. 1, Stand 13.11.2026). Ausweg: Schick dem Kunden eine berichtigte Rechnung ohne Umsatzsteuer, in Kontolux über „Rechnung erstellen“. Die Steuer entfällt dann im Monat der neuen Rechnung; hat der Kunde schon gezahlt und kann er die Steuer zurückverlangen, erst wenn du sie ihm zurückgezahlt hast (UStAE 14c.1 Abs. 5). Die Einnahme ist als Kleinunternehmer-Einnahme gebucht (Stand ${KU_FIRMA_14C_STAND}).`;
}
// opt.firmaBuchen (Schalter ku_firmenkunde an): Firmenkunde wird Kleinunternehmer-Einnahme mit roter Warnung; ausgewiesene Steuer nur im Speicher (belegData.kuFirma14c), writeBelegAsAdmin schreibt sie
// als ausgewiesene_steuer_cent an das Dokument (nie in steuer). Ohne lesbaren Betrag oder Tag bleibt der Beleg offen wie bisher (fail-closed).
export function mischsatzBKuAnwenden(belegData, payload, { firmaBuchen = false } = {}) {
  const teile = String(belegData.buchungstext || '').split(' · ').filter((t) => t !== '');
  if (!teile.includes(KU_STEUER_HINWEIS)) teile.push(KU_STEUER_HINWEIS);
  const firma = kuFirmenkunde(payload);
  if (firma && firmaBuchen === true) {
    const cent = kuAusgewiesenCent(payload);
    const w = kuFirma14cHinweis(cent, belegData.bezahlt_am);
    if (w) {
      if (!teile.includes(w)) teile.push(w);
      belegData.kuFirma14c = { ausgewiesene_steuer_cent: cent };
      belegData.buchungstext = teile.join(' · ');
      return { offen: false };
    }
  }
  if (firma) {
    if (!teile.includes(KU_FIRMA_HINWEIS)) teile.push(KU_FIRMA_HINWEIS);
    belegData.ust_unklar = true;
    delete belegData.kategorie;
    delete belegData.sachkonto;
  }
  belegData.buchungstext = teile.join(' · ');
  return { offen: firma };
}

// ---------------------------------------------------------------------------------------------
// Leser (fail-closed: jeder Fehler = aus/false)
// ---------------------------------------------------------------------------------------------
// Nur der Schalter (E7 und Vorprüfung): fehlt, nicht lesbar oder ungleich 'an' = aus.
export async function mischsatzBSchalterAn({ token, fetchFn, uid }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    return featureAktiv(configFuerKonto(configBereinigen(d ? d.daten : null), uid), FEATURE_MISCHSATZ_B) === true;
  } catch { return false; }
}
// Schalter UND Kern-Modus 'an' (env und config kern_max) UND bestätigtes Steuerprofil: nur dann schreibt der Worker den Steuerteil, auf den sich der Hinweis bezieht. Eine Unteranfrage.
export async function mischsatzBBereit({ env, token, fetchFn, uid }) {
  try {
    env = kernEnvFuerKonto(env, uid); // Testkonten: Kern 'an' (uid aus der geprüften Webhook-URL)
    if (envModus(env) !== 'an') return false;
    const fs = erzeugeSchicht({ token, fetchFn, budget: 3 });
    const pp = `users/${uid}/steuerprofil/aktuell`;
    const docs = await fs.batchGet([CONFIG_PFAD, pp]);
    const cfg = docs.get(CONFIG_PFAD) ? docs.get(CONFIG_PFAD).daten : null;
    if (featureAktiv(configFuerKonto(configBereinigen(cfg), uid), FEATURE_MISCHSATZ_B) !== true) return false;
    if (effektiverKernModus(env, cfg) !== 'an') return false;
    const roh = docs.get(pp) ? docs.get(pp).daten : null;
    return profilBereit(istObjekt(roh) && Array.isArray(roh.status_verlauf) ? roh : null);
  } catch { return false; }
}

// ---------------------------------------------------------------------------------------------
// Oberfläche der Integrationskarte (Paket 4b): Zustand für POST /webhook-settings action 'get' (fail-closed: jeder Fehler = kein Block)
// ---------------------------------------------------------------------------------------------
// Zustand der Freigabe einer Integration: 'gueltig' (aktuelle Fassung), 'veraltet' (etwas gespeichert, aber nicht gültig) oder 'keine'.
export function freigabeStand(bestaetigtAm, version) {
  if (freigabeGueltig(bestaetigtAm, version)) return 'gueltig';
  return (bestaetigtAm !== undefined && bestaetigtAm !== null && bestaetigtAm !== '') || (version !== undefined && version !== null && version !== '') ? 'veraltet' : 'keine';
}
// E7 mit Phase 2 W1: mischsatz_b und ku_firmenkunde (Kontenliste) mit EINER Lesung von config/features (dieselbe Anfrage wie mischsatzBSchalterAn). Fehler = beide aus.
export async function kuE7SchalterStand({ token, fetchFn, uid }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    const c = configFuerKonto(configBereinigen(d ? d.daten : null), uid);
    return { b: featureAktiv(c, FEATURE_MISCHSATZ_B) === true, kuFirma: featureAktiv(c, FEATURE_KU_FIRMENKUNDE) === true };
  } catch { return { b: false, kuFirma: false }; }
}
export const FEATURE_KU_FIRMENKUNDE = 'ku_firmenkunde';

// Beide Schalter mit EINER Lesung von config/features (fehlt, nicht lesbar, ungleich 'an' = aus).
export async function mischsatzSchalterStand({ token, fetchFn, uid }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    const c = configFuerKonto(configBereinigen(d ? d.daten : null), uid);
    return { a: featureAktiv(c, FEATURE_MISCHSATZ) === true, b: featureAktiv(c, FEATURE_MISCHSATZ_B) === true };
  } catch { return { a: false, b: false }; }
}
// Block `mischsatz` der Antwort von action 'get'. null = nichts anzeigen (kein Schalter an, andere Plattform). Mollie: nur Variante A (B gilt nur für Shopify). Shopify mit Schalter B:
// Stand der Freigabe, aktuelle Fassung (die App legt ihren Text darauf fest) und satzModus: 'plattform' nur, wenn Variante B wirklich greifen kann (Freigabe gültig UND Kern-Modus an
// UND bestätigtes Profil UND Feature plattform), sonst 'integration' (ein Satz je Integration, Mischbestellungen bleiben offen). plattformAn: async () => boolean, vom Aufrufer.
export async function mischsatzKartenBlock({ env, token, fetchFn, uid, plattform, felder, plattformAn }) {
  try {
    if (plattform !== 'shopify' && plattform !== 'mollie') return null;
    const s = await mischsatzSchalterStand({ token, fetchFn, uid });
    if (plattform === 'mollie') return s.a ? { aSchalterAn: true, bSchalterAn: false } : null;
    const f = istObjekt(felder) ? felder : {};
    // Gebucht wird Variante A und B nur im Zweig 'Shopify, Euro, Integrationssatz ungleich keine' (worker.js handleShopifyWebhook), und B nur, wenn A an ist (Gegenlesung M1):
    // sonst wirken beide nicht, die Karte zeigt nichts (nie "aufgeteilt nach Sätzen", wenn der eine Integrationssatz gilt).
    if (f.mwstSetting === 'keine' || !s.a) return null;
    if (!s.b) return { aSchalterAn: true, bSchalterAn: false };
    const freigabe = freigabeStand(f.bestaetigtAm, f.version);
    let satzModus = 'integration';
    if (freigabe === 'gueltig') {
      try { if (await mischsatzBBereit({ env, token, fetchFn, uid }) && await plattformAn()) satzModus = 'plattform'; } catch { satzModus = 'integration'; }
    }
    return { aSchalterAn: true, bSchalterAn: true, freigabe, freigabeVersion: MISCHSATZ_B_FREIGABE_VERSION, satzModus };
  } catch { return null; }
}
