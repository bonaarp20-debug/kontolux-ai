// regel/tageskurs.js: Phase 2 W10 (CK-rechtsklaerung-phase2.md 3; Kern -30 K1.5; Schalter tageskurs_antrag, fehlt = aus). Stand des Antrags auf Umrechnung nach dem Tageskurs
// (§ 16 Abs. 6 S. 3 UStG: „Das Finanzamt kann die Umrechnung nach dem Tageskurs ... gestatten“) je Währung, und Kursnachtrag der Gestattung an den wartenden Belegen.
// POST /migration { aktion: 'tageskurs_gestattung', anfrage_id, schritt, waehrung?, ab_monat?, beantragt_am?, gestattet_am?, bestaetigt: true }
//   schritt 'lesen': alle Anträge des Kontos (die App liest die Sammlung nicht selbst). Schreibt nichts.
//   schritt 'beantragt' { waehrung, ab_monat JJJJ-MM, beantragt_am }: Status wartet_auf_zustimmung (neu oder nach abgelehnt/zurueckgezogen).
//   schritt 'gestattet' { waehrung, gestattet_am }: Status gestattet; an jedem Beleg dieser Währung mit Tageskurs ohne Gestattung (Klärung beleg_fremd_klaeren) wird fremd.gestattung
//     { datum, nachweis_beleg_id } nachgetragen (Kern rechnet ihn danach). Belege in festgeschriebenen Zeiträumen bleiben unverändert (Antwort gesperrt); erneut „gestattet“ nach dem Entsperren.
//   schritt 'abgelehnt' | 'zurueckgezogen' { waehrung }: Status entsprechend; die wartenden Belege nennt die Antwort (Ausweg: beleg_fremd_klaerung_zuruecknehmen).
//     PHASE2-L2 W-9 (CY M-3): Währung ohne BMF-Kurs und Schalter tageskurs_abgelehnt: „abgelehnt“ ist im Status abgelehnt wiederholbar (markiert dann übrige wartende Belege,
//     zum Beispiel nach dem Entsperren eines Zeitraums; Status und Verlauf bleiben).
// Kontolux schreibt keinen Antrag und füllt kein Schreiben vor (Entscheidung Jona 04.12.); der Weg (ELSTER „Sonstige Nachricht an das Finanzamt“, Stichpunkte) steht in der App (A8).
import { antwort, fehlerAntwort, grundpruefung, istObjekt, nurSchluessel, CONFIG_PFAD, configBereinigen, configFuerKonto, featureAktiv, featureAusAntwort, jetztIso, schichtFuer, regelFehler, listeAlle, kernOptionenFuerKontoLaden, ANFRAGE_ID_MUSTER } from './gemeinsam.js';
import { schreibe, vollerName, FirestoreFehler, BudgetFehler } from './firestore.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { aktuellPfad } from './steuerprofil.js';
import { profilBereit, wirkPerioden } from './schreibweg-v2.js';
import { FEATURE_TAGESKURS, TAGESKURS_GESTATTUNG_PFAD, KLAERUNG_ART_FREMD, TAGESKURS_TEXT_ANFANG, tageskursText } from './fremd-klaeren.js';
import { altFestMonate, inAltFestMonat } from './klaerung-altmonat.js'; // CU M-2: alte Monatsabschlüsse
import { BMF_WAEHRUNGEN } from './ust-kurse.js';
import * as Steuerkern from '../steuerkern/index.js';

export const TAGESKURS_AKTION = 'tageskurs_gestattung';
const SCHRITTE = Object.freeze(['lesen', 'beantragt', 'gestattet', 'abgelehnt', 'zurueckgezogen']);
const FELDER = Object.freeze({ lesen: [], beantragt: ['waehrung', 'ab_monat', 'beantragt_am'], gestattet: ['waehrung', 'gestattet_am', 'gilt_ab'], abgelehnt: ['waehrung'], zurueckgezogen: ['waehrung'] });
const TAG = /^\d{4}-\d{2}-\d{2}$/;
const MONAT = /^\d{4}-(0[1-9]|1[0-2])$/;
const WAEHRUNG = /^[A-Z]{3}$/;
// Belege je Aufruf (ein Commit, höchstens 500 Schreibvorgänge mit Audit); Seiten der Abfrage (CU S-2: seitenweise statt der ersten 200 Treffer). Veränderbar nur für Tests.
export const TAGESKURS_GRENZEN = { nachtrag: 200, seite: 200, seiten: 20 };
const berlinTag = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(iso));
const dokPfad = (uid, id) => `users/${uid}/dokumente/${id}`;
const nein = (grund, extra = {}) => ({ code: 'abgelehnt', grund, ...extra });

