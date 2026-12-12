// regel/plattformbericht.js: Stufe 3, B9 (Bauplan Z, Schritte S9, S10): Endpunkt POST /plattformbericht (Bericht-Import Stripe und PayPal).
//   { aktion: 'vorschau' | 'buchen' | 'nachtrag' | 'auszahlung_bank' | 'monat_vollstaendig' | 'zurueckziehen' | 'einstellungen', anfrage_id, ... }
// Wahrheit ist der Datenvertrag Version 5 (docs/plattformbericht-vertrag.md). Alle Funktionen stehen hinter Worker-Schaltern (bericht_import, für PayPal bericht_import_paypal; fehlender Name = aus);
// mit allen Schaltern aus antwortet der Endpunkt 503 und schreibt nichts. UID nur aus dem Token (setzt der Router). Keine Beträge, Kundendaten oder Zeileninhalte in Logs und Audit.
// Prüfreihenfolge (Vertrag 7.1): Grundprüfung (Größe, anfrage_id) -> Schalter (PayPal: bericht_import_paypal sonst PAYPAL_NUR_LESEN) -> Steuerprofil bereit (PROFIL_FEHLT) -> AGB-Mindestfassung
// (AGB_FASSUNG, fail-closed) -> Aktion bekannt, Positivliste, Formprüfung je Zeile -> Pflicht-Kontexte lesen -> Festschreibung -> Unteranfragen-Budget -> Plan -> EIN :commit je Tag;
// bei Konflikt höchstens 3 Wiederholungen (die ganze Prüfung läuft neu), danach 409 KONFLIKT.
// Ablauf je Aufruf (vorschau, buchen; Vertrag 7.8): deckungBenoetigt -> Deckung und Altbestand lesen -> planBilden -> für jeden Korrekturbeleg originalFinden/korrekturBauen -> bei einem
// Grund ein ZWEITER Planlauf (die Zeile wird KORREKTUR_<GRUND> unter "Prüfen", der Beleg entfällt) -> erst dieser Plan wird gemeldet bzw. gebucht.
// Belege laufen über den Schreibweg v2 (Kern, v2Entscheiden), sind gesperrt (gesperrt_durch plattformbericht) und signiert (bericht_sig, Pakete: sig).
import * as Steuerkern from '../steuerkern/index.js';
import {
  antwort, fehlerAntwort, featureAusAntwort, grundpruefung, istObjekt, configBereinigen, configFuerKonto, featureAktiv, agbFassungenLaden, agbFassungVergleich, AGB_MINDESTFASSUNG_BERICHT,
  jetztIso, schichtFuer, regelFehler, kernOptionenFuerKontoLaden, FEATURE_ERSTATTUNG_KORREKTUR, plattformPausiert,
} from './gemeinsam.js';
import { schreibe, zeitstempel, FirestoreFehler, kodiereFelder, kodiereWert, dekodiereWert } from './firestore.js';
import { auditKette, kopfPfad } from './audit.js';
import { profilBereit, v2Entscheiden, wirkPerioden } from './schreibweg-v2.js';
import { effektiverKernModus, kernEnvFuerKonto } from './kern-modus.js'; // uid = body.userId, vom Worker aus dem geprüften Token gesetzt
import { legacyHash, steuerGueltig } from './drift.js';
import { originalFinden, korrekturBauen, stornierteBerichtIds } from './erstattung-korrektur.js';
import { planBilden, deckungBenoetigt, importId as importIdBilden, UNTERANFRAGEN_MAX } from './plattformbericht-plan.js';
import { anfrageFormPruefen } from './plattformbericht-form.js';
import { UNGEPRUEFT_FASSUNGEN } from './plattformbericht-profile-v6-daten.js';
import { PROFILE_UNGEPRUEFT as PROFILE_V6 } from './plattformbericht-profile-etsy-daten.js'; // Zweig etsy (Vertrag v9): Opt-in und Korrekturweg gelten für die fünf Profile der Version 6 UND Etsy
import { paketSignieren, belegSignieren, schluesselVorhanden } from './plattformbericht-signatur.js';
import { heuteBerlin } from './oss-meldung.js';
import {
  PF, PLATTFORM_NAMEN, COMMIT_SCHREIBVORGAENGE_MAX, indexPfade, indexLesen, indexSchreiben, festPeriodenLesen, festschreibungFuerTag, tagesbewegungSchreiben, protokollFortschreiben,
  auszahlungsStatus,
} from './plattformbericht-daten.js';
import { aktionNachtrag, aktionZurueckziehen, aktionAuszahlungBank, aktionMonatVollstaendig, aktionEinstellungen, istWiderruf } from './plattformbericht-aktionen.js';
import { FEATURE_ZEILEN, FEATURE_EINZELRUECKNAHME } from './plattformbericht-zeilen-form.js';
import { einnahmeSatzAnwenden } from './plattformbericht-satz.js';
import { aktionZeileVorschau, aktionZeileEntscheiden, aktionZeilenAusnehmen, aktionZeileZuruecknehmen } from './plattformbericht-zeilen.js';

export const PLATTFORMBERICHT_PFAD = '/plattformbericht';
export const BODY_MAX_ZEICHEN = 1500000; // Vertrag 11: JSON-Text des Bodys, technische Grenze je Aufruf (kein Kundenlimit)
export const WIEDERHOLUNGEN_MAX = 3;
export const ABSTAND_MS = 1000; // Vertrag 7.3 Nr. 7: mindestens 1 Sekunde zwischen zwei Tages-Commits, sobald profil/settings betroffen ist
export const BUDGET_ENDPUNKT = 4 * UNTERANFRAGEN_MAX + 40; // Unteranfragen für den Aufruf samt Wiederholungen; die Vorabprüfung je Versuch (U <= 400) macht der Plan
export const FEATURE_IMPORT = 'bericht_import';
export const FEATURE_IMPORT_PAYPAL = 'bericht_import_paypal';
export const FEATURE_BUCHEN = 'bericht_buchen'; // Schlussfixrunde (CE H6): Name wie in der App (regel/loader.js); fehlt = aus
// Version 6 (Vertrag 4.9, 7.1): Schalter für die fünf ungeprüften Berichtsprofile (Shopify, Mollie, SumUp, Digistore24, CopeCart). Fehlender Name = aus: dann gilt die Form von Version 5 (FORM, feld plattform).
export const FEATURE_IMPORT_UNGEPRUEFT = 'bericht_import_ungeprueft';
export const UNGEPRUEFT_MELDUNG = 'Dieses Berichtsformat ist ungeprüft: Es folgt der Anbieter-Dokumentation, eine echte Datei liegt noch nicht vor. Bitte bestätigen Sie zuerst unter Konto › Verbindungen & Import (Plattformberichte), dass Sie Vorschau und Zuordnung besonders genau prüfen und dass jede Buchung aus diesem Import als „zu prüfen“ gekennzeichnet bleibt. Es wurde nichts gelesen und nichts geändert.';
export const NUR_VORSCHAU_MELDUNG = 'Für dieses Berichtsformat ist vorerst nur die Vorschau möglich: Die Spaltennamen sind nicht belegt oder die Plattform ist Wiederverkäufer (Beleg ist die Gutschrift). Gebucht wird erst, wenn eine echte Datei geprüft ist. Es wurde nichts gebucht.';
export const UNGEPRUEFT_HINWEIS = 'Dieser Import stammt aus einem ungeprüften Berichtsprofil. Alle daraus entstehenden Buchungen sind als „zu prüfen“ gekennzeichnet.';
// B3 (Goldentest Kleinunternehmer mit § 13b, Commit 668ada4: 25 Tests, 16 Mutanten) ist grün: Konstante des Builds (Vertrag 7.3, Q18). Wird sie false, bleibt KU_13B_GOLDENTEST_OFFEN (grund goldentest_rot).
export const KU_GOLDENTEST_B3_GRUEN = true;

