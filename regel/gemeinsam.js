// regel/gemeinsam.js: gemeinsame Bausteine der Endpunkte unter regel/ (W0): Antworten, Eingabeprüfung, Notausschalter
// (config/features), Festschreibungsstand, kanonisches JSON und Hash. Rein bis auf crypto.subtle (sha256).
import * as Steuerkern from '../steuerkern/index.js';
import { erzeugeSchicht, FirestoreFehler, BudgetFehler } from './firestore.js';
import { KONTEN_HASH_MUSTER, kontoAufListe } from './konten-hash.js'; // O18a N10: Kontenliste mit gehashten Konto-IDs

export const UID_MUSTER = /^[A-Za-z0-9]{6,128}$/;
export const ANFRAGE_ID_MUSTER = /^[A-Za-z0-9_-]{8,64}$/;
export const BODY_MAX_ZEICHEN = 20000;
// Unteranfragen, die ein Endpunkt unter regel/ höchstens selbst verbraucht. Der Router davor braucht bis zu rund 6 (Token-Prüfung,
// Freigabe-KV, Dienstkonto-Token, Kontenzähler bei neuen Konten); zusammen bleibt ein Aufruf damit sicher unter 50 (Free-Plan).
export const REGEL_UNTERANFRAGEN_MAX = 35;

