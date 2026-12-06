// regel/erstattung-zuordnen.js: Integrationen Stufe 2b-I, Worker-Teil von S5. Nutzeraktion POST /migration { aktion: 'erstattung_zuordnen', anfrage_id, erstattung_id, ursprung_id }.
// Der Nutzer ordnet eine Plattform-Erstattung ohne Bezug (Feld erstattung: true, kein steuer, Markierung 'ohne_bezug') einem von ihm gewählten Verkauf (Einnahme) zu. Der Worker
// traut dem Browser nur die beiden IDs und prüft alles selbst (gleiche Prüfungen und gleicher Kern-Weg wie beim Webhook, regel/erstattung-korrektur.js korrekturBauen):
// Besitz (beide Belege liegen unter users/{geprüfte UID}, sonst fehlt der Beleg), Erstattung vom Plattform-Weg mit Markierung, gleiche Quelle (Plattform) und keine Fremdwährung,
// Original bezahlt/nicht gelöscht/Satz 19 oder 7/Status regel, Summe der Erstattungen höchstens Ursprungsentgelt (brutto und über den Kern, H1), Zeitraum der Rückzahlung nicht
// festgeschrieben ('GESPERRT', erst nach Entsperren). Schalter erstattung_korrektur (mit AGB, Kern an), sonst 503 wie alle abgeschalteten regel/-Wege.
// Idempotenz: dieselbe Zuordnung nochmal ergibt 200 'bereits_zugeordnet'; eine andere Zuordnung zu einer schon zugeordneten Erstattung 409 'BEREITS_ZUGEORDNET'.
// Ersetzt wird jeder bisherige Steuerteil, der kein Korrekturbeleg ist (nicht nur UNBEKANNT); die alte Einstufung steht im Audit.
// Geschrieben werden NUR steuer, schema_version, ursprung_id, erstattung_status (und die Markierungsfelder), die Altfelder bleiben, mit updateTime-Vorbedingung; im selben commit
// ein Audit-Eintrag (Aktion erstattung_zuordnen, details nur IDs). Ratenlimit: das der Route /migration (120 je 10 Minuten).
import * as Steuerkern from '../steuerkern/index.js';
import {
  antwort, fehlerAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, featureAusAntwort, jetztIso, schichtFuer, regelFehler, listeAlle,
  ANFRAGE_ID_MUSTER, agbZustimmungAb, AGB_FASSUNG_RELEASE_B, FEATURE_ERSTATTUNG_KORREKTUR, FEATURE_ERSTATTUNG_ALTFALL, FEATURE_ERSTATTUNG_ALTFAELLE, FEATURE_ERSTATTUNG_ANTEILIG, kernOptionenFuerKontoLaden,
} from './gemeinsam.js';
import { schreibe, kodiereFelder, FirestoreFehler, BudgetFehler } from './firestore.js';
import { auditSchreibvorgaenge, auditKette, kopfPfad } from './audit.js';
import { aktuellPfad } from './steuerprofil.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { korrekturBauen, istFremdwaehrungstext, PLATTFORM_QUELLEN, fremdErstattungAus, ersteFestePeriode, doppelteErstattungMitRef, GRUND_DUPLIKAT, GRUND_MOEGLICHES_DUPLIKAT, duplikatEntscheid } from './erstattung-korrektur.js';

export const ZUORDNEN_AKTION = 'erstattung_zuordnen';
const DOK_ID_MUSTER = /^[A-Za-z0-9_.-]{1,200}$/;
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const istTag = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Steuerkern.istDatum(x);

export function eingabeFehler(body) {
  if (body.aktion !== ZUORDNEN_AKTION) return 'AKTION_UNBEKANNT';
  // token setzt der Router bei jedem geschützten Pfad (wie bei klaerung_beleg, vierte Korrekturrunde H-1); es wird hier nicht verwendet
  if (!nurSchluessel(body, ['aktion', 'anfrage_id', 'erstattung_id', 'ursprung_id', 'altfall_bestaetigt', 'duplikat_bestaetigt', 'aufteilung', 'aufteilung_aendern', 'gemeinsam', 'userId', 'token'])) return 'SCHLUESSEL_UNBEKANNT';
  // Integration A6 „Aufteilung ändern“: nur zusammen mit einer neuen Aufteilung
  if (Object.hasOwn(body, 'aufteilung_aendern') && (body.aufteilung_aendern !== true || !istObjekt(body.aufteilung))) return 'AUFTEILUNG_UNGUELTIG';
  if (Object.hasOwn(body, 'aufteilung') && aufteilungFehler(body.aufteilung)) return 'AUFTEILUNG_UNGUELTIG';
  if (Object.hasOwn(body, 'altfall_bestaetigt') && typeof body.altfall_bestaetigt !== 'boolean' && body.altfall_bestaetigt !== undefined) return 'ALTFALL_BESTAETIGUNG_UNGUELTIG';
  if (Object.hasOwn(body, 'duplikat_bestaetigt') && typeof body.duplikat_bestaetigt !== 'boolean' && body.duplikat_bestaetigt !== undefined) return 'DUPLIKAT_BESTAETIGUNG_UNGUELTIG';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  for (const k of ['erstattung_id', 'ursprung_id']) if (typeof body[k] !== 'string' || !DOK_ID_MUSTER.test(body[k])) return 'BELEG_ID_UNGUELTIG';
  if (body.erstattung_id === body.ursprung_id) return 'BELEG_IDS_GLEICH';
  if (Object.hasOwn(body, 'gemeinsam') && gemeinsamFehler(body)) return 'GEMEINSAM_UNGUELTIG';
  return null;
}