const fehlerMit = (status, code, cors, extra = {}) => fehlerAntwort(status, code, cors, extra);
const formFehlerAntwort = (f, cors) => { const { code, ...rest } = f; return fehlerAntwort(400, code, cors, rest); };
const warteStandard = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Hauptfunktion ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function regelPlattformbericht(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true, maxZeichen: BODY_MAX_ZEICHEN });
  if (gp) return fehlerMit(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const uid = body.userId;
  const zeit = jetztIso(deps);
  const heute = typeof deps.heute === 'function' ? deps.heute() : heuteBerlin(new Date(zeit));
  try {
    const fs = await schichtFuer({ ...deps, budget: BUDGET_ENDPUNKT });
    const gelesen = await fs.batchGet([PF.config, PF.profil(uid)]);
    const configRoh = gelesen.get(PF.config) ? gelesen.get(PF.config).daten : null;
    const config = configFuerKonto(configBereinigen(configRoh), uid);
    const widerruf = istWiderruf(body); // ein reiner Widerruf der Erinnerungsmail hängt nie an Schalter, Profil oder Fassung
    const aktionRoh = body.aktion;
    if (!widerruf) {
      if (!featureAktiv(config, FEATURE_IMPORT)) return featureAusAntwort(cors);
      if ((aktionRoh === 'vorschau' || aktionRoh === 'buchen' || aktionRoh === 'zeile_vorschau' || aktionRoh === 'zeile_entscheiden' || aktionRoh === 'zeilen_ausnehmen' || aktionRoh === 'zeile_zuruecknehmen') && body.plattform === 'paypal' && !featureAktiv(config, FEATURE_IMPORT_PAYPAL)) return fehlerMit(403, 'PAYPAL_NUR_LESEN', cors);
      // Plattform-Pause (Jona 05.12.2026, gemeinsam.js PLATTFORM_PAUSE_SCHALTER): pausierte Plattform (PayPal, CopeCart) weder Vorschau noch Buchen; Ausnehmen und Zurücknehmen bleiben (Rückweg)
      if ((aktionRoh === 'vorschau' || aktionRoh === 'buchen' || aktionRoh === 'zeile_vorschau' || aktionRoh === 'zeile_entscheiden') && plattformPausiert(config, body.plattform)) return fehlerMit(403, 'PLATTFORM_PAUSIERT', cors);
      const profilDok = gelesen.get(PF.profil(uid));
      if (!profilBereit(profilDok && istObjekt(profilDok.daten) ? profilDok.daten : null)) return fehlerMit(403, 'PROFIL_FEHLT', cors);
      const mindest = deps.agbMindestfassungBericht !== undefined ? deps.agbMindestfassungBericht : AGB_MINDESTFASSUNG_BERICHT;
      const fassungen = await agbFassungenLaden(uid, { fs, streng: true });
      if (!mindest || !fassungen.some((v) => (agbFassungVergleich(v, mindest) ?? -1) >= 0)) return fehlerMit(403, 'AGB_FASSUNG', cors); // fail-closed: leerer Wert schaltet nichts frei
    }
    // Version 6, S3: nachtrag und zurueckziehen für einen Import, zu dem es ein Protokoll DIESER Plattform gibt, hängen weder am Schalter bericht_import_ungeprueft noch am Opt-in:
    // ein Notaus darf die Korrektur eines schon gebuchten Imports nicht sperren. Ohne Protokoll bleibt alles wie in 4.9.
    let korrekturFrei = false;
    if ((body.aktion === 'nachtrag' || body.aktion === 'zurueckziehen') && typeof body.plattform === 'string' && Object.hasOwn(PROFILE_V6, body.plattform) && typeof body.import_id === 'string' && /^[0-9a-f]{32}$/.test(body.import_id)) {
      const pd = await fs.get(PF.protokoll(uid, body.import_id));
      korrekturFrei = Boolean(pd && istObjekt(pd.daten) && pd.daten.plattform === body.plattform);
    }
    // Schlussfixrunde (CE H6): bericht_buchen ist der App-Schalter für Buchen, Nachtrag, Entscheidung je Zeile und Bank. Wie jeder Worker-Schalter gilt er nur mit 'an'
    // (fehlt = aus, fail-closed): ohne ihn bucht auch die API nicht, selbst wenn bericht_import an ist. zurueckziehen bleibt offen (Ausweg nach einem Notaus),
    // einstellungen auch (u. a. Widerruf der Erinnerungsmail); vorschau und zeile_vorschau schreiben nichts.
    if (['buchen', 'nachtrag', 'zeile_entscheiden', 'zeilen_ausnehmen', 'zeile_zuruecknehmen', 'auszahlung_bank', 'monat_vollstaendig'].includes(aktionRoh) && !featureAktiv(config, FEATURE_BUCHEN)) return featureAusAntwort(cors);
    const f = anfrageFormPruefen(body, { ungeprueft: korrekturFrei || featureAktiv(config, FEATURE_IMPORT_UNGEPRUEFT), zeilen: featureAktiv(config, FEATURE_ZEILEN), einzel: featureAktiv(config, FEATURE_EINZELRUECKNAHME) });
    if (!f.ok) return formFehlerAntwort(f.fehler, cors);
    // Version 6: ein ungeprüftes Profil braucht die gespeicherte Bestätigung des Nutzers (einstellungen, ungeprueft_hinweis_bestaetigt) für JEDE Aktion außer einstellungen. Vor jeder weiteren Arbeit, nichts geschrieben.
    const profilV6 = f.aktion !== 'einstellungen' && typeof f.anfrage.plattform === 'string' && Object.hasOwn(PROFILE_V6, f.anfrage.plattform) ? PROFILE_V6[f.anfrage.plattform] : null;
    let ungeprueftHinweisVersion = null;
    if (profilV6 && !korrekturFrei) {
      const sd = await fs.get(PF.status(uid, f.anfrage.plattform));
      const st = sd && istObjekt(sd.daten) ? sd.daten : {};
      if (!st.ungeprueft_hinweis_bestaetigt_am || typeof st.ungeprueft_hinweis_version !== 'string' || !UNGEPRUEFT_FASSUNGEN.includes(st.ungeprueft_hinweis_version)) {
        return fehlerMit(403, 'UNGEPRUEFT_NICHT_BESTAETIGT', cors, { plattform: f.anfrage.plattform, meldung: UNGEPRUEFT_MELDUNG });
      }
      ungeprueftHinweisVersion = st.ungeprueft_hinweis_version;
    }
    // Version 6, O29: Profile mit Kopfherkunft dritt oder vermutet und Wiederverkäufer (SumUp, Digistore24, CopeCart): nur Vorschau, der Worker bucht nie (Daten nur_vorschau)
    if (profilV6 && profilV6.nur_vorschau === true && f.aktion === 'buchen') return fehlerMit(403, 'NUR_VORSCHAU', cors, { plattform: f.anfrage.plattform, meldung: NUR_VORSCHAU_MELDUNG });
    if (profilV6 && profilV6.nur_vorschau === true && f.aktion === 'zeile_entscheiden') return fehlerMit(403, 'NUR_VORSCHAU', cors, { plattform: f.anfrage.plattform, meldung: NUR_VORSCHAU_MELDUNG }); // P5b: auch eine Entscheidung je Zeile bucht
    const profilDok = gelesen.get(PF.profil(uid));
    const profil = profilDok && istObjekt(profilDok.daten) ? profilDok.daten : null;
    const c = { fs, uid, body: f.anfrage, aktion: f.aktion, cors, zeit, heute, profil, config, configRoh, deps, env, nachgefiltert: f.werte_nachgefiltert, widerruf, profilV6, ungeprueftHinweisVersion };
    if (f.aktion === 'vorschau') return await vorschau(c);
    if (f.aktion === 'einstellungen') return await mitWiederholung(c, () => aktionEinstellungen(c));
    if (f.aktion === 'zeile_vorschau') { const r = await aktionZeileVorschau(c, werkzeuge); return r.antwort; } // P5b: schreibt nichts
    // schreibende Aktionen: Kern an und Signaturschlüssel (fail-closed, vor jeder Arbeit)
    if (effektiverKernModus(kernEnvFuerKonto(env, uid), configRoh) !== 'an') return antwort({ ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'KERN_AUS' }] }, 503, cors);
    if (!schluesselVorhanden(env)) return fehlerMit(503, 'SCHLUESSEL_FEHLT', cors);
    if (f.aktion === 'buchen') return await mitWiederholung(c, () => buchen(c));
    if (f.aktion === 'zeile_entscheiden') return await mitWiederholung(c, () => aktionZeileEntscheiden(c, werkzeuge));
    if (f.aktion === 'zeilen_ausnehmen') return await mitWiederholung(c, () => aktionZeilenAusnehmen(c, werkzeuge));
    if (f.aktion === 'zeile_zuruecknehmen') return await mitWiederholung(c, () => aktionZeileZuruecknehmen(c, werkzeuge)); // PHASE2-L2 Punkt 3
    if (f.aktion === 'nachtrag') return await mitWiederholung(c, () => aktionNachtrag(c, werkzeuge));
    if (f.aktion === 'zurueckziehen') return await mitWiederholung(c, () => aktionZurueckziehen(c, werkzeuge));
    if (f.aktion === 'auszahlung_bank') return await mitWiederholung(c, () => aktionAuszahlungBank(c));
    if (f.aktion === 'monat_vollstaendig') return await mitWiederholung(c, () => aktionMonatVollstaendig(c));
    return fehlerMit(400, 'AKTION_UNBEKANNT', cors);
  } catch (e) {
    if (e instanceof FirestoreFehler && e.art === 'konflikt') return fehlerMit(409, 'KONFLIKT', cors);
    if (e && e.name === 'LesefehlerBericht') return fehlerMit(503, 'LESEFEHLER', cors);
    return regelFehler(e, 'plattformbericht', cors);
  }
}