export function eingabeFehler(body) {
  if (body.aktion !== TAGESKURS_AKTION) return 'AKTION_UNBEKANNT';
  if (!SCHRITTE.includes(body.schritt)) return 'SCHRITT_UNGUELTIG';
  if (!nurSchluessel(body, ['userId', 'aktion', 'anfrage_id', 'schritt', 'bestaetigt', 'token', ...FELDER[body.schritt]])) return 'SCHLUESSEL_UNBEKANNT';
  if (!ANFRAGE_ID_MUSTER.test(String(body.anfrage_id || ''))) return 'ANFRAGE_ID_UNGUELTIG';
  if (body.schritt === 'lesen') return null;
  if (body.bestaetigt !== true) return 'BESTAETIGUNG_FEHLT';
  if (typeof body.waehrung !== 'string' || !WAEHRUNG.test(body.waehrung) || body.waehrung === 'EUR') return 'WAEHRUNG_UNGUELTIG';
  if (body.schritt === 'beantragt' && (typeof body.ab_monat !== 'string' || !MONAT.test(body.ab_monat) || typeof body.beantragt_am !== 'string' || !TAG.test(body.beantragt_am) || !Steuerkern.istDatum(body.beantragt_am))) return 'ANGABEN_UNGUELTIG';
  if (body.schritt === 'gestattet' && (typeof body.gestattet_am !== 'string' || !TAG.test(body.gestattet_am) || !Steuerkern.istDatum(body.gestattet_am))) return 'ANGABEN_UNGUELTIG';
  if (body.schritt === 'gestattet' && body.gilt_ab !== undefined && (typeof body.gilt_ab !== 'string' || !MONAT.test(body.gilt_ab))) return 'ANGABEN_UNGUELTIG';
  return null;
}

// Rein: neuer Stand des Antrags. alt = gespeichertes Dokument (daten) oder null.
export function standBauen(body, alt, heute, zeit, { abgelehntWiederholbar = false } = {}) {
  const s = alt && typeof alt.status === 'string' ? alt.status : null;
  if (body.schritt === 'beantragt') {
    if (body.beantragt_am > heute) return { fehler: 'ANGABEN_UNGUELTIG' };
    if (s === 'wartet_auf_zustimmung' || s === 'gestattet') return nein('schon_beantragt', { status: s });
    return { daten: { waehrung: body.waehrung, status: 'wartet_auf_zustimmung', ab_monat: body.ab_monat, beantragt_am: body.beantragt_am, geaendert_am: zeit, verlauf: [...(alt && Array.isArray(alt.verlauf) ? alt.verlauf.slice(-9) : []), { status: 'wartet_auf_zustimmung', am: zeit }] } };
  }
  if (body.schritt === 'gestattet') {
    if (s !== 'wartet_auf_zustimmung' && s !== 'gestattet') return nein('nicht_beantragt');
    if (body.gestattet_am > heute) return { fehler: 'ANGABEN_UNGUELTIG' };
    if (body.gestattet_am < alt.beantragt_am) return nein('datum_vor_antrag');
    if (s === 'gestattet' && alt.gestattet_am !== body.gestattet_am) return nein('schon_gestattet', { gestattet_am: alt.gestattet_am });
    // CU H-9: ab welchem Monat die Gestattung gilt. Rückwirkung ist nicht belegt (CK 3.1): ohne Angabe vorsichtig ab dem Monat der Gestattung; früher nur laut Schreiben des
    // Finanzamts (gilt_ab), nie vor dem beantragten Monat und nie nach dem Monat der Gestattung.
    const giltAb = body.gilt_ab !== undefined ? body.gilt_ab : body.gestattet_am.slice(0, 7);
    if (giltAb < alt.ab_monat || giltAb > body.gestattet_am.slice(0, 7)) return { fehler: 'ANGABEN_UNGUELTIG' };
    return { daten: { ...alt, status: 'gestattet', gestattet_am: body.gestattet_am, gilt_ab: giltAb, geaendert_am: zeit, verlauf: [...(Array.isArray(alt.verlauf) ? alt.verlauf.slice(-9) : []), { status: 'gestattet', am: zeit }] } };
  }
  if (body.schritt === 'abgelehnt' && s === 'abgelehnt' && abgelehntWiederholbar) return { daten: { ...alt, geaendert_am: zeit }, erneut: true }; // CY M-3: wiederholbar, ohne neuen Verlaufseintrag
  if (s !== 'wartet_auf_zustimmung') return nein('nicht_beantragt'); // abgelehnt/zurückgezogen nur aus dem Wartezustand; eine erteilte Gestattung nimmt nur das Finanzamt zurück (dann neu beantragen)
  return { daten: { ...alt, status: body.schritt, geaendert_am: zeit, verlauf: [...(Array.isArray(alt.verlauf) ? alt.verlauf.slice(-9) : []), { status: body.schritt, am: zeit }] } };
}