// A6b (Endspurt 06.12.2026, Entwurf docs/roadmap-endspurt/05-A6b-entwurf.md im App-Repo): zwei schon zugeordnete, verteilte Erstattungen desselben Verkaufs gemeinsam neu aufteilen.
// Nur mit aufteilung_aendern und beiden Aufteilungen nach Positionen (bestätigte Beträge je Satz, kein Vorschlag des Workers): gemeinsam { erstattung_id, aufteilung }.
function gemeinsamFehler(body) {
  const g = body.gemeinsam;
  if (body.aufteilung_aendern !== true || !istObjekt(body.aufteilung) || body.aufteilung.verteilung !== 'positionen' || !Array.isArray(body.aufteilung.positionen) || !body.aufteilung.positionen.length) return true;
  if (!istObjekt(g) || !nurSchluessel(g, ['erstattung_id', 'aufteilung'])) return true;
  if (typeof g.erstattung_id !== 'string' || !DOK_ID_MUSTER.test(g.erstattung_id) || g.erstattung_id === body.erstattung_id || g.erstattung_id === body.ursprung_id) return true;
  return aufteilungFehler(g.aufteilung) || g.aufteilung.verteilung !== 'positionen' || !Array.isArray(g.aufteilung.positionen) || !g.aufteilung.positionen.length;
}
// Partner der gemeinsamen Aufteilung: lebende, mit Kennzeichen zugeordnete und verteilte Erstattung (echter Korrekturbeleg) zum selben Verkauf und von derselben Plattform, ohne Drift
// und ohne Fremdwährung. Ältere Erstattungen ohne erstattung_aufteilung (vor W8 gebucht) bleiben unverändert (nicht angeboten, hier abgelehnt).
export function gemeinsamPartnerOk(b, ursprungId, quelle) {
  if (!istObjekt(b) || b.typ !== 'rechnung_eingehend' || b.erstattung !== true || b.deleted === true || b.storniert === true || b.quelle !== quelle) return false;
  if (!istObjekt(b.erstattung_aufteilung) || istObjekt(b.fremd) || istFremdwaehrungstext(b.buchungstext) || b.schema_version !== 2 || !istObjekt(b.steuer)) return false;
  if (b.steuer.beleg_art !== 'gutschrift_erteilt' || !istObjekt(b.steuer.bezug) || b.steuer.bezug.korrigiert_beleg_id !== ursprungId) return false;
  try { return Steuerkern.driftStatus(b) !== 'veraltet'; } catch { return false; }
}

// Phase 2 W8 (Schalter erstattung_anteilig): bestätigte Aufteilung einer Erstattung zu einer Bestellung mit 19 und 7 % (Dialog A6). Nur die Form; ob sie zum Rest passt, prüft der Kern.
// { verteilung: 'brutto_anteil' } oder { verteilung: 'positionen', positionen: [{ satz_bp: 1900 | 700, brutto_cent > 0 }] (höchstens 2) }
function aufteilungFehler(a) {
  if (!istObjekt(a) || !['brutto_anteil', 'positionen'].includes(a.verteilung)) return true;
  if (!nurSchluessel(a, ['verteilung', 'positionen'])) return true;
  if (a.verteilung === 'brutto_anteil') return Object.hasOwn(a, 'positionen');
  if (!Object.hasOwn(a, 'positionen')) return false; // fehlt: der Kern lehnt ab (aufteilung_ungueltig)
  return !Array.isArray(a.positionen) || a.positionen.length > 2 || a.positionen.some((p) => !istObjekt(p) || !nurSchluessel(p, ['satz_bp', 'brutto_cent']) || !Number.isSafeInteger(p.satz_bp) || !Number.isSafeInteger(p.brutto_cent) || p.brutto_cent <= 0);
}

// Gründe der Ablehnung, die im Zeitraum liegen: Antwort GESPERRT statt ZUORDNUNG_ABGELEHNT
const SPERR_GRUENDE = ['zeitraum_festgeschrieben'];