// Wiederholung bei gleichzeitiger Änderung: fn liefert { antwort } (nichts geschrieben) oder { writes, erfolg(), warteMs? }. Die ganze Prüfung läuft je Versuch neu.
async function mitWiederholung(c, fn) {
  for (let versuch = 0; ; versuch += 1) {
    const r = await fn();
    if (r.antwort) return r.antwort;
    if (r.writes.length > COMMIT_SCHREIBVORGAENGE_MAX) return antwort({ ok: false, fehler: [{ code: 'BUDGET_ERSCHOEPFT', grund: 'commit_zu_gross' }] }, 503, c.cors);
    if (r.warteMs > 0) await (typeof c.deps.warte === 'function' ? c.deps.warte : warteStandard)(r.warteMs);
    try {
      await c.fs.commit(r.writes);
    } catch (e) {
      if (e instanceof FirestoreFehler && e.art === 'konflikt' && versuch < WIEDERHOLUNGEN_MAX) continue;
      throw e;
    }
    return r.erfolg();
  }
}

// ── Kontext lesen und Plan bilden (vorschau und buchen) ───────────────────────────────────────────────────────────────────────────────────
const IN_MAX = 30; // Firestore: höchstens 30 Werte je in-Abfrage
const GLEICHZEITIG = 6;
const ALTBESTAND_SEITEN = 10; // Vertrag 9.1 Weg 3: höchstens 10 Seiten
const ALTBESTAND_SEITE = 300;
const nichtGeloescht = (d) => d.deleted !== true && d.storniert !== true;
const gleicherBetrag = (euro, cent) => Number.isFinite(Number(euro)) && Math.round(Number(euro) * 100) === Math.abs(cent);

async function abfrageIn(fs, uid, feld, werte) {
  const stuecke = []; for (let i = 0; i < werte.length; i += IN_MAX) stuecke.push(werte.slice(i, i + IN_MAX));
  const out = [];
  for (let i = 0; i < stuecke.length; i += GLEICHZEITIG) {
    const teile = await Promise.all(stuecke.slice(i, i + GLEICHZEITIG).map((w) => fs.runQuery(`users/${uid}`, {
      from: [{ collectionId: 'dokumente' }],
      where: { fieldFilter: { field: { fieldPath: feld }, op: 'IN', value: { arrayValue: { values: w.map((v) => ({ stringValue: v })) } } } },
      limit: 300,
    })));
    for (const t of teile) out.push(...t.filter((d) => String(d.pfad).startsWith(`users/${uid}/dokumente/`) && istObjekt(d.daten) && nichtGeloescht(d.daten)));
  }
  return out;
}
const idVon = (d) => String(d.pfad).split('/').pop();
// B15 M1: Ein zurückgezogener Berichtsbeleg (beleg_pb_ mit Storno-Gegenbeleg beleg_pbs_) deckt nichts mehr; sonst bliebe nach dem Zurückziehen jede Erstattung "schon gedeckt" und der Tag nicht neu buchbar.
async function ohneZurueckgezogene(fs, uid, liste) {
  const weg = await stornierteBerichtIds(fs, uid, liste.map(idVon));
  return weg.size ? liste.filter((d) => !weg.has(idVon(d))) : liste;
}

// Altbestand ohne plattform_ref: Belege des Tages (Gleichheit bezahlt_am, höchstens 10 Seiten). Ergebnis { liste, vollstaendig }
async function altbestandDesTages(fs, uid, tag) {
  const liste = []; let cursor = null;
  for (let seite = 0; seite < ALTBESTAND_SEITEN; seite++) {
    const sq = { from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: 'bezahlt_am' }, op: 'EQUAL', value: { stringValue: tag } } }, orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: ALTBESTAND_SEITE };
    if (cursor) sq.startAt = { values: [{ referenceValue: `projects/kontolux-ai/databases/(default)/documents/${cursor}` }], before: false };
    const z = await fs.runQuery(`users/${uid}`, sq);
    liste.push(...z);
    if (z.length < ALTBESTAND_SEITE) return { liste, vollstaendig: true };
    cursor = z[z.length - 1].pfad;
  }
  return { liste, vollstaendig: false };
}