// Beleg mit Tageskurs dieser Währung, der auf die Gestattung wartet (aus beleg_fremd_klaeren)
export function wartetAufGestattung(d, waehrung) {
  const f = istObjekt(d) ? d.fremd : null;
  const k = istObjekt(d) && istObjekt(d.steuer) && istObjekt(d.steuer.migration) && istObjekt(d.steuer.migration.klaerung) ? d.steuer.migration.klaerung : null;
  return !!f && f.waehrung === waehrung && f.kurs_quelle === 'tageskurs_gestattet' && f.status === 'endgueltig' && !istObjekt(f.gestattung) && istObjekt(f.kurs_beleg)
    && f.kurs_beleg.quelle === 'tageskurs' && typeof f.kurs_beleg.nachweis_beleg_id === 'string' && !!k && k.art === KLAERUNG_ART_FREMD && d.deleted !== true;
}

// Rein: Nachtrag der Gestattung an einem wartenden Beleg. Ergebnis { write } | { gesperrt: true } | null (nicht nachtragbar, Kern rechnet auch mit Gestattung nicht).
export function nachtragBauen(uid, id, dok, gst, profil, optionen, festPerioden) {
  const d = dok.daten;
  const f = d.fremd;
  const { ohne_gestattung: _og, ...fOhne } = f; void _og; // PHASE2-L2 Punkt 7: mit der Gestattung entfällt die Marke
  const fNeu = { ...fOhne, gestattung: { datum: gst.gestattet_am, nachweis_beleg_id: f.kurs_beleg.nachweis_beleg_id, ...(typeof gst.gilt_ab === 'string' ? { gilt_ab: gst.gilt_ab } : {}) } }; // Integration (Kern-Wunsch CS S-3): gilt_ab am Beleg, der Kern prüft es
  const teile = String(d.buchungstext || '').split(' · ');
  const i = teile.findIndex((t) => t.startsWith(TAGESKURS_TEXT_ANFANG) && t.includes('zum Tageskurs'));
  if (i >= 0) teile[i] = tageskursText(f.waehrung, f.betrag_cent, f.kurs, gst);
  const neu = { ...d, fremd: fNeu, buchungstext: teile.join(' · ') };
  let kb;
  try {
    kb = Steuerkern.belegFuerKern({ ...neu, id }, profil, optionen).beleg;
    const ws = kb ? Steuerkern.alleWirkungen([kb], profil, optionen) : [];
    if (!ws.length || ws.some((w) => w.status === 'ausgeschlossen') || !ws.some((w) => w.status === 'berechnet' && (w.welt === 'ust' || w.welt === 'euer'))) return null;
  } catch { return null; }
  const perioden = wirkPerioden(kb, profil, optionen);
  if (perioden.some((p) => festPerioden.includes(p))) return { gesperrt: true };
  return { write: schreibe.aendern(dokPfad(uid, id), { fremd: fNeu, buchungstext: neu.buchungstext }, ['fremd', 'buchungstext'], { updateTime: dok.updateTime }), perioden };
}

