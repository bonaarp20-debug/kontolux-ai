// regel/erstattung-korrektur.js: Integrationen Stufe 2b-I (Worker-Teil, Design docs/integrationen-analyse/S-stufe2b-design.md, Schritte S0 bis S3).
//
// 1. Erstattungen und Rückbuchungen der Plattformen als Korrekturbeleg (S2 Original finden, S3 Korrekturbeleg schreiben), hinter dem Schalter
//    erstattung_korrektur (config/features, fehlt oder nicht lesbar = aus; Zustimmung zur AGB-Fassung B; hängt am Kern). Aufrufer: writeBelegAsAdmin (worker.js)
//    mit belegData.erstattungInfo { art: 'erstattung'|'rueckbuchung', ref, bezugRef, abgeleiteteIds[] } (nur Erstattungen, typ 'rechnung_eingehend').
//    Ergebnis: zusätzliche Felder im SELBEN PATCH wie die Altfelder. Die Altfelder bleiben, wie der Worker sie heute schreibt (Beleg-Archiv, Kontoauszug-Abgleich
//    und Altansichten ändern sich nicht). Neu, nur mit Schalter:
//      erstattung: true, korrektur_art, plattform_ref (der Erstattung), datum (= Tag der Rückzahlung, damit rechnungsdatum und Drift-Wächter stimmen),
//      erstattung_status 'zugeordnet' | 'ohne_bezug' (+ erstattung_grund), ursprung_id (Beleg-ID des Originals)
//    und bei sicherem Original zusätzlich steuer (Korrekturbeleg v2 aus dem Kern, Steuerkern.migrationsPlan, dieselbe Form wie nach der Umstellung) samt
//    schema_version 2 und, falls die Rückzahlung in einen festgeschriebenen Zeitraum wirkt, nach_festschreibung.
//    Sicher heißt: Original (typ rechnung_ausgehend, gleiche Quelle, nicht gelöscht, nicht storniert, bezahlt, nicht später als die Erstattung) eindeutig gefunden,
//    Satz 19 oder 7 am Original, Status 'regel' am Tag des Originals und der Rückzahlung (Kleinunternehmer erst 2b-II, Entscheidung E2), keine Fremdwährung
//    (2b-II), und die Summe der Erstattungen bleibt unter dem Ursprungsentgelt. Alles andere: Markierung 'ohne_bezug' mit Grund, KEIN steuer, der Beleg bleibt
//    wie heute (die App führt den Nutzer später durch einen Zuordnungsdialog, S5). Webhooks lehnen nie ab: jeder Fehler hier ergibt die Markierung
//    'lesefehler' bzw. ohne Schalter nichts.
//    Rückbuchungen (Chargebacks): derselbe Weg mit korrektur_art 'rueckbuchung' und Kennzeichen 'rueckbuchung' (Ausgang des Streits offen, E3: kein Zeile 51).
//
// 2. Sofortsperre Fremdwährung (S0, Schalter fremdwaehrung_sperre): Einnahmen in Fremdwährung gelten als offen (ust_unklar), auch beim Kleinunternehmer;
//    die Sammelklärung (regel/klaerung.js) nimmt Belege mit Fremdwährungshinweis und markierte Erstattungen nicht an (klaerungSperren).
//
// Quellen der Zuordnung (S2, Reihenfolge, höchstens 3 Unteranfragen für das Original): 1. aus dem Dedup-Schlüssel des Originals abgeleitete Beleg-IDs
// (Mollie, Shopify, Digistore24 und CopeCart über die transaction_id), 2. plattform_daten.bezug.beleg_id (Feature plattform, schon mit Signatur geprüft),
// 3. Abfrage plattform_ref == bezugRef (Stripe, PayPal, Ablefy, Digistore24, CopeCart). Mehr als ein Treffer = mehrdeutig, nichts geraten.
// plattform_ref ist nicht signiert (Entscheidung E8): ein Client kann das Feld nur an eigenen Belegen setzen, die Prüfungen begrenzen den Schaden auf das eigene Konto.
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht, kodiereFelder, dekodiereFelder, schreibe } from './firestore.js';
import { legacyHash, steuerGueltig } from './drift.js';
import { sha256Hex } from './gemeinsam.js';
import {
  istObjekt, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, agbZustimmungAb, AGB_FASSUNG_RELEASE_B, listeAlle, kernOptionenFuerKontoLaden,
  FEATURE_ERSTATTUNG_KORREKTUR, FEATURE_FREMDWAEHRUNG_SPERRE, FEATURE_MISCHSATZ, FEATURE_FREMDWAEHRUNG, FEATURES_AGB_ERSTATTUNG, FEATURE_ERSTATTUNG_ANTEILIG,
} from './gemeinsam.js';
import { phase2SchalterAn } from './phase2-schalter.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';

export const ERSTATTUNG_ARTEN = Object.freeze(['erstattung', 'rueckbuchung']);
// Quellen der Plattform-Webhooks (gleich DATEV_WEBHOOK_QUELLEN in worker.js)
export const PLATTFORM_QUELLEN = Object.freeze(['stripe_webhook', 'mollie_webhook', 'digistore24_webhook', 'copecart_webhook', 'paypal_webhook', 'sumup_webhook', 'ablefy_webhook', 'shopify_webhook']);
// Zeitraum, den die Antwort GESPERRT der App nennt (periode_id): die Umsatzsteuer-Voranmeldung vor der EÜR, sonst der erste (sortiert). Nur IDs der Form ust-JJJJ-MM|Qn, euer-JJJJ-MM.
export const ersteFestePeriode = (liste) => { const l = [...liste].filter((x) => typeof x === 'string').sort(); return l.find((x) => x.startsWith('ust-')) || l[0] || null; };
// Gründe der Markierung 'ohne_bezug' (Wert erstattung_grund)
export const ERSTATTUNG_GRUENDE = Object.freeze(['daten_unvollstaendig', 'fremdwaehrung', 'kein_bezug', 'profil_fehlt', 'status_nicht_regel', 'nicht_gefunden', 'mehrdeutig',
  'original_nicht_bezahlt', 'original_nach_erstattung', 'original_satz_unklar', 'ueber_ursprungsentgelt', 'kern_summe', 'zeitraum_festgeschrieben', 'kern_lehnt_ab', 'drift', 'lesefehler', 'duplikat_erstattung', 'moegliches_duplikat',
  'aufteilung_offen', 'aufteilung_ungueltig', 'original_rabattzeile']); // Phase 2 W8 (nur mit Schalter erstattung_anteilig)

const TAG = /^\d{4}-\d{2}-\d{2}$/;
const istTag = (x) => typeof x === 'string' && TAG.test(x) && Steuerkern.istDatum(x);
const eur = (x) => { const c = Steuerkern.euroZuCent(typeof x === 'number' ? x : Number(x)); return Number.isSafeInteger(c) ? c : null; };

// Gleiche Erkennung wie istFremdwaehrungsText in worker.js (Text aus fremdwaehrungAnwenden; ein Test vergleicht beide)
export function istFremdwaehrungstext(text) {
  const t = String(text || '');
  return t.includes('Fremdwährung:') && t.includes('nicht in Euro umgerechnet');
}

// ---------------------------------------------------------------------------------------------
// Schalter (config/features, fail-closed). mitAgb: zusätzlich Zustimmung zur Fassung ab AGB_FASSUNG_RELEASE_B (eine Unteranfrage)
// ---------------------------------------------------------------------------------------------
export async function featureAnFuerKonto({ token, fetchFn, uid, name, mitAgb = false, beiFehler = null }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 1 });
    const d = await fs.get(CONFIG_PFAD);
    if (featureAktiv(configFuerKonto(configBereinigen(d ? d.daten : null), uid), name) !== true) return false;
    if (!mitAgb) return true;
    return (await agbZustimmungAb(uid, AGB_FASSUNG_RELEASE_B, { token, fetchFn })) === true;
  } catch (e) { if (typeof beiFehler === 'function') { try { beiFehler(e); } catch { /* nichts */ } } return false; }
}
export const erstattungKorrekturAn = (a) => featureAnFuerKonto({ ...a, name: FEATURE_ERSTATTUNG_KORREKTUR, mitAgb: FEATURES_AGB_ERSTATTUNG.includes(FEATURE_ERSTATTUNG_KORREKTUR) });
export const mischsatzAn = (a) => featureAnFuerKonto({ ...a, name: FEATURE_MISCHSATZ, mitAgb: false }); // Mischsatz A: fail-closed, ohne AGB-Bindung
export const fremdwaehrungSperreAn = (a) => featureAnFuerKonto({ ...a, name: FEATURE_FREMDWAEHRUNG_SPERRE, mitAgb: false });