// Phase 2 W6 (K3, BP 3.9): Das gekürzte Original einer aufgeteilten Bestellung (klaerung_gruppe.rolle 'rest') deckt die Verkaufszeile mit dem Gesamtbetrag gesamt_cent (Euro). Sonst das Altfeld betrag.
function deckungsBetrag(d) {
  const g = istObjekt(d) ? d.klaerung_gruppe : null;
  if (istObjekt(g) && g.rolle === 'rest' && Number.isSafeInteger(g.gesamt_cent) && g.gesamt_cent > 0) return g.gesamt_cent / 100;
  return d ? d.betrag : undefined;
}
// Deckung (Vertrag 9.1): gebündelt, nie je Zeile. Ergebnis Map z -> { ergebnis, quelle, beleg_id?, paket_id? }
async function deckungErmitteln(c, bedarf, zeilenMap, ix) {
  const { fs, uid, body: a } = c; const plattform = a.plattform;
  const deckung = {};
  const verkauf = bedarf.verkauf.map((z) => zeilenMap.get(z)).filter(Boolean);
  const erst = bedarf.erstattung.map((z) => zeilenMap.get(z)).filter(Boolean);
  const bezugRefs = [...new Set([...verkauf, ...erst].filter((z) => z.bezug_ref).map((z) => `${plattform}:${z.bezug_ref}`))];
  const treffer1 = bezugRefs.length ? await abfrageIn(c.fs, uid, 'plattform_ref', bezugRefs) : [];
  const nachRef = (ref, filter) => treffer1.filter((d) => d.daten.plattform_ref === ref && filter(d.daten));
  const offen = []; // Verkaufszeilen ohne Treffer in Weg 1 und 2
  for (const z of verkauf) {
    const w1 = z.bezug_ref ? nachRef(`${plattform}:${z.bezug_ref}`, (d) => d.typ === 'rechnung_ausgehend') : [];
    if (w1.length === 1) { deckung[z.z] = gleicherBetrag(deckungsBetrag(w1[0].daten), z.brutto_cent) ? { ergebnis: 'gedeckt', quelle: 'beleg', beleg_id: idVon(w1[0]) } : { ergebnis: 'betrag_weicht_ab', quelle: 'beleg', beleg_id: idVon(w1[0]) }; continue; }
    if (w1.length > 1) { deckung[z.z] = { ergebnis: 'moeglicherweise_gedeckt', quelle: 'beleg' }; continue; }
    const m = /^(\d+):/.exec(ix.zeilen[z.z.slice(0, 16)] || '');
    const paket = m ? ix.pakete[Number(m[1])] : null;
    if (paket && paket.herkunft === 'webhook') { deckung[z.z] = { ergebnis: 'gedeckt', quelle: 'tagesindex', paket_id: paket.id }; continue; }
    offen.push(z);
  }
  if (offen.length) {
    const alt = await altbestandDesTages(fs, uid, a.tag);
    // Version 6, M1: Bei den fünf Profilen passt die Kennung der Berichtszeile oft nicht zur plattform_ref des Webhook-Belegs (Shopify: Bestellnummer gegen numerische ID; Digistore24, CopeCart, SumUp: unbelegte Spalten).
    // Gibt es dann am Tag einen Webhook-Beleg dieser Plattform oder ist der Webhook verbunden, gilt die Zeile als möglicherweise gedeckt (Prüfen), nie als nicht gedeckt: kein zweiter Einnahmebeleg.
    let webhookDa = false;
    if (c.profilV6) {
      const wd = await fs.get(`users/${uid}/webhook_secrets/${plattform}`);
      webhookDa = Boolean(wd && istObjekt(wd.daten) && wd.daten.enabled === true)
        || alt.liste.some((d) => istObjekt(d.daten) && nichtGeloescht(d.daten) && d.daten.typ === 'rechnung_ausgehend' && typeof d.daten.plattform_ref === 'string' && d.daten.plattform_ref.startsWith(`${plattform}:`) && !String(d.daten.quelle || '').startsWith('plattformbericht_'));
    }
    const kandidaten = alt.liste.filter((d) => istObjekt(d.daten) && nichtGeloescht(d.daten) && d.daten.typ === 'rechnung_ausgehend' && !d.daten.plattform_ref && !String(d.daten.quelle || '').startsWith('plattformbericht_')
      && !Object.hasOwn(d.daten, 'klaerung_gruppe')); // Phase 2 W6 (BP 3.9): ein Teil einer aufgeteilten Bestellung ist kein Kandidat ohne Referenz
    for (const z of offen) {
      const nah = kandidaten.some((d) => (plattform === 'stripe' && z.bezug_ref && String(d.daten.buchungstext || '').includes(z.bezug_ref)) || (z.waehrung === 'EUR' && gleicherBetrag(d.daten.betrag, z.brutto_cent)));
      deckung[z.z] = nah || !alt.vollstaendig || webhookDa ? { ergebnis: 'moeglicherweise_gedeckt', quelle: 'altbestand' } : { ergebnis: 'nicht_gedeckt', quelle: null };
    }
  }
  // Erstattung und Rückbuchung (H2): über objekt_ref gegen die Webhook-Korrekturbelege (E1), dann über ursprung_id (E1b)
  if (erst.length) {
    const ohneObjekt = erst.filter((z) => !z.objekt_ref);
    for (const z of ohneObjekt) deckung[z.z] = { ergebnis: 'moeglicherweise_gedeckt', quelle: null };
    const mitObjekt = erst.filter((z) => z.objekt_ref);
    const e1 = mitObjekt.length ? await ohneZurueckgezogene(fs, uid, await abfrageIn(fs, uid, 'plattform_ref', [...new Set(mitObjekt.map((z) => `${plattform}:${z.objekt_ref}`))])) : [];
    const origIds = new Set(); for (const z of mitObjekt) if (z.bezug_ref) for (const d of nachRef(`${plattform}:${z.bezug_ref}`, (x) => x.typ === 'rechnung_ausgehend')) origIds.add(idVon(d));
    const e1b = origIds.size ? await ohneZurueckgezogene(fs, uid, await abfrageIn(fs, uid, 'ursprung_id', [...origIds])) : [];
    const tagVon = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d.bezahlt_am)) ? d.bezahlt_am : d.datum);
    for (const z of mitObjekt) {
      const w = e1.filter((d) => d.daten.plattform_ref === `${plattform}:${z.objekt_ref}` && d.daten.typ === 'rechnung_eingehend' && d.daten.erstattung === true);
      const eigene = new Set(z.bezug_ref ? nachRef(`${plattform}:${z.bezug_ref}`, (x) => x.typ === 'rechnung_ausgehend').map(idVon) : []);
      // Gegenlesung BQ Muss 2: stammt die Kennung von der Eingabe des Nutzers (P5b objekt_ref_angeben), zählt jede nicht zurückgezogene Erstattung zum selben Original, gleich an welchem Tag und mit welchem Betrag
      const entZ = c.zeilenEnt && c.zeilenEnt.plan && istObjekt(c.zeilenEnt.plan[z.z]) ? c.zeilenEnt.plan[z.z] : null;
      const vomNutzer = Boolean(entZ && entZ.art === 'objekt_ref_angeben');
      // Nachlesung BS Hinweis 3: gehört die Erstattung mit der Kennung des Nutzers zu einem anderen Verkauf, deckt sie diese Zeile nicht (sonst fehlt die eigene Erstattung)
      if (vomNutzer && w.length === 1 && eigene.size && typeof w[0].daten.ursprung_id === 'string' && !eigene.has(w[0].daten.ursprung_id)) { deckung[z.z] = { ergebnis: 'moeglicherweise_gedeckt', quelle: 'korrekturbeleg', grund: 'kennung_andere_zahlung' }; continue; }
      if (w.length === 1) { deckung[z.z] = gleicherBetrag(w[0].daten.betrag, z.brutto_cent) ? { ergebnis: 'gedeckt', quelle: 'korrekturbeleg', beleg_id: idVon(w[0]) } : { ergebnis: 'betrag_weicht_ab', quelle: 'korrekturbeleg', beleg_id: idVon(w[0]) }; continue; }
      if (w.length > 1) { deckung[z.z] = { ergebnis: 'moeglicherweise_gedeckt', quelle: 'korrekturbeleg' }; continue; }
      const b = e1b.filter((d) => eigene.has(d.daten.ursprung_id) && d.daten.typ === 'rechnung_eingehend' && (vomNutzer || (tagVon(d.daten) === a.tag && gleicherBetrag(d.daten.betrag, z.brutto_cent))));
      if (b.length && vomNutzer) { // Nachlesung BS Soll E: Grund und Fund nennen; „eine weitere Erstattung“ (deckung_bestaetigt) gilt nur für diesen Fund, nie für eine Deckung über die Kennung selbst
        const vorhanden = b.map((d) => ({ tag: tagVon(d.daten), betrag_cent: Math.abs(Math.round(Number(d.daten.betrag) * 100)) })).filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v.tag)) && Number.isSafeInteger(v.betrag_cent)).sort((x, y) => (x.tag < y.tag ? -1 : x.tag > y.tag ? 1 : x.betrag_cent - y.betrag_cent)).slice(0, 5);
        deckung[z.z] = entZ.deckung_bestaetigt === true ? { ergebnis: 'nicht_gedeckt', quelle: null } : { ergebnis: 'moeglicherweise_gedeckt', quelle: 'korrekturbeleg', grund: 'erstattung_vorhanden', vorhanden };
        continue;
      }
      deckung[z.z] = b.length ? { ergebnis: 'moeglicherweise_gedeckt', quelle: 'korrekturbeleg' } : { ergebnis: 'nicht_gedeckt', quelle: null };
    }
  }
  return deckung;
}

// Altbestand der Gebühren (Weg G): dokumente/stripe_fee_<ref>, höchstens 50 je Anfrage
async function gebuehrAltbestand(fs, uid, refs) {
  const gefunden = [];
  const name = (r) => `stripe_fee_${String(r).replace(/[^A-Za-z0-9_]/g, '')}`;
  for (let i = 0; i < refs.length; i += 50) {
    const stueck = refs.slice(i, i + 50);
    const docs = await fs.batchGet(stueck.map((r) => PF.beleg(uid, name(r))));
    for (const r of stueck) if (docs.get(PF.beleg(uid, name(r)))) gefunden.push(r);
  }
  return gefunden;
}

// Gemeinsamer Kontext beider Aktionen. Liest in EINER Anfrage: profil/settings, Einstellungen der Plattform, Tagesindex (Basis und Fortsetzungen), Protokoll, Tagesdaten, Audit-Kopf.
async function kontextLesen(c, importIdWert) {
  const { fs, uid, body: a, config, profil } = c;
  const pfade = [PF.settings(uid), PF.status(uid, a.plattform), ...indexPfade(uid, a.plattform, a.konto_ref, a.tag), PF.protokoll(uid, importIdWert), PF.tagesdaten(uid, a.tag), kopfPfad(uid)];
  const docs = await fs.batchGet(pfade);
  const ix = await indexLesen(fs, uid, a.plattform, a.konto_ref, a.tag, docs);
  const settingsDok = docs.get(PF.settings(uid)); const statusDok = docs.get(PF.status(uid, a.plattform));
  const status = statusDok && istObjekt(statusDok.daten) ? statusDok.daten : {};
  const settings = settingsDok && istObjekt(settingsDok.daten) ? settingsDok.daten : {};
  const festPerioden = await festPeriodenLesen(fs, uid);
  const kernOpt = await kernOptionenFuerKontoLaden(uid, config, { fs });
  const st = Steuerkern.statusAm(profil, a.tag).status;
  const steuerstatus = st === 'regel' ? 'regel' : st === 'ku' ? 'ku' : null;
  const rcEingang = kernOpt.regeln.rc_eingang === true;
  const voranmeldungOk = Array.isArray(profil.voranmeldung_verlauf) && profil.voranmeldung_verlauf.length > 0; // B-2: bestätigter Voranmeldungszeitraum
  const goldentestGruen = KU_GOLDENTEST_B3_GRUEN && rcEingang && voranmeldungOk; // B-1 (rc_eingang, gegenpartei.land aus dem Profil) und B-2
  const stAr = istObjekt(settings.plattform_gebuehr_steuerart) && istObjekt(settings.plattform_gebuehr_steuerart[a.plattform]) ? settings.plattform_gebuehr_steuerart[a.plattform] : {};
  const hinweisAm = status.ku_13b_hinweis_bestaetigt_am;
  return {
    ix, status, statusDok, settingsDok, tagesdatenDok: docs.get(PF.tagesdaten(uid, a.tag)), protokollDok: docs.get(PF.protokoll(uid, importIdWert)), kopfDok: docs.get(kopfPfad(uid)), festPerioden, kernOpt, steuerstatus,
    fest: festschreibungFuerTag(festPerioden, a.tag), goldentestGruen, voranmeldungOk, rcEingang,
    einstellungen: { gebuehr_steuerart: typeof stAr.wert === 'string' ? stAr.wert : null, ku_13b_hinweis_bestaetigt_am: hinweisAm ? String(hinweisAm) : null, ku_13b_goldentest_gruen: goldentestGruen, rc_eingang: rcEingang },
  };
}