// CU S-2: Abfrage auf Währung und Quelle eingeengt, seitenweise nach Dokumentname; höchstens TAGESKURS_GRENZEN.nachtrag wartende Belege je Aufruf. Bleiben mehr (oder sind die Seiten
// erschöpft), meldet die Antwort unvollstaendig mit Weg (erneut „gestattet“: schon nachgetragene Belege warten nicht mehr und zählen nicht mit).
async function wartendeLaden(fs, uid, waehrung, max = Infinity) {
  const filter = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: { stringValue: v } } });
  const out = []; let cursor = null; let unvollstaendig = false;
  for (let seite = 0; ; seite++) {
    if (seite >= TAGESKURS_GRENZEN.seiten) { unvollstaendig = true; break; }
    const q = { from: [{ collectionId: 'dokumente' }], where: { compositeFilter: { op: 'AND', filters: [filter('fremd.kurs_quelle', 'tageskurs_gestattet'), filter('fremd.waehrung', waehrung)] } },
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: TAGESKURS_GRENZEN.seite, ...(cursor ? { startAt: { values: [{ referenceValue: cursor }], before: false } } : {}) };
    const treffer = await fs.runQuery(`users/${uid}`, q);
    for (const t of treffer) {
      if (!String(t.pfad).startsWith(`users/${uid}/dokumente/`) || !wartetAufGestattung(t.daten, waehrung)) continue;
      if (out.length >= max) { unvollstaendig = true; break; }
      out.push({ id: String(t.pfad).split('/').pop(), dok: t });
    }
    if (unvollstaendig || treffer.length < TAGESKURS_GRENZEN.seite) break;
    cursor = vollerName(String(treffer[treffer.length - 1].pfad));
  }
  return { liste: out, unvollstaendig };
}