// ---------------------------------------------------------------------------------------------
// S0: Fremdwährung als offen kennzeichnen. Rein; ändert belegData nur bei Einnahmen mit dem Fremdwährungshinweis im Buchungstext.
// ust_unklar liest der Kern als UNBEKANNT (ust_unklar_datev, steuerkern/beleg.js), auch beim Kleinunternehmer (dort sonst A_KU mit dem Fremdbetrag als Euro, Fund F1).
// Beim Kleinunternehmer fällt dazu die Kategorie (Einnahmen steuerfrei) weg: der Beleg zählt in keiner Summe, bis die Umrechnung kommt (2b-II).
// ---------------------------------------------------------------------------------------------
// Hinweis für den Nutzer (Korrekturrunde M3): der Kern zeigt für ust_unklar nur "Steuerfall nicht gewählt". Der Buchungstext nennt den wahren Grund. Er nennt weder DATEV noch Steuerbegriffe.
const FREMD_CODE = /Fremdwährung: [\d.,]+ ([A-Z0-9]{3,8}),/;
export function fremdwaehrungHinweis(belegData) {
  const m = FREMD_CODE.exec(String(belegData.buchungstext || ''));
  const w = m ? m[1] : 'Fremdwährung';
  return belegData.typ === 'rechnung_ausgehend'
    ? `Einnahme in ${w}: nicht in Euro umgerechnet. Der Beleg zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.`
    : `Erstattung in ${w}: nicht in Euro umgerechnet. Sie zählt vorerst nicht in Gewinn und Umsatz, bis die Umrechnung verfügbar ist.`;
}
// Einnahmen (Fund F1) UND Plattform-Erstattungen (Korrekturrunde M1: beim Kleinunternehmer sonst Kz 183 mit dem Fremdbetrag als Euro) in Fremdwährung gelten als offen.
// Bei Erstattungen bleiben Satz und Konto unverändert (kein Satz, keine Kategorie), nur ust_unklar kommt dazu.
export function fremdwaehrungSperren(belegData) {
  if (!istObjekt(belegData) || !istFremdwaehrungstext(belegData.buchungstext)) return false;
  const einnahme = belegData.typ === 'rechnung_ausgehend';
  if (!einnahme && !(belegData.typ === 'rechnung_eingehend' && PLATTFORM_QUELLEN.includes(belegData.quelle))) return false;
  belegData.ust_unklar = true;
  if (einnahme) {
    belegData.mwst_satz = 'keine';
    delete belegData.kategorie;
    delete belegData.sachkonto;
  }
  const h = fremdwaehrungHinweis(belegData);
  if (!String(belegData.buchungstext || '').includes(h)) belegData.buchungstext = `${belegData.buchungstext} · ${h}`;
  return true;
}

// Sperren der Sammelklärung aus config/features: { fremdwaehrung, erstattung } oder null, wenn beides aus ist (dann bleibt alles wie heute).
export function klaerungSperren(config, uid) {
  const c = configFuerKonto(config, uid);
  // Stufe 2b-II (W6): auch mit dem Schalter fremdwaehrung gilt die Sperre (vorläufige Belege tragen den Fremdbetrag in den Altfeldern und dürfen nie als Euro geklärt werden)
  const f = featureAktiv(c, FEATURE_FREMDWAEHRUNG_SPERRE) === true || featureAktiv(c, FEATURE_FREMDWAEHRUNG) === true;
  const e = featureAktiv(c, FEATURE_ERSTATTUNG_KORREKTUR) === true;
  return f || e ? { fremdwaehrung: f, erstattung: e } : null;
}
// Code der Sperre für einen Beleg (Altfelder), sonst null. fremdwaehrung: jeder Plattformbeleg mit dem Hinweis (Einnahme wie Erstattung: der Fremdbetrag
// würde als Euro in Umsatzsteuer oder Vorsteuer laufen). erstattung: von diesem Weg markierte Erstattung ohne Korrekturbeleg (nur über den Zuordnungsdialog, S5).
export function klaerungSperrCode(d, sperren) {
  if (!istObjekt(d)) return null;
  // Gegenlesung AR N4: ein Beleg mit nicht endgültigem fremd (vorläufig, Mischsatz, Klärung, nicht unterstützt) trägt den Fremdbetrag in den Altfeldern und wird NIE als Euro geklärt, auch nicht
  // nach einem Notaus (beide Schalter aus, sperren null). Ohne Feld fremd (Schalter nie an gewesen) ändert das nichts. Der Hinweistext allein sperrt weiter nur mit dem Schalter.
  if (PLATTFORM_QUELLEN.includes(d.quelle) && istObjekt(d.fremd) && typeof d.fremd.status === 'string' && d.fremd.status !== 'endgueltig') return 'fremdwaehrung';
  if (!istObjekt(sperren)) return null;
  if (sperren.fremdwaehrung && PLATTFORM_QUELLEN.includes(d.quelle) && istFremdwaehrungstext(d.buchungstext)) return 'fremdwaehrung';
  if (sperren.erstattung && d.erstattung === true && !istObjekt(d.steuer)) return 'erstattung';
  return null;
}

// S4 (DATEV): ist der Steuerteil ein Korrekturbeleg aus einer zugeordneten Plattform-Erstattung (Worker-Webhook oder Umstellung)? Solche Belege tragen das Altfeld
// bezahlt: true (die Erstattung ist als Geldabfluss gebucht) und gehören trotzdem in den Korrekturweg B-1 (Gegenbuchung mit dem Satz aus dem Beleg).
export function istPlattformErstattungKorrektur(steuer) {
  return istObjekt(steuer) && steuer.beleg_art === 'gutschrift_erteilt' && istObjekt(steuer.migration) && Array.isArray(steuer.migration.flags) && steuer.migration.flags.includes('plattform_erstattung');
}

// Korrekturrunde N3: vom Webhook-Weg geschrieben (herkunft.weg ist die Quelle), nicht aus der Umstellung. Solche Belege bucht der Export auch bei ausgeschaltetem Schalter über B-1.
export function istWebhookErstattungKorrektur(steuer) {
  return istPlattformErstattungKorrektur(steuer) && !(istObjekt(steuer.herkunft) && steuer.herkunft.weg === 'migration');
}

// ---------------------------------------------------------------------------------------------
// S2 + S3
// ---------------------------------------------------------------------------------------------
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const nichtGeloescht = (d) => d.deleted !== true && d.storniert !== true;
const abfrage = (feld, wert, limit) => ({ from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: wert } } }, limit });
const tagVon = (d) => (istTag(d.bezahlt_am) ? d.bezahlt_am : (istTag(d.datum) ? d.datum : Steuerkern.tagVonZeit(d.createdAt)));
const wegVon = (quelle) => String(quelle || 'unbekannt').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40) || 'unbekannt';

// Ist das Dokument ein mögliches Original (Identität, noch ohne Betrags- und Satzprüfung)?
function istOriginalKandidat(daten, quelle) {
  return istObjekt(daten) && daten.typ === 'rechnung_ausgehend' && daten.quelle === quelle && nichtGeloescht(daten);
}

// Original suchen: { id, daten } | { grund }. Nie raten: bei mehr als einem Treffer 'mehrdeutig'.
export async function originalFinden(fs, uid, info, quelle, weitereIds = []) {
  const ids = [...new Set([...(Array.isArray(info.abgeleiteteIds) ? info.abgeleiteteIds : []), ...weitereIds])].filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(x)).slice(0, 3);
  for (const id of ids) {
    const d = await fs.get(dokPfad(uid, id));
    if (d && istOriginalKandidat(d.daten, quelle)) return { id, daten: d.daten };
  }
  if (typeof info.bezugRef !== 'string' || !info.bezugRef) return { grund: 'nicht_gefunden' };
  const treffer = (await fs.runQuery(`users/${uid}`, abfrage('plattform_ref', info.bezugRef, 20)))
    .filter((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && istOriginalKandidat(t.daten, quelle));
  if (treffer.length > 1) return { grund: 'mehrdeutig' };
  if (treffer.length === 1) return { id: String(treffer[0].pfad).split('/').pop(), daten: treffer[0].daten };
  return { grund: 'nicht_gefunden' };
}