function zeilenPlanEingabe(c, k, importIdWert) {
  const a = c.body; const vorschauModus = c.aktion === 'vorschau';
  void importIdWert;
  return {
    uid: c.uid, plattform: a.plattform, konto_ref: a.konto_ref, tag: a.tag, teil: a.teil, teile: a.teile, profil_id: a.profil_id, profil_version: a.profil_version, datei_sha256: a.datei_sha256,
    zeilen: a.zeilen, summen_app: a.summen_app, ...(a.saldo_vor_cent ? { saldo_vor_cent: a.saldo_vor_cent } : {}), auszahlungen: a.auszahlungen || [], zusatz_version: a.zusatz_version,
    bestaetigungen: vorschauModus ? {} : (a.bestaetigungen || {}), tage_ausnehmen: vorschauModus ? [] : (a.tage_ausnehmen || []),
    kontext: {
      steuerstatus: k.steuerstatus, regeln: c.zeilenEnt ? { ...(istObjekt(k.status.regeln) ? k.status.regeln : {}), ...c.zeilenEnt.regeln } : (istObjekt(k.status.regeln) ? k.status.regeln : {}), deckung: {}, gebuehr_altbestand: [], index: { zeilen: c.zeilenEnt && typeof c.zeilenEnt.ruecknahme === 'string' ? { ...k.ix.zeilen, [c.zeilenEnt.ruecknahme]: String(k.ix.zeilen[c.zeilenEnt.ruecknahme] || '').replace(/:g$/, ':p') } : k.ix.zeilen, pakete_anzahl: k.ix.pakete_anzahl, generation: k.ix.zurueckgezogen_pakete.length },
      festschreibung: k.fest, korrektur: {}, einstellungen: k.einstellungen,
      paket_zaehler_start: 1 + k.ix.pakete.filter((p) => p.quelle_ref === importIdWert).length,
      ...(c.deps.grenzen ? { grenzen: c.deps.grenzen } : {}),
      ...(c.zeilenEnt ? { entscheidungen: c.zeilenEnt.plan } : {}),
    },
  };
}

// Original und Korrekturbeleg zu einer Erstattung oder Rückbuchung (Vertrag 9.2). Ergebnis { grund } oder die Antwort von korrekturBauen mit docId
async function korrekturErmitteln(c, k, b) {
  const { fs, uid, profil } = c; const a = c.body; const plattform = a.plattform; const name = PLATTFORM_NAMEN[plattform];
  const kern = b.korrektur;
  // Notaus erstattung_korrektur und Kern-Option plattform_erstattung: ohne sie kein Korrekturbeleg, sondern "Prüfen" (Vertrag 12 Abschnitt "Übereinstimmungen mit Y")
  if (!featureAktiv(c.config, FEATURE_ERSTATTUNG_KORREKTUR) || k.kernOpt.regeln.plattform_erstattung !== true) return { grund: 'kern_aus' };
  const info = { art: kern.art, ref: kern.plattform_ref, bezugRef: kern.bezug_plattform_ref, abgeleiteteIds: [] };
  const o = await originalFinden(fs, uid, info, `${plattform}_webhook`, []); // die Webhook-Quelle des Originals, nicht plattformbericht_* (istOriginalKandidat prüft gleiche Quelle)
  if (o.grund) return { grund: o.grund };
  const quelle = `plattformbericht_${plattform}`;
  const felder = { typ: 'rechnung_eingehend', betrag: kern.cent / 100, betrag_netto: kern.cent / 100, mwst_satz: 'keine', datum: kern.tag, bezahlt: true, bezahlt_am: kern.tag, quelle, erstattung: true, buchungstext: b.buchungstext, name, absender: name, createdAt: zeitstempel(c.zeit) };
  const r = await korrekturBauen({
    fs, uid, profil, docId: b.beleg_id, tag: kern.tag, cent: kern.cent, art: kern.art, bezugRef: kern.bezug_plattform_ref, orig: o,
    erst: { betrag: kern.cent / 100, quelle, createdAt: c.zeit, buchungstext: b.buchungstext, name, absender: name }, felder: kodiereFelder(felder), zeit: c.zeit, basis: kern.basis, optionen: k.kernOpt, fremdErst: null,
  });
  if (r.grund) return { grund: r.grund };
  return { ...r, felder };
}

// Belegdokument eines Gebühren- oder Einnahmebelegs über den Schreibweg v2 (Vertrag 8). Ergebnis { dok } oder { fehler: code }.
async function standardBeleg(c, k, b) {
  const a = c.body; const plattform = a.plattform; const name = PLATTFORM_NAMEN[plattform]; const tag = a.tag;
  const kern = b.kern; const eingang = b.bericht_art === 'gebuehr';
  const cent = b.summe_cent;
  const eingabe = {
    weg: 'plattformbericht', id: b.beleg_id, richtung: eingang ? 'eingang' : 'ausgang', beleg_art: 'rechnung', steuerwahl: kern.steuerwahl,
    betrag: { cent: kern.netto_cent !== undefined ? kern.netto_cent : kern.brutto_cent, art: kern.netto_cent !== undefined ? 'netto' : 'brutto' },
    rechnungsdatum: tag, leistungsdatum: tag, zahlungen: [{ datum: tag, betrag_cent: cent, art: 'zahlung', kanal: 'plattform' }], herkunft: 'plattform', erfasst_am: c.heute, rechnungsnr: b.rechnungsnr,
    ...(eingang ? { kategorie: 'Bankgebühren' } : {}), ...(kern.gegenpartei ? { gegenpartei: kern.gegenpartei } : {}),
  };
  const r0 = Steuerkern.normalisiereEingabe(eingabe, { profil: c.profil, stichtag: c.heute });
  const kandidat = r0.beleg || r0.entwurf;
  if (!kandidat || !istObjekt(kandidat.steuer)) return { fehler: 'PLAN_INKONSISTENT' };
  const quelle = `plattformbericht_${plattform}`;
  const lf0 = Steuerkern.legacyFelder({ schema_version: 2, id: b.beleg_id, steuer: kandidat.steuer });
  const kategorie = eingang ? 'Bankgebühren' : null;
  const legacy = { typ: lf0.typ, betrag: lf0.betrag, betrag_netto: lf0.betrag_netto, mwst_satz: lf0.mwst_satz, datum: lf0.datum, bezahlt: lf0.bezahlt, bezahlt_am: lf0.bezahlt_am, ...(kategorie ? { kategorie } : {}), ...(lf0.ust_unklar === true ? { ust_unklar: true } : {}), quelle, createdAt: c.zeit };
  const e = v2Entscheiden({ weg: 'plattformbericht', eingabe, profil: c.profil, legacy, stichtag: c.heute, festPerioden: k.festPerioden, nieAblehnen: true, kernOptionen: k.kernOpt });
  if (e.ablehnen || !e.steuer) return { fehler: 'PLAN_INKONSISTENT' };
  const lf = Steuerkern.legacyFelder({ schema_version: 2, id: b.beleg_id, steuer: e.steuer });
  if ((lf.ust_unklar === true) !== (legacy.ust_unklar === true)) { // der Kern hat den Beleg zu UNBEKANNT gemacht: Fingerabdruck der Altfelder nachziehen
    const legacy2 = { ...legacy, ...(lf.ust_unklar === true ? { ust_unklar: true } : {}) }; if (lf.ust_unklar !== true) delete legacy2.ust_unklar;
    e.steuer.migration = { ...(istObjekt(e.steuer.migration) ? e.steuer.migration : {}), legacy_hash: legacyHash(legacy2) };
  }
  const dok = {
    quelle, manuell: false, typ: lf.typ, name, absender: name, rechnungsnr: b.rechnungsnr, datum: lf.datum, bezahlt: lf.bezahlt, bezahlt_am: lf.bezahlt_am,
    betrag: lf.betrag, betrag_netto: lf.betrag_netto, mwst_satz: lf.mwst_satz, ...(kategorie ? { kategorie } : {}), ...(lf.ust_unklar === true ? { ust_unklar: true } : {}),
    buchungstext: b.buchungstext, createdAt: zeitstempel(c.zeit), schema_version: 2, steuer: e.steuer,
    bericht_art: b.bericht_art, ...(b.gebuehr_art ? { gebuehr_art: b.gebuehr_art } : {}), ...(b.gebuehr_steuerart ? { gebuehr_steuerart: b.gebuehr_steuerart } : {}),
  };
  return { dok, nach_festschreibung: e.nach_festschreibung || [] };
}