// CU S-3: Weg nach Ablehnung oder Rückzug, je nachdem, ob das BMF einen Monatskurs veröffentlicht. Ohne BMF-Kurs gibt es keinen gesetzlichen Kurs (CK 3.1): die Belege bleiben gebucht
// und markiert (zählen noch nicht), ein neuer Antrag ist möglich, und eine spätere Gestattung trägt sie nach. Kern-Wunsch W-9 (melden statt ausschließen) mit Schalter tageskurs_abgelehnt, siehe unten.
// PHASE2-L2 Punkt 7 (W-9, Schalter tageskurs_abgelehnt): Beleg einer Währung ohne BMF-Kurs nach Ablehnung markieren (fremd.ohne_gestattung); der Kern rechnet ihn dann mit dem
// belegten Tageskurs (HN_KURS_OHNE_GESTATTUNG). Ergebnis { write } | { gesperrt: true } | null (Kern rechnet nicht: nichts schreiben).
export function ohneGestattungBauen(uid, id, dok, datum, profil, optionen, festPerioden) {
  const d = dok.daten; const f = d.fremd;
  if (!istObjekt(f) || !istObjekt(f.kurs_beleg) || typeof f.kurs_beleg.nachweis_beleg_id !== 'string') return null;
  const fNeu = { ...f, ohne_gestattung: { datum, nachweis_beleg_id: f.kurs_beleg.nachweis_beleg_id } };
  // CY M-3: der Buchungstext sagt nicht mehr „wartet auf Zustimmung … nicht in der Voranmeldung“
  const teile = String(d.buchungstext || '').split(' · ');
  const i = teile.findIndex((t) => t.startsWith(TAGESKURS_TEXT_ANFANG) && t.includes('zum Tageskurs'));
  if (i >= 0) teile[i] = tageskursText(f.waehrung, f.betrag_cent, f.kurs, { status: 'abgelehnt' });
  const text = teile.join(' · ');
  let kb;
  try {
    kb = Steuerkern.belegFuerKern({ ...d, fremd: fNeu, buchungstext: text, id }, profil, optionen).beleg;
    const ws = kb ? Steuerkern.alleWirkungen([kb], profil, optionen) : [];
    if (!ws.length || ws.some((w) => w.status === 'ausgeschlossen') || !ws.some((w) => w.status === 'berechnet' && w.welt === 'ust')) return null;
  } catch { return null; }
  const perioden = wirkPerioden(kb, profil, optionen);
  if (perioden.some((p) => festPerioden.includes(p))) return { gesperrt: true };
  return { write: schreibe.aendern(dokPfad(uid, id), { fremd: fNeu, buchungstext: text }, ['fremd', 'buchungstext'], { updateTime: dok.updateTime }), perioden };
}
export const OHNE_GESTATTUNG_WEG = 'Für diese Währung gibt es keinen Monatskurs des Bundesministeriums der Finanzen, und für diesen Fall nennt das Gesetz keinen Kurs. Kontolux rechnet die Belege mit dem Tageskurs aus deinem Nachweis, damit der Umsatz nicht fehlt, und markiert sie. Ob das Finanzamt diesen Kurs anerkennt, ist offen. Der Nachweis muss den Kurs vom Tag der Leistung zeigen, nicht nur vom Tag der Zahlung; bewahre ihn auf. Du kannst den Tageskurs neu beantragen; mit der Gestattung entfällt die Markierung.';
// CY H-4: Zeiträume, deren Zahlen sich durch Markierung oder Nachtrag ändern, und davon die mit vermerkter Abgabe (Weg: berichtigte Voranmeldung)
const periodeText = (p) => { const m = /^ust-(\d{4})-(\d{2}|Q[1-4])$/.exec(p); return !m ? null : m[2].startsWith('Q') ? `${m[2].slice(1)}. Quartal ${m[1]}` : `${m[2]}/${m[1]}`; };
export function berichtigungsWeg(geaendert, abgegeben) {
  const ust = geaendert.filter((p) => periodeText(p));
  if (!ust.length) return null;
  const mit = ust.filter((p) => abgegeben.includes(p));
  return `Damit ändern sich die Zahlen der Voranmeldung für ${ust.map(periodeText).join(', ')}.${mit.length ? ` Für ${mit.map(periodeText).join(', ')} ist eine Abgabe vermerkt: Gib dafür in Mein ELSTER eine berichtigte Voranmeldung ab (Zeile 10).` : ''} Hast du eine Voranmeldung für einen dieser Zeiträume schon abgegeben${mit.length ? ', ohne es in Kontolux zu vermerken' : ''}, gib auch dafür eine berichtigte Voranmeldung ab.`;
}
export function ablehnungsWeg(waehrung, { gemeldet = false } = {}) {
  // PHASE2-L2 Punkt 7, CY M-1: ehrlich, ohne Zusicherung. Der Kurs aus dem Nachweis kann niedriger liegen als ein Kurs, den das Finanzamt ansetzt; die Rechtslage ist nicht belegt.
  if (gemeldet && !BMF_WAEHRUNGEN.includes(waehrung)) return { bmf_kurs: false, weg: OHNE_GESTATTUNG_WEG };
  const bmf = BMF_WAEHRUNGEN.includes(waehrung);
  return { bmf_kurs: bmf, weg: bmf
    ? 'Für diese Währung gilt der Monatskurs des Bundesministeriums der Finanzen: Nimm die Klärung je Beleg zurück und kläre ihn ohne Tageskurs neu.'
    : 'Für diese Währung gibt es keinen Monatskurs des Bundesministeriums der Finanzen. Die Belege bleiben gebucht und markiert und zählen noch nicht. Du kannst den Tageskurs neu beantragen (zum Beispiel mit einem anderen Nachweis oder ab einem späteren Monat); mit der Gestattung trägt Kontolux ihn an diesen Belegen nach.' };
}