// S6 (App-Auftrag 3): Altfall = Beleg, der wie eine Plattform-Erstattung aussieht, aber nicht das Kennzeichen erstattung: true trägt (aus einer Zeit vor den Markierungen oder von Hand angelegt). Er wird nur auf
// AUSDRÜCKLICHE Bestätigung des Nutzers je Beleg (altfall_bestaetigt: true) zuordenbar, nie automatisch. Erkennung über die Textregel des Kerns (kontextSchluessel: Plattform, Eingang, Satz 'keine', Text mit
// Erstattung/Refund/Chargeback/Rückzahlung oder Feld art 'erstattung'); der Steuerteil des Altfalls zählt nicht (er wird ersetzt, die alte Einstufung steht im Protokoll). Rückbuchungen (Chargeback) und
// jeder Beleg, der schon eine Markierung trägt, sind keine Altfälle im Sinn dieser Öffnung (vorsichtige Variante, Frage im Bericht).
const RUECKBUCHUNG_TEXT = /chargeback|r(ü|ue)ckbuchung|dispute/i;
const ALTFALL_TEXTFELDER = ['buchungstext', 'bezeichnung', 'beschreibung', 'verwendungszweck', 'name'];
// Phase 2 W3 (CF R2, Schalter erstattung_altfaelle, fehlt = aus): zusätzlich erkannt werden (a) Stripe-Erstattungen aus der Zeit vor dem Text „Stripe-Rückerstattung“ im buchungstext: Quelle
// stripe_webhook UND (Name „Stripe-Rückerstattung“ ODER Kennung re_… am Anfang des buchungstext, so schreibt der Webhook seit refund.created); (b) Rückbuchungen von Mollie und SumUp
// (Texte „Mollie-Rückbuchung“, „SumUp-Rückbuchung“ des Webhooks) als 'rueckbuchung_ok' (zuordenbar mit korrektur_art 'rueckbuchung'). Grundbedingungen wie beim Kern: Eingang, Satz 'keine'.
const STRIPE_ALTFALL_NAME = 'Stripe-Rückerstattung';
const STRIPE_RE_ANFANG = /^re_[A-Za-z0-9]+(\s|$)/;
const RUECKBUCHUNG_QUELLE_TEXT = Object.freeze({ mollie_webhook: /^Mollie-R(ü|ue)ckbuchung\b/, sumup_webhook: /^SumUp-R(ü|ue)ckbuchung\b/ });
function altfallPhase2(e) {
  if (e.typ !== 'rechnung_eingehend' || String(e.mwst_satz === undefined || e.mwst_satz === null ? '' : e.mwst_satz).trim() !== 'keine') return 'keine';
  const re = RUECKBUCHUNG_QUELLE_TEXT[e.quelle];
  if (re && typeof e.buchungstext === 'string' && re.test(e.buchungstext)) return 'rueckbuchung_ok';
  if (e.quelle === 'stripe_webhook' && (e.name === STRIPE_ALTFALL_NAME || (typeof e.buchungstext === 'string' && STRIPE_RE_ANFANG.test(e.buchungstext)))) return 'ok';
  return 'keine';
}
// Live-Befund 05.12.2026 (Zweig dashboard-erstattung, nur mit Schalter erstattung_altfaelle): Altfall, dessen Satz der Nutzer wegen der Warnung von Hand gesetzt hat (19/7/0 statt 'keine').
// Er wird wie mit Satz 'keine' erkannt (sonst Sackgasse: Ausgabe mit Vorsteuer statt Minderung); bei der Zuordnung gehen mwst_satz und betrag_netto auf die Webhook-Werte zurück.
const HAND_SAETZE = Object.freeze(['19', '7', '0']);
export function satzVonHand(e) {
  return istObjekt(e) && e.typ === 'rechnung_eingehend' && e.erstattung !== true && HAND_SAETZE.includes(String(e.mwst_satz === undefined || e.mwst_satz === null ? '' : e.mwst_satz).trim());
}
function altfallPruefen(e0, id, { phase2 = false } = {}) {
  const e = phase2 && satzVonHand(e0) ? { ...e0, mwst_satz: 'keine' } : e0;
  if (e.erstattung_status !== undefined || e.erstattung_grund !== undefined || e.korrektur_art !== undefined || e.deleted === true || e.storniert === true) return 'keine';
  if (phase2) { const p = altfallPhase2(e); if (p !== 'keine') return p; }
  let k = null;
  try { k = Steuerkern.kontextSchluessel({ ...e, id, steuer: undefined, schema_version: undefined }, null); } catch { k = null; }
  if (!k || k.art !== 'erstattung') return 'keine';
  if (ALTFALL_TEXTFELDER.some((f) => typeof e[f] === 'string' && RUECKBUCHUNG_TEXT.test(e[f]))) return 'rueckbuchung';
  return 'ok';
}