// Korrekturbeleg: Altfelder der Erstattung, Zusatzfelder des Erzeugers, Steuerteil des Kerns (Vertrag 9.2); bei Rückbuchung das Feld rueckbuchung { bestritten }
function korrekturDokument(b, kr) {
  const dok = { ...kr.felder, ...kr.zusatz, ...(kr.overrides ? kr.overrides : {}), schema_version: 2, steuer: kr.steuer, bericht_art: 'korrektur', ...(b.korrektur.art === 'rueckbuchung' ? { rueckbuchung: { bestritten: b.korrektur.bestritten ?? null } } : {}) };
  for (const feld of kr.entfernen || []) delete dok[feld];
  return dok;
}

// Bericht-Felder, Signatur, Sperre; dann die Proben vor dem Schreiben (fail-closed): der Drift-Wächter des Kerns muss den Steuerteil zu den Altfeldern bestätigen, und der Beleg darf in
// keinen festgeschriebenen Zeitraum wirken (zusätzlich zur Prüfung des Tages). Ergebnis { dok } oder { antwort }.
async function belegFertig(c, k, b, dok) {
  // Version 6: jede Buchung eines ungeprüften Profils ist als zu prüfen gekennzeichnet; die Kennzeichnung steht in bericht und damit in der Signatur (Vertrag 8)
  const bericht = c.profilV6 ? { ...b.bericht, pruefstufe: c.profilV6.pruefstufe, zu_pruefen: true } : b.bericht;
  const sig = await belegSignieren(c.env, c.uid, b.beleg_id, bericht);
  if (!sig) return { antwort: fehlerMit(503, 'SCHLUESSEL_FEHLT', c.cors) };
  const fertig = { ...dok, bericht, bericht_sig: sig, gesperrt: true, gesperrt_durch: ['plattformbericht'], aufbewahrung_bis: b.aufbewahrung_bis };
  let gueltig = false;
  try { gueltig = steuerGueltig(dekodiereWert(kodiereWert(fertig)), b.beleg_id, c.profil, k.kernOpt).gueltig === true; } catch { gueltig = false; } // so, wie Firestore das Dokument zurückgibt
  if (!gueltig) { console.error('plattformbericht_drift'); return { antwort: fehlerMit(500, 'PLAN_INKONSISTENT', c.cors) }; }
  const perioden = wirkPerioden({ id: b.beleg_id, schema_version: 2, steuer: fertig.steuer }, c.profil, k.kernOpt).filter((p) => k.festPerioden.includes(p));
  if (perioden.length) return { antwort: fehlerMit(409, 'FESTGESCHRIEBEN', c.cors, { zeitraum: perioden.sort()[0], weg: 'entsperren', wege: ['entsperren', 'ausnehmen'] }) };
  return { dok: fertig };
}

// Planlauf: deckungBenoetigt, Deckung und Altbestand lesen, planBilden, Korrekturbelege prüfen, bei Gründen zweiter Planlauf.
// Ergebnis { plan, korrekturErg (Map beleg_id -> Ergebnis), importIdWert, k, zeilenMap } oder { antwort }.
async function planLaufen(c) {
  const a = c.body;
  const importIdWert = await importIdBilden({ uid: c.uid, datei_sha256: a.datei_sha256, profil_id: a.profil_id, profil_version: a.profil_version });
  const k = await kontextLesen(c, importIdWert);
  if (!k.steuerstatus) return { antwort: fehlerMit(403, 'PROFIL_FEHLT', c.cors, { grund: 'steuerstatus_unklar' }) };
  const eingabe = zeilenPlanEingabe(c, k, importIdWert);
  const bedarf = await deckungBenoetigt(eingabe);
  if (bedarf.fehler) return { antwort: planFehlerAntwort(bedarf.fehler[0], c, null) };
  const zeilenMap = new Map(); for (const z of a.zeilen) if (!zeilenMap.has(z.z)) zeilenMap.set(z.z, z);
  eingabe.kontext.deckung = await deckungErmitteln(c, bedarf, zeilenMap, k.ix);
  eingabe.kontext.gebuehr_altbestand = a.plattform === 'stripe' ? await gebuehrAltbestand(c.fs, c.uid, bedarf.gebuehr_refs) : [];
  if (c.zeilenEnt) for (const zz of c.zeilenEnt.deckung_ueberschreiben) { const d = eingabe.kontext.deckung[zz]; if (d && d.ergebnis === 'moeglicherweise_gedeckt') eingabe.kontext.deckung[zz] = { ergebnis: 'nicht_gedeckt', quelle: null }; } // P5b fehlt_buchen: nur für die entschiedene Zeile
  let plan = await planBilden(eingabe);
  const korrekturErg = new Map();
  if (plan.ok && plan.belege.some((b) => b.korrektur)) {
    const gruende = {};
    for (const b of plan.belege.filter((x) => x.korrektur)) {
      const r = await korrekturErmitteln(c, k, b);
      if (r.grund) gruende[b.zeilen_z[0]] = { grund: r.grund }; else korrekturErg.set(b.beleg_id, r);
    }
    if (Object.keys(gruende).length) { eingabe.kontext.korrektur = gruende; plan = await planBilden(eingabe); } // zweiter Planlauf: die Zeile wird KORREKTUR_<GRUND>, der Beleg entfällt
  }
  if (c.zeilenEnt && Array.isArray(plan.regeln_angewandt)) plan.regeln_angewandt = plan.regeln_angewandt.filter((x) => !c.zeilenEnt.regel_ids.includes(x.regel_id)); // die Hilfsregel dieser einen Zeile ist keine gespeicherte Regel
  return { plan, korrekturErg, importIdWert, k, zeilenMap, deckung: eingabe.kontext.deckung };
}
const werkzeuge = { kontextLesen, korrekturErmitteln, korrekturDokument, belegFertig, planLaufen, buchen, planFehlerAntwort, deckungErmitteln };

function planFehlerAntwort(f, c, plan, { vorschau = false } = {}) {
  const { code, ...rest } = f;
  if (code === 'FORM') return fehlerAntwort(400, 'FORM', c.cors, rest);
  if (code === 'SUMME_ABWEICHUNG') return fehlerAntwort(409, 'SUMME_ABWEICHUNG', c.cors, rest);
  if (code === 'BUDGET_ERSCHOEPFT') return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', c.cors);
  if (code === 'PLAN_INKONSISTENT') { console.error('plattformbericht_plan_inkonsistent'); return fehlerAntwort(500, 'PLAN_INKONSISTENT', c.cors); }
  if (code === 'FESTGESCHRIEBEN' && !vorschau) return fehlerAntwort(409, 'FESTGESCHRIEBEN', c.cors, { zeitraum: rest.zeitraum ?? null, weg: rest.weg ?? 'entsperren', wege: rest.wege ?? ['entsperren', 'ausnehmen'] });
  void plan;
  return fehlerAntwort(500, 'SERVER_FEHLER', c.cors);
}
const fehlerOhneFest = (plan) => plan.fehler.filter((f) => f.code !== 'FESTGESCHRIEBEN');

// Version 6: Prüfstufe und Kopfherkunft in der Antwort (nur ungeprüfte Profile; Stripe und PayPal: nichts, Antwort wie v5)
const profilAntwort = (c) => (c.profilV6 ? { pruefstufe: c.profilV6.pruefstufe, kopf_quelle: c.profilV6.kopf_quelle, ungeprueft_hinweis: UNGEPRUEFT_HINWEIS } : {});

// Gebührenangaben der Vorschau und der Antwort: Gründe, die nur der Endpunkt kennt (Vertrag 7.3 Zusatzfeld grund bei KU_13B_GOLDENTEST_OFFEN)
function gebuehrenOffenAnreichern(plan, k) {
  return plan.gebuehren_offen.map((g) => (g.code === 'KU_13B_GOLDENTEST_OFFEN' ? { ...g, grund: KU_GOLDENTEST_B3_GRUEN ? 'zeitraum_offen' : 'goldentest_rot' } : g));
}

// ── Aktion vorschau (schreibt nichts, Vertrag 7.2) ──────────────────────────────────────────────────────────────────────────────────────────
async function vorschau(c) {
  const r = await planLaufen(c);
  if (r.antwort) return r.antwort;
  const { plan, k } = r;
  const harte = fehlerOhneFest(plan);
  if (harte.length) return planFehlerAntwort(harte[0], c, plan, { vorschau: true });
  return antwort({
    ok: true, ...profilAntwort(c), import_id: plan.import_id, tag: plan.tag, teil: plan.teil, teile: plan.teile,
    steuerstatus: k.steuerstatus, // Vertrag v8: welche Frage die App stellt (Satz bei Regelbesteuerung, Bestätigung bei Kleinunternehmern); ältere Apps lesen das Feld nicht
    zeilen: { gesamt: plan.zeilen.gesamt, neu: plan.zeilen.neu, schon_gebucht: plan.zeilen.schon_gebucht },
    klassen: plan.klassen, deckung: plan.deckung, belege_geplant: plan.belege_geplant, gebuehren_offen: gebuehrenOffenAnreichern(plan, k), gebuehr_erwartet: plan.gebuehr_erwartet, hinweise: plan.hinweise,
    pruefen: plan.pruefen, regeln_angewandt: plan.regeln_angewandt, auszahlungen: plan.auszahlungen, summenprobe: plan.summenprobe, paket_vorschau: plan.paket_vorschau,
  }, 200, c.cors);
}

