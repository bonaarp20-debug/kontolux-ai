// regel/kurs-nachtrag.js: Integrationen Stufe 2b-II, W3 (Bauplan Y Abschnitt 2.2 und 4). Kursnachtrag für Einnahmen in Fremdwährung (Feld fremd, Status vorlaeufig_kurs_fehlt).
//
// Je Beleg: Monat des BMF-Kurses aus dem KERN-Beleg (Steuerkern.fremdKursMonat: Ist = Monat der Vereinnahmung, Soll = Leistungsmonat, Anzahlung = Zahlungsmonat),
// Kurs aus der Tabelle config/ust_kurse_<JJJJ> (regel/ust-kurse.js), Euro-Betrag aus dem Kern (Steuerkern.fremdUmrechnen, je Position kaufmännisch gerundet). Dann gehen
// im SELBEN PATCH mit updateTime-Vorbedingung die Altfelder auf den Euro-Betrag (der Träger der Zahl für alle Aufrufer von belegFuerKern, Bauplan 2.2): betrag, betrag_netto,
// mwst_satz, kategorie, sachkonto, ust_unklar fällt weg, die Fremdwährungs-Hinweise verlassen den Buchungstext; fremd bekommt kurs, kurs_monat, kurs_bezug, kurs_beleg,
// euro_cent und status 'endgueltig'. Vorher prüft der Kern selbst nach (alleWirkungen mit der Option fremdwaehrung): würde er den Beleg ausschließen, wird nichts geschrieben.
// Festgeschriebene Zeiträume (V7): nie still ändern. Betrifft die Änderung einen festgeschriebenen UStVA- oder EÜR-Zeitraum, wird nichts am Beleg geschrieben, stattdessen
// entsteht ein Eintrag in users/{uid}/klaerliste_kurs/{belegId} (Klärliste, die App zeigt sie).
// Tageslauf: kursNachtragLauf (Cron) geht die Konten aus der KV-Liste kursoffen:v1:<uid> durch (jeder Beleg mit fremd merkt sein Konto vor); je Konto kursNachtragFuerKonto.
// Alles hinter dem Schalter fremdwaehrung (Kern-Option fremdwaehrung des Kontos, also mit Zustimmung zur AGB-Fassung und kern_max an). Wirft nie nach außen.
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht, schreibe } from './firestore.js';
import { istObjekt, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, kernOptionenFuerKontoLaden, listeAlle, UID_MUSTER, FEATURE_FREMDWAEHRUNG } from './gemeinsam.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { kategorieFuerSatz } from './fremd-feld.js';
import { kursOffeneErstattungenBauen } from './erstattung-korrektur.js';
import { ustKursPfad } from './ust-kurse.js';

export const KURSOFFEN_PRAEFIX = 'kursoffen:v1:';
export const KLAERLISTE = (uid, id) => `users/${uid}/klaerliste_kurs/${id}`;
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const NAME_PRAEFIX = 'projects/kontolux-ai/databases/(default)/documents/';
// Grenzen (Korrektur nach Gegenlesung AR, M3/M4; AT-M1/AT-M2). Alle Werte sind für Workers Paid bemessen (10.000 Unteranfragen je Aufruf), der Cron-Lauf teilt sich den Aufruf mit anderen Aufgaben.
// Bemessung des Kontobudgets (AT-M1): 50 Belege je Lauf (SCHREIB_MAX) mit je 3 Unteranfragen für ein neues steuer (V2NEU_KOSTEN, siehe dort) = 150, dazu etwa 10 Lesungen und RESERVE: 200.
// Gesamtgrenze je Lauf 2.000 (20 % des Limits), damit der Rest des Cron-Aufrufs (Löschläufe, KV) Platz behält; im ungünstigsten Fall wären das etwa 10 Konten mit je 50 Belegen.
const SEITE = 100;                 // Belege je Abfrage (eine Unteranfrage); weitere Seiten im selben Lauf, solange das Budget reicht
const SCHREIB_MAX = 50;            // Belege, die ein Konto je Lauf nachträgt (ein commit, höchstens 500 Schreibvorgänge)
const MAX_KONTEN_JE_LAUF = 30;     // Konten je Lauf (Fenster der Rotation)
const BUDGET_JE_KONTO = 200;       // harte Grenze der Firestore-Unteranfragen je Konto (Schicht), zugleich weiche Grenze samt geschätzter v2Neu-Kosten
// Unteranfragen je v2Neu (Schreibweg V2: v2Vorbereiten, regel/schreibweg-v2.js): eine eigene Schicht mit Budget 3 (batchGet Konfiguration und Profil, Liste der Festschreibungen, Kern-Optionen),
// das ist zugleich die harte Obergrenze je Aufruf (ein vierter Zugriff wirft BudgetFehler, der Aufruf ergibt dann null). Gemessen wird nicht, die Schicht zählt auf ihre eigene Grenze (Gate B15 prüft sie mit Last).
const V2NEU_KOSTEN = 3;
const RESERVE = 4;                 // bleibt für den commit der Belege, der Klärliste und das Audit
// AV-N2 (bewusst nicht gebaut): gezählt wird nur der Kursnachtrag; die Läufe davor im selben 03:00-Aufruf (Löschläufe, Erinnerungen, Archiv, Kurse) und die KV-Operationen zählen nicht mit. Wird das Limit trotzdem erreicht, wirft jeder weitere fetch: die Konten melden 'fehler', commits sind atomar, es entsteht kein falscher Wert, nur ausgelassene Arbeit (Gate B15 misst den ganzen Aufruf).
const GESAMT_JE_LAUF = 2000;       // Obergrenze der (geschätzten) Unteranfragen über alle Konten eines Laufs
const KV_SEITEN_MAX = 10;          // KV-Liste der vorgemerkten Konten: höchstens 10 Seiten à 1.000
export const FORTSCHRITT_KEY = 'kursoffen-fortschritt:v1'; // KV: bis zu welchem Konto die Rotation gekommen ist (beginnt nicht mit KURSOFFEN_PRAEFIX, taucht in der Kontenliste nicht auf)
const AUS_TAGE = 14;               // Konten, für die der Nachtrag so lange ausgeschaltet ist (aus), verlieren ihren Merker
// Schlussfixrunde (CD-Hinweis 2): fehlt der Tabellenkurs für den Vergleich mit einem eigenen Kurs (P6) so viele Monate nach dem Kursmonat noch immer (Jahrestabelle fehlt, Währung
// ausgesetzt), wartet der Vergleich nicht mehr: der vom Nutzer bestätigte Kurs bleibt stehen (er ist die Grundlage der Buchung), der Merker hält das Konto nicht mehr für immer in der Rotation.
const VERGLEICH_WARTEN_MONATE = 3;
const monatsAbstand = (von, bis) => (Number(bis.slice(0, 4)) * 12 + Number(bis.slice(5, 7))) - (Number(von.slice(0, 4)) * 12 + Number(von.slice(5, 7)));