export async function regelErstattungZuordnen(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = eingabeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const zeit = jetztIso(deps);
  try {
    const fs = await schichtFuer(deps);
    const gemeinsamId = istObjekt(body.gemeinsam) ? body.gemeinsam.erstattung_id : null; // A6b
    const docs = await fs.batchGet([aktuellPfad(uid), CONFIG_PFAD, kopfPfad(uid), dokPfad(uid, body.erstattung_id), dokPfad(uid, body.ursprung_id), ...(gemeinsamId ? [dokPfad(uid, gemeinsamId)] : [])]);
    const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
    if (featureAktiv(config, FEATURE_ERSTATTUNG_KORREKTUR) !== true) return featureAusAntwort(cors);
    const anteiligAn = featureAktiv(config, FEATURE_ERSTATTUNG_ANTEILIG) === true; // Phase 2 W8, fehlt = aus
    if ((Object.hasOwn(body, 'aufteilung') || Object.hasOwn(body, 'aufteilung_aendern') || Object.hasOwn(body, 'gemeinsam')) && !anteiligAn) return fehlerAntwort(400, 'SCHLUESSEL_UNBEKANNT', cors); // ohne Schalter wie bisher
    if (!(await agbZustimmungAb(uid, AGB_FASSUNG_RELEASE_B, { fs, streng: true }))) return featureAusAntwort(cors);
    // Stufe 2b-II (W4): Kern-Optionen des Kontos (plattform_erstattung: Restbetragsregel und Kleinunternehmer, fremdwaehrung: Erstattung in Fremdwährung), dieselben wie beim Webhook
    const optionen = await kernOptionenFuerKontoLaden(uid, config, { fs, streng: true });
    const profil = docs.get(aktuellPfad(uid))?.daten;
    if (!profilBereit(profil)) return fehlerAntwort(409, 'PROFIL_NICHT_BESTAETIGT', cors);
    const erst = docs.get(dokPfad(uid, body.erstattung_id));
    const orig = docs.get(dokPfad(uid, body.ursprung_id));
    if (!erst) return fehlerAntwort(404, 'ERSTATTUNG_FEHLT', cors);
    if (!orig) return fehlerAntwort(404, 'URSPRUNG_FEHLT', cors);
    const e = istObjekt(erst.daten) ? erst.daten : {};
    if (e.typ !== 'rechnung_eingehend' || !PLATTFORM_QUELLEN.includes(e.quelle) || e.deleted === true || e.storniert === true) return fehlerAntwort(409, 'KEINE_ERSTATTUNG', cors);
    const abgelehnt0 = (grund, periode = null) => (SPERR_GRUENDE.includes(grund) ? fehlerAntwort(409, 'GESPERRT', cors, { grund, ...(periode ? { periode_id: periode } : {}) }) : fehlerAntwort(409, 'ZUORDNUNG_ABGELEHNT', cors, { grund }));
    let altfall = false; let altfallRueckbuchung = false; let handSatz = false;
    if (e.erstattung !== true) {
      // BC (Notaus nach BA-M3): der Weg für Altfälle ohne Kennzeichen hat einen eigenen serverseitigen Schalter (fehlt = aus), unabhängig vom App-Schalter; Fälle mit Kennzeichen bleiben unberührt
      if (body.altfall_bestaetigt === true && featureAktiv(config, FEATURE_ERSTATTUNG_ALTFALL) !== true) return featureAusAntwort(cors);
      const phase2 = featureAktiv(config, FEATURE_ERSTATTUNG_ALTFAELLE) === true;
      const a = body.altfall_bestaetigt === true ? altfallPruefen(e, body.erstattung_id, { phase2 }) : 'keine';
      if (a === 'rueckbuchung') return abgelehnt0('altfall_rueckbuchung');
      if (a !== 'ok' && a !== 'rueckbuchung_ok') return fehlerAntwort(409, 'KEINE_ERSTATTUNG', cors);
      altfall = true;
      if (a === 'rueckbuchung_ok') altfallRueckbuchung = true;
      handSatz = phase2 && satzVonHand(e);
    }
    // Vierte Korrekturrunde M-2: "zugeordnet" ist nur eine Erstattung mit Markierung 'zugeordnet' oder ein echter Korrekturbeleg (gutschrift_erteilt mit Bezug). Jeder andere Steuerteil
    // (meist UNBEKANNT aus der Umstellung bei Kern-Modus an, aber auch eine vom Nutzer gewählte Einstufung wie Vorsteuer) ist keine Zuordnung und wird unter der updateTime-Vorbedingung
    // ersetzt. Fünfte Korrekturrunde N-A, fachliche Entscheidung: Die ausdrückliche Zuordnung zum Verkauf ist die richtigere Behandlung einer Erstattung (Minderung der Umsatzsteuer im
    // Monat der Rückzahlung statt Vorsteuer oder Unbekannt) und kommt vom Nutzer selbst; sie ersetzt deshalb jede bisherige Einstufung. Die alte steht im Protokoll (vorher_hash und
    // details.vorher_steuerfall/vorher_beleg_art), nichts geht unbemerkt verloren.
    const echterKorrektur = istObjekt(e.steuer) && e.schema_version === 2 && e.steuer.beleg_art === 'gutschrift_erteilt' && istObjekt(e.steuer.bezug) && typeof e.steuer.bezug.korrigiert_beleg_id === 'string';
    // App-Auftrag 1 (Korrektur AQ H1): hat sich ein Altfeld nach der Zuordnung geändert (Drift-Wächter: driftStatus 'veraltet', legacy_hash passt nicht mehr), gilt der Beleg nicht mehr als zugeordnet; die neue Zuordnung
    // wird angenommen (auch zu demselben Verkauf: der Steuerteil wird neu gebaut), unter der updateTime-Vorbedingung, mit Audit; festgeschriebene Zeiträume der bisherigen Wirkung sperren wie sonst.
    let drift = false;
    try { drift = istObjekt(e.steuer) && e.schema_version === 2 && Steuerkern.driftStatus(e) === 'veraltet'; } catch { drift = false; }
    // Integration A6 („Aufteilung ändern“, Kern-Hinweis HN_KORREKTUR_REST_ANTEILIG): eine schon zugeordnete, auf die Sätze verteilte Erstattung bekommt zum SELBEN Verkauf eine neue
    // Aufteilung. Der Steuerteil wird wie bei der Zuordnung neu gebaut (Rest je Satz aus den anderen Erstattungen, Kern-Prüfung, festgeschriebene Zeiträume sperren, Audit mit altem Steuerteil).
    const aendern = body.aufteilung_aendern === true && anteiligAn && echterKorrektur && !drift && e.steuer.bezug.korrigiert_beleg_id === body.ursprung_id;
    if (body.aufteilung_aendern === true && !aendern) return fehlerAntwort(409, 'AUFTEILUNG_AENDERN_NICHT_MOEGLICH', cors);
    // A6b: beide Erstattungen müssen verteilt (erstattung_aufteilung), ohne Fremdwährung und demselben Verkauf zugeordnet sein; sonst wie die Einzeländerung 409
    let partner = null;
    if (gemeinsamId) {
      const pd = docs.get(dokPfad(uid, gemeinsamId));
      if (!istObjekt(e.erstattung_aufteilung) || istObjekt(e.fremd) || !pd || !gemeinsamPartnerOk(pd.daten, body.ursprung_id, e.quelle)) return fehlerAntwort(409, 'AUFTEILUNG_AENDERN_NICHT_MOEGLICH', cors);
      partner = { id: gemeinsamId, daten: pd.daten, updateTime: pd.updateTime };
    }
    if ((e.erstattung_status === 'zugeordnet' || echterKorrektur) && !drift && !aendern) {
      const bisher = echterKorrektur ? e.steuer.bezug.korrigiert_beleg_id : e.ursprung_id;
      if (bisher === body.ursprung_id) return antwort({ ok: true, code: 'bereits_zugeordnet', erstattung_id: body.erstattung_id, ursprung_id: body.ursprung_id }, 200, cors);
      return fehlerAntwort(409, 'BEREITS_ZUGEORDNET', cors);
    }
    const o = istObjekt(orig.daten) ? orig.daten : {};
    const abgelehnt = abgelehnt0;
    // gleiche Plattform (Quelle), Typ Einnahme, nicht gelöscht; Währung: Erstattung und Original ohne Fremdwährungshinweis
    if (o.typ !== 'rechnung_ausgehend' || o.quelle !== e.quelle || o.deleted === true || o.storniert === true) return abgelehnt('original_ungueltig');
    // Erstattung in Fremdwährung nur mit Option fremdwaehrung und gespeicherten Angaben (Feld fremd der Erstattung); ein Original in Fremdwährung prüft korrekturBauen (Kurs endgültig?)
    const fremdErst = optionen.regeln.fremdwaehrung === true ? fremdErstattungAus(e.fremd) : null;
    if (!fremdErst && (istFremdwaehrungstext(e.buchungstext) || istFremdwaehrungstext(o.buchungstext))) return abgelehnt('fremdwaehrung');
    const tag = istTag(e.bezahlt_am) ? e.bezahlt_am : null;
    const cent = Steuerkern.euroZuCent(typeof e.betrag === 'number' ? e.betrag : Number(e.betrag));
    if (!tag || !Number.isSafeInteger(cent) || cent <= 0) return abgelehnt('daten_unvollstaendig');
    const stTag = Steuerkern.statusAm(profil, tag).status;
    if (stTag !== 'regel' && !(stTag === 'ku' && optionen.regeln.plattform_erstattung === true)) return abgelehnt('status_nicht_regel'); // K10: Kleinunternehmer mit der Option
    // Sechste Korrekturrunde N-F, siebte N-K: Die Zuordnung ersetzt die bisherige, steuerwirksame Einstufung; sie fällt in deren Wirkzeiträumen weg (welche das sind, bestimmt der Steuerteil über
    // Rechnungsdatum, Leistung und Zahlungen, nicht das Feld datum; auch bei datum = Rückzahltag kann sie z. B. in einem früheren Quartal wirken). Ist einer festgeschrieben, nicht still ändern:
    // 409 GESPERRT (Lesefehler: 503). UNBEKANNT hat keine Wirkung und braucht keine Prüfung. Überschneidet sich ein Wirkzeitraum mit dem der Rückzahlung, sperrt korrekturBauen ohnehin (kein falsches 409).
    const altFall = istObjekt(e.steuer) && typeof e.steuer.steuerfall === 'string' ? e.steuer.steuerfall : null;
    // Satz von Hand ohne Steuerteil v2: die bisherige Wirkung (Vorsteuer, Ausgabe) rechnet der Kern aus den Altfeldern; sie fällt weg und wird genauso geprüft
    const alteWirkung = e.schema_version === 2 ? (altFall && altFall !== 'UNBEKANNT') : handSatz;
    if (alteWirkung) {
      try {
        const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
        const fest = liste.dokumente.filter((d) => ['festgeschrieben', 'sperre_laeuft'].includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop());
        const bisher = e.schema_version === 2 ? { ...e, id: body.erstattung_id } : Steuerkern.belegFuerKern({ ...e, id: body.erstattung_id }, profil).beleg;
        const treffer = fest.length ? wirkPerioden(bisher, profil).filter((x) => fest.includes(x)) : [];
        if (treffer.length) return abgelehnt('zeitraum_festgeschrieben', ersteFestePeriode(treffer));
      } catch (err) { if (err instanceof BudgetFehler) throw err; return fehlerAntwort(503, 'LESEFEHLER', cors); }
    }
    const art = e.korrektur_art === 'rueckbuchung' || altfallRueckbuchung ? 'rueckbuchung' : 'erstattung';
    const basis = { erstattung: true, korrektur_art: art, ...(typeof e.plattform_ref === 'string' && e.plattform_ref ? { plattform_ref: e.plattform_ref } : {}), datum: tag };
    // AV-M2: dieselbe Erstattung (gleiche plattform_ref) ist schon einem Verkauf zugeordnet (auch einem anderen): nicht doppelt mindern. Gleiches Original: korrekturBauen (Grund duplikat_erstattung).
    // A-1 / A-2: eine MÖGLICHE Doppelung (gleiche Referenz einer strengen Plattform mit gleichem Betrag und Tag, oder gleicher Betrag und Tag ohne Referenz, wie bei echten Altfällen) ist eine Rückfrage:
    // 409 MOEGLICHES_DUPLIKAT; nur mit ausdrücklichem duplikat_bestaetigt: true wird zugeordnet. Dieselbe Erstattung bei Stripe/Mollie (gleiche re_...-Referenz) bleibt eine harte Ablehnung.
    const duplikatModus = body.duplikat_bestaetigt === true ? 'bestaetigt' : 'rueckfrage';
    const duplikat = () => fehlerAntwort(409, 'DUPLIKAT_ERSTATTUNG', cors, { grund: GRUND_DUPLIKAT });
    const rueckfrage = () => fehlerAntwort(409, 'MOEGLICHES_DUPLIKAT', cors, { grund: GRUND_MOEGLICHES_DUPLIKAT });
    const antwortDuplikat = (g) => (g === GRUND_DUPLIKAT ? duplikat() : rueckfrage());
    let uebergangen = null; // BB-M1: tatsächlich übergangener Verdacht (Einstufung, der stärkere Befund gewinnt); ohne Verdacht bleibt es null, auch mit duplikat_bestaetigt
    try {
      if (!fremdErst) {
        const ein = await doppelteErstattungMitRef(fs, uid, { ref: e.plattform_ref, quelle: e.quelle, art, betragCent: cent, tag }, body.erstattung_id);
        const dup = duplikatEntscheid(ein, duplikatModus);
        if (dup) return antwortDuplikat(dup);
        if (duplikatModus === 'bestaetigt' && ein) uebergangen = ein;
      }
    } catch (err) { if (err instanceof BudgetFehler) throw err; return fehlerAntwort(503, 'LESEFEHLER', cors); }
    if (partner) return await gemeinsamBauen({ fs, uid, profil, body, cors, zeit, optionen, docs, o, erst: { id: body.erstattung_id, daten: e, updateTime: erst.updateTime, tag, cent, art }, partner, duplikatModus, uebergangen, abgelehnt, antwortDuplikat });
    // Satz von Hand: Altfelder wie vom Webhook (Satz 'keine', Netto = Betrag), sonst zögen Altpfad und DATEV weiter Vorsteuer neben der Minderung (Fingerabdruck über die neuen Werte)
    const satzFelder = handSatz ? { mwst_satz: 'keine', betrag_netto: e.betrag } : null;
    const eNeu = satzFelder ? { ...e, ...satzFelder } : e;
    const r = await korrekturBauen({ vonHand: true, // CU H-3: von Hand zugeordnet (Global-e-Original mit geändertem Betrag: Obergrenze bleibt der gebuchte Betrag)
     
      fs, uid, profil, docId: body.erstattung_id, tag, cent, art, bezugRef: typeof o.plattform_ref === 'string' ? o.plattform_ref : null,
      orig: { id: body.ursprung_id, daten: o }, erst: { betrag: e.betrag, quelle: e.quelle, createdAt: e.createdAt, buchungstext: e.buchungstext, name: e.name, absender: e.absender },
      felder: kodiereFelder(eNeu), zeit, basis, optionen, fremdErst, duplikatModus, ...(anteiligAn ? { anteilig: { aufteilung: istObjekt(body.aufteilung) ? body.aufteilung : null } } : {}),
    });
    if (r.grund === 'aufteilung_offen') return fehlerAntwort(409, 'ZUORDNUNG_ABGELEHNT', cors, { grund: r.grund, rest_je_satz: r.rest_je_satz }); // W8: Ausweg Aufteilung bestätigen
    if (r.grund === GRUND_DUPLIKAT || r.grund === GRUND_MOEGLICHES_DUPLIKAT) return antwortDuplikat(r.grund);
    if (r.grund) return r.grund === 'lesefehler' ? fehlerAntwort(503, 'LESEFEHLER', cors) : abgelehnt(r.grund, r.periode_id || null);
    if (r.duplikat_einstufung) uebergangen = (uebergangen === 'gleiche_ref' || r.duplikat_einstufung === 'gleiche_ref') ? 'gleiche_ref' : (uebergangen || r.duplikat_einstufung);
    const felder = { ...r.zusatz, ...(satzFelder || {}), steuer: r.steuer, schema_version: 2, ...(r.overrides ? { betrag: r.overrides.betrag, betrag_netto: r.overrides.betrag_netto, buchungstext: r.overrides.buchungstext } : {}) };
    const maske = [...Object.keys(felder), 'erstattung_grund', ...r.entfernen]; // erstattung_grund (und bei Fremdwährung ust_unklar) ohne Wert: Feld wird gelöscht
    const write = schreibe.aendern(dokPfad(uid, body.erstattung_id), felder, maske, { updateTime: erst.updateTime });
    if (r.overrides) { write.update.fields.betrag = { doubleValue: r.overrides.betrag }; write.update.fields.betrag_netto = { doubleValue: r.overrides.betrag_netto }; } // Beträge wie die Webhooks als doubleValue
    const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
      aktion: 'erstattung_zuordnen', ziel: body.anfrage_id,
      // Fünfte Korrekturrunde N-A: vorher_hash über den bisherigen Steuerteil (und Markierung), damit die alte Einstufung nachweisbar ist; Klartext nur Steuerfall und Belegart (keine Beträge)
      vorher: { steuer: istObjekt(e.steuer) ? e.steuer : null, erstattung_status: typeof e.erstattung_status === 'string' ? e.erstattung_status : null, erstattung_grund: typeof e.erstattung_grund === 'string' ? e.erstattung_grund : null },
      nachher: { erstattung_id: body.erstattung_id, ursprung_id: body.ursprung_id }, zeit,
      details: { weg: 'erstattung_zuordnen', erstattung_id: body.erstattung_id, ursprung_id: body.ursprung_id, ...(altfall ? { altfall: true } : {}), ...(drift ? { drift: true } : {}), ...(handSatz ? { satz_von_hand: true } : {}), ...(uebergangen ? { duplikat_bestaetigt: true, duplikat_einstufung: uebergangen } : {}),
        vorher_steuerfall: istObjekt(e.steuer) && typeof e.steuer.steuerfall === 'string' ? e.steuer.steuerfall : null, vorher_beleg_art: istObjekt(e.steuer) && typeof e.steuer.beleg_art === 'string' ? e.steuer.beleg_art : null },
    });
    await fs.commit([write, ...audit.writes]);
    return antwort({ ok: true, code: 'zugeordnet', erstattung_id: body.erstattung_id, ursprung_id: body.ursprung_id }, 200, cors);
  } catch (err) {
    if (err instanceof FirestoreFehler && (err.klasse === 'PARALLEL' || err.art === 'konflikt')) return fehlerAntwort(409, 'PARALLELER_AUFRUF', cors);
    if (err instanceof BudgetFehler) return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
    return regelFehler(err, 'erstattung_zuordnen', cors);
  }
}