// ── Archivprüfung (Vertrag 6.2, 7.3): ARCHIV_FEHLT ──────────────────────────────────────────────────────────────────────────────────────────
async function archivPruefen(c, k, importIdWert) {
  const { body: a, uid, deps } = c; const o = a.original;
  const fehl = (grund) => ({ antwort: fehlerMit(409, 'ARCHIV_FEHLT', c.cors, grund ? { grund } : {}) });
  const gewaehlt = k.status.original_archiv;
  if (gewaehlt !== 'kontolux' && gewaehlt !== 'selbst') return fehl('keine_wahl');
  if (o.modus !== gewaehlt) return fehl('modus_abweichend');
  if (o.modus === 'selbst') return null;
  if (!o.archiv_sha256 || !o.archiv_pfad) return fehl(null);
  if (o.archiv_pfad !== `users/${uid}/plattformberichte/${importIdWert}.zip`) return fehl('pfad');
  if (typeof deps.storageMeta !== 'function') throw Object.assign(new Error('storageMeta fehlt'), { name: 'LesefehlerBericht' });
  let meta;
  try { meta = await deps.storageMeta(o.archiv_pfad); } catch { throw Object.assign(new Error('Speicher nicht erreichbar'), { name: 'LesefehlerBericht' }); }
  if (!meta) return fehl('nicht_gefunden');
  if (!Number.isSafeInteger(o.archiv_groesse) || meta.groesse !== o.archiv_groesse) return fehl('groesse_abweichend');
  return null;
}