// Frühere Erstattungen zu diesem Original ({ id, daten }). Eine Unteranfrage.
async function fruehereErstattungen(fs, uid, origId, selbstId) {
  const l = await fs.runQuery(`users/${uid}`, abfrage('ursprung_id', origId, 100));
  const alle = l.filter((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && String(t.pfad).split('/').pop() !== selbstId && t.daten.typ === 'rechnung_eingehend' && nichtGeloescht(t.daten))
    .map((t) => ({ id: String(t.pfad).split('/').pop(), daten: t.daten }));
  // B15 M1: ein zurückgezogener Berichtsbeleg (beleg_pb_ mit Storno-Gegenbeleg beleg_pbs_) zählt nicht als frühere Erstattung (Duplikat und Summe über dem Original), sonst bleibt die Neu-Buchung hängen
  const weg = await stornierteBerichtIds(fs, uid, alle.map((f) => f.id));
  return weg.size ? alle.filter((f) => !weg.has(f.id)) : alle;
}

// B15: IDs aus ids (beleg_pb_...), zu denen ein lebender Storno-Gegenbeleg beleg_pbs_ besteht (ein als gelöscht markierter Gegenbeleg zählt nicht: das Original gilt wieder). Eine Sammelabfrage.
export async function stornierteBerichtIds(fs, uid, ids) {
  const bb = [...new Set(ids)].filter((id) => /^beleg_pb_[0-9a-f]{32}$/.test(id));
  if (!bb.length || typeof fs.batchGet !== 'function') return new Set();
  const sids = await Promise.all(bb.map(async (id) => 'beleg_pbs_' + (await sha256Hex([uid, id, 'storno'].join('|'))).slice(0, 32)));
  const docs = await fs.batchGet(sids.map((i) => `users/${uid}/dokumente/${i}`));
  return new Set(bb.filter((id, n) => { const d = docs.get(`users/${uid}/dokumente/${sids[n]}`); return d && !(istObjekt(d.daten) && d.daten.deleted === true); }));
}

// AV-M2: dieselbe Erstattung (gleiche plattform_ref) darf nicht zweimal die Umsatzsteuer mindern. Hat ein anderer Beleg mit derselben Referenz und derselben Art schon einen Bezug zu einem Original (ursprung_id
// oder Korrekturbeleg), ist die neue Zuordnung ein Duplikat (Altfälle stammen aus der Zeit vor der Dedup-Korrektur). Nur bei Stripe und Mollie ist die Referenz die ID der einzelnen Erstattung (re_...);
// bei den anderen Plattformen kann sie die Zahlung bezeichnen (Digistore24 und CopeCart: transaction_id für Erstattung und Rückbuchung), dort gilt zusätzlich gleicher Betrag und gleicher Zahltag.
// Ohne plattform_ref gibt es keine sichere Erkennung (gleicher Betrag am selben Tag kann zwei echte Teilerstattungen sein).
export const GRUND_DUPLIKAT = 'duplikat_erstattung';
export const GRUND_MOEGLICHES_DUPLIKAT = 'moegliches_duplikat';
// Entscheidung AZ (A-2): PayPal und Shopify gehören dazu. Ihre Webhooks schreiben als plattform_ref die ID der EINZELNEN Erstattung (PayPal: resource.id der Erstattung, worker.js refunds-Weg; Shopify:
// refund_<id>), nicht die der Zahlung oder Bestellung. Dieselbe Referenz und Art heißt dort dieselbe Erstattung (auch bei abweichendem Tag oder Betrag). Digistore24 und CopeCart (transaction_id der
// Zahlung für Erstattung und Rückbuchung), SumUp und Ablefy bleiben streng (Referenz plus Betrag plus Zahltag, mit Rückfrage als Ausweg).
const REF_JE_ERSTATTUNG = Object.freeze(['stripe_webhook', 'mollie_webhook', 'paypal_webhook', 'shopify_webhook']);
// Einstufung: 'sicher' (Stripe/Mollie, gleiche Referenz und Art: dieselbe Erstattung), 'gleiche_ref' (strenge Plattform: gleiche Referenz, Art, Betrag und Zahltag: wahrscheinlich dieselbe, aber auch
// zwei echte gleich hohe Teilerstattungen derselben Zahlung möglich), 'ohne_ref' (A-1: eine der beiden ohne Referenz, gleiche Art, gleicher Betrag, gleicher Zahltag; nur bei früheren Erstattungen
// desselben Originals, echte Altfälle haben keine plattform_ref). null: kein Verdacht. Der stärkste Befund gewinnt.
export function einstufungDuplikat(ref, quelle, andere, { art, betragCent, tag, mitOhneRef = false }) {
  const hatRef = typeof ref === 'string' && ref !== '';
  const streng = !REF_JE_ERSTATTUNG.includes(quelle);
  const gleichArt = (d) => (d.korrektur_art || 'erstattung') === art;
  const gleichBetragTag = (d) => eur(d.betrag) === betragCent && d.bezahlt_am === tag;
  let ergebnis = null;
  for (const d of andere) {
    if (!istObjekt(d) || !gleichArt(d)) continue;
    const dRef = typeof d.plattform_ref === 'string' && d.plattform_ref !== '';
    if (hatRef && dRef && d.plattform_ref === ref) {
      if (!streng) return 'sicher';
      if (gleichBetragTag(d)) ergebnis = 'gleiche_ref';
    } else if (mitOhneRef && (!hatRef || !dRef) && gleichBetragTag(d)) ergebnis = ergebnis || 'ohne_ref';
    // Nachlesung BS Hinweis 1: ein Webhook trifft nach einer Bericht-Korrektur zum selben Original ein, die eine andere Kennung trägt (etwa eine falsche, vom Nutzer eingetragene) und denselben Betrag hat.
    // Die Kennung allein erkennt das nicht; es ist ein mögliches Duplikat (Rückfrage), keine stille zweite Minderung. Zwei Bericht-Korrekturen untereinander bleiben wie bisher.
    else if (hatRef && dRef && d.plattform_ref !== ref && PLATTFORM_QUELLEN.includes(quelle) && String(d.quelle || '').startsWith('plattformbericht_') && eur(d.betrag) === betragCent) ergebnis = ergebnis || 'bericht_andere_ref';
  }
  return ergebnis;
}
// Kompatibel: wahr bei jedem Verdacht (alte Signatur)
export const istDuplikatErstattung = (ref, quelle, andere, opt) => einstufungDuplikat(ref, quelle, andere, opt) !== null;
// Wirkung je Modus: 'hart' (Webhook und Nachbau: wie bisher, nur sichere und gleiche_ref-Fälle, ohne_ref wird ignoriert), 'rueckfrage' (Nutzeraktion ohne Bestätigung), 'bestaetigt' (duplikat_bestaetigt: true,
// nur 'sicher' bleibt eine Ablehnung). Ergebnis: null | GRUND_DUPLIKAT | GRUND_MOEGLICHES_DUPLIKAT.
export function duplikatEntscheid(einstufung, modus) {
  if (einstufung === 'sicher') return GRUND_DUPLIKAT;
  if (modus === 'hart') return einstufung === 'gleiche_ref' ? GRUND_DUPLIKAT : einstufung === 'bericht_andere_ref' ? GRUND_MOEGLICHES_DUPLIKAT : null; // Hinweis 1 der Nachlesung BS: Rückfrage über „Erstattung zuordnen“
  if (modus === 'bestaetigt') return null;
  return einstufung ? GRUND_MOEGLICHES_DUPLIKAT : null;
}
export async function doppelteErstattungMitRef(fs, uid, { ref, quelle, art, betragCent, tag }, selbstId) {
  if (typeof ref !== 'string' || !ref) return null; // Einstufung (null = kein Verdacht)
  const l = await fs.runQuery(`users/${uid}`, abfrage('plattform_ref', ref, 20));
  const kand = l.filter((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && String(t.pfad).split('/').pop() !== selbstId && istObjekt(t.daten) && t.daten.typ === 'rechnung_eingehend' && nichtGeloescht(t.daten)
    && (typeof t.daten.ursprung_id === 'string' || (istObjekt(t.daten.steuer) && t.daten.steuer.beleg_art === 'gutschrift_erteilt')));
  // B15 S-1: ein zurückgezogener Berichts-Korrekturbeleg (Storno-Gegenbeleg vorhanden) zählt nicht als frühere Erstattung mit dieser Referenz, sonst scheitert die manuelle Zuordnung ohne Ausweg
  const weg = await stornierteBerichtIds(fs, uid, kand.map((t) => String(t.pfad).split('/').pop()));
  const andere = kand.filter((t) => !weg.has(String(t.pfad).split('/').pop())).map((t) => t.daten);
  return einstufungDuplikat(ref, quelle, andere, { art, betragCent, tag });
}

// Rückbuchung: Ausgang des Streits offen (Korrekturrunde, E3). Text im Buchungstext, bis der Kern einen Hinweis kennt (2b-II).
export const HINWEIS_RUECKBUCHUNG = 'Streit offen: bitte nach Abschluss prüfen.';

// Korrekturrunde H1: Prüft den neuen Korrekturbeleg so, wie der Kern es tut (Steuerkern.alleWirkungen über Original, frühere Korrekturbelege und den neuen Beleg).
// Ohne die Kern-Option plattform_erstattung begrenzt der Kern das NETTO aller Korrekturen exakt auf das Netto des Originals und rundet jede Erstattung einzeln aus ihrem Brutto; bei
// Teilerstattungen bis zur vollen Summe (50 + 50 auf 100, 33,33 + 33,33 + 33,34) schließt er den letzten Teil aus (korrektur_summe_ueber_original), dann fehlen Minderung und Kz 183.
// In dem Fall schreibt der Worker KEINEN Korrekturbeleg, sondern markiert 'ohne_bezug' (Grund 'kern_summe').
// Stufe 2b-II (W4, AL M1): mit den Kern-Optionen des Kontos (optionen, vorher {}): plattform_erstattung (K9 Restbetragsregel: der letzte Teil nimmt den Rest, die Summe der Minderungen ist
// das Original auf den Cent; K10 Kleinunternehmer-Erstattung) und fremdwaehrung (K8: EÜR mit dem tatsächlichen Abfluss). Kleinunternehmer-Korrekturen (Steuerfall A_KU) haben keine
// USt-Minderung: angenommen werden sie, wenn Kz 183 berechnet ist; die Vermerke ku_umsatz_minderung und ku_umsatz_ueberhang (Status 'information') sind erlaubt, alles andere nicht.
const KU_VERMERKE = Object.freeze(['ku_umsatz_minderung', 'ku_umsatz_ueberhang']);
export function kernNimmtKorrekturAn({ profil, origId, origDaten, fruehere, docId, steuer, optionen = {} }) {
  try {
    const opt = istObjekt(optionen) ? optionen : {};
    const belege = [Steuerkern.belegFuerKern({ ...origDaten, id: origId }, profil, opt).beleg];
    for (const f of fruehere) if (f.daten.schema_version === 2 && istObjekt(f.daten.steuer)) belege.push(Steuerkern.belegFuerKern({ ...f.daten, id: f.id }, profil, opt).beleg);
    belege.push({ schema_version: 2, id: docId, steuer });
    if (belege.some((b) => !b)) return false;
    const ids = new Set(belege.slice(1).map((b) => b.id));
    const ws = Steuerkern.alleWirkungen(belege, profil, opt);
    const eigene = ws.filter((w) => w.beleg_id === docId);
    const ku = (b) => istObjekt(b) && istObjekt(b.steuer) && b.steuer.steuerfall === 'A_KU';
    const zugelassen = (w) => !w.status || w.status === 'berechnet' || (w.status === 'information' && KU_VERMERKE.includes(w.rolle) && ku(belege.find((b) => b.id === w.beleg_id)));
    if (ws.some((w) => ids.has(w.beleg_id) && !zugelassen(w))) return false;
    // PHASE2 (K2.3 K20-B): mit plattform_erstattung mindert der Kern bei Regelbesteuerung Kz 112/140 (w.k20b) statt Kz 183; beides ist die EÜR-Wirkung der Rückzahlung
    const euerKz183 = eigene.some((w) => w.welt === 'euer' && w.status === 'berechnet' && (w.kz === 183 || w.k20b === true));
    if (steuer && steuer.steuerfall === 'A_KU') return euerKz183 && !eigene.some((w) => w.welt === 'ust' && w.status === 'berechnet');
    return eigene.some((w) => w.welt === 'ust' && w.rolle === 'minderung' && w.status === 'berechnet') && euerKz183;
  } catch { return false; }
}

// ---------------------------------------------------------------------------------------------
// Stufe 2b-II (W4): Erstattungen in Fremdwährung (Datenvertrag Y 2.3)
// ---------------------------------------------------------------------------------------------
// Erstattung in Fremdwährung: { waehrung, betrag_cent (1/100 der Währungseinheit), abfluss_cent (tatsächlich abgeflossener Euro-Betrag laut Plattform) | null }.
// Quelle: belegData.fremdInfo (Webhook, von fremdwaehrungAnwenden vorgemerkt, abfluss_euro_cent von der Plattform) oder das Feld fremd am Beleg (Zuordnung, Nachbau).
const istCentPos = (x) => Number.isSafeInteger(x) && x > 0;
export function fremdErstattungAus(q) {
  if (!istObjekt(q) || !/^[A-Z]{3}$/.test(String(q.waehrung)) || q.waehrung === 'EUR' || !istCentPos(q.betrag_cent)) return null;
  const abfluss = istObjekt(q.plattform) && istCentPos(q.plattform.euro_brutto_cent) ? q.plattform.euro_brutto_cent : (istCentPos(q.abfluss_euro_cent) ? q.abfluss_euro_cent : null);
  return { waehrung: q.waehrung, betrag_cent: q.betrag_cent, abfluss_cent: abfluss };
}
// Feld fremd an der Erstattung: Betrag in der Währung, Kursregel 'ursprungskurs' (Kurs des Verkaufs, J3 10 b), Abfluss als plattform.euro_brutto_cent. Kein kurs_quelle: der Kern
// prüft Erstattungen nicht wie Einnahmen (K5), er liest nur das Feld fremd am Original (K8).
export function fremdFeldErstattung(fe, orig = null, rz = null) {
  const o = orig && istObjekt(orig.fremd) ? orig.fremd : null;
  return {
    version: 1, waehrung: fe.waehrung, betrag_cent: fe.betrag_cent, art: 'brutto', kurs: o && typeof o.kurs === 'string' ? o.kurs : null, kurs_regel: 'ursprungskurs',
    ...(o && typeof o.kurs_monat === 'string' ? { kurs_monat: o.kurs_monat } : {}), ...(rz ? { euro_cent: rz.betrag_cent } : {}),
    ...(istCentPos(fe.abfluss_cent) ? { plattform: { euro_brutto_cent: fe.abfluss_cent } } : {}),
  };
}
const betragText = (cent) => (cent / 100).toFixed(2).replace('.', ',');
// Buchungstext der Erstattung nach der Zuordnung: ohne die Fremdwährungs-Hinweise (sonst hielte jeder die Erstattung weiter für nicht umgerechnet), mit der Rechnung
export function buchungstextErstattungFremd(text, fe, orig, betragCent, abflussCent, abflussGemeldet) {
  const monat = orig && istObjekt(orig.fremd) && typeof orig.fremd.kurs_monat === 'string' ? orig.fremd.kurs_monat : null;
  const teile = String(text || '').split(' · ').filter((t) => t !== '')
    .filter((t) => !(t.startsWith('Fremdwährung:') && t.includes('nicht in Euro umgerechnet')))
    .filter((t) => !(t.startsWith('Erstattung in ') && t.includes('nicht in Euro umgerechnet')));
  teile.push(`Erstattung ${betragText(fe.betrag_cent)} ${fe.waehrung} zum Kurs des Verkaufs${monat ? ` (${monat})` : ''}: Minderung ${betragText(betragCent)} EUR, abgeflossen ${betragText(abflussCent)} EUR${abflussGemeldet ? '' : ' (Abfluss in Euro nicht gemeldet, mit dem Kurs des Verkaufs gerechnet)'}`);
  return teile.join(' · ');
}

// Kern-Optionen des Kontos, wenn erstattung_korrektur für dieses Konto gilt (Schalter an, kern_max nicht aus, Zustimmung zur AGB-Fassung): { an: true, optionen } sonst { an: false }.
// Dieselbe Entscheidung wie erstattungKorrekturAn, dazu die Optionen plattform_erstattung (K9 bis K11) und fremdwaehrung (K8) für den Kern (AL M1: bisher {}). Wirft nie.
export async function kontoKern({ token, fetchFn, uid, fs: schicht = null }) {
  try {
    const fs = schicht || erzeugeSchicht({ token, fetchFn, budget: 4 });
    const d = await fs.get(CONFIG_PFAD);
    const config = configFuerKonto(configBereinigen(d ? d.daten : null), uid);
    if (featureAktiv(config, FEATURE_ERSTATTUNG_KORREKTUR) !== true) return { an: false };
    const optionen = await kernOptionenFuerKontoLaden(uid, config, { fs });
    return optionen.regeln.plattform_erstattung === true ? { an: true, optionen } : { an: false };
  } catch { return { an: false }; }
}

// Gemeinsamer Kern von S3, der Nutzeraktion erstattung_zuordnen und des Nachbaus nach dem Kursnachtrag: baut den Korrekturbeleg zu einem festen Original.
// in: { fs, uid, profil, docId, tag, cent, art, bezugRef, orig {id, daten}, erst (Altfelder der Erstattung), felder (REST-Felder der Erstattung, mit datum) , zeit, basis,
//       optionen (Kern-Optionen des Kontos), fremdErst (fremdErstattungAus, nur mit Option fremdwaehrung) }
// Ergebnis { grund } oder { zusatz, steuer, overrides, entfernen }. Alle Prüfungen ab "Original bezahlt" stehen hier an einer Stelle.
// Mit Option plattform_erstattung: Kleinunternehmer (Original und Rückzahlung im Status ku, Steuerfall A_KU, K10) statt Grund status_nicht_regel.
// Mit Option fremdwaehrung und fremdErst: Erstattung in Fremdwährung gegen ein Original mit fremd.status 'endgueltig': Minderung = Ursprungsanteil (K8, der letzte Teil nimmt den Rest),
// steuer.rueckzahlung.abfluss_cent = Abfluss laut Plattform (fehlt er: gleich dem Ursprungsanteil), Altfeld betrag = Abfluss (Y 2.3); overrides trägt die geänderten Altfelder.
// Phase 2 W8 (P4, Schalter erstattung_anteilig): Original mit 19 und 7 % (Kern-Beleg A_INLAND_19/7, Positionen nur 1900/700, ohne Fremdwährung). Ergebnis: steuer des Kern-Belegs oder null.
const ANTEIL_SAETZE = [1900, 700];
export function mehrsatzOriginal(od, origId, profil, opt) {
  try {
    if (!istObjekt(od) || (istObjekt(od.fremd) && Steuerkern.fremdGueltig(od.fremd)) || istFremdwaehrungstext(od.buchungstext)) return null;
    if (!['19', '7', 'gemischt'].includes(String(od.mwst_satz === undefined || od.mwst_satz === null ? '' : od.mwst_satz).trim())) return null;
    const ks = Steuerkern.belegFuerKern({ ...od, id: origId }, profil, opt).beleg?.steuer;
    if (!istObjekt(ks) || !['A_INLAND_19', 'A_INLAND_7'].includes(ks.steuerfall) || !Array.isArray(ks.positionen)) return null;
    if (ks.positionen.some((p) => !istObjekt(p) || !ANTEIL_SAETZE.includes(p.satz_bp) || !Number.isSafeInteger(p.netto_cent) || !Number.isSafeInteger(p.ust_cent) || p.netto_cent < 0 || p.ust_cent < 0)) return null;
    return new Set(ks.positionen.map((p) => p.satz_bp)).size > 1 ? ks : null;
  } catch { return null; }
}
// Integration (Kern-Hinweis CS H-2): Original mit 19 und 7 % und einer negativen Position (Rabattzeile). Der Kern teilt dann nicht auf (korrekturVorschlag null);
// statt „keinen Steuersatz“ eigener Grund original_rabattzeile mit Weg (selbst erfassen, App-Text). Nur mit Schalter erstattung_anteilig.
export function mehrsatzMitRabatt(od, origId, profil, opt) {
  try {
    if (!istObjekt(od) || (istObjekt(od.fremd) && Steuerkern.fremdGueltig(od.fremd))) return false;
    const ks = Steuerkern.belegFuerKern({ ...od, id: origId }, profil, opt).beleg?.steuer;
    if (!istObjekt(ks) || !['A_INLAND_19', 'A_INLAND_7'].includes(ks.steuerfall) || !Array.isArray(ks.positionen)) return false;
    const ps = ks.positionen.filter(istObjekt);
    return new Set(ps.map((p) => p.satz_bp)).size > 1 && ps.some((p) => (Number.isSafeInteger(p.netto_cent) && p.netto_cent < 0) || (Number.isSafeInteger(p.ust_cent) && p.ust_cent < 0));
  } catch { return false; }
}
// Aufteilung aus der Bestätigung des Nutzers: { verteilung: 'brutto_anteil' } oder { verteilung: 'positionen', positionen: [{ satz_bp, brutto_cent }] } (Satz statt Index: der erste Posten des Satzes)
function vorschlagAusAufteilung(ks, cent, a, fruehere) {
  if (a.verteilung === 'brutto_anteil') return Steuerkern.korrekturVorschlag(ks, cent, { verteilung: 'brutto_anteil', fruehere });
  if (a.verteilung !== 'positionen' || !Array.isArray(a.positionen) || !a.positionen.length) return null;
  const positionen = [];
  for (const w of a.positionen) {
    const index = istObjekt(w) ? ks.positionen.findIndex((p) => p.satz_bp === w.satz_bp) : -1;
    if (index < 0) return null;
    positionen.push({ index, brutto_cent: w.brutto_cent });
  }
  return Steuerkern.korrekturVorschlag(ks, cent, { verteilung: 'positionen', positionen, fruehere });
}

// A6b (gemeinsam neu aufteilen, regel/erstattung-zuordnen.js): fruehereAnpassen { ohne: [IDs], ersetze: { ID: neue Daten } } ändert die Liste der früheren Erstattungen zu diesem Original:
// ohne = die zweite Erstattung zählt beim Bau der ersten nicht mit (Rest je Satz ohne beide); ersetze = beim Bau der zweiten zählt die erste mit ihrem NEUEN Steuerteil (Summenprobe über alle).
export function fruehereAnwenden(liste, anpassen) {
  if (!istObjekt(anpassen)) return liste;
  const ohne = new Set(Array.isArray(anpassen.ohne) ? anpassen.ohne : []);
  const ersetze = istObjekt(anpassen.ersetze) ? anpassen.ersetze : {};
  return liste.filter((f) => !ohne.has(f.id)).map((f) => (Object.hasOwn(ersetze, f.id) && istObjekt(ersetze[f.id]) ? { id: f.id, daten: ersetze[f.id] } : f));
}
export async function korrekturBauen({ fs, uid, profil, docId, tag, cent, art, bezugRef, orig, erst, felder, zeit, basis, optionen = {}, fremdErst = null, duplikatModus = 'hart', anteilig = null, vonHand = false, fruehereAnpassen = null }) {
  const od = orig.daten;
  // Phase 2 W6 (K3, BP 3.6, E-K3-4 b): ein Teil einer aufgeteilten Bestellung (klaerung_gruppe, jeder Wert) wird nicht automatisch gemindert, bis P4 die Zuordnung je Teil kann.
  // Sonst träfe eine Teilerstattung des Gutschein-Teils die 19-%-Ware (zu niedrige Umsatzsteuer). Die Erstattung bleibt ohne Bezug (Umsatzsteuer zu hoch, nie zu niedrig).
  if (istObjekt(od) && Object.hasOwn(od, 'klaerung_gruppe')) return { grund: 'original_satz_unklar' };
  // Gegenlesung CU H-3: Global-e „Ja“ bzw. W9 an Global-e setzt den Betrag auf die Zahlung von Global-e; eine Shopify-Erstattung (Kundenpreis) passt dann nicht zum Original.
  // Nicht automatisch mindern: die Erstattung bleibt ohne Bezug (Umsatzsteuer eher zu hoch, nie zu niedrig); Weg: Zuordnung von Hand (erstattung_zuordnen) mit dem Betrag von Global-e.
  if (!vonHand && istObjekt(od) && istObjekt(od.global_e) && ['ja', 'ausland_ware'].includes(od.global_e.status)) return { grund: 'original_satz_unklar' };
  const opt = istObjekt(optionen) ? optionen : {};
  const kuErlaubt = istObjekt(opt.regeln) && opt.regeln.plattform_erstattung === true;
  // W8: nur mit Schalter (anteilig gesetzt) und nur bei einem Original mit mehreren Sätzen; sonst der bisherige Weg unverändert
  const mehr = istObjekt(anteilig) && !fremdErst ? mehrsatzOriginal(od, orig.id, profil, opt) : null;
  if (istObjekt(anteilig) && !fremdErst && !mehr && mehrsatzMitRabatt(od, orig.id, profil, opt)) return { grund: 'original_rabattzeile' }; // CS H-2
  if (od.bezahlt !== true) return { grund: 'original_nicht_bezahlt' };
  const origTag = tagVon(od);
  if (!istTag(origTag) || origTag > tag) return { grund: 'original_nach_erstattung' };
  const of = istObjekt(od.fremd) ? od.fremd : null;
  if (fremdErst) {
    // Erstattung in Fremdwährung: das Original muss mit demselben Kurs endgültig umgerechnet sein
    if (!of) return { grund: 'fremdwaehrung' };
    if (of.status === 'vorlaeufig_kurs_fehlt') return { grund: 'kurs_offen' };
    if (!Steuerkern.fremdGueltig(of) || of.waehrung !== fremdErst.waehrung || of.kurs_quelle !== 'bmf_monat' || of.status !== 'endgueltig' || typeof of.kurs !== 'string' || eur(od.betrag) !== of.euro_cent) return { grund: 'original_satz_unklar' };
  } else if (of && Steuerkern.fremdGueltig(of)) {
    return { grund: 'fremdwaehrung' }; // Erstattung in Euro zu einem Verkauf in Fremdwährung: nicht gerechnet
  }
  const satz = String(od.mwst_satz === undefined || od.mwst_satz === null ? '' : od.mwst_satz).trim();
  const ku = satz === 'keine' && kuErlaubt;
  let ks = mehr;
  if (!mehr) {
  if (!ku && ((satz !== '19' && satz !== '7') || istFremdwaehrungstext(od.buchungstext))) return { grund: 'original_satz_unklar' };
  if (ku && istFremdwaehrungstext(od.buchungstext)) return { grund: 'original_satz_unklar' };
  // Korrekturrunde N1: mehrere Steuersätze der Plattform am Original (Shopify 19 und 7 %) oder abweichender Kern-Beleg: kein Satz geraten
  const ps = istObjekt(od.plattform_daten) && istObjekt(od.plattform_daten.plattform_steuer) ? od.plattform_daten.plattform_steuer.saetze : null;
  if (Array.isArray(ps) && new Set(ps).size > 1) return { grund: 'original_satz_unklar' };
  let kernOrig = null;
  try { kernOrig = Steuerkern.belegFuerKern({ ...od, id: orig.id }, profil, opt).beleg; } catch { kernOrig = null; }
  ks = kernOrig && kernOrig.steuer;
  if (ku) {
    if (!ks || ks.steuerfall !== 'A_KU') return { grund: 'original_satz_unklar' };
  } else if (!ks || !['A_INLAND_19', 'A_INLAND_7'].includes(ks.steuerfall) || (Array.isArray(ks.positionen) && new Set(ks.positionen.map((p) => p.satz_bp)).size > 1)
    || (ks.steuerfall === 'A_INLAND_19') !== (satz === '19')) return { grund: 'original_satz_unklar' };
  }
  // Status am Tag des Originals und am Tag der Rückzahlung: beide regel oder (mit Option) beide Kleinunternehmer; ein Wechsel dazwischen bleibt Klärung
  const sollStatus = ku ? 'ku' : 'regel';
  if (Steuerkern.statusAm(profil, origTag).status !== sollStatus || Steuerkern.statusAm(profil, tag).status !== sollStatus) return { grund: 'status_nicht_regel' };
  const origCent = eur(od.betrag);
  if (origCent === null || origCent <= 0) return { grund: 'original_satz_unklar' };
  const fruehere = fruehereAnwenden(await fruehereErstattungen(fs, uid, orig.id, docId), fruehereAnpassen);
  const eigeneRef = istObjekt(basis) && typeof basis.plattform_ref === 'string' && basis.plattform_ref ? basis.plattform_ref : null;
  let duplikatEinstufung = null; // BB-M1: Einstufung des Verdachts, den der Nutzer mit duplikat_bestaetigt übergangen hat (nur Modus 'bestaetigt'), für das Audit
  if (!fremdErst) { // AV-M2 / A-1: dieselbe Erstattung nicht zweimal zuordnen; ohne Referenz (echte Altfälle) nur als Rückfrage (Modus rueckfrage), Webhook und Nachbau bleiben streng wie bisher
    const ein = einstufungDuplikat(eigeneRef, erst.quelle, fruehere.map((f) => f.daten), { art, betragCent: cent, tag, mitOhneRef: true });
    const dup = duplikatEntscheid(ein, duplikatModus);
    if (dup) return { grund: dup };
    if (duplikatModus === 'bestaetigt' && ein) duplikatEinstufung = ein;
  }
  let betragCent = cent;
  let abflussGemeldet = false;
  let abflussCent = null;
  if (fremdErst) {
    let fremdSumme = 0;
    let euroSumme = 0;
    for (const f of fruehere) {
      const ff = istObjekt(f.daten.fremd) ? f.daten.fremd : null;
      const rz = istObjekt(f.daten.steuer) && istObjekt(f.daten.steuer.rueckzahlung) ? f.daten.steuer.rueckzahlung : null;
      if (!ff || ff.waehrung !== fremdErst.waehrung || !istCentPos(ff.betrag_cent) || !rz || !istCentPos(rz.betrag_cent)) return { grund: 'kern_summe' };
      fremdSumme += ff.betrag_cent;
      euroSumme += rz.betrag_cent;
    }
    if (fremdSumme + fremdErst.betrag_cent > of.betrag_cent) return { grund: 'ueber_ursprungsentgelt' };
    betragCent = Steuerkern.fremdAnteilEuroCent(of.betrag_cent, origCent, fremdErst.betrag_cent, { fruehere_fremd_cent: fremdSumme, fruehere_euro_cent: euroSumme });
    if (!istCentPos(betragCent) || betragCent + euroSumme > origCent) return { grund: 'kern_lehnt_ab' };
    abflussGemeldet = istCentPos(fremdErst.abfluss_cent);
    abflussCent = abflussGemeldet ? fremdErst.abfluss_cent : betragCent;
  } else {
    let summe = 0;
    for (const f of fruehere) { const c = eur(f.daten.betrag); if (c !== null) summe += c; }
    if (cent + summe > origCent) return { grund: 'ueber_ursprungsentgelt' };
  }
  // W8 (P4): Aufteilung je Satz über den Kern (korrekturRest/korrekturVorschlag, Rest je Satz aus den früheren Korrekturbelegen). Bestätigte Aufteilung oder eindeutig
  // (Erstattung = ganzer Rest: schließt auf den Cent). Sonst ohne Bezug mit Grund aufteilung_offen und dem Rest je Satz (Ausweg: Zuordnen mit Aufteilung, Dialog A6).
  let anteilTeile = null;
  let aufteilungDoc = null;
  if (mehr) {
    const frSt = fruehere.filter((f) => f.daten.schema_version === 2 && istObjekt(f.daten.steuer) && istObjekt(f.daten.steuer.bezug) && f.daten.steuer.bezug.korrigiert_beleg_id === orig.id).map((f) => f.daten.steuer);
    const rest = Steuerkern.korrekturRest(ks, frSt);
    if (!rest) return { grund: 'kern_summe' };
    const R = rest.reduce((a, r) => a + r.brutto_cent, 0);
    if (cent > R) return { grund: 'ueber_ursprungsentgelt' };
    const a = istObjekt(anteilig.aufteilung) ? anteilig.aufteilung : null;
    let v = null;
    if (a) {
      v = vorschlagAusAufteilung(ks, cent, a, frSt);
      if (!v || !v.teile.length) return { grund: 'aufteilung_ungueltig' };
      aufteilungDoc = { verteilung: a.verteilung, quelle: 'bestaetigt' };
    } else if (cent === R) {
      v = Steuerkern.korrekturVorschlag(ks, cent, { verteilung: 'brutto_anteil', fruehere: frSt });
      if (!v || !v.schliesst_ab) return { grund: 'kern_lehnt_ab' };
      aufteilungDoc = { verteilung: 'rest', quelle: 'rest' };
    } else return { grund: 'aufteilung_offen', rest_je_satz: rest.filter((r) => r.brutto_cent > 0).map((r) => ({ satz_bp: r.satz_bp, brutto_cent: r.brutto_cent })) };
    anteilTeile = v.teile;
  }

  // Korrekturbeleg über den Kern (wie die Umstellung): Erstattung mit ursprung_id gegen das Original; Altfelder des Originals unverändert
  const erstDoc = {
    id: docId, typ: 'rechnung_eingehend', betrag: fremdErst ? betragCent / 100 : erst.betrag, quelle: erst.quelle, mwst_satz: 'keine', erstattung: true, ursprung_id: orig.id, datum: tag,
    createdAt: erst.createdAt || zeit, bezahlt: true, bezahlt_am: tag, buchungstext: erst.buchungstext || '', name: erst.name || '', absender: erst.absender || '',
  };
  const plan = Steuerkern.migrationsPlan([erstDoc, { ...od, id: orig.id, ...(mehr ? { mwst_satz: mehr.steuerfall === 'A_INLAND_7' ? '7' : '19' } : {}) }], profil, { kern_version: Steuerkern.KERN_VERSION, regeln: { plattform_erstattung: kuErlaubt } });
  const e = plan && plan.plan && plan.plan.eintraege ? plan.plan.eintraege[0] : null;
  let s = e && e.aktion === 'schreiben' && e.schreibe ? e.schreibe.steuer : null;
  if (!istObjekt(s) || s.beleg_art !== 'gutschrift_erteilt' || !istObjekt(s.bezug) || s.bezug.korrigiert_beleg_id !== orig.id
    || !istObjekt(s.rueckzahlung) || s.rueckzahlung.betrag_cent !== betragCent || s.rueckzahlung.datum !== tag || !(ku ? ['A_KU'] : ['A_INLAND_19', 'A_INLAND_7']).includes(s.steuerfall)) return { grund: 'kern_lehnt_ab' };
  if (anteilTeile) {
    // W8: Positionen je Satz (negativ) statt der einen Position des Satzes, den die Umstellung annimmt; Summe = Rückzahlung
    const pos = anteilTeile.map((t) => ({ bez: `Erstattung ${t.satz_bp / 100} %`, netto_cent: 0 - t.netto_cent, satz_bp: t.satz_bp, ust_cent: 0 - t.ust_cent }));
    const nSum = pos.reduce((a, p) => a + p.netto_cent, 0); const uSum = pos.reduce((a, p) => a + p.ust_cent, 0);
    if (nSum + uSum !== 0 - betragCent) return { grund: 'kern_lehnt_ab' };
    s = { ...s, steuerfall: mehr.steuerfall, positionen: pos, summe: { netto_cent: nSum, ust_cent: uSum, brutto_cent: nSum + uSum } };
  }

  const fremdFeld = fremdErst ? fremdFeldErstattung(fremdErst, od, s.rueckzahlung) : null;
  const zusatz = { ...basis, erstattung_status: 'zugeordnet', ursprung_id: orig.id, ...(fremdFeld ? { fremd: fremdFeld } : {}), ...(aufteilungDoc ? { erstattung_aufteilung: aufteilungDoc } : {}) };
  // Altfelder der Erstattung in Fremdwährung (Y 2.3): betrag = Abfluss in Euro, Hinweise raus, ust_unklar entfällt; sie gehen in den Fingerabdruck
  const alt = dekodiereFelder(istObjekt(felder) ? felder : {});
  const overrides = fremdErst ? { betrag: abflussCent / 100, betrag_netto: abflussCent / 100, buchungstext: buchungstextErstattungFremd(alt.buchungstext, fremdErst, od, betragCent, abflussCent, abflussGemeldet) } : null;
  const entfernen = fremdErst ? ['ust_unklar'] : [];
  const felderKern = { ...(istObjekt(felder) ? felder : {}) };
  for (const k of entfernen) delete felderKern[k];
  if (overrides) Object.assign(felderKern, { betrag: { doubleValue: overrides.betrag }, betrag_netto: { doubleValue: overrides.betrag_netto }, buchungstext: { stringValue: overrides.buchungstext } });
  const felderOhneSteuer = { ...felderKern, ...kodiereFelder(zusatz) };
  const steuer = {
    ...s,
    steuerfall_herkunft: 'migration', // wie erstattungsBeleg im Kern: der Satz stammt vom Original, nicht aus der Integrationseinstellung (Drift-Wächter: nur das Rechnungsdatum zählt)
    herkunft: { ...(istObjekt(s.herkunft) ? s.herkunft : {}), weg: wegVon(erst.quelle), kern_version: Steuerkern.KERN_VERSION },
    bezug: { ...s.bezug, ...(typeof bezugRef === 'string' && bezugRef ? { plattform_ref: bezugRef } : {}) },
    ...(fremdErst ? { rueckzahlung: { ...s.rueckzahlung, abfluss_cent: abflussCent } } : {}),
    ...(art === 'rueckbuchung' ? { kennzeichen: [...(Array.isArray(s.kennzeichen) ? s.kennzeichen : []), 'rueckbuchung'] } : {}),
    migration: { ...(istObjekt(s.migration) ? s.migration : { flags: [], hinweise: [] }), legacy_hash: legacyHash(dekodiereFelder(felderOhneSteuer)) },
  };
  // Gegenprobe: der Drift-Wächter des Kerns muss das gespeicherte steuer zu diesen Altfeldern bestätigen, sonst nicht schreiben. Bei Fremdwährung steht im Altfeld betrag der Abfluss,
  // im steuer der Ursprungsanteil (rueckzahlung.betrag_cent): beides muss zu den Beträgen aus der Rechnung passen.
  let gueltig = false;
  try { gueltig = steuerGueltig({ ...dekodiereFelder(felderOhneSteuer), steuer, schema_version: 2 }, docId, profil, opt).gueltig === true; } catch { gueltig = false; }
  if (!gueltig) return { grund: 'drift' };
  if (fremdErst && (steuer.rueckzahlung.abfluss_cent !== abflussCent || eur(dekodiereFelder(felderOhneSteuer).betrag) !== abflussCent || steuer.rueckzahlung.betrag_cent !== betragCent)) return { grund: 'drift' };
  // H1: würde der Kern den Beleg (oder einen früheren Teil) ausschließen, nicht als Korrekturbeleg schreiben
  if (!kernNimmtKorrekturAn({ profil, origId: orig.id, origDaten: od, fruehere, docId, steuer, optionen: opt })) return { grund: 'kern_summe' };
  // Festgeschriebener Zeitraum der Rückzahlung: nie still ändern (J3 10 d), Markierung statt Buchung; Weg über erstattung_zuordnen nach Entsperren
  try {
    const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
    const fest = liste.dokumente.filter((d) => ['festgeschrieben', 'sperre_laeuft'].includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop());
    const treffer = fest.length ? wirkPerioden({ id: docId, schema_version: 2, steuer }, profil, opt).filter((p) => fest.includes(p)) : [];
    if (treffer.length) return { grund: 'zeitraum_festgeschrieben', periode_id: ersteFestePeriode(treffer) }; // periode_id: App-Auftrag (Korrektur AQ M3), die App nennt den Zeitraum im Text
  } catch { return { grund: 'lesefehler' }; }
  return { zusatz, steuer, overrides, entfernen, ...(duplikatEinstufung ? { duplikat_einstufung: duplikatEinstufung } : {}) };
}

// Hauptfunktion für Webhooks. belegData: wie an writeBelegAsAdmin übergeben (mit erstattungInfo); felder: bisherige REST-Felder des Belegs (für den Fingerabdruck);
// Ergebnis null (kein Schalter, keine Erstattung) oder { fields (REST), status, grund? }.
export async function erstattungKorrekturFelder({ uid, token, fetchFn, belegData, felder, docId, zeit }) {
  const info = belegData && belegData.erstattungInfo;
  if (!istObjekt(info) || !ERSTATTUNG_ARTEN.includes(info.art) || belegData.typ !== 'rechnung_eingehend') return null;
  const kern = await kontoKern({ token, fetchFn, uid });
  if (!kern.an) return null;
  const optionen = kern.optionen;
  // Erstattung in Fremdwährung nur mit Option fremdwaehrung (Schalter fremdwaehrung, Kern an, Zustimmung); sonst Grund 'fremdwaehrung' wie in 2b-I
  const fremdErst = optionen.regeln.fremdwaehrung === true && istObjekt(belegData.fremdInfo) ? fremdErstattungAus(belegData.fremdInfo) : null;

  const tag = istTag(belegData.bezahlt_am) ? belegData.bezahlt_am : null;
  const basis = {
    erstattung: true, korrektur_art: info.art,
    ...(typeof info.ref === 'string' && info.ref ? { plattform_ref: info.ref } : {}),
    ...(tag ? { datum: tag } : {}),
  };
  // Rückbuchung: Hinweis im Buchungstext (auch ohne Bezug); nur mit Schalter, deshalb hier und nicht im Handler
  const bt = String(belegData.buchungstext || '');
  const rb = info.art === 'rueckbuchung' ? { buchungstext: bt.includes(HINWEIS_RUECKBUCHUNG) ? bt : `${bt ? `${bt} · ` : ''}${HINWEIS_RUECKBUCHUNG}` } : {};
  // Erstattung in Fremdwährung ohne Zuordnung: Betrag in der Währung und Bezug bleiben am Beleg, damit der Kursnachtrag (Grund kurs_offen) oder die Zuordnung sie später bauen kann
  const bezug = { ...(typeof info.bezugRef === 'string' && info.bezugRef ? { ref: info.bezugRef } : {}), ...(Array.isArray(info.abgeleiteteIds) && info.abgeleiteteIds.length ? { beleg_ids: info.abgeleiteteIds.filter((x) => typeof x === 'string').slice(0, 3) } : {}) };
  const fremdMerken = fremdErst ? { fremd: fremdFeldErstattung(fremdErst), ...(Object.keys(bezug).length ? { erstattung_bezug: bezug } : {}) } : {};
  const ohne = (grund, extra = {}) => ({ fields: kodiereFelder({ ...basis, ...rb, erstattung_status: 'ohne_bezug', erstattung_grund: grund, ...fremdMerken, ...extra }), status: 'ohne_bezug', grund });
  try {
    const cent = eur(belegData.betrag);
    if (!tag || cent === null || cent <= 0) return ohne('daten_unvollstaendig');
    if (istFremdwaehrungstext(belegData.buchungstext) && !fremdErst) return ohne('fremdwaehrung');
    const quelle = String(belegData.quelle || '');
    const hatBezug = (typeof info.bezugRef === 'string' && info.bezugRef) || (Array.isArray(info.abgeleiteteIds) && info.abgeleiteteIds.length)
      || (istObjekt(belegData.plattform_daten) && istObjekt(belegData.plattform_daten.bezug) && belegData.plattform_daten.bezug.beleg_id);
    if (!hatBezug) return ohne('kein_bezug');

    const fs = erzeugeSchicht({ token, fetchFn, budget: 12 });
    const pd = istObjekt(belegData.plattform_daten) && istObjekt(belegData.plattform_daten.bezug) ? belegData.plattform_daten.bezug.beleg_id : null;
    const profilDok = await fs.get(`users/${uid}/steuerprofil/aktuell`);
    const profil = profilDok && istObjekt(profilDok.daten) && Array.isArray(profilDok.daten.status_verlauf) ? profilDok.daten : null;
    if (!profilBereit(profil)) return ohne('profil_fehlt');
    // regel am Tag der Rückzahlung, oder (Option plattform_erstattung, K10) Kleinunternehmer; ob das Original denselben Status hatte, prüft korrekturBauen
    const stTag = Steuerkern.statusAm(profil, tag).status;
    if (stTag !== 'regel' && !(stTag === 'ku' && optionen.regeln.plattform_erstattung === true)) return ohne('status_nicht_regel');

    const o = await originalFinden(fs, uid, info, quelle, pd ? [pd] : []);
    if (o.grund) return ohne(o.grund);
    const felderNeu = { ...(istObjekt(felder) ? felder : {}), ...kodiereFelder(rb) };
    const bau = { fs, uid, profil, docId, tag, cent, art: info.art, bezugRef: info.bezugRef, orig: o, erst: { betrag: belegData.betrag, quelle, createdAt: zeit, buchungstext: belegData.buchungstext, name: belegData.name, absender: belegData.absender }, felder: felderNeu, zeit, basis, optionen, fremdErst };
    let r = await korrekturBauen(bau);
    // Phase 2 W8 (Schalter erstattung_anteilig, fehlt = aus): Original mit 19 und 7 %: volle Rest-Erstattung je Satz buchen; Teilerstattung ohne Bezug (aufteilung_offen),
    // dazu der Vorschlag der Plattform am Dokument (nur bei Summe auf den Cent; die App zeigt ihn zur Bestätigung, K5). Ohne Schalter: keine weitere Lesung, Ergebnis wie bisher.
    if (r.grund === 'original_satz_unklar' && (mehrsatzOriginal(o.daten, o.id, profil, optionen) || mehrsatzMitRabatt(o.daten, o.id, profil, optionen)) && await phase2SchalterAn(FEATURE_ERSTATTUNG_ANTEILIG, { token, fetchFn, uid })) {
      r = await korrekturBauen({ ...bau, anteilig: { aufteilung: null } });
      if (r.grund === 'aufteilung_offen') {
        const vb = istObjekt(info.vorbelegung) && info.vorbelegung.summe_cent === cent && Array.isArray(info.vorbelegung.positionen) ? info.vorbelegung : null;
        return ohne(r.grund, vb ? { erstattung_vorschlag: { quelle: vb.quelle, verteilung: vb.verteilung, positionen: vb.positionen.map((p) => ({ satz_bp: p.satz_bp, brutto_cent: p.brutto_cent })) } } : {});
      }
    }
    if (r.grund) return ohne(r.grund);
    return {
      fields: { ...kodiereFelder(r.zusatz), ...kodiereFelder(rb), ...kodiereFelder({ steuer: r.steuer, schema_version: 2 }), ...(r.overrides ? restOverrides(r.overrides) : {}) },
      status: 'zugeordnet', ursprung_id: o.id, nach_festschreibung: [],
      ...(r.entfernen.length ? { entfernen: r.entfernen } : {}), ...(r.overrides ? { betrag: r.overrides.betrag } : {}),
    };
  } catch {
    return ohne('lesefehler');
  }
}

// REST-Form der geänderten Altfelder (betrag immer als doubleValue wie in writeBelegAsAdmin)
export function restOverrides(o) {
  return { betrag: { doubleValue: o.betrag }, betrag_netto: { doubleValue: o.betrag_netto }, buchungstext: { stringValue: o.buchungstext } };
}

// Nachbau der Korrekturbelege, die auf den Kurs des Originals warteten (erstattung_grund 'kurs_offen', Bauplan W4 (a)): nach dem Kursnachtrag, im selben Tageslauf. Höchstens 5 je Aufruf.
// in: { fs, uid, profil, optionen, zeit }. Ergebnis { gebaut, offen }. Wirft nie.
export async function kursOffeneErstattungenBauen({ fs, uid, profil, optionen, zeit }) {
  const erg = { gebaut: 0, offen: 0 };
  try {
    const liste = (await fs.runQuery(`users/${uid}`, abfrage('erstattung_grund', 'kurs_offen', 5))).filter((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && istObjekt(t.daten) && nichtGeloescht(t.daten));
    for (const t of liste) {
      const id = String(t.pfad).split('/').pop();
      const e = t.daten;
      const fremdErst = fremdErstattungAus(e.fremd);
      const tag = istTag(e.bezahlt_am) ? e.bezahlt_am : null;
      const bz = istObjekt(e.erstattung_bezug) ? e.erstattung_bezug : {};
      if (!fremdErst || !tag || !PLATTFORM_QUELLEN.includes(e.quelle)) { erg.offen++; continue; }
      const info = { bezugRef: typeof bz.ref === 'string' ? bz.ref : null, abgeleiteteIds: Array.isArray(bz.beleg_ids) ? bz.beleg_ids : [] };
      const o = await originalFinden(fs, uid, info, e.quelle, []);
      if (o.grund) { erg.offen++; continue; }
      const art = e.korrektur_art === 'rueckbuchung' ? 'rueckbuchung' : 'erstattung';
      const basis = { erstattung: true, korrektur_art: art, ...(typeof e.plattform_ref === 'string' && e.plattform_ref ? { plattform_ref: e.plattform_ref } : {}), datum: tag };
      const r = await korrekturBauen({ fs, uid, profil, docId: id, tag, cent: fremdErst.betrag_cent, art, bezugRef: info.bezugRef, orig: o, erst: { betrag: e.betrag, quelle: e.quelle, createdAt: e.createdAt, buchungstext: e.buchungstext, name: e.name, absender: e.absender }, felder: kodiereFelder(e), zeit, basis, optionen, fremdErst });
      if (r.grund === 'kurs_offen' || r.grund === 'lesefehler') { erg.offen++; continue; }
      if (r.grund) {
        // endgültig nicht baubar (z. B. über dem Ursprungsentgelt): der Grund wechselt, die Erstattung bleibt wie gebucht
        await fs.commit([schreibe.aendern(t.pfad, { erstattung_grund: r.grund }, ['erstattung_grund'], { updateTime: t.updateTime })]);
        continue;
      }
      const felder = { ...r.zusatz, steuer: r.steuer, schema_version: 2, ...(r.overrides ? { betrag: r.overrides.betrag, betrag_netto: r.overrides.betrag_netto, buchungstext: r.overrides.buchungstext } : {}) };
      const maske = [...Object.keys(felder), 'erstattung_grund', ...r.entfernen];
      const w = schreibe.aendern(t.pfad, felder, maske, { updateTime: t.updateTime });
      if (w.update.fields.betrag) w.update.fields.betrag = { doubleValue: r.overrides.betrag };
      if (w.update.fields.betrag_netto) w.update.fields.betrag_netto = { doubleValue: r.overrides.betrag_netto };
      await fs.commit([w]);
      erg.gebaut++;
    }
  } catch { erg.offen++; }
  return erg;
}