export function antwort(objekt, status, cors = {}) {
  return new Response(JSON.stringify(objekt), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}
export function fehlerAntwort(status, code, cors, extra = {}) {
  return antwort({ ok: false, fehler: [{ code }], ...extra }, status, cors);
}
// WORKER-C: Endpunkt eines ausgeschalteten Features (Release C: oss). Code wie alle abgeschalteten regel/-Wege (die App zeigt dazu die ruhige
// Meldung "vorübergehend abgeschaltet", regel/oss-ui.js fehlerArt); grund FEATURE_AUS unterscheidet es vom Notaus kern_max/migration.
export function featureAusAntwort(cors) {
  return antwort({ ok: false, fehler: [{ code: 'VORUEBERGEHEND_ABGESCHALTET', grund: 'FEATURE_AUS' }] }, 503, cors);
}

export const istObjekt = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
export const istText = (s, max) => typeof s === 'string' && s.length <= max;
export const istDatum = (s) => typeof s === 'string' && Steuerkern.istDatum(s) && s >= '2000-01-01' && s <= '2100-12-31';

// Grundprüfung jedes regel-Endpunkts: UID aus dem geprüften Token (body.userId setzt der Router), Größe, anfrage_id
// WORKER-C: maxZeichen für Endpunkte mit größeren, streng geprüften Listen (POST /oss-meldung: bis 200 Zeilen und 200 Berichtigungen)
export function grundpruefung(body, { anfrageIdPflicht = true, maxZeichen = BODY_MAX_ZEICHEN } = {}) {
  if (!istObjekt(body)) return 'BODY_UNGUELTIG';
  if (!UID_MUSTER.test(String(body.userId || ''))) return 'NICHT_ANGEMELDET';
  let groesse = 0;
  try { groesse = JSON.stringify(body).length; } catch { return 'BODY_UNGUELTIG'; }
  if (groesse > maxZeichen) return 'BODY_ZU_GROSS';
  if (anfrageIdPflicht && !ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  return null;
}

// Nur erlaubte Schlüssel; unbekannte Schlüssel sind ein Fehler (kein stilles Verwerfen von Nutzerangaben)
export function nurSchluessel(obj, erlaubt) {
  if (!istObjekt(obj)) return false;
  return Object.keys(obj).every((k) => erlaubt.includes(k));
}

// ---------------------------------------------------------------------------------------------
// Notausschalter config/features (Konzept 2.6, masterplan 1.3, scope NP-01)
// { kern_max: 'aus'|'schatten'|'an', features: { <name>: 'aus'|'an' } }
// ---------------------------------------------------------------------------------------------
export const CONFIG_PFAD = 'config/features';
export const KERN_MAX_WERTE = ['aus', 'schatten', 'an'];
export const FEATURE_WERTE = ['aus', 'an'];
export const FEATURE_NAME_MUSTER = /^[a-z][a-z0-9_]{0,39}$/;
export const FEATURES_MAX = 96; // 12.12.2026 (Vereinfachung: App 71 mit oberflaeche_neu plus 5 reine Worker-Namen = 76, Reserve 5 nicht mehr gegeben): von 80 auf 96. Davor 06.12.2026 (ELSTER E1+E2: App 55 plus 5 reine Worker-Namen = 60, Reserve bleibt, Puffer für Markt-Schalter): von 64 auf 80. Davor 04.12.2026 (CU M-5: 45 App- plus 6 reine Worker-Namen = 51): von 50 auf 64. Davor 02.12.2026 (P5b Einbau, 36. App-Feature bericht_zeilen_entscheiden): von 40 auf 50, wie in scripts/test-features-anzahl.mjs der App verlangt (Reserve 5)
// Diese Funktionen hängen am Kern und gehen bei kern_max 'aus' mit aus
// KASSE-P1b: auch das Kassenbuch (Tagesabschluss-Belege sind reine Kern-Belege v2, ohne Kern gäbe es keine Wirkung)
// Stufe 2b-II (W6): auch fremdwaehrung (Umrechnung und Kursdifferenz sind Kern-Wirkungen K5 bis K8). ust_kurse (Kurstabelle) hängt nicht am Kern: sie hat keine Zahlenwirkung.
const KERN_ABHAENGIG = ['migration', 'festschreibung', 'kasse', 'erstattung_korrektur', 'fremdwaehrung', 'bericht_import', 'bericht_import_paypal', 'bericht_import_ungeprueft', 'klaerungsdialog', 'klaerung_fremd']; // Klärungsweg P6: klaerung_fremd ebenso. Klärungsweg P3 (Opus-Lesung Merge): kern_max 'aus' stoppt Klärung und Vorschau; die Rücknahme prüft den Schalter nicht (Notaus sperrt den Rückweg nie). Stufe 2b-I: der Korrekturbeleg ist ein Kern-Beleg v2, kern_max 'aus' schaltet ihn mit ab
// Standard ohne lesbare Konfiguration: Schreibwege auf Belege und Perioden bleiben aus (tot geschaltet bis zur Freigabe,
// migration-rollout.md 6.1 Schritt 3). Das Steuerprofil ist eine Nutzerangabe ohne Belegwirkung und bleibt an.
const FEATURE_STANDARD = { steuerprofil: true, migration: false, festschreibung: false };
// E-B (Release B, Konzept 2.1): neue Feature-Namen. Im Worker gilt jedes fehlende Feature als aus (featureAktiv), in der App als an (Lader):
// deshalb setzt das Drehbuch B (docs/regelbesteuerung/19-phase3/rollout-drehbuch-b.md) alle Namen ausdrücklich auf 'aus', BEVOR die App deployt wird.
// Die Liste dient Drehbuch, Vorprüfung und dem Paritätstest gegen regel/loader.js FEATURES (App); sie schaltet nichts.
// FIX-EB (G-EB F2/F8): kz39 (Kern-Option kz39_verzicht, KERN-C) und oss (Kern-Option oss, Release C, KERN-C) kommen dazu, beide Standard aus.
export const FEATURES_RELEASE_B = Object.freeze(['korrektur', 'anlagegut', 'auszahlung', 'kz39', 'oss']);

// E-B (G-RECHT-B F-M3, Auflage A6): Mindestfassung der Nutzungsbedingungen für Release-B-Funktionen, die der Worker selbst anwendet (plattform im
// Webhook). Maßgeblich ist der Zustimmungsnachweis users/{uid}/agb_zustimmung (nur der Worker schreibt, POST /agb-zustimmung), nicht das vom Client
// schreibbare profil/settings.agbVersion. Gleiche Fassung wie regel/loader.js AGB_MINDESTFASSUNG_B (App).
export const AGB_FASSUNG_RELEASE_B = '2026-11-15-1';
const AGB_FASSUNG = /^(\d{4}-\d{2}-\d{2})-([1-9]\d{0,2})$/;
// Vergleich zweier Fassungen 'JJJJ-MM-TT-n' (n numerisch): <0, 0, >0; null bei ungültiger Form.
export function agbFassungVergleich(a, b) {
  const x = typeof a === 'string' ? AGB_FASSUNG.exec(a) : null;
  const y = typeof b === 'string' ? AGB_FASSUNG.exec(b) : null;
  if (!x || !y) return null;
  if (x[1] !== y[1]) return x[1] < y[1] ? -1 : 1;
  return Number(x[2]) - Number(y[2]);
}
// Funktionen aus Release B (gleich regel/loader.js FEATURES_AGB_RELEASE_B der App): ihre Kern-Regeln gelten nur mit Zustimmung ab AGB_FASSUNG_RELEASE_B.
export const FEATURES_AGB_RELEASE_B = Object.freeze(['zahlung', 'korrektur', 'anlagegut', 'ausland', 'plattform', 'auszahlung', 'rechnung', 'erechnung', 'datev_import']);
// WORKER-C (KERN-C Zuruf (2), vorbereitet): Kern-Regeln von Release-C-Funktionen (oss) sollen wie die Release-B-Regeln nur mit Zustimmung zur
// AGB-Fassung von Release C wirken. Die Fassung bestimmen L-C/E-C (gleich regel/loader.js der App); bis dahin null = Bindung aus, Verhalten wie heute
// (oss hängt nur am Feature). Aktivieren: AGB_FASSUNG_RELEASE_C auf die Fassung setzen (eine Stelle), Tests in test/worker-c-agb-release-c.test.mjs.
// Liste aus dem Kern (KERN-C2 H8: Steuerkern.KERN_FEATURES_AGB.C), damit Kern, Lader und Worker dieselben Namen haben.
export const FEATURES_AGB_RELEASE_C = Object.freeze([...(Steuerkern.KERN_FEATURES_AGB && Array.isArray(Steuerkern.KERN_FEATURES_AGB.C) ? Steuerkern.KERN_FEATURES_AGB.C : ['oss'])]);
export const AGB_FASSUNG_RELEASE_C = '2026-11-15-2'; // E1 (G-RECHT-C): OSS braucht die Zustimmung zur Fassung 2 (gleich App AGB_MINDESTFASSUNG_C)
// Kern-Optionen eines Kontos (E-B A2): wie kernOptionenFuer, aber Regeln von Release-B-Funktionen nur mit zustimmungB (sonst aus), wie der Lader.
// WORKER-C: mit fassungC (Standard AGB_FASSUNG_RELEASE_C) zusätzlich Release-C-Regeln nur mit zustimmungC.
export function kernOptionenFuerKonto(config, zustimmungB, { zustimmungC = false, fassungC = AGB_FASSUNG_RELEASE_C } = {}) {
  const o = kernOptionenFuer(config);
  if (zustimmungB !== true) for (const [regel, feature] of Object.entries(Steuerkern.KERN_OPTION_FEATURES)) if (FEATURES_AGB_RELEASE_B.includes(feature) || FEATURES_AGB_2B2.includes(feature)) o.regeln[regel] = false;
  // E-C (KERN-C2 H8): Release C über den Kern (KERN_FEATURES_AGB.C, optionenFuerZustimmung), gleich regel/loader.js der App. B wird durchgereicht
  // (B: true), weil die Release-B-Bindung oben mit der Worker-Liste bleibt (kz39 ist dort Release-A-Regel, im Kern steht es unter B). Die Bindung der 2b-II-Regeln
  // (FEATURES_AGB_2B2) steht schon oben und bleibt erhalten: optionenFuerZustimmung lässt eine ausgeschaltete Regel aus.
  if (fassungC) {
    if (typeof Steuerkern.optionenFuerZustimmung === 'function') return { ...o, regeln: Steuerkern.optionenFuerZustimmung(o, { B: true, C: zustimmungC === true }).regeln };
    if (zustimmungC !== true) for (const [regel, feature] of Object.entries(Steuerkern.KERN_OPTION_FEATURES)) if (FEATURES_AGB_RELEASE_C.includes(feature)) o.regeln[regel] = false;
  }
  return o;
}
function regelAn(config, features) {
  const o = kernOptionenFuer(config);
  return Object.entries(Steuerkern.KERN_OPTION_FEATURES).some(([regel, feature]) => o.regeln[regel] === true && features.includes(feature));
}
// Braucht diese Konfiguration die Zustimmung (ist mindestens eine Release-B-Regel, mit fassungC auch eine Release-C-Regel, global an)? Dann eine
// Unteranfrage, sonst keine.
export function kernOptionenBrauchenZustimmung(config, { fassungC = AGB_FASSUNG_RELEASE_C } = {}) {
  return regelAn(config, [...FEATURES_AGB_RELEASE_B, ...FEATURES_AGB_2B2]) || (!!fassungC && regelAn(config, FEATURES_AGB_RELEASE_C));
}
// Hat das Konto einer Fassung ab mindest zugestimmt? Eine Unteranfrage (Liste agb_zustimmung, wenige Einträge je Konto). Fehler = nein (Altverhalten).
// fs: vorhandene Schicht (Budget des Aufrufers), sonst eigene mit token/fetchFn.
// FIX-EB (G-EB F1 S3): streng: true wirft den Lesefehler weiter (Festschreibung: 503 zum Wiederholen statt 409 KERN_OPTIONEN_ABWEICHUNG, weil die
// App dieselbe Liste gelesen hat und mit den Regeln rechnet).
export async function agbZustimmungAb(uid, mindest, { token, fetchFn, fs: schicht, streng = false } = {}) {
  try {
    if (!UID_MUSTER.test(String(uid || ''))) return false;
    const fs = schicht || erzeugeSchicht({ token, fetchFn, budget: 1 });
    const l = await fs.list(`users/${uid}/agb_zustimmung`, { pageSize: 100 });
    return l.dokumente.some((d) => istObjekt(d && d.daten) && (agbFassungVergleich(d.daten.version, mindest) ?? -1) >= 0);
  } catch (e) { if (streng) throw e; return false; }
}
// FIX-EB (G-EB F1/F4): Kern-Optionen eines Kontos an EINER Stelle (Festschreibung und Sperrprüfung beim Schreiben): config/features plus Zustimmung
// je Konto aus agb_zustimmung (dieselbe Quelle wie der Lader der App). Eine Unteranfrage nur, wenn eine Release-B-Regel global an ist.
export async function kernOptionenFuerKontoLaden(uid, config, { fs, streng = false, fassungC = AGB_FASSUNG_RELEASE_C } = {}) {
  config = configFuerKonto(config, uid); // Phase-1-Nachtrag H3 und W-1: Kontenlisten (auch ausland) gelten für die Kern-Optionen je Konto; idempotent, ohne Liste dasselbe Objekt
  if (!(fassungC && regelAn(config, FEATURES_AGB_RELEASE_C))) {
    const zustimmung = kernOptionenBrauchenZustimmung(config, { fassungC: null }) ? await agbZustimmungAb(uid, AGB_FASSUNG_RELEASE_B, { fs, streng }) : false;
    return kernOptionenFuerKonto(config, zustimmung, { fassungC });
  }
  // WORKER-C: Release-C-Bindung aktiv: EINE Unteranfrage (Liste agb_zustimmung) für beide Fassungen
  const fassungen = await agbFassungenLaden(uid, { fs, streng });
  const ab = (mindest) => fassungen.some((v) => (agbFassungVergleich(v, mindest) ?? -1) >= 0);
  return kernOptionenFuerKonto(config, ab(AGB_FASSUNG_RELEASE_B), { zustimmungC: ab(fassungC), fassungC });
}
// Alle zugestimmten Fassungen eines Kontos (eine Unteranfrage). Fehler = keine (Altverhalten), mit streng geworfen.
export async function agbFassungenLaden(uid, { token, fetchFn, fs: schicht, streng = false } = {}) {
  try {
    if (!UID_MUSTER.test(String(uid || ''))) return [];
    const fs = schicht || erzeugeSchicht({ token, fetchFn, budget: 1 });
    const l = await fs.list(`users/${uid}/agb_zustimmung`, { pageSize: 100 });
    return l.dokumente.map((d) => (istObjekt(d && d.daten) ? d.daten.version : null)).filter((v) => typeof v === 'string');
  } catch (e) { if (streng) throw e; return []; }
}

// Schlussfixrunde (CE S1): Notaus des gemeinsamen Belegspeichers der App (2c-I, App regel/loader.js normiereKonfig: 'voll' | 'speicher' | 'eingegrenzt').
// Der Worker liest ihn nicht; er führt ihn nur mit, damit /admin/features ihn setzen kann und ihn bei keiner anderen Änderung verliert.
export const LESE_MODUS_WERTE = Object.freeze(['voll', 'speicher', 'eingegrenzt']);
// Bereinigt ein gelesenes config/features-Dokument. Unbekannte oder kaputte Werte gelten als 'aus' (migration-rollout.md 6.2).
export function configBereinigen(roh) {
  if (!istObjekt(roh)) return null;
  const kern_max = KERN_MAX_WERTE.includes(roh.kern_max) ? roh.kern_max : 'aus';
  const features = {};
  if (istObjekt(roh.features)) {
    for (const [k, v] of Object.entries(roh.features).slice(0, FEATURES_MAX)) {
      if (FEATURE_NAME_MUSTER.test(k)) features[k] = v === 'an' ? 'an' : 'aus';
    }
  }
  const konten = kontenBereinigen(roh.features_konten);
  const lese = LESE_MODUS_WERTE.includes(roh.lese_modus) ? { lese_modus: roh.lese_modus } : {};
  return konten ? { kern_max, features, features_konten: konten, ...lese } : { kern_max, features, ...lese };
}

// W3 Fix 3 (Gate-Zeit des Kassenbuchs): optionale Kontenliste je Kassen-Funktion, config/features.features_konten { kasse: [uid, ...] }. Steht für eine Funktion
// ein Eintrag da, gilt sie (bei globalem 'an') NUR für diese Konten (configFuerKonto); alle anderen sehen sie als 'aus'. Die Liste schaltet nie etwas ein, sie wirkt
// zusätzlich zu 'an' und zur AGB-Bindung. Fail-closed: nicht lesbare Form = Liste leer = niemand (nicht-Objekt: alle drei Kassen-Funktionen mit leerer Liste);
// Namen außerhalb von FEATURES_KASSE und Einträge, die keine UID sind, zählen nicht. Gleiche Regeln in der App (regel/loader.js normiereKonfig, Paritätstest).
export const KONTEN_MAX = 50;
// O18a N10: ein Eintrag ist ein Hash 'h1:…' (Standard, so speichert /admin/features) oder, aus altem Bestand, eine Klar-UID (gilt weiter, wird beim nächsten Schreiben zum Hash)
export const kontoEintragOk = (u) => typeof u === 'string' && (UID_MUSTER.test(u) || KONTEN_HASH_MUSTER.test(u));
function kontenBereinigen(roh) {
  if (roh === undefined) return null;
  const o = {};
  for (const name of FEATURES_KONTEN_NAMEN) {
    const liste = istObjekt(roh) ? roh[name] : [];
    if (istObjekt(roh) && liste === undefined) continue;
    o[name] = Array.isArray(liste) ? liste.filter(kontoEintragOk).slice(0, KONTEN_MAX) : [];
  }
  return Object.keys(o).length ? o : null;
}
// Die Konfiguration, wie sie für dieses Konto gilt: Funktionen mit Kontenliste, auf der die UID fehlt, stehen auf 'aus'. Ohne Liste unverändert (dasselbe Objekt).
// Bericht-Import nur Testkonto: ein Bericht-Schalter auf 'an' ohne eigene Kontenliste steht für jedes Konto auf 'aus' (berichtOhneListe).
export function configFuerKonto(config, uid) {
  if (!config) return config;
  const sperre = Object.keys(config.features || {}).filter((n) => config.features[n] === 'an' && berichtOhneListe(config, n));
  if (!config.features_konten && !sperre.length) return config;
  const features = { ...config.features };
  for (const [name, liste] of Object.entries(config.features_konten || {})) if (!kontoAufListe(liste, uid)) features[name] = 'aus';
  for (const name of sperre) features[name] = 'aus';
  return { ...config, features };
}

// Ist eine Funktion serverseitig freigeschaltet? config null = nicht lesbar oder nicht vorhanden.
export function featureAktiv(config, name) {
  const standard = FEATURE_STANDARD[name] === true;
  if (!config) return standard;
  if (KERN_ABHAENGIG.includes(name) && config.kern_max === 'aus') return false;
  if (!(name in config.features)) return standard;
  if (berichtOhneListe(config, name)) return false; // Bericht-Import nur Testkonto: ohne Kontenliste aus, auch global
  return config.features[name] === 'an';
}

export const FEATURE_KASSE_RETOURE = 'kasse_retoure';
// R1.5 (Welle 3, Baukonzept 08 2.13, Jona: Variante B mit Release 1): Schalter „Rückgabe aus früherem Tag“ (POST /kassentag retoure). Fehlend = aus (featureAktiv,
// nicht in FEATURE_STANDARD), wirkt nur zusammen mit kasse (der Kassen-Router prüft kasse zuerst) und nur mit Zustimmung ab AGB_MINDESTFASSUNG_KASSE (dieselbe
// Prüfung wie kasse). Seit Phase 2 (UI) in FEATURES_KASSE und gleichzeitig im Lader der App (FEATURES, STANDARD_AUS, FEATURES_AGB_KASSE; Paritätstest scripts/test-eb-loader.mjs).
// KASSE-P1b (Baukonzept 08 2.12 M25, 2.10 Schritt 3): Feature-Namen des Kassenbuchs. Im Worker gilt jeder fehlende Name als aus (featureAktiv, nicht in
// FEATURE_STANDARD); in der App (Lader) gilt ein fehlender Name als an: das Drehbuch setzt beide Namen vor dem App-Deploy ausdrücklich auf 'aus'.
// 'kasse' hängt am Kern (KERN_ABHAENGIG: kern_max 'aus' schaltet das Kassenbuch mit ab). Die Liste schaltet nichts; sie dient Drehbuch und Paritätstest.
export const FEATURES_KASSE = Object.freeze(['kasse', 'kasse_ki', FEATURE_KASSE_RETOURE]);
// Stufe 3 (B9, S13): Schalter des Berichtsimports. Fehlender Name = aus (featureAktiv, nicht in FEATURE_STANDARD); in der App (Lader) gilt ein fehlender Name als an, das Drehbuch setzt sie vor dem
// App-Deploy ausdrücklich auf 'aus' (B12). bericht_import und bericht_import_paypal hängen am Kern (KERN_ABHAENGIG: die Belege sind Kern-Belege v2); bericht_erinnerung nicht (die Mail
// läuft nur, wenn zusätzlich bericht_import an ist, regel/plattformbericht-erinnerung.js). PayPal: bericht_import_paypal ist Pflicht für vorschau und buchen mit plattform paypal (sonst
// PAYPAL_NUR_LESEN). Pilotkonten: features_konten wirkt auch für diese Namen (eigene Liste statt Erweiterung von FEATURES_KASSE, damit die Paritätsprüfung der Kassen-Liste mit dem Lader
// der App unberührt bleibt; die App trägt die Namen bei B12 selbst ein).
// Version 6: bericht_import_ungeprueft (Standard aus) schaltet die fünf ungeprüften Profile (Shopify, Mollie, SumUp, Digistore24, CopeCart) frei, zusätzlich zu bericht_import; ohne ihn lehnt der Endpunkt sie mit FORM (feld plattform) ab.
// Hängt am Kern (KERN_ABHAENGIG). Auch mit dem Schalter braucht jede Aktion die gespeicherte Bestätigung des Nutzers (UNGEPRUEFT_NICHT_BESTAETIGT).
export const FEATURES_BERICHT = Object.freeze(['bericht_import', 'bericht_import_paypal', 'bericht_erinnerung', 'bericht_import_ungeprueft']);
// Klärungsweg P3 (Opus-Lesung Merge): Kontenliste auch für klaerungsdialog, damit ein Gate mit einem Testkonto nicht 'an für alle Kunden' heißt. Ohne Eintrag unverändert (global an = alle); fehlender Name = aus.
// Klärungsweg P6: auch klaerung_fremd (Fremdwährung klären) bekommt eine Kontenliste.
export const FEATURES_KLAERUNG = Object.freeze(['klaerungsdialog', 'klaerung_fremd']); // gleich FEATURE_KLAERUNGSDIALOG und FEATURE_KLAERUNG_FREMD (unten definiert)
// PHASE2-P0 (CI-phase2-ausfuehrungsplan.md 3.3 Nr. 6): Schalter der Phase 2. Fehlender Name = aus (featureAktiv, nicht in FEATURE_STANDARD), Kontenliste für Pilotkonten.
// Heute fragt kein Code sie ab (ohne Wirkung); das jeweilige Paket bindet seinen Schalter. Gleiche Namen in der App: regel/loader.js FEATURES und STANDARD_AUS.
export const FEATURES_PHASE2 = Object.freeze(['reise_nachbuchen', 'korrektur_gefuehrt', 'ku_firmenkunde', 'erstattung_altfaelle', 'erstattung_anteilig', 'k3_null_teil', 'ausland_ware', 'tageskurs_antrag', 'global_e', 'steuerfrei_spende', 'reise_firmenwagen', 'p5b_einzelruecknahme', 'p5b_tip', 'k3_hinweis', 'sitzland_hand', 'tageskurs_abgelehnt']); // W-8 (5): global_e (regel/global-e.js FEATURE_GLOBAL_E) mit Kontenliste; PHASE2-L2: steuerfrei_spende (K2.4)
// Phase-1-Nachtrag H3 (Jona 04.12.2026): Kontenliste auch für alle übrigen Schalter des Drehbuchs, damit jedes Gate erst nur für Testkonten gelten kann. Ohne Eintrag in
// features_konten unverändert (configFuerKonto gibt dasselbe Objekt zurück); die Liste schaltet nie etwas ein. Die Kern-Optionen eines Kontos folgen ihr (kernOptionenFuerKontoLaden).
// Gleich der Liste im Lader der App (regel/loader.js FEATURES_KONTEN, Paritätstest scripts/test-p1nachtrag-app.mjs). bericht_lesen liest nur die App.
export const FEATURES_KONTEN_SCHALTER = Object.freeze(['integrationen_verwalten', 'fremdwaehrung_sperre', 'fremdwaehrung', 'ust_kurse', 'erstattung_korrektur', 'erstattung_altfall', 'mischsatz', 'mischsatz_b', 'satz_plattform', 'bericht_lesen', 'bericht_buchen', 'bericht_zeilen_entscheiden']);
// Kern-Wunsch W-1 (Worker-Teil, Fixrunde CU): Kontenliste für Funktionen hinter einer Kern-Option (ausland = rc_eingang). Wirkt auf die Kern-Optionen je Konto (kernOptionenFuerKontoLaden).
// ACHTUNG Drehbuch: eine Liste für ausland erst setzen, wenn die App sie auch je Konto anwendet (A, normiereKonten/kernOptionen), sonst weichen die Kern-Optionen ab (KERN_OPTIONEN_ABWEICHUNG).
export const FEATURES_KONTEN_OPTIONEN = Object.freeze(['ausland']);
// Plattform-Pause (Jona 05.12.2026): PayPal, CopeCart und Ablefy vorerst nicht nutzbar (nicht zuverlässig testbar). Je Plattform ein Schalter; fehlt, 'aus' oder
// config nicht lesbar = pausiert (fail-closed). Unabhängig von kern_max. Kontenliste (features_konten) zum Testen mit einzelnen Konten; 'an' ohne Liste = alle.
// Wiedereinschalten ohne Deploy: POST /admin/features { features: { integration_paypal: 'an' } }. Gleiche Namen in der App (regel/loader.js PLATTFORM_PAUSE_SCHALTER).
// Pausiert heißt: Webhook prüft Signatur/URL-Geheimnis, bucht aber nicht (503, die Plattform stellt erneut zu), keine neue Verbindung (/webhook-settings prepare,
// save, url_erneuern), kein Berichtsimport (vorschau, buchen, Zeilenweg). Trennen und bestehende Daten bleiben unberührt.
export const PLATTFORM_PAUSE_SCHALTER = Object.freeze({ paypal: 'integration_paypal', copecart: 'integration_copecart', ablefy: 'integration_ablefy' });
export const FEATURES_PLATTFORM_PAUSE = Object.freeze(Object.values(PLATTFORM_PAUSE_SCHALTER));
// config: schon mit configFuerKonto auf das Konto bezogen (oder null = nicht lesbar). Plattformen ohne Schalter sind nie pausiert.
export function plattformPausiert(config, plattform) {
  const name = Object.hasOwn(PLATTFORM_PAUSE_SCHALTER, plattform) ? PLATTFORM_PAUSE_SCHALTER[plattform] : null;
  if (!name) return false;
  return !(config && config.features && config.features[name] === 'an');
}
// ELSTER E2: Schalter elster_dateien (Protokoll elster_dateien, regel/elster-dateien.js; in der App die Karte „Angaben für ELSTER-Dateien“). Fehlt = aus (featureAktiv), Kontenliste für
// Pilotkonten; gleicher Name im Lader der App (regel/loader.js FEATURES, STANDARD_AUS, FEATURES_KONTEN). regel/elster-dateien.js prüft die Liste zusätzlich selbst (fail-closed).
export const FEATURES_ELSTER = Object.freeze(['elster_dateien', 'dauerfrist_hilfe', 'elster_zm_datei', 'elster_oss_datei', 'elster_kasse_datei', 'eu_leistung', 'drittland_leistung', 'vorsteuer_ausland', 'wertabgabe', 'ust_jahreserklaerung', 'euer_aveuer', 'gewst_meldehilfe', 'eu_ku_meldung', 'elster_ustva_datei']); // ELSTER UStVA-Datei: elster_ustva_datei = Karte „Datei für die Umsatzsteuer-Voranmeldung“ (App), hier Kontenliste und zweite Sicherung beim Protokoll (regel/elster-dateien.js ART_FEATURES), fehlt = aus. // EU-KU: eu_ku_meldung = Meldehilfe EU-Kleinunternehmerregelung § 19a UStG (nur App; hier nur für die Kontenliste), fehlt = aus. GEWST (Kern -35): gewst_meldehilfe = Meldehilfe Gewerbesteuererklärung (nur App; hier nur Kontenliste). EUER-AV (Kern -34): euer_aveuer = Meldehilfe Anlage AVEÜR und Ergänzung der Anlage EÜR (nur App; hier nur für die Kontenliste), fehlt = aus // UST-JAHR (Kern -33): ust_jahreserklaerung = Meldehilfe Umsatzsteuer-Jahreserklärung (nur App; hier nur für die Kontenliste), fehlt = aus // KERN-F2 (Kern -32): drittland_leistung, vorsteuer_ausland, wertabgabe = gleichnamige Kern-Optionen, hier nur für die Kontenliste; fehlt = aus // KERN-B (Kern -31): eu_leistung = Kern-Option eu_leistung (Kz 21, ZM Art S), hier nur für die Kontenliste; fehlt = aus // dauerfrist_hilfe: Meldehilfe Dauerfrist/Sondervorauszahlung (nur App; hier nur für die Kontenliste). ELSTER E3: elster_zm_datei, elster_oss_datei (Datei-Karten; regel/elster-dateien.js prüft sie zusätzlich beim Protokoll). ELSTER E8: elster_kasse_datei (Datei zur Kassenmeldung § 146a Abs. 4 AO, ebenso)
// AWIN (Zweig awin, 06.12.2026, regel/awin.js FEATURE_AWIN): Anbindung für Affiliates (Publisher), Standard aus, Pilotkonten über die Kontenliste; gleicher Name im Lader der App
// (regel/loader.js FEATURES, STANDARD_AUS, FEATURES_KONTEN).
// AF2 Affiliate-Gutschrift (Zweig affiliate-upload, 08.12.2026): affiliate_gutschrift schaltet nur die Wahl im Beleg-Formular der App; der Worker speichert einen gewöhnlichen
// Einnahme-Beleg (BELEG_MANUELL/BELEG_SPEICHERN) und kennt den Namen hier nur für die Kontenliste (fehlt = aus).
export const FEATURES_MARKT = Object.freeze(['awin', 'affiliate_gutschrift']);
// VEREINFACHUNG (App-Zweig vereinfachung, 11.12.2026): oberflaeche_neu = neue Oberfläche der App (nur App, keine Steuerwirkung); hier nur für die Kontenliste, damit
// /admin/features features_konten.oberflaeche_neu speichern kann. Fehlt = aus. Gleicher Name in der App (regel/loader.js FEATURES, STANDARD_AUS, FEATURES_KONTEN).
export const FEATURES_OBERFLAECHE = Object.freeze(['oberflaeche_neu']);
export const FEATURES_KONTEN_NAMEN = Object.freeze([...FEATURES_KASSE, ...FEATURES_BERICHT, ...FEATURES_KLAERUNG, ...FEATURES_KONTEN_SCHALTER, ...FEATURES_PHASE2, ...FEATURES_KONTEN_OPTIONEN, ...FEATURES_PLATTFORM_PAUSE, ...FEATURES_ELSTER, ...FEATURES_MARKT, ...FEATURES_OBERFLAECHE]);
// Mindestfassung der Nutzungsbedingungen für den Berichtsimport (Zustimmungsnachweis users/{uid}/agb_zustimmung, wie OSS und Kassenbuch). Datenvertrag 7.1 Schritt 4: FAIL-CLOSED:
// null (leer) schaltet nichts frei, der Endpunkt antwortet 403 AGB_FASSUNG. Die Paid-Start-Fassung bestimmen Jona und B2 (Frage O5); sie wird hier an EINER Stelle gesetzt.
// Bericht-Import nur Testkonto (Jona 05.12.2026): gesetzt auf die heutige AGB-Fassung (App AGB_VERSION, gleich AGB_MINDESTFASSUNG_KASSE), damit Jonas Testkonto mit seiner
// Zustimmung live testen kann. Kunden bleiben trotzdem außen vor: BERICHT_NUR_TESTKONTEN (unten). Für Kunden erst nach Phase 3 mit neuer AGB-Fassung (dann hier die neue Fassung).
export const AGB_MINDESTFASSUNG_BERICHT = '2026-11-25-1';
// HARTE SPERRE „Bericht-Import nur Testkonto“ (Jona 05.12.2026, docs/phase2/bericht-testkonto.md): jeder Schalter aus FEATURES_BERICHT_NUR_TESTKONTEN wirkt AUSSCHLIESSLICH für Konten
// auf seiner eigenen Kontenliste (features_konten); 'an' ohne Liste = aus (featureAktiv, configFuerKonto), /admin/features lehnt 'an' ohne Liste ab (BERICHT_NUR_TESTKONTEN).
// Wirkt auch auf den Cron der Erinnerungsmail (plattformbericht-erinnerung.js prüft featureAktiv global und je Konto). Gleiche Konstante in der App (regel/loader.js, Paritätstest).
// Freigabe für Kunden (erst nach Phase 3, neue AGB-Fassung): diese Konstante in App UND Worker bewusst auf false setzen, Tests anpassen, Drehbuch beachten.
export const BERICHT_NUR_TESTKONTEN = true;
export const FEATURES_BERICHT_NUR_TESTKONTEN = Object.freeze([...FEATURES_BERICHT, 'bericht_lesen', 'bericht_buchen', 'bericht_zeilen_entscheiden']);
export function berichtOhneListe(config, name) {
  return BERICHT_NUR_TESTKONTEN && FEATURES_BERICHT_NUR_TESTKONTEN.includes(name) && !(config && config.features_konten && Object.hasOwn(config.features_konten, name));
}
// Integrationen Stufe 1 (nach Gegenlesung M2): Schalter für die Nutzerrouten "Integration trennen" (action trennen_jetzt) und "geheime URL erneuern" (action
// url_erneuern) in POST /webhook-settings. Im Worker gilt ein fehlender Name als aus (featureAktiv, nicht in FEATURE_STANDARD); in der App (Lader) gilt ein
// fehlender Name als an: das Drehbuch setzt den Namen vor dem App-Deploy ausdrücklich auf 'aus' (docs/integrationen-trennen-api.md). Bewusst OHNE AGB-Bindung:
// anders als plattform/auszahlung/kasse ändern die beiden Routen weder Steuerberechnung noch Buchungen, sie betreffen nur die eigenen Zugangsdaten und die URL
// der Integration. Keine Kontenliste (nicht in FEATURES_KASSE): nur globaler Schalter. Die Liste schaltet nichts; sie dient Drehbuch und Paritätstest.
export const FEATURE_INTEGRATIONEN_VERWALTEN = 'integrationen_verwalten';
export const FEATURES_INTEGRATIONEN = Object.freeze([FEATURE_INTEGRATIONEN_VERWALTEN]);
// Integrationen Stufe 2b-I (Erstattungen der Plattformen als Korrekturbeleg, Sofortsperre Fremdwährung). Beide Namen: fehlt oder nicht lesbar = aus (featureAktiv,
// nicht in FEATURE_STANDARD); in der App (Lader) gilt ein fehlender Name als an, das Drehbuch setzt sie vor dem App-Deploy ausdrücklich auf 'aus'.
//   erstattung_korrektur: schreibt Erstattungen/Rückbuchungen mit gefundenem Original als Korrekturbeleg v2 (Zahlenwirkung UStVA/EÜR) und stellt den DATEV-Export
//     von geratenem Satz auf den Satz aus dem Beleg um. MIT AGB-Bindung (FEATURES_AGB_ERSTATTUNG, Fassung wie Release B): wie plattform ändert die Funktion
//     Steuerzahlen und Buchungen des Kontos. Hängt am Kern (KERN_ABHAENGIG). Bewusst nicht in FEATURES_AGB_RELEASE_B (diese Liste ist mit dem Lader der App
//     paritätsgetestet; die App trägt den Namen bei S5 selbst ein).
//   fremdwaehrung_sperre: Einnahmen in Fremdwährung gelten als offen (ust_unklar), auch beim Kleinunternehmer; die Sammelklärung nimmt sie nicht an. OHNE
//     AGB-Bindung: die Sperre nimmt nur Beträge aus den Summen (Zwischenwert), sie bucht nichts.
export const FEATURE_ERSTATTUNG_KORREKTUR = 'erstattung_korrektur';
export const FEATURE_FREMDWAEHRUNG_SPERRE = 'fremdwaehrung_sperre';
// Notaus nur für den Altfall-Weg von erstattung_zuordnen (altfall_bestaetigt: true, Beleg ohne Kennzeichen erstattung: true). Fehlt der Name oder ist die Konfig nicht lesbar = aus
// (nicht in FEATURE_STANDARD); wirkt zusätzlich zu erstattung_korrektur und nur auf diesen Weg. Fälle mit Kennzeichen hängen davon nicht ab. Kein Eintrag in FEATURES_*: schaltet nichts anderes.
export const FEATURE_ERSTATTUNG_ALTFALL = 'erstattung_altfall';
// Phase 2 W3 (CF R2): Erkennung weiterer Altfälle (Stripe über Name/re_, Rückbuchungen Mollie/SumUp) und Text „Stripe-Rückerstattung“ an neuen Stripe-Erstattungen. Name aus FEATURES_PHASE2 (Kontenliste).
export const FEATURE_ERSTATTUNG_ALTFAELLE = 'erstattung_altfaelle';
// Phase 2 W8 (P4): Erstattung zu einer Bestellung mit 19 und 7 % je Satz buchen. Name aus FEATURES_PHASE2 (Kontenliste).
export const FEATURE_ERSTATTUNG_ANTEILIG = 'erstattung_anteilig';
// Phase 2 W6 (K3-W): 0-%-Teil einer Bestellung als eigener Beleg (beleg_klaeren null_teil). Name aus FEATURES_PHASE2 (Kontenliste).
export const FEATURE_K3_NULL_TEIL = 'k3_null_teil';
// PHASE2-L2 K2.4 (CK L5): 0-%-Teil als steuerfreier Umsatz nach § 4 Nr. 8 bis 29 (Kz 48) oder durchlaufende Spende (nur mit beiden Bestätigungen nach UStAE 10.4). Braucht zusätzlich k3_null_teil.
export const FEATURE_STEUERFREI_SPENDE = 'steuerfrei_spende';
// Projekt Integrationen, Phase 1 Paket 2 (Mischsätze, Variante A): Schalter 'mischsatz'. Fehlt oder nicht lesbar = aus (featureAktiv, nicht in FEATURE_STANDARD). Aus: Plattform-Belege mit mehreren
// Steuersätzen (oder einem Satz, der von der Integrationseinstellung abweicht) bekommen wie bisher den Satz der Einstellung. An: der Beleg bleibt offen ('gemischt' bzw. Satz offen, mit Hinweis).
// Ohne AGB-Bindung (es wird nichts gerechnet, nur nichts geraten), nur im Worker gelesen; die App liest den Namen nicht (sie reagiert auf die Daten 'gemischt'). Kein Eintrag in FEATURES_*.
export const FEATURE_MISCHSATZ = 'mischsatz';
// Klärungsweg P2: Schalter 'klaerungsdialog' (Worker-Aktion beleg_klaeren). Fehlt oder nicht lesbar = aus (featureAktiv, nicht in FEATURE_STANDARD), ohne AGB-Bindung (nur der Nutzer entscheidet), nur im Worker gelesen.
export const FEATURE_KLAERUNGSDIALOG = 'klaerungsdialog';
// Klärungsweg P6: Schalter 'klaerung_fremd' (Worker-Aktion beleg_fremd_klaeren, regel/fremd-klaeren.js). Fehlt oder nicht lesbar = aus, hängt am Kern; wirkt nur zusammen mit klaerungsdialog und der
// Kern-Option fremdwaehrung des Kontos (Schalter fremdwaehrung und Zustimmung). Ohne eigene AGB-Bindung (die trägt fremdwaehrung). Kontenliste über FEATURES_KLAERUNG.
export const FEATURE_KLAERUNG_FREMD = 'klaerung_fremd';
export const FEATURES_INTEGRATIONEN_2B = Object.freeze([FEATURE_ERSTATTUNG_KORREKTUR, FEATURE_FREMDWAEHRUNG_SPERRE]);
export const FEATURES_AGB_ERSTATTUNG = Object.freeze([FEATURE_ERSTATTUNG_KORREKTUR]);
// Integrationen Stufe 2b-II (Fremdwährung im Kern, Kursdifferenz, Erstattungen in Fremdwährung). Beide Namen: fehlt oder nicht lesbar = aus; in der App (Lader) gilt ein
// fehlender Name als an, das Drehbuch setzt sie vor dem App-Deploy ausdrücklich auf 'aus'. Beide bleiben bis zur Freigabe AUS.
//   fremdwaehrung: schreibt das Feld fremd an Einnahmen in Fremdwährung, trägt den BMF-Kurs nach (regel/kurs-nachtrag.js), Erstattungen in Fremdwährung als Korrekturbeleg,
//     DATEV mit Kursdifferenz. Kern-Option fremdwaehrung. MIT AGB-Bindung (FEATURES_AGB_2B2, Fassung wie Release B, vorläufig bis zur AGB-Prüfung O8/J1). Hängt am Kern.
//   ust_kurse: Kurstabelle config/ust_kurse_<JJJJ> (BMF-Monatskurse), Endpunkt POST /ust-kurs, Cron-Abruf. Ohne Zahlenwirkung: keine AGB-Bindung, kein Kern.
export const FEATURE_FREMDWAEHRUNG = 'fremdwaehrung';
export const FEATURE_UST_KURSE = 'ust_kurse';
export const FEATURES_INTEGRATIONEN_2B2 = Object.freeze([FEATURE_FREMDWAEHRUNG, FEATURE_UST_KURSE]);
// Funktionen mit Zahlenwirkung aus 2b-II, deren Kern-Regeln nur mit Zustimmung ab AGB_FASSUNG_RELEASE_B wirken (gleich Steuerkern.KERN_FEATURES_AGB.B, K12). Bewusst nicht in
// FEATURES_AGB_RELEASE_B (diese Liste ist mit dem Lader der App paritätsgetestet; die App trägt beide Namen bei A1 selbst ein).
// KERN-B (Kern -31): dieselbe Bindung für die neuen Kern-Optionen ware_korrektur (Feature ausland_ware) und eu_leistung (Feature eu_leistung), gleich Steuerkern.KERN_FEATURES_AGB.B
// KERN-F2 (Kern -32): ebenso drittland_leistung, vorsteuer_ausland, wertabgabe
export const FEATURES_AGB_2B2 = Object.freeze([FEATURE_ERSTATTUNG_KORREKTUR, FEATURE_FREMDWAEHRUNG, 'ausland_ware', 'eu_leistung', 'drittland_leistung', 'vorsteuer_ausland', 'wertabgabe']);
// KASSE-P1b (M15): Mindestfassung der Nutzungsbedingungen für das Kassenbuch (Zustimmungsnachweis users/{uid}/agb_zustimmung, wie OSS). P6-Fassungs-Commit
// (23.11.2026): echte Fassung mit den Kassenbuch-Texten (Nutzungsbedingungen 2b/2c, Stand 25. November 2026), gleich App AGB_VERSION und Lader
// AGB_MINDESTFASSUNG_KASSE (scripts/rollout-vorpruefung.mjs). Das Datum darf nicht nach dem Deploy-Tag liegen (agbZustimmungPruefen in worker.js lehnt
// eine Fassung mit Datum nach heute ab); bei abweichendem Deploy-Tag in App, Worker und Landing vorher gemeinsam umdatieren (deploy-reihenfolge.md).
export const AGB_MINDESTFASSUNG_KASSE = '2026-11-25-1';

// E-B (Auflage A1 G-KERN-B, KERN-B2): Kern-Optionen (optionen.regeln) aus config/features, dieselbe Abbildung wie die App (Kern-Index
// optionenAusFeatures, Lader regel/loader.js kernOptionen). Eingabe: das bereinigte Dokument (configBereinigen) oder null; fehlend, 'aus',
// kaputt oder kern_max 'aus' = Option aus. Ergebnis immer vollständig ({ regeln: { <alle Kern-Regeln>: true|false } }).
export function kernOptionenFuer(config) {
  return Steuerkern.optionenAusFeatures(istObjekt(config) ? config : {});
}
// Normiert gespeicherte oder mitgesendete Kern-Optionen auf die vollständige Form (nur bekannte Regeln, nur true zählt); null bei kaputter Form.
// Fehlt die Angabe (undefined/null, z. B. Festschreibungen vor E-B), gelten alle Regeln als aus.
export function kernOptionenNormieren(o) {
  if (o === undefined || o === null) return kernOptionenFuer(null);
  if (!istObjekt(o) || (o.regeln !== undefined && !istObjekt(o.regeln))) return null;
  const r = istObjekt(o.regeln) ? o.regeln : {};
  const regeln = {};
  for (const name of [...Steuerkern.KERN_REGELN].sort()) regeln[name] = Object.hasOwn(r, name) && r[name] === true;
  return { regeln };
}

// ---------------------------------------------------------------------------------------------
// Perioden der Festschreibung (Konzept 3.6; scope 3.5: auch kasse-Tag vorbereitet)
// ---------------------------------------------------------------------------------------------
export function periodeAusId(periodeId) {
  const s = String(periodeId || '');
  let m = /^ust-(\d{4})-(Q[1-4]|0[1-9]|1[0-2])$/.exec(s);
  if (m) return pruefeJahr(m[1]) && { art: 'ust', periode: `${m[1]}-${m[2]}`, ende: Steuerkern.periodenEnde(`${m[1]}-${m[2]}`) };
  m = /^euer-(\d{4})-(0[1-9]|1[0-2])$/.exec(s);
  if (m) return pruefeJahr(m[1]) && { art: 'euer', periode: `${m[1]}-${m[2]}`, ende: Steuerkern.periodenEnde(`${m[1]}-${m[2]}`) };
  m = /^kasse-(\d{4}-\d{2}-\d{2})$/.exec(s);
  if (m) return istDatum(m[1]) && { art: 'kasse', periode: m[1], ende: m[1] };
  return null;
}
function pruefeJahr(j) {
  const n = Number(j);
  return n >= 2000 && n <= 2100;
}

// ZUV-G5 N1: alle Seiten einer Sammlung lesen (statt nur der ersten 300). Mehr als maxSeiten Seiten = Fehler (fail-closed: lieber ablehnen als
// Sperren übersehen). Ergebnis wie fs.list ({ dokumente, naechste: null }).
export async function listeAlle(fs, pfad, { seite = 300, maxSeiten = 20 } = {}) {
  const alle = [];
  let token = null;
  for (let i = 0; i < maxSeiten; i += 1) {
    const r = await fs.list(pfad, token ? { pageSize: seite, pageToken: token } : { pageSize: seite });
    alle.push(...(Array.isArray(r && r.dokumente) ? r.dokumente : []));
    token = r && r.naechste ? r.naechste : null;
    if (!token) return { dokumente: alle, naechste: null };
  }
  throw new Error(`Sammlung ${pfad}: mehr als ${maxSeiten} Seiten`);
}

// Spätester festgeschriebener Tag aus den Dokumenten festschreibung/* (status 'festgeschrieben'), sonst null
export function festgeschriebenBis(dokumente) {
  let bis = null;
  for (const d of dokumente || []) {
    if (!d || !istObjekt(d.daten) || d.daten.status !== 'festgeschrieben') continue;
    const id = String(d.pfad || '').split('/').pop();
    const p = periodeAusId(id);
    if (p && p.ende && (bis === null || p.ende > bis)) bis = p.ende;
  }
  return bis;
}

// ---------------------------------------------------------------------------------------------
// Kanonisches JSON und SHA-256 (Hash-Kette audit_v2)
// ---------------------------------------------------------------------------------------------
export function kanonisch(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(kanonisch).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + kanonisch(v[k])).join(',') + '}';
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function jetztIso(deps) {
  return deps && typeof deps.jetzt === 'function' ? deps.jetzt() : new Date().toISOString();
}

// Zahlen und Codes für Logs/Audit (keine Beträge, Namen, IDs): Code-Muster wie im Warnmodus
export function codesBereinigen(liste, max = 30) {
  return [...new Set((Array.isArray(liste) ? liste : []).map((x) => (istObjekt(x) ? x.code : x)))]
    .filter((c) => typeof c === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(c)).sort().slice(0, max);
}

// Firestore-Schicht für einen Aufruf: in Tests injiziert (deps.schicht), sonst mit dem Dienstkonto-Token des Workers.
export async function schichtFuer(deps) {
  if (deps.schicht) return deps.schicht;
  return erzeugeSchicht({ token: await deps.adminToken(), fetchFn: deps.fetchFn, basis: deps.firestoreBasis, budget: deps.budget || REGEL_UNTERANFRAGEN_MAX });
}

// Gemeinsame Fehlerantwort: Konflikt -> 409 (Client liest neu und versucht es noch einmal), sonst 500 ohne Interna.
export function regelFehler(e, endpunkt, cors) {
  if (e instanceof FirestoreFehler && e.art === 'konflikt') return fehlerAntwort(409, 'KONFLIKT', cors);
  if (e instanceof BudgetFehler) {
    console.warn(`regel_${endpunkt}_budget`);
    return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
  }
  try { console.error(`regel_${endpunkt}_fehler ` + JSON.stringify({ art: String(e?.name || 'Error').slice(0, 40), klasse: e?.klasse || null })); } catch { /* nichts */ }
  return fehlerAntwort(500, 'SERVER_FEHLER', cors);
}