// ── Aktion buchen (je Aufruf EIN Tages-Commit, Vertrag 7.3) ───────────────────────────────────────────────────────────────────────────────
async function buchen(c) {
  const { fs, uid, body: a, cors, zeit, heute, env } = c;
  const r = await planLaufen(c);
  if (r.antwort) return { antwort: r.antwort };
  const { plan, korrekturErg, importIdWert, k, zeilenMap } = r;
  if (plan.fehler.length) return { antwort: planFehlerAntwort(plan.fehler[0], c, plan) };
  const arch = c.zeilenEnt ? null : await archivPruefen(c, k, importIdWert); // P5b: die Originaldatei ist beim Import geprüft und abgelegt worden, eine Entscheidung ändert sie nicht
  if (arch) return arch;
  const alt = k.protokollDok && istObjekt(k.protokollDok.daten) ? k.protokollDok.daten : null;
  // Ein späterer Aufruf desselben import_id mit abweichenden Spaltenzahlen ist FORM (feld spalten); verglichen wird Feld für Feld (Reihenfolge der Schlüssel ohne Bedeutung)
  if (alt && istObjekt(alt.spalten) && ['gesamt', 'rollen', 'zusatz', 'ignoriert', 'zusatz_verworfen', 'kopf_sha256'].some((f) => alt.spalten[f] !== a.spalten[f])) return { antwort: fehlerMit(400, 'FORM', cors, { feld: 'spalten' }) };
  // Auszahlungen: der erste gespeicherte betrag_cent gilt (Vertrag 7.3)
  const ausRefs = [...new Set([...(plan.auszahlungen_commit || []).map((x) => x.auszahlung_ref), ...(a.auszahlungen || []).map((x) => x.auszahlung_ref)])];
  const pfadAus = (ref, hash) => PF.auszahlung(uid, a.plattform, hash);
  const hashes = new Map(); for (const ref of ausRefs) hashes.set(ref, (await sha24(ref)));
  const ausDocs = ausRefs.length ? await fs.batchGet(ausRefs.map((x) => pfadAus(x, hashes.get(x)))) : new Map();
  for (const x of a.auszahlungen || []) {
    const d = ausDocs.get(pfadAus(x.auszahlung_ref, hashes.get(x.auszahlung_ref)));
    if (d && istObjekt(d.daten) && Number.isSafeInteger(d.daten.betrag_cent) && d.daten.betrag_cent !== x.betrag_cent) return { antwort: fehlerMit(409, 'SUMME_ABWEICHUNG', cors, { feld: 'auszahlungen' }) };
  }
  const wartend = plan.zeilen.offen > 0;
  const tagGebucht = !wartend;
  // Nichts zu schreiben
  if (!plan.schreibt && !plan.ausgenommen) {
    const gebucht = alt && alt.status === 'gebucht';
    // B15 Reste M-A: ein Teil, der nichts Neues enthält (alles schon durch einen anderen Import gebucht) und auf nichts wartet, gilt als erledigt; sonst bliebe ein Tag mit mehreren Teilen für immer unfertig. Nur das Protokoll wird fortgeschrieben.
    const teilNr = Number.isInteger(a.teil) ? a.teil : 1;
    const vermerken = Boolean(alt && k.protokollDok) && tagGebucht && (Number.isInteger(a.teile) ? a.teile : 1) > 1 && !((istObjekt(alt.teile_gebucht) && Array.isArray(alt.teile_gebucht[a.tag]) ? alt.teile_gebucht[a.tag] : []).includes(teilNr)) && !(alt.tage_gebucht || []).includes(a.tag) && !(alt.tage_zurueckgezogen || []).includes(a.tag); // ein zurückgezogener Tag ohne neue Pakete gilt nicht als gebucht
    let vermerkt = null;
    if (vermerken) vermerkt = protokollFortschreiben({ alt, a, uid, importIdWert, plan, zeilenNeu: [], neuBelege: [], neuPakete: [], tagGebucht, ausgenommen: false, zeit, nachgefiltert: 0, original: a.original, ungeprueftHinweisVersion: c.ungeprueftHinweisVersion });
    const nz = {
      ok: true, ...profilAntwort(c), ergebnis: 'nichts_zu_buchen', ...(gebucht ? { grund: 'IMPORT_SCHON_GEBUCHT' } : {}), import_id: importIdWert, tag: a.tag, teil: a.teil, teile: a.teile, pakete: [], belege: [],
      zeilen: { neu: 0, schon_gebucht: plan.zeilen.schon_gebucht, offen: plan.zeilen.offen, pruefen: plan.zeilen.pruefen }, gebuehren_offen: gebuehrenOffenAnreichern(plan, k),
      offene_rueckbuchungen: plan.offene_rueckbuchungen, hinweise: plan.hinweise, auszahlungen: [],
      protokoll: { status: vermerkt ? vermerkt.status : (alt ? alt.status : 'teilweise'), tage_gebucht: vermerkt ? vermerkt.tage_gebucht.length : (alt && Array.isArray(alt.tage_gebucht) ? alt.tage_gebucht.length : 0), tage_erwartet: a.tage_erwartet.length },
    };
    if (!vermerkt) return { antwort: antwort(nz, 200, cors) };
    return { writes: [schreibe.setzen(PF.protokoll(uid, importIdWert), vermerkt, { updateTime: k.protokollDok.updateTime })], warteMs: 0, erfolg: () => antwort(nz, 200, cors) };
  }
  // Pakete signieren, Belege bauen
  const writes = [];
  const neuPakete = []; const neuBelege = [];
  const paketDokumente = [];
  for (const p of plan.pakete) {
    const sig = await paketSignieren(env, uid, p.id, p.sha256);
    if (!sig) return { antwort: fehlerMit(503, 'SCHLUESSEL_FEHLT', cors) };
    const { id, ...rest } = p;
    paketDokumente.push({ id, daten: { ...rest, sig } });
    neuPakete.push(id);
  }
  const belegDokumente = [];
  for (const b of plan.belege) {
    let dok;
    if (b.bericht_art === 'korrektur') {
      const kr = korrekturErg.get(b.beleg_id);
      if (!kr) return { antwort: fehlerMit(500, 'PLAN_INKONSISTENT', cors) };
      dok = korrekturDokument(b, kr);
    } else {
      const sb = await standardBeleg(c, k, b);
      if (sb.fehler) { console.error('plattformbericht_beleg_unbrauchbar'); return { antwort: fehlerMit(500, sb.fehler, cors) }; }
      dok = sb.dok;
    }
    const fertig = await belegFertig(c, k, b, dok);
    if (fertig.antwort) return { antwort: fertig.antwort };
    belegDokumente.push({ id: b.beleg_id, daten: fertig.dok });
    neuBelege.push(b.beleg_id);
  }
  // Die Beleg-ID ist deterministisch: ein schon vorhandener Beleg (zum Beispiel nach zurueckziehen) bricht diesen Tag ab (BELEG_VORHANDEN, nichts geschrieben)
  if (belegDokumente.length) {
    const da = await fs.batchGet(belegDokumente.map((x) => PF.beleg(uid, x.id)));
    const vorhanden = belegDokumente.find((x) => da.get(PF.beleg(uid, x.id)));
    if (vorhanden) return { antwort: fehlerMit(409, 'BELEG_VORHANDEN', cors, { beleg_id: vorhanden.id }) };
  }
  // Schreibvorgänge: Pakete, Index, Belege, Tagesbewegung, Auszahlungen, Protokoll, Audit, Zähler
  for (const p of paketDokumente) writes.push(schreibe.anlegen(PF.paket(uid, p.id), p.daten));
  writes.push(...indexSchreiben({ ix: k.ix, uid, plattform: a.plattform, konto_ref: a.konto_ref, tag: a.tag, neueEintraege: plan.index_eintraege, neuePakete: plan.index_pakete, zeit }));
  for (const b of belegDokumente) writes.push(schreibe.anlegen(PF.beleg(uid, b.id), b.daten));
  const name = PLATTFORM_NAMEN[a.plattform];
  const eintraege = plan.tagesbewegung.eintraege.map((e) => ({ ...e, beschreibung: plan.belege.find((b) => b.beleg_id === e.beleg_id).buchungstext }));
  writes.push(...tagesbewegungSchreiben({ uid, tag: a.tag, eintraege, tagesdatenDok: k.tagesdatenDok, settingsDok: k.settingsDok, beschreibung: `${name} Berichtsimport` }));
  // Auszahlungsdatensätze
  const auszahlungenAntwort = [];
  const summeNeu = new Map((plan.auszahlungen_commit || []).map((x) => [x.auszahlung_ref, x.summe_netto_cent]));
  for (const ref of ausRefs) {
    const x = (a.auszahlungen || []).find((y) => y.auszahlung_ref === ref);
    const pfad = pfadAus(ref, hashes.get(ref)); const d = ausDocs.get(pfad); const da = d && istObjekt(d.daten) ? d.daten : {};
    const betrag = Number.isSafeInteger(da.betrag_cent) ? da.betrag_cent : (x ? x.betrag_cent : null);
    const summe = (Number.isSafeInteger(da.summe_netto_bericht_cent) ? da.summe_netto_bericht_cent : 0) + (summeNeu.get(ref) || 0);
    if (!summeNeu.has(ref) && !(x && !Number.isSafeInteger(da.betrag_cent))) continue; // nichts Neues für diesen Datensatz
    const diff = betrag === null ? null : betrag - summe;
    const waehrung = da.waehrung || (x ? x.waehrung : 'EUR');
    const status = auszahlungsStatus({ waehrung, differenz: diff, hatBank: Boolean(da.bank), alt: da.status });
    const daten = {
      plattform: a.plattform, konto_ref: a.konto_ref, ref, datum: da.datum || (x ? x.datum : null), betrag_cent: betrag, waehrung, summe_netto_bericht_cent: summe, differenz_cent: diff, status,
      ...(da.bank ? { bank: da.bank, zugeordnet_am: da.zugeordnet_am, zugeordnet_durch: da.zugeordnet_durch } : {}), import_ids: [...new Set([...(Array.isArray(da.import_ids) ? da.import_ids : []), importIdWert])].sort(), aktualisiert_am: zeitstempel(zeit),
    };
    writes.push(schreibe.setzen(pfad, daten, d ? { updateTime: d.updateTime } : { exists: false }));
    auszahlungenAntwort.push({ auszahlung_ref: ref, status, differenz_cent: diff === null ? 0 : diff });
  }
  // Protokoll
  const zeilenNeu = plan.zeilen_plan.filter((z) => z.verpackt && zeilenMap.has(z.z)).map((z) => ({ ...zeilenMap.get(z.z), klasse: z.klasse }));
  const protokoll = protokollFortschreiben({ alt, a, uid, importIdWert, plan, zeilenNeu, neuBelege, neuPakete, tagGebucht, ausgenommen: plan.ausgenommen, zeit, nachgefiltert: c.nachgefiltert, original: a.original, ungeprueftHinweisVersion: c.ungeprueftHinweisVersion, ...(c.zeilenEnt ? { entscheidung: c.zeilenEnt.protokoll } : {}) });
  writes.push(schreibe.setzen(PF.protokoll(uid, importIdWert), protokoll, k.protokollDok ? { updateTime: k.protokollDok.updateTime } : { exists: false }));
  // Kein Belegzähler (Entscheidung Jona 02.12.2026: es gibt nur Nachrichten- und Upload-Limits; der frühere Mess-Zähler hatte keinen Leser in der App)
  // Audit (nur IDs, Tage und Zähler)
  const audit = await auditKette(uid, k.kopfDok, [{
    aktion: c.zeilenEnt ? 'bericht_zeile_entscheidung' : 'bericht_import', ziel: `plattformimporte/${importIdWert}`,
    details: { import_id: importIdWert, tag: a.tag, plattform: a.plattform, pakete: neuPakete.length, belege: belegDokumente.length, zeilen: zeilenNeu.length, regeln: (plan.regeln_angewandt || []).map((x) => x.regel_id).slice(0, 20), ausgenommen: plan.ausgenommen === true, ...(c.zeilenEnt ? { z: c.zeilenEnt.protokoll.z16, entscheidung: c.zeilenEnt.protokoll.wert ? c.zeilenEnt.protokoll.wert.art : 'zurueckgenommen' } : {}) }, // PHASE2-L2 Punkt 3: wert null = Einzelrücknahme
  }], zeit);
  writes.push(...audit.writes);
  const warteMs = abstandMs(k, zeit, a.tag, plan);
  const ergebnis = plan.ausgenommen ? 'nichts_zu_buchen' : (wartend || plan.offene_rueckbuchungen.length ? 'teilweise' : 'gebucht');
  return {
    writes, warteMs,
    daten: { belege: belegDokumente.map((b) => ({ beleg_id: b.id, bericht_art: b.daten.bericht_art, summe_cent: plan.belege.find((x) => x.beleg_id === b.id).summe_cent })), pakete: neuPakete, protokoll_status: protokoll.status },
    erfolg: async () => {
      // Vertrag v8: Antwort auf die Satzfrage nach dem Tages-Commit über den Klärungsweg (regel/plattformbericht-satz.js); ohne Feld (alte App) nichts davon, Antwort wie bisher
      const es = a.bestaetigungen && a.bestaetigungen.einnahme_satz;
      const satz = es ? await einnahmeSatzAnwenden({ c, antwortWert: es, importId: importIdWert, belege: plan.belege.filter((b) => b.bericht_art === 'einnahme' && belegDokumente.some((x) => x.id === b.beleg_id)).map((b) => ({ beleg_id: b.beleg_id, land: b.land, tag: a.tag, summe_cent: b.summe_cent })) }) : null;
      return antwort({
      ok: true, ...profilAntwort(c), ergebnis, ...(plan.ausgenommen ? { ausgenommen: true } : {}), import_id: importIdWert, tag: a.tag, teil: a.teil, teile: a.teile, pakete: neuPakete,
      belege: belegDokumente.map((b) => ({ beleg_id: b.id, bericht_art: b.daten.bericht_art, summe_cent: plan.belege.find((x) => x.beleg_id === b.id).summe_cent })),
      zeilen: { neu: zeilenNeu.length, schon_gebucht: plan.zeilen.schon_gebucht, offen: plan.zeilen.offen, pruefen: plan.zeilen.pruefen },
      gebuehren_offen: gebuehrenOffenAnreichern(plan, k), offene_rueckbuchungen: plan.offene_rueckbuchungen, hinweise: plan.hinweise, auszahlungen: auszahlungenAntwort,
      protokoll: { status: protokoll.status, tage_gebucht: protokoll.tage_gebucht.length, tage_erwartet: protokoll.tage_erwartet.length },
      ...(satz ? { einnahme_satz: satz } : {}),
    }, 200, cors);
    },
  };
}

// Mindestens 1 Sekunde Abstand zu einem Commit auf profil/settings (Vertrag 7.3 Nr. 7): berechnet aus der Aktualisierungszeit des gelesenen Dokuments, nur wenn profil/settings betroffen ist
function abstandMs(k, zeit, tag, plan) {
  const betroffen = plan.tagesbewegung.ausgaben_cent !== 0;
  const ut = k.settingsDok && k.settingsDok.updateTime ? Date.parse(k.settingsDok.updateTime) : NaN;
  if (!betroffen || !Number.isFinite(ut)) return 0;
  const rest = ABSTAND_MS - (Date.parse(zeit) - ut);
  void tag;
  return rest > 0 && rest <= ABSTAND_MS ? Math.ceil(rest) : 0;
}

export async function sha24(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 24);
}