export async function regelTageskursGestattung(body, env, cors = {}, deps = {}) {
  const gp = grundpruefung(body, { anfrageIdPflicht: true });
  if (gp) return fehlerAntwort(gp === 'NICHT_ANGEMELDET' ? 401 : 400, gp, cors);
  const fehler = eingabeFehler(body);
  if (fehler) return fehlerAntwort(400, fehler, cors);
  const uid = body.userId;
  const zeit = jetztIso(deps);
  try {
    const fs = await schichtFuer(deps);
    const pfadG = body.waehrung ? TAGESKURS_GESTATTUNG_PFAD(uid, body.waehrung) : null;
    const docs = await fs.batchGet([CONFIG_PFAD, aktuellPfad(uid), kopfPfad(uid), ...(pfadG ? [pfadG] : [])]);
    const config = configFuerKonto(configBereinigen(docs.get(CONFIG_PFAD)?.daten), uid);
    if (featureAktiv(config, FEATURE_TAGESKURS) !== true) return featureAusAntwort(cors); // fail-closed
    if (body.schritt === 'lesen') {
      const l = await listeAlle(fs, `users/${uid}/tageskurs_gestattung`);
      const gestattungen = l.dokumente.map((x) => x.daten).filter((x) => istObjekt(x) && typeof x.waehrung === 'string')
        .map((x) => ({ waehrung: x.waehrung, status: x.status, ab_monat: x.ab_monat, beantragt_am: x.beantragt_am, ...(x.gestattet_am ? { gestattet_am: x.gestattet_am } : {}), ...(x.gilt_ab ? { gilt_ab: x.gilt_ab } : {}) }));
      return antwort({ ok: true, code: 'gelesen', gestattungen }, 200, cors);
    }
    const profil = docs.get(aktuellPfad(uid))?.daten;
    if (!profilBereit(profil)) return fehlerAntwort(409, 'PROFIL_NICHT_BESTAETIGT', cors);
    const alt = docs.get(pfadG) || null;
    // CU H-2: dieselbe Anfrage noch einmal (Netzfehler): nichts schreiben, 200 mit dem gespeicherten Stand
    if (alt && istObjekt(alt.daten) && alt.daten.letzte_anfrage_id === body.anfrage_id) return antwort({ ok: true, code: 'bereits_gespeichert', waehrung: body.waehrung, status: alt.daten.status }, 200, cors);
    const ohneGAn = !BMF_WAEHRUNGEN.includes(body.waehrung) && featureAktiv(config, 'tageskurs_abgelehnt') === true; // PHASE2-L2 W-9
    const st0 = standBauen(body, alt ? alt.daten : null, berlinTag(zeit), zeit, { abgelehntWiederholbar: ohneGAn });
    const st = st0.daten ? { ...st0, daten: { ...st0.daten, letzte_anfrage_id: body.anfrage_id } } : st0;
    if (st.fehler) return fehlerAntwort(400, st.fehler, cors);
    if (st.code === 'abgelehnt') return fehlerAntwort(409, 'TAGESKURS_ABGELEHNT', cors, { grund: st.grund });
    const gWrite = schreibe.setzen(pfadG, st.daten, alt ? { updateTime: alt.updateTime } : { exists: false });
    let nachgetragen = []; const gesperrt = []; const writes = []; const vorGestattung = [];
    let wartende = []; let unvollstaendig = false;
    if (body.schritt !== 'beantragt') { const wl = await wartendeLaden(fs, uid, body.waehrung, body.schritt === 'gestattet' ? TAGESKURS_GRENZEN.nachtrag : Infinity); wartende = wl.liste; unvollstaendig = wl.unvollstaendig; }
    const geaendert = new Set(); let abgegeben = [];
    const festLaden = async () => {
      const l = (await listeAlle(fs, `users/${uid}/festschreibung`)).dokumente;
      abgegeben = l.filter((x) => istObjekt(x.daten) && (istObjekt(x.daten.abgegeben) || (Array.isArray(x.daten.abgegeben_frueher) && x.daten.abgegeben_frueher.length > 0))).map((x) => String(x.pfad).split('/').pop()); // CY H-4
      return l.filter((x) => ['festgeschrieben', 'sperre_laeuft'].includes(x.daten && x.daten.status)).map((x) => String(x.pfad).split('/').pop());
    };
    if (body.schritt === 'gestattet') {
      const optionen = await kernOptionenFuerKontoLaden(uid, config, { fs });
      const fest = await festLaden();
      const altFest = await altFestMonate(fs, uid); // CU M-2: wie jeder andere Schreibweg auch alte festgeschriebene Monatsabschlüsse (Weg: entsperren, dann erneut „gestattet“)
      for (const w of wartende) {
        if (typeof w.dok.daten.fremd.kurs_monat === 'string' && w.dok.daten.fremd.kurs_monat < st.daten.gilt_ab) { vorGestattung.push(w.id); continue; } // CU H-9
        if (inAltFestMonat(w.dok, altFest)) { gesperrt.push(w.id); continue; }
        const r = nachtragBauen(uid, w.id, w.dok, st.daten, profil, optionen, fest);
        if (r && r.gesperrt) gesperrt.push(w.id);
        else if (r && r.write) { writes.push(r.write); nachgetragen.push(w.id); r.perioden.forEach((p) => geaendert.add(p)); }
      }
    }
    // PHASE2-L2 Punkt 7 (W-9): abgelehnt, Währung ohne BMF-Kurs, Schalter tageskurs_abgelehnt: wartende Belege markieren, damit der Umsatz nicht aus der Meldung fällt
    const gemeldet = [];
    if (body.schritt === 'abgelehnt' && ohneGAn) {
      const optionen = await kernOptionenFuerKontoLaden(uid, config, { fs });
      const fest = await festLaden();
      const altFest = await altFestMonate(fs, uid);
      for (const w of wartende) {
        if (istObjekt(w.dok.daten.fremd) && istObjekt(w.dok.daten.fremd.ohne_gestattung)) continue;
        if (inAltFestMonat(w.dok, altFest)) { gesperrt.push(w.id); continue; }
        const r = ohneGestattungBauen(uid, w.id, w.dok, berlinTag(zeit), profil, optionen, fest);
        if (r && r.gesperrt) gesperrt.push(w.id);
        else if (r && r.write) { writes.push(r.write); gemeldet.push(w.id); r.perioden.forEach((p) => geaendert.add(p)); }
      }
    }
    const audit = await auditSchreibvorgaenge(uid, docs.get(kopfPfad(uid)), {
      aktion: TAGESKURS_AKTION, ziel: body.anfrage_id, vorher: { status: alt && alt.daten ? alt.daten.status || null : null }, nachher: { waehrung: body.waehrung, status: st.daten.status }, zeit,
      details: { weg: TAGESKURS_AKTION, waehrung: body.waehrung, status: st.daten.status, nachgetragen: nachgetragen.length, gesperrt: gesperrt.length, ...(gemeldet.length ? { gemeldet: gemeldet.length } : {}) },
    });
    await fs.commit([gWrite, ...writes, ...audit.writes]);
    nachgetragen = nachgetragen.sort();
    const perGeaendert = [...geaendert].sort(); const berWeg = berichtigungsWeg(perGeaendert, abgegeben);
    const markiert = (w) => istObjekt(w.dok.daten.fremd) && istObjekt(w.dok.daten.fremd.ohne_gestattung);
    const nochWartend = wartende.filter((w) => !markiert(w) && !gemeldet.includes(w.id)).map((w) => w.id).sort(); // CY M-2: markierte Belege warten nicht mehr
    return antwort({ ok: true, code: 'gespeichert', waehrung: body.waehrung, status: st.daten.status, ...(body.schritt === 'gestattet' ? { nachgetragen, gesperrt: gesperrt.sort(), gilt_ab: st.daten.gilt_ab } : {}),
      ...(vorGestattung.length ? { vor_gestattung: vorGestattung.sort(), weg: 'Diese Belege liegen vor dem Monat, ab dem die Gestattung gilt. Gilt sie laut Schreiben des Finanzamts früher, speichere „gestattet“ erneut mit diesem Monat (gilt_ab). Sonst bleiben sie markiert und zählen nicht; nimm dann die Klärung zurück.' } : {}),
      ...(perGeaendert.length ? { perioden_geaendert: perGeaendert, berichtigung: perGeaendert.filter((p) => abgegeben.includes(p)), ...(berWeg ? { berichtigung_weg: berWeg } : {}) } : {}),
      ...(st.erneut ? { erneut: true } : {}),
      ...(body.schritt === 'abgelehnt' || body.schritt === 'zurueckgezogen' ? { wartende_belege: nochWartend, ...ablehnungsWeg(body.waehrung, { gemeldet: body.schritt === 'abgelehnt' && ohneGAn }), ...(gemeldet.length ? { gemeldet: gemeldet.sort() } : {}), ...(body.schritt === 'abgelehnt' && gesperrt.length ? { gesperrt: gesperrt.sort() } : {}) } : {}),
      ...(unvollstaendig ? { unvollstaendig: true, weg: body.schritt === 'gestattet' ? 'Es warten noch weitere Belege. Bitte „gestattet“ erneut speichern, bis keine mehr offen sind.' : 'Die Liste ist nicht vollständig. Nimm die genannten Klärungen zurück und speichere den Schritt erneut.' } : {}) }, 200, cors);
  } catch (err) {
    if (err instanceof FirestoreFehler && (err.klasse === 'PARALLEL' || err.art === 'konflikt')) return fehlerAntwort(409, 'PARALLELER_AUFRUF', cors);
    if (err instanceof BudgetFehler) return fehlerAntwort(503, 'BUDGET_ERSCHOEPFT', cors);
    return regelFehler(err, TAGESKURS_AKTION, cors);
  }
}