const komma = (kurs) => String(kurs).replace('.', ',');
const MONATSNAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatsName = (m) => `${MONATSNAMEN[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const betragText = (cent, stellen = 2) => (cent / 100).toFixed(stellen).replace('.', ',');

// Buchungstext ohne die Fremdwährungs-Hinweise der Sofortsperre (Stufe 1 und S0); die Umrechnung steht danach als eigener Teil. Die Erkennung "Fremdwährung:" und
// "nicht in Euro umgerechnet" darf danach nicht mehr zutreffen (DATEV und Erstattungs-Zuordnung erkennen Fremdwährungsbelege daran).
export function buchungstextNachUmrechnung(text, { waehrung, betragCent, kurs, monat }) {
  const teile = String(text || '').split(' · ').filter((t) => t !== '')
    .filter((t) => !(t.startsWith('Fremdwährung:') && t.includes('nicht in Euro umgerechnet')))
    .filter((t) => !(t.startsWith('Steuersatz offen:') && t.includes('Betrag in Fremdwährung')))
    .filter((t) => !(t.startsWith('Einnahme in ') && t.includes('nicht in Euro umgerechnet')));
  teile.push(`Umgerechnet aus ${betragText(betragCent)} ${waehrung} zum Monatskurs des Bundesfinanzministeriums für ${monatsName(monat)} (1 EUR = ${komma(kurs)} ${waehrung})`);
  return teile.join(' · ');
}

// Kern-Beleg für die Monatsbestimmung. Ein gespeichertes steuer (Kern-Modus 'an') zählt nur, wenn es einen Leistungstag trägt (z. B. Shopify mit Bestelldatum aus plattform_daten); ohne
// Leistungstag (Webhook ohne Leistungsdatum, Blocker PF_LEISTUNG) gilt der Beleg aus den Altfeldern wie ein v1-Beleg (Leistungstag = Zahlungstag).
function kernBelegVorNachtrag(dok, id, profil) {
  try {
    const r = Steuerkern.belegFuerKern({ ...dok, id }, profil).beleg;
    if (r && istObjekt(r.steuer) && istObjekt(r.steuer.leistung) && Steuerkern.istDatum(r.steuer.leistung.bis)) return r;
    const { steuer, schema_version, ...alt } = dok; // eslint-disable-line no-unused-vars
    return Steuerkern.belegFuerKern({ ...alt, id }, profil).beleg;
  } catch { return null; }
}

// Phase 1: braucht der Beleg einen (neuen) Kurs, und für welchen Monat? Ergebnis { aktion: 'kurs_holen', km } | { aktion: 'warten'|'nichts', grund }
export function nachtragVorpruefung(dok, id, profil) {
  const f = istObjekt(dok) ? dok.fremd : null;
  if (!Steuerkern.fremdGueltig(f) || f.kurs_quelle !== 'bmf_monat') return { aktion: 'nichts', grund: 'kein_bmf_fremd' };
  if (!['vorlaeufig_kurs_fehlt', 'endgueltig'].includes(f.status)) return { aktion: 'nichts', grund: 'status' };
  if (dok.typ !== 'rechnung_ausgehend') return { aktion: 'nichts', grund: 'keine_einnahme' };
  const beleg = kernBelegVorNachtrag(dok, id, profil);
  if (!beleg || !istObjekt(beleg.steuer)) return { aktion: 'nichts', grund: 'kern_beleg' };
  const km = Steuerkern.fremdKursMonat(beleg.steuer, profil);
  if (!km) return { aktion: 'warten', grund: 'monat_unbekannt' };
  // Klärungsweg P6 (Gegenlesung BT, S2/S6): vom Nutzer bestätigte Umrechnungen (Marke klaerung_fremd) nie still neu rechnen. Ändert sich der Kursmonat (z. B. Profil Soll/Ist), kommt der Beleg in die
  // Klärliste („neu klären“); ein selbst eingetragener Kurs wird gegen den später veröffentlichten Tabellenkurs verglichen (Abweichung = Klärliste).
  const p6 = istObjekt(dok.steuer) && istObjekt(dok.steuer.migration) && istObjekt(dok.steuer.migration.klaerung) && dok.steuer.migration.klaerung.art === 'klaerung_fremd';
  if (f.status === 'endgueltig' && p6) {
    if (f.kurs_monat !== km.monat) return { aktion: 'markieren', grund: 'kurs_monat_geaendert', km };
    if (istObjekt(f.kurs_beleg) && f.kurs_beleg.quelle === 'nutzer') return { aktion: 'kurs_vergleichen', km };
    return { aktion: 'nichts', grund: 'aktuell' };
  }
  if (f.status === 'endgueltig' && f.kurs_monat === km.monat && typeof f.kurs === 'string') return { aktion: 'nichts', grund: 'aktuell' };
  return { aktion: 'kurs_holen', km };
}

// Phase 2: rein. kurs: Eintrag aus kursLesen ({ kurs, beleg } | { ausgesetzt } | null). optionen: Kern-Optionen des Kontos (fremdwaehrung an). fest: Menge der IDs
// festgeschriebener Zeiträume ('ust-2026-10', 'euer-2026-10', ...). sachkonto: (kategorie) => Text.
// Ergebnis { aktion: 'warten'|'nichts'|'nicht_unterstuetzt'|'klaerliste'|'schreiben', grund?, felder?, entfernen?, fremd?, perioden? }
export function nachtragBerechnen({ dok, id, profil, km, kurs, optionen, fest = new Set(), sachkonto = () => '' }) {
  const f = dok.fremd;
  if (kurs && kurs.ausgesetzt) return { aktion: 'nicht_unterstuetzt', grund: 'waehrung_ausgesetzt' };
  if (!kurs || typeof kurs.kurs !== 'string') return { aktion: 'warten', grund: 'kurs_fehlt' };
  const satz = Number.isSafeInteger(f.satz_bp) ? f.satz_bp : null;
  const kat = satz === null ? null : kategorieFuerSatz(satz);
  if (!kat) return { aktion: 'nichts', grund: 'satz_offen' };
  const fremdNeu = { ...f, kurs: kurs.kurs, kurs_monat: km.monat, kurs_bezug: km.bezug, kurs_beleg: { ...(istObjekt(kurs.beleg) ? kurs.beleg : {}) }, status: 'endgueltig' };
  const u = Steuerkern.fremdUmrechnen(fremdNeu, satz);
  if (!u) return { aktion: 'nichts', grund: 'umrechnung' };
  fremdNeu.euro_cent = u.euro_cent;
  const felder = {
    fremd: fremdNeu,
    betrag: u.euro_cent / 100,
    betrag_netto: u.netto_cent / 100,
    mwst_satz: kat.mwst_satz,
    kategorie: kat.kategorie,
    sachkonto: sachkonto(kat.kategorie),
    buchungstext: buchungstextNachUmrechnung(dok.buchungstext, { waehrung: f.waehrung, betragCent: f.betrag_cent, kurs: kurs.kurs, monat: km.monat }),
  };
  const neu = { ...dok, ...felder };
  delete neu.ust_unklar;
  // Der Kern prüft nach: Beleg gerechnet, nicht ausgeschlossen, Kursmonat und Betrag passen (K5)
  let kernBeleg = null;
  let ws = [];
  try {
    kernBeleg = Steuerkern.belegFuerKern({ ...neu, id }, profil, optionen).beleg;
    ws = kernBeleg ? Steuerkern.alleWirkungen([kernBeleg], profil, optionen) : [];
  } catch { kernBeleg = null; }
  if (!kernBeleg || !ws.length || ws.some((w) => w.status && w.status !== 'berechnet' && w.status !== 'information') || !ws.some((w) => w.welt === 'ust' || w.welt === 'euer')) return { aktion: 'nichts', grund: 'kern_lehnt_ab' };
  // Zeiträume: neue Wirkung und (bei schon endgültigen Belegen) die bisherige
  const perioden = new Set(wirkPerioden(kernBeleg, profil, optionen));
  if (f.status === 'endgueltig') {
    try { const alt = Steuerkern.belegFuerKern({ ...dok, id }, profil, optionen).beleg; if (alt) for (const p of wirkPerioden(alt, profil, optionen)) perioden.add(p); } catch { /* nur neue */ }
  }
  const gesperrt = [...perioden].filter((p) => fest.has(p)).sort();
  if (gesperrt.length) return { aktion: 'klaerliste', grund: 'zeitraum_festgeschrieben', perioden: gesperrt, felder, fremd: fremdNeu };
  return { aktion: 'schreiben', felder, entfernen: ['ust_unklar'], fremd: fremdNeu, perioden: [...perioden].sort() };
}

// ---------------------------------------------------------------------------------------------
// Konto
// ---------------------------------------------------------------------------------------------
// Seitenweise nach Dokument-ID sortiert (Gleichheitsfilter plus __name__ aufsteigend braucht keinen eigenen Index); nachId: danach weiterlesen (Cursor)
const abfrage = (feld, wert, limit, uid = null, nachId = null) => ({
  from: [{ collectionId: 'dokumente' }], where: { fieldFilter: { field: { fieldPath: feld }, op: 'EQUAL', value: { stringValue: wert } } }, limit,
  orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
  ...(nachId && uid ? { startAt: { values: [{ referenceValue: `${NAME_PRAEFIX}users/${uid}/dokumente/${nachId}` }], before: false } } : {}),
});

async function kursEintrag(fs, cache, monat, waehrung) {
  const jahr = monat.slice(0, 4);
  if (!cache.has(jahr)) { const d = await fs.get(ustKursPfad(jahr)); cache.set(jahr, d && istObjekt(d.daten) ? d.daten : null); }
  const t = cache.get(jahr);
  if (!t) return null;
  if (Array.isArray(t.ausgesetzt) && t.ausgesetzt.includes(waehrung)) return { ausgesetzt: true };
  const e = istObjekt(t.monate) ? t.monate[monat] : null;
  const k = e && istObjekt(e.kurse) ? e.kurse[waehrung] : null;
  if (typeof k !== 'string') return null;
  return { kurs: k, monat, beleg: { gz: e.gz ?? null, datum_schreiben: e.datum_schreiben ?? null, url: e.url ?? null, version_param: e.version_param ?? null, abruf: e.abruf ?? null, sha256: e.sha256 ?? null } };
}

// Nachtrag für ein Konto. deps: { token, fetchFn, sachkonto(uid, kategorie) -> Promise<Text>, v2Neu(uid, dokId, dok) -> Promise<{steuer, schema_version}|null>, jetzt, heute, budget, seite, schreibMax }
// opt: { nurId } (ein Beleg direkt nach dem Schreiben), { mitEndgueltig } (Prüfung der schon endgültigen Belege auf geänderten Kursmonat, seitenweise mit eigenem Cursor endNach), { startNach } (Cursor: Belege hinter dieser ID).
// Die Liste der vorläufigen Belege wird seitenweise nach ID gelesen (SEITE je Abfrage) und im selben Lauf durchgegangen, solange das Budget reicht: hängende Fälle (festgeschriebener Zeitraum,
// vom Kern abgelehnt, Satz offen) halten keinen neuen Beleg auf (AR M3). Fälle, die schon in der Klärliste stehen und deren Zeiträume noch festgeschrieben sind, gelten als zurückgestellt
// (kein erneuter Eintrag, kein Beleg-Schreiben). Reicht das Budget nicht bis zum Ende der Liste, steht in weiter die ID des letzten geprüften Belegs (der nächste Lauf liest dahinter weiter).
// Ergebnis { aus?, geschrieben, klaerliste, warten, offen, weiter, endGeprueft, endWeiter, verbraucht, fehler? }: endGeprueft = die Prüfung der endgültigen Belege lief bis zum Ende der Liste (AT-N1), endWeiter = Cursor, falls nicht.
export async function kursNachtragFuerKonto({ uid, deps, nurId = null, mitEndgueltig = false, startNach = null, endNach = null }) {
  const aus = { geschrieben: 0, klaerliste: 0, warten: 0, offen: 0, weiter: null, endGeprueft: false, endWeiter: null, verbraucht: 0 };
  let fs = null;
  let v2n = 0;
  const verbraucht = () => (fs ? fs.unteranfragen : 0) + v2n * V2NEU_KOSTEN;
  try {
    if (!UID_MUSTER.test(String(uid || ''))) return { ...aus, aus: true, verbraucht: 1 };
    const budget = deps.budget || BUDGET_JE_KONTO;
    fs = erzeugeSchicht({ token: deps.token, fetchFn: deps.fetchFn, budget });
    const platz = (bedarf) => verbraucht() + bedarf + RESERVE <= budget; // weiche Grenze (zählt v2Neu mit), vor jedem Beleg und jeder Abfrage
    const docs = await fs.batchGet([CONFIG_PFAD, `users/${uid}/steuerprofil/aktuell`, kopfPfad(uid)]);
    const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD) ? docs.get(CONFIG_PFAD).daten : null), uid);
    if (!featureAktiv(config, FEATURE_FREMDWAEHRUNG)) return { ...aus, aus: true, verbraucht: verbraucht() };
    const optionen = await kernOptionenFuerKontoLaden(uid, config, { fs });
    if (!optionen.regeln.fremdwaehrung) return { ...aus, aus: true, grund: 'agb', verbraucht: verbraucht() }; // AT-M2: der echte Verbrauch (klein), nicht das Kontobudget
    const profilRoh = docs.get(`users/${uid}/steuerprofil/aktuell`) ? docs.get(`users/${uid}/steuerprofil/aktuell`).daten : null;
    const profil = istObjekt(profilRoh) && Array.isArray(profilRoh.status_verlauf) ? profilRoh : null;
    if (!profilBereit(profil)) return { ...aus, offen: 1, grund: 'profil', verbraucht: verbraucht() };

    const seite = Number.isSafeInteger(deps.seite) && deps.seite > 0 ? deps.seite : SEITE;
    const schreibMax = Number.isSafeInteger(deps.schreibMax) && deps.schreibMax > 0 ? deps.schreibMax : SCHREIB_MAX;
    const nutzbar = (t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && istObjekt(t.daten) && t.daten.deleted !== true && t.daten.storniert !== true;

    let fest = null;
    const festLaden = async () => {
      if (fest) return fest;
      const l = await listeAlle(fs, `users/${uid}/festschreibung`);
      fest = new Set(l.dokumente.filter((d) => ['festgeschrieben', 'sperre_laeuft'].includes(d.daten && d.daten.status)).map((d) => String(d.pfad).split('/').pop()));
      return fest;
    };
    // Klärliste je Seite gezielt lesen (AT-N2): nur die Einträge der Belege der Seite (eine Unteranfrage je 100 Belege), nie die ganze Sammlung
    const klaerBestand = new Map(); // Beleg-ID -> { perioden, erkannt_am } der bestehenden Klärliste-Einträge
    const klaerGeladen = new Set();
    const klaerLaden = async (ids) => {
      const fehlt = ids.filter((i) => !klaerGeladen.has(i));
      for (let a = 0; a < fehlt.length; a += 100) {
        const teil = fehlt.slice(a, a + 100);
        const m = await fs.batchGet(teil.map((i) => KLAERLISTE(uid, i)));
        for (const i of teil) {
          klaerGeladen.add(i);
          const d = m.get(KLAERLISTE(uid, i));
          if (d && istObjekt(d.daten)) klaerBestand.set(i, { perioden: Array.isArray(d.daten.perioden) ? d.daten.perioden : [], erkannt_am: typeof d.daten.erkannt_am === 'string' ? d.daten.erkannt_am : null, grund: typeof d.daten.grund === 'string' ? d.daten.grund : null });
        }
      }
    };
    const kursCache = new Map();
    const writes = [];
    const klaer = [];
    const belege = [];
    const ergebnis = { ...aus };
    let gestoppt = false;
    let letzteId = startNach || null;
    // Sachkonto wie die Handler: SKR aus profil/settings (datev_skr), Konto über resolveSachkonto (deps.sachkontoFuer(kategorie, skr))
    let skr = null;
    const skrHolen = async () => { if (skr === null) skr = typeof deps.skrLaden === 'function' ? await deps.skrLaden(uid, fs) : 'SKR03'; return skr; };
    const sachkonto = (kat) => (typeof deps.sachkontoFuer === 'function' ? (deps.sachkontoFuer(kat, skr || 'SKR03') || '') : '');

    // Ein Beleg. Ergebnis 'weiter' (nächster) oder 'ende' (Schreibgrenze erreicht)
    const einzeln = async (k) => {
      const id = String(k.pfad).split('/').pop();
      const dok = k.daten;
      const vorlaeufig = istObjekt(dok.fremd) && dok.fremd.status === 'vorlaeufig_kurs_fehlt';
      const offen = () => { if (vorlaeufig) ergebnis.offen++; };
      const v = nachtragVorpruefung(dok, id, profil);
      if (v.aktion === 'warten') { ergebnis.warten++; offen(); return 'weiter'; }
      // P6 (S2/S6): Hinweis in der Klärliste statt Überschreiben; ein unveränderter Eintrag wird nicht noch einmal geschrieben
      const markieren = (grund, monat) => {
        ergebnis.neuKlaeren = (ergebnis.neuKlaeren || 0) + 1; // CD-Hinweis 1: ein Eintrag „neu klären“ besteht; der Merker bleibt, damit ein veralteter Eintrag später abgeräumt wird
        const bestand = klaerBestand.get(id);
        if (bestand && bestand.grund === grund) { ergebnis.offen++; return 'weiter'; }
        klaer.push(schreibe.setzen(KLAERLISTE(uid, id), { beleg_id: id, grund, perioden: [], waehrung: dok.fremd.waehrung, kurs_monat: monat, euro_cent: Number.isSafeInteger(dok.fremd.euro_cent) ? dok.fremd.euro_cent : null, erkannt_am: (bestand && bestand.erkannt_am) || deps.jetzt || new Date().toISOString() }));
        ergebnis.klaerliste++;
        return klaer.length >= 400 ? 'ende' : 'weiter';
      };
      // Nachlesung BW, H4: ein Eintrag „neu klären“, dessen Grund nicht mehr besteht (Kursmonat passt wieder, Tabellenkurs gleich dem eigenen Kurs), wird entfernt
      const veraltetLoeschen = (grund) => { const bestand = klaerBestand.get(id); if (bestand && bestand.grund === grund) { klaer.push(schreibe.loeschen(KLAERLISTE(uid, id))); klaerBestand.delete(id); } };
      if (v.aktion === 'markieren') return markieren(v.grund, v.km.monat);
      if (v.aktion === 'kurs_vergleichen') {
        veraltetLoeschen('kurs_monat_geaendert');
        const e = await kursEintrag(fs, kursCache, v.km.monat, dok.fremd.waehrung);
        if (e && typeof e.kurs === 'string' && Number(e.kurs) !== Number(dok.fremd.kurs)) return markieren('nutzerkurs_abweichend', v.km.monat);
        // Nachlesung BW, N2 (a): ohne Tabellenkurs wartet der Vergleich; der Merker bleibt und der Monat gilt noch nicht als geprüft (sonst verglich kein Lauf mehr)
        if (!e || typeof e.kurs !== 'string') {
          const heuteMonat = String(deps.heute || deps.jetzt || new Date().toISOString()).slice(0, 7);
          if (/^\d{4}-\d{2}$/.test(heuteMonat) && monatsAbstand(v.km.monat, heuteMonat) > VERGLEICH_WARTEN_MONATE) return 'weiter'; // CD-Hinweis 2: Vergleich aufgegeben, Kurs des Nutzers bleibt
          ergebnis.warten++; ergebnis.vergleichWartet = true; return 'weiter';
        }
        veraltetLoeschen('nutzerkurs_abweichend');
        return 'weiter';
      }
      if (v.aktion === 'nichts' && v.grund === 'aktuell') { veraltetLoeschen('kurs_monat_geaendert'); veraltetLoeschen('nutzerkurs_abweichend'); return 'weiter'; }
      if (v.aktion !== 'kurs_holen') { offen(); return 'weiter'; }
      const eintrag = await kursEintrag(fs, kursCache, v.km.monat, dok.fremd.waehrung);
      await skrHolen();
      const r = nachtragBerechnen({ dok, id, profil, km: v.km, kurs: eintrag, optionen, fest: eintrag && eintrag.kurs ? await festLaden() : new Set(), sachkonto });
      if (r.aktion === 'warten') { ergebnis.warten++; offen(); return 'weiter'; }
      if (r.aktion === 'nicht_unterstuetzt') {
        writes.push(schreibe.aendern(k.pfad, { fremd: { ...dok.fremd, status: 'nicht_unterstuetzt' } }, ['fremd'], { updateTime: k.updateTime }));
        belege.push({ id, alt: dok.fremd.status, neu: 'nicht_unterstuetzt' });
        return writes.length >= schreibMax ? 'ende' : 'weiter';
      }
      if (r.aktion === 'klaerliste') {
        const bestand = klaerBestand.get(id);
        if (bestand && JSON.stringify(bestand.perioden) === JSON.stringify(r.perioden)) { ergebnis.offen++; return 'weiter'; } // AT-N3: unveränderter Eintrag, nicht noch einmal schreiben
        klaer.push(schreibe.setzen(KLAERLISTE(uid, id), { beleg_id: id, grund: r.grund, perioden: r.perioden, waehrung: dok.fremd.waehrung, kurs_monat: v.km.monat, euro_cent: r.fremd.euro_cent, erkannt_am: (bestand && bestand.erkannt_am) || deps.jetzt || new Date().toISOString() })); // erkannt_am bleibt der Tag der ersten Erkennung
        ergebnis.klaerliste++;
        return klaer.length >= 400 ? 'ende' : 'weiter';
      }
      if (r.aktion !== 'schreiben') { offen(); return 'weiter'; }
      const felder = { ...r.felder };
      const maske = [...Object.keys(felder), ...r.entfernen];
      // Kern-Modus 'an': das gespeicherte steuer passt nach dem Nachtrag nicht mehr zu den Altfeldern (Drift-Wächter). Neu bilden lassen, sonst entfernen (Altbeleg-Weg des Kerns).
      if (dok.schema_version === 2 || istObjekt(dok.steuer)) {
        let neuV2 = null;
        if (typeof deps.v2Neu === 'function') {
          const neuDok = { ...dok, ...felder };
          for (const e of r.entfernen) delete neuDok[e];
          v2n++;
          try { neuV2 = await deps.v2Neu(uid, id, neuDok, fs); } catch { neuV2 = null; }
        }
        if (neuV2 && istObjekt(neuV2.steuer)) {
          felder.steuer = neuV2.steuer; felder.schema_version = 2; maske.push('steuer', 'schema_version');
          // A3: Rechnungs-/Leistungsdatum, mit dem der Kern das steuer gebildet hat (Teil des Fingerabdrucks); nur zusammen mit dem neuen steuer
          if (typeof neuV2.datum === 'string' && Steuerkern.istDatum(neuV2.datum)) { felder.datum = neuV2.datum; maske.push('datum'); }
        } else maske.push('steuer', 'schema_version');
      }
      const w = schreibe.aendern(k.pfad, felder, [...new Set(maske)], { updateTime: k.updateTime });
      w.update.fields.betrag = { doubleValue: felder.betrag }; // Beträge wie die Webhooks als doubleValue (auch bei ganzen Euro)
      w.update.fields.betrag_netto = { doubleValue: felder.betrag_netto };
      writes.push(w);
      if (klaerBestand.has(id)) writes.push(schreibe.loeschen(KLAERLISTE(uid, id))); // der Zeitraum ist nicht mehr festgeschrieben: der Eintrag ist erledigt
      belege.push({ id, alt: dok.fremd.status, neu: 'endgueltig', monat: v.km.monat });
      ergebnis.geschrieben++;
      return writes.length >= schreibMax ? 'ende' : 'weiter';
    };

    // Durchgehen der Kandidaten einer Seite; false = Lauf beenden (Budget oder Schreibgrenze). zurueckstellen: Fälle der Klärliste mit weiter festgeschriebenen Zeiträumen überspringen;
    // klaerPruefen: Einträge der Klärliste für diese Seite lesen (Zurückstellen, Löschen nach dem Nachtrag, erkannt_am); merke: Cursor der Seite weitergeben
    const seiteVerarbeiten = async (kandidaten, zurueckstellen, klaerPruefen, merke) => {
      if (klaerPruefen && kandidaten.length) {
        if (!platz(3)) { gestoppt = true; return false; }
        await klaerLaden(kandidaten.map((k) => String(k.pfad).split('/').pop()));
      }
      for (const k of kandidaten) {
        const id = String(k.pfad).split('/').pop();
        if (zurueckstellen && klaerBestand.has(id)) {
          const f = await festLaden();
          const p = klaerBestand.get(id).perioden;
          if (p.length && p.every((x) => f.has(x))) { ergebnis.offen++; merke(id); continue; } // zurückgestellt (V7): weiter festgeschrieben, nichts zu tun
        }
        if (!platz(3)) { gestoppt = true; return false; }
        const r = await einzeln(k);
        merke(id);
        if (r === 'ende') { gestoppt = true; return false; }
      }
      return true;
    };
    const merkeVorl = (id) => { letzteId = id; };
    let letzteEnd = endNach || null;
    const merkeEnd = (id) => { letzteEnd = id; };

    if (nurId) {
      const d = await fs.get(dokPfad(uid, nurId));
      const liste = (d ? [{ pfad: dokPfad(uid, nurId), daten: d.daten, updateTime: d.updateTime }] : []).filter(nutzbar);
      await seiteVerarbeiten(liste, false, false, merkeVorl);
    } else {
      let nachId = startNach || null;
      for (;;) {
        if (!platz(2)) { gestoppt = true; break; }
        const roh = await fs.runQuery(`users/${uid}`, abfrage('fremd.status', 'vorlaeufig_kurs_fehlt', seite, uid, nachId));
        const weiterLesen = roh.length >= seite;
        const ok = await seiteVerarbeiten(roh.filter(nutzbar), true, true, merkeVorl);
        if (!ok) break;
        if (!weiterLesen) break;
        nachId = String(roh[roh.length - 1].pfad).split('/').pop();
        letzteId = nachId;
      }
      ergebnis.weiter = gestoppt ? letzteId : null;
      // AT-N1: endgültige Belege auf geänderten Kursmonat prüfen, seitenweise mit eigenem Cursor (endNach); fertig geprüft erst, wenn die Liste bis zum Ende gelesen wurde
      if (!gestoppt && mitEndgueltig) {
        let nachEnd = endNach || null;
        for (;;) {
          if (!platz(2)) { gestoppt = true; break; }
          const roh = await fs.runQuery(`users/${uid}`, abfrage('fremd.status', 'endgueltig', seite, uid, nachEnd));
          const weiterLesen = roh.length >= seite;
          const ok = await seiteVerarbeiten(roh.filter(nutzbar), false, true, merkeEnd);
          if (!ok) break;
          if (!weiterLesen) { ergebnis.endGeprueft = true; break; }
          nachEnd = String(roh[roh.length - 1].pfad).split('/').pop();
          letzteEnd = nachEnd;
        }
        ergebnis.endWeiter = ergebnis.endGeprueft ? null : letzteEnd;
      } else if (mitEndgueltig) ergebnis.endWeiter = endNach || null;
    }
    if (writes.length) {
      const zeit = deps.jetzt || new Date().toISOString();
      const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
        aktion: 'kurs_nachtrag', ziel: belege[0].id, vorher: belege.map((b) => ({ id: b.id, status: b.alt })), nachher: belege.map((b) => ({ id: b.id, status: b.neu, monat: b.monat || null })), zeit,
        details: { weg: 'kurs_nachtrag', belege: belege.length, monate: [...new Set(belege.map((b) => b.monat).filter(Boolean))].sort().slice(0, 12), ids: belege.map((b) => b.id).slice(0, 5) },
      });
      await fs.commit([...writes, ...audit.writes]);
    }
    if (klaer.length) await fs.commit(klaer.slice(0, 400)); // alle neuen Klärfälle dieses Laufs (Beleg-Zahl je Lauf ist begrenzt)
    // Erstattungen, die auf den Kurs ihres Originals gewartet haben (Grund kurs_offen), jetzt als Korrekturbeleg bauen (W4 a)
    if (!nurId && optionen.regeln.plattform_erstattung === true) {
      const eb = await kursOffeneErstattungenBauen({ fs, uid, profil, optionen, zeit: deps.jetzt || new Date().toISOString() });
      ergebnis.erstattungen = eb.gebaut;
      ergebnis.offen += eb.offen;
    }
    ergebnis.verbraucht = verbraucht();
    return ergebnis;
  } catch (e) {
    try { console.warn('kurs_nachtrag_fehler ' + JSON.stringify({ art: String(e && e.name || 'Error').slice(0, 40), klasse: e && e.klasse ? String(e.klasse).slice(0, 40) : null })); } catch { /* nichts */ }
    return { ...aus, fehler: String(e && e.name || 'Error').slice(0, 40), verbraucht: Math.max(verbraucht(), 1) };
  }
}

// Kern-Optionen des Kontos, wenn die Funktion fremdwaehrung für dieses Konto gilt (Schalter an, kern_max nicht aus, Zustimmung zur AGB-Fassung), sonst null. Wirft nie.
export async function fremdwaehrungOptionen({ token, fetchFn, uid }) {
  try {
    const fs = erzeugeSchicht({ token, fetchFn, budget: 4 });
    const cfgDok = await fs.get(CONFIG_PFAD);
    const config = configFuerKonto(configBereinigen(cfgDok ? cfgDok.daten : null), uid);
    if (!featureAktiv(config, FEATURE_FREMDWAEHRUNG)) return null;
    const o = await kernOptionenFuerKontoLaden(uid, config, { fs });
    return o.regeln.fremdwaehrung === true ? o : null;
  } catch { return null; }
}

// KV-Merker "dieses Konto hat Belege in Fremdwährung" (kein Personenbezug außer der UID im Schlüssel, wie die SumUp-Liste)
// optionen.neuPruefen (Nachlesung BW, N2 b): die endgültigen Belege im nächsten Lauf neu prüfen (geprueft_monat zurücksetzen), z. B. nach einer Klärung mit eigenem Kurs.
export async function kursOffenMerken(kv, uid, jetzt, optionen = {}) {
  try {
    if (!kv || !UID_MUSTER.test(String(uid || ''))) return;
    const k = `${KURSOFFEN_PRAEFIX}${uid}`;
    const zeit = jetzt || new Date().toISOString();
    const alt = await kv.get(k);
    // AR N5: bei bestehendem Merker zählt n mit; der Tageslauf löscht den Merker nicht, wenn n während seines Laufs gestiegen ist (ein Beleg kam dazu)
    let m = {};
    try { m = alt ? (JSON.parse(alt) || {}) : {}; } catch { m = {}; }
    await kv.put(k, JSON.stringify({ seit: m.seit || zeit, geprueft_monat: optionen && optionen.neuPruefen === true ? null : (m.geprueft_monat ?? null), ...(m.cursor ? { cursor: m.cursor } : {}), ...(m.zyklus_offen === true ? { zyklus_offen: true } : {}), n: (Number.isSafeInteger(m.n) ? m.n : 0) + 1 }));
  } catch { /* der Tageslauf holt sonst nichts nach: Hinweis im Protokoll */ console.warn('kursoffen_merker_fehler'); }
}

// Tag als fortlaufende Zahl (Berliner Datum JJJJ-MM-TT); Grundlage der Rotation
const tagNummer = (heute) => { const t = Date.parse(`${String(heute).slice(0, 10)}T00:00:00Z`); return Number.isFinite(t) ? Math.floor(t / 86400000) : 0; };

// Alle vorgemerkten Konten (Schlüssel im KV, in Schlüsselreihenfolge). Fehler beim Lesen = leer (der nächste Lauf versucht es neu).
async function vorgemerkteKonten(kv) {
  const namen = [];
  let cursor = null;
  for (let i = 0; i < KV_SEITEN_MAX; i += 1) {
    const l = await kv.list({ prefix: KURSOFFEN_PRAEFIX, limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const k of (l.keys || [])) namen.push(String(k.name));
    if (l.list_complete === false && l.cursor) cursor = l.cursor; else break;
  }
  return namen;
}

// AV-M1: hat das Konto noch einen vorläufigen Beleg (fremd.status vorlaeufig_kurs_fehlt oder Erstattung mit erstattung_grund kurs_offen, AY A-4; nicht gelöscht, nicht storniert)? { vorlaeufig: boolean, verbraucht } oder bei jedem Fehler { vorlaeufig: null }.
// Ein Treffer genügt; liefert die Abfrage nur unbrauchbare Belege in voller Länge (Seite voll), gilt das ebenfalls als "ja" (nie raten).
export async function kursHatVorlaeufige({ uid, deps }) {
  let fs = null;
  try {
    if (!UID_MUSTER.test(String(uid || ''))) return { vorlaeufig: null, verbraucht: 1 };
    fs = erzeugeSchicht({ token: deps.token, fetchFn: deps.fetchFn, budget: 2 });
    const zaehlt = (roh) => roh.some((t) => String(t.pfad).startsWith(`users/${uid}/dokumente/`) && istObjekt(t.daten) && t.daten.deleted !== true && t.daten.storniert !== true) || roh.length >= 5;
    const roh = await fs.runQuery(`users/${uid}`, abfrage('fremd.status', 'vorlaeufig_kurs_fehlt', 5));
    if (zaehlt(roh)) return { vorlaeufig: true, verbraucht: fs.unteranfragen };
    // AY A-4: auch Erstattungen, die auf den Kurs ihres Originals warten (erstattung_grund 'kurs_offen'), brauchen den Merker: ihr Nachbau läuft nach dem Kursnachtrag (höchstens 5 je Aufruf)
    const wartend = await fs.runQuery(`users/${uid}`, abfrage('erstattung_grund', 'kurs_offen', 5));
    return { vorlaeufig: zaehlt(wartend), verbraucht: fs.unteranfragen };
  } catch { return { vorlaeufig: null, verbraucht: Math.max(1, fs ? fs.unteranfragen : 1) }; }
}

// Cron: vorgemerkte Konten, höchstens MAX_KONTEN_JE_LAUF je Lauf und höchstens GESAMT_JE_LAUF Unteranfragen über alle Konten (AR M4).
// Rotation (AT-M2): Die Konten werden nach Namen sortiert; der Lauf beginnt hinter dem Konto, bei dem der letzte Lauf aufgehört hat (KV-Wert FORTSCHRITT_KEY, der Name statt eines Index: bleibt richtig,
// wenn Konten dazukommen oder wegfallen). So kommt auch unter Budgetdruck (der Lauf stoppt nach wenigen schweren Konten) jedes Konto nach höchstens N/(Konten je Lauf) Läufen dran, nicht immer dieselben
// Plätze. Fehlt der Wert (erster Lauf, KV-Fehler, geändertes Format), gilt ersatzweise das Tagesfenster [(Tag * 30) mod N, +30): ohne Last kommt auch dann jedes Konto innerhalb von N/30 Tagen dran.
// Ein verlorenes put wiederholt höchstens die Konten des letzten Laufs. Je Konto steht im Merker { seit, geprueft_monat, cursor, end_cursor, zyklus_offen, aus_seit }: Cursor sind nur Beschleunigung.
// Konten, für die der Nachtrag aus ist (keine AGB-Zustimmung, keine Option), zählen mit ihrem echten Verbrauch; ihr Merker wird nach AUS_TAGE Tagen entfernt, aber nur, wenn das Konto nachweislich keinen vorläufigen Beleg mehr hat (AV-M1, kursHatVorlaeufige; früher: nur wenn im selben Lauf mindestens
// ein anderes Konto nicht aus war; der Schutz hatte Lücken). Ein Notaus für alle Konten steigt vorher in kursNachtragCron aus. Der nächste Beleg in Fremdwährung legt den Merker wieder an.
// deps wie kursNachtragFuerKonto plus kv, heute; Prüfstellen: runde (statt Tag, erzwingt das Tagesfenster), gesamtBudget, kontoFn (statt kursNachtragFuerKonto).
export async function kursNachtragLauf(deps) {
  const ergebnis = { konten: 0, geschrieben: 0, klaerliste: 0, geloescht: 0, verbraucht: 0 };
  try {
    const kv = deps.kv;
    if (!kv || typeof kv.list !== 'function') return ergebnis;
    const heute = deps.heute || new Date().toISOString().slice(0, 10);
    const monat = heute.slice(0, 7);
    const kontoFn = typeof deps.kontoFn === 'function' ? deps.kontoFn : kursNachtragFuerKonto;
    const gesamt = Number.isSafeInteger(deps.gesamtBudget) && deps.gesamtBudget > 0 ? deps.gesamtBudget : GESAMT_JE_LAUF;
    const budgetKonto = Number.isSafeInteger(deps.budget) && deps.budget > 0 ? deps.budget : BUDGET_JE_KONTO;
    const namen = (await vorgemerkteKonten(kv)).sort();
    const n = namen.length;
    if (!n) return ergebnis;
    const sichern = async (fn) => { try { await fn(); } catch { try { console.warn('kursoffen_merker_fehler'); } catch { /* nichts */ } } }; // ein KV-Fehler darf den Lauf und die Rotation nie stören
    // Start: hinter dem zuletzt bearbeiteten Konto (gespeicherter Name), sonst das Tagesfenster
    let start = null;
    if (!Number.isSafeInteger(deps.runde)) {
      try { const f = JSON.parse((await kv.get(FORTSCHRITT_KEY)) || 'null'); if (f && typeof f.nach === 'string' && f.nach) { const i = namen.findIndex((x) => x > f.nach); start = i < 0 ? 0 : i; } } catch { start = null; }
    }
    if (start === null) { const runde = Number.isSafeInteger(deps.runde) ? deps.runde : tagNummer(heute); start = ((runde * MAX_KONTEN_JE_LAUF) % n + n) % n; }
    const anzahl = Math.min(n, MAX_KONTEN_JE_LAUF);
    // Merker schreiben/löschen, ohne einen Beleg zu verlieren, der während des Laufs dazukam (Zähler n höher als zu Beginn): dann bleibt der Merker mit dem neuen Zähler bestehen
    const merkerZaehlerNeu = async (name, n0) => { try { const m2 = JSON.parse((await kv.get(name)) || '{}') || {}; return Number.isSafeInteger(m2.n) && m2.n > n0 ? m2.n : null; } catch { return null; } };
    let bearbeitet = 0;
    let letzterName = null;
    const ausLoeschen = [];
    for (let i = 0; i < anzahl; i += 1) {
      if (ergebnis.konten > 0 && ergebnis.verbraucht >= gesamt - budgetKonto) break; // Gesamtobergrenze: keine neuen Konten mehr (der Rest kommt über die Rotation)
      const name = namen[(start + i) % n];
      bearbeitet += 1;
      letzterName = name;
      const uid = name.slice(KURSOFFEN_PRAEFIX.length);
      if (!UID_MUSTER.test(uid)) continue;
      let marker = {};
      try { marker = JSON.parse((await kv.get(name)) || '{}') || {}; } catch { marker = {}; }
      const mitEndgueltig = marker.geprueft_monat !== monat;
      const startNach = typeof marker.cursor === 'string' && marker.cursor ? marker.cursor : null;
      const endNach = mitEndgueltig && typeof marker.end_cursor === 'string' && marker.end_cursor ? marker.end_cursor : null;
      const n0 = Number.isSafeInteger(marker.n) ? marker.n : 0;
      const r = await kontoFn({ uid, deps, mitEndgueltig, startNach, endNach });
      ergebnis.konten++;
      ergebnis.geschrieben += r.geschrieben || 0;
      ergebnis.klaerliste += r.klaerliste || 0;
      ergebnis.verbraucht += Number.isFinite(r.verbraucht) && r.verbraucht >= 0 ? Math.max(r.verbraucht, 1) : budgetKonto; // echter Verbrauch (auch der von aus-Konten); ohne Angabe das Kontobudget
      if (r.aus) {
        const seit = typeof marker.aus_seit === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(marker.aus_seit) ? marker.aus_seit : null;
        if (seit && tagNummer(heute) - tagNummer(seit) >= AUS_TAGE) ausLoeschen.push({ name, n0 });
        else if (!seit) { marker.aus_seit = heute; await sichern(() => kv.put(name, JSON.stringify(marker))); }
        continue;
      }
      if (r.fehler) continue;
      delete marker.aus_seit; // das Konto arbeitet wieder
      const offenJetzt = !!(r.offen || r.klaerliste || r.warten);
      marker.zyklus_offen = marker.zyklus_offen === true || offenJetzt;
      // AT-N1: geprueft_monat erst setzen, wenn die Prüfung der endgültigen Belege bis zum Ende lief; sonst nur ihren Cursor merken
      if (mitEndgueltig) {
        if (r.endGeprueft && r.vergleichWartet !== true) { marker.geprueft_monat = monat; delete marker.end_cursor; } else if (r.endGeprueft) delete marker.end_cursor; else if (r.endWeiter) marker.end_cursor = r.endWeiter; // N2 (a): wartender Vergleich
        // CD-Hinweis 1 (Schlussfixrunde): solange Einträge „neu klären“ bestehen, bleibt der Merker (sonst prüfte kein Lauf mehr, ob ein Eintrag veraltet ist, z. B. nach einem berichtigten
        // Tabellenkurs oder einem zurückgestellten Profil). Aufgehoben nur nach einer vollständigen Prüfung in EINEM Lauf ohne solchen Eintrag.
        if (r.neuKlaeren > 0) marker.klaer_offen = true;
        else if (r.endGeprueft && !endNach) delete marker.klaer_offen;
      }
      if (r.weiter) { // Konto noch nicht bis zum Ende der Liste gelesen: Cursor merken, Merker bleibt
        marker.cursor = r.weiter;
        { const nn = await merkerZaehlerNeu(name, n0); if (nn) marker.n = nn; }
        await sichern(() => kv.put(name, JSON.stringify(marker)));
        continue;
      }
      const alleErledigt = marker.zyklus_offen !== true;
      marker.cursor = null;
      marker.zyklus_offen = false;
      // nichts mehr offen (über alle Seiten des Durchlaufs) und diesen Monat geprüft: Merker entfernen (der nächste Beleg in Fremdwährung legt ihn wieder an)
      const nn = await merkerZaehlerNeu(name, n0);
      if (nn) marker.n = nn;
      if (alleErledigt && marker.geprueft_monat === monat && marker.klaer_offen !== true && !nn) { await sichern(() => kv.delete(name)); ergebnis.geloescht++; } else await sichern(() => kv.put(name, JSON.stringify(marker)));
    }
    if (bearbeitet > 0 && !Number.isSafeInteger(deps.runde)) await sichern(() => kv.put(FORTSCHRITT_KEY, JSON.stringify({ nach: letzterName, tag: heute })));
    // AV-M1: der Merker eines aus-Kontos wird nur entfernt, wenn das Konto nachweislich keinen vorläufigen Beleg mehr hat (eine Abfrage je Konto, im Verbrauch gezählt). Sonst blieben Belege mit
    // vorläufigem Kurs nach einer neuen AGB-Fassung, einem Notaus je Konto oder einem Fehlerkonto im Fenster für immer ohne Nachtrag liegen und fehlten in UStVA und EÜR. Fehler der Prüfung: Merker bleibt.
    const vorlFn = typeof deps.vorlaeufigFn === 'function' ? deps.vorlaeufigFn : kursHatVorlaeufige;
    for (const a of ausLoeschen) {
      if (ergebnis.verbraucht >= gesamt) break; // Gesamtobergrenze: der Rest kommt über die Rotation
      let r = null;
      try { r = await vorlFn({ uid: a.name.slice(KURSOFFEN_PRAEFIX.length), deps }); } catch { r = null; }
      ergebnis.verbraucht += r && Number.isFinite(r.verbraucht) && r.verbraucht > 0 ? r.verbraucht : 1;
      if (!r || r.vorlaeufig !== false) continue;
      if (!(await merkerZaehlerNeu(a.name, a.n0))) { await sichern(() => kv.delete(a.name)); ergebnis.geloescht++; }
    }
  } catch (e) {
    try { console.warn('kurs_nachtrag_lauf_fehler ' + JSON.stringify({ art: String(e && e.name || 'Error').slice(0, 40) })); } catch { /* nichts */ }
  }
  return ergebnis;
}

// Einstieg des Tageslaufs im Cron (AR N3): erst Token, dann EINE Lesung config/features; ist die Funktion global aus, passiert nichts weiter (keine KV-Liste, kein Konto-Zugriff).
// Der Aufrufer fängt jede Ausnahme (auch den Token-Fehler) mit .catch ab. tokenHolen: () => Promise<Token>, baueDeps: (token) => deps für kursNachtragLauf.
export async function kursNachtragCron({ tokenHolen, baueDeps, heute, fetchFn }) {
  const token = await tokenHolen();
  const fs = erzeugeSchicht({ token, fetchFn: fetchFn || ((...a) => globalThis.fetch(...a)), budget: 2 });
  const d = await fs.get(CONFIG_PFAD);
  if (!featureAktiv(configBereinigen(d ? d.daten : null), FEATURE_FREMDWAEHRUNG)) return { aus: true };
  return kursNachtragLauf({ ...baueDeps(token), heute });
}