// A6b: beide Korrekturbelege neu bauen und in EINEM commit schreiben (oder gar nicht). Reihenfolge fest: frühere Rückzahlung zuerst (Tag, dann ID), die spätere schließt wie beim
// normalen Buchen auf den Cent ab. Die erste wird ohne die zweite gebaut (Rest je Satz ohne beide), die zweite mit dem NEUEN Steuerteil der ersten; korrekturBauen prüft dabei je Beleg
// Rest je Satz (Kern korrekturVorschlag), Status, Duplikat, Wächter, Festschreibung der neuen Wirkzeiträume und die Summenprobe über alle (kernNimmtKorrekturAn). Für die zweite prüft
// diese Funktion zusätzlich, was regelErstattungZuordnen für die erste schon geprüft hat: Tag, Betrag, Status, alte Wirkzeiträume und doppelte Referenz.
async function gemeinsamBauen({ fs, uid, profil, body, cors, zeit, optionen, docs, o, erst, partner, duplikatModus, uebergangen: uebergangen0, abgelehnt, antwortDuplikat }) {
  const b = partner.daten;
  const tagB = istTag(b.bezahlt_am) ? b.bezahlt_am : null;
  const centB = Steuerkern.euroZuCent(typeof b.betrag === 'number' ? b.betrag : Number(b.betrag));
  if (!tagB || !Number.isSafeInteger(centB) || centB <= 0) return abgelehnt('daten_unvollstaendig');
  if (Steuerkern.statusAm(profil, tagB).status !== 'regel') return abgelehnt('status_nicht_regel');
  const artB = b.korrektur_art === 'rueckbuchung' ? 'rueckbuchung' : 'erstattung';
  let uebergangen = uebergangen0;
  try {
    // alte Wirkung der zweiten fällt weg: kein festgeschriebener Zeitraum
    const liste = await listeAlle(fs, `users/${uid}/festschreibung`);
    const fest = liste.dokumente.filter((d) => ['festgeschrieben', 'sperre_laeuft'].includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop());
    const treffer = fest.length ? wirkPerioden({ ...b, id: partner.id }, profil).filter((x) => fest.includes(x)) : [];
    if (treffer.length) return abgelehnt('zeitraum_festgeschrieben', ersteFestePeriode(treffer));
    const ein = await doppelteErstattungMitRef(fs, uid, { ref: b.plattform_ref, quelle: b.quelle, art: artB, betragCent: centB, tag: tagB }, partner.id);
    const dup = duplikatEntscheid(ein, duplikatModus);
    if (dup) return antwortDuplikat(dup);
    if (duplikatModus === 'bestaetigt' && ein) uebergangen = uebergangen === 'gleiche_ref' || ein === 'gleiche_ref' ? 'gleiche_ref' : (uebergangen || ein);
  } catch (err) { if (err instanceof BudgetFehler) throw err; return fehlerAntwort(503, 'LESEFEHLER', cors); }
  const teil = (id, d, updateTime, tag, cent, art, aufteilung) => ({ id, d, updateTime, tag, cent, art, aufteilung });
  const paar = [teil(erst.id, erst.daten, erst.updateTime, erst.tag, erst.cent, erst.art, body.aufteilung), teil(partner.id, b, partner.updateTime, tagB, centB, artB, body.gemeinsam.aufteilung)]
    .sort((x, y) => (x.tag < y.tag ? -1 : x.tag > y.tag ? 1 : (x.id < y.id ? -1 : 1)));
  const bau = (t, fruehereAnpassen) => korrekturBauen({ vonHand: true, fs, uid, profil, docId: t.id, tag: t.tag, cent: t.cent, art: t.art, bezugRef: typeof o.plattform_ref === 'string' ? o.plattform_ref : null,
    orig: { id: body.ursprung_id, daten: o }, erst: { betrag: t.d.betrag, quelle: t.d.quelle, createdAt: t.d.createdAt, buchungstext: t.d.buchungstext, name: t.d.name, absender: t.d.absender },
    felder: kodiereFelder(t.d), zeit, basis: { erstattung: true, korrektur_art: t.art, ...(typeof t.d.plattform_ref === 'string' && t.d.plattform_ref ? { plattform_ref: t.d.plattform_ref } : {}), datum: t.tag },
    optionen, fremdErst: null, duplikatModus, anteilig: { aufteilung: t.aufteilung }, fruehereAnpassen });
  const fertig = [];
  for (const [i, t] of paar.entries()) {
    const r = await bau(t, i === 0 ? { ohne: [paar[1].id] } : { ersetze: { [paar[0].id]: fertig[0].neu } });
    if (r.grund === GRUND_DUPLIKAT || r.grund === GRUND_MOEGLICHES_DUPLIKAT) return antwortDuplikat(r.grund);
    if (r.grund) return r.grund === 'lesefehler' ? fehlerAntwort(503, 'LESEFEHLER', cors) : abgelehnt(r.grund, r.periode_id || null);
    if (r.overrides || r.entfernen.length) return abgelehnt('kern_lehnt_ab'); // nur ohne Fremdwährung; Schutz, falls sich das ändert
    if (r.duplikat_einstufung) uebergangen = (uebergangen === 'gleiche_ref' || r.duplikat_einstufung === 'gleiche_ref') ? 'gleiche_ref' : (uebergangen || r.duplikat_einstufung);
    const felder = { ...r.zusatz, steuer: r.steuer, schema_version: 2 };
    fertig.push({ t, felder, neu: { ...t.d, ...felder } });
  }
  const writes = fertig.map((f) => schreibe.aendern(dokPfad(uid, f.t.id), f.felder, [...Object.keys(f.felder), 'erstattung_grund'], { updateTime: f.t.updateTime }));
  const audit = await auditKette(uid, docs.get(kopfPfad(uid)), fertig.map((f, i) => ({
    aktion: 'erstattung_zuordnen', ziel: body.anfrage_id,
    vorher: { steuer: istObjekt(f.t.d.steuer) ? f.t.d.steuer : null, erstattung_status: typeof f.t.d.erstattung_status === 'string' ? f.t.d.erstattung_status : null, erstattung_grund: typeof f.t.d.erstattung_grund === 'string' ? f.t.d.erstattung_grund : null },
    nachher: { erstattung_id: f.t.id, ursprung_id: body.ursprung_id },
    details: { weg: 'erstattung_zuordnen', erstattung_id: f.t.id, ursprung_id: body.ursprung_id, gemeinsam_mit: fertig[1 - i].t.id, ...(uebergangen ? { duplikat_bestaetigt: true, duplikat_einstufung: uebergangen } : {}),
      vorher_steuerfall: istObjekt(f.t.d.steuer) && typeof f.t.d.steuer.steuerfall === 'string' ? f.t.d.steuer.steuerfall : null, vorher_beleg_art: istObjekt(f.t.d.steuer) && typeof f.t.d.steuer.beleg_art === 'string' ? f.t.d.steuer.beleg_art : null },
  })), zeit);
  await fs.commit([...writes, ...audit.writes]);
  return antwort({ ok: true, code: 'zugeordnet', erstattung_id: body.erstattung_id, ursprung_id: body.ursprung_id, gemeinsam_id: partner.id }, 200, cors);
}
