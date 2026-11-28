// regel/integr-fundament.js: Integrationen Stufe 2a, Fundament ohne Kern.
//   1. Überwachung je Integration: Zustand "aktiv", "still seit X Tagen", "Signaturfehler gehäuft" (berechnet beim Abruf der Einstellungen,
//      kein Cron, kein E-Mail-Versand, kein Alarm an Dritte; nur Zustand in der Antwort).
//   2. Zähler für abgelehnte Signaturen je Integration und Tag. Gespeichert wird NUR eine Zahl und der Zeitpunkt der letzten Ablehnung,
//      nie ein Teil der abgelehnten Anfrage (kein Body, keine Header, keine IP).
//   3. Belegzähler je Konto und Monat (atomar, sperrt nie).
//
// Warum nicht reserviereZaehler: regel/zaehler.js vergibt EINMALIGE Nummern (Rechnungsnummern) per optimistischer Transaktion mit Wiederholungen.
// Für das bloße Zählen von Plattformbelegen ist der atomare Baustein darunter der richtige: Firestore-increment-Transform in einem commit
// (dieselbe Technik wie buchTagesBewegung und schreibe.erhoehen aus regel/firestore.js). Kein Lesen vor dem Schreiben, keine Wiederholschleife,
// bei Gleichzeitigkeit addiert Firestore selbst richtig. Fehler beim Zählen dürfen das Buchen eines Belegs nie verhindern (Aufrufer fängt ab).
import { schreibe, zeitstempel, dekodiereFelder } from './firestore.js';

// ── Konfiguration (Standardwerte; der Worker darf sie aus Umgebungsvariablen überschreiben, siehe konfigAusEnv) ─────────────────
// Webhook-Plattformen (Stripe, Mollie, Digistore24, CopeCart, PayPal, Ablefy, Shopify): "still" nach 7 Tagen ohne Nachricht.
// SumUp wird alle 3 Stunden abgerufen (kein Webhook): "still", wenn der letzte erfolgreiche Abruf mehr als 1 Tag zurückliegt.
export const STILL_TAGE_WEBHOOK = 7;
export const STILL_TAGE_ABRUF = 1;
// "Gehäuft": mindestens so viele abgelehnte Signaturen an heute oder gestern UND seitdem keine gültige Nachricht mehr.
export const SIGFEHLER_SCHWELLE = 5;
export const ABRUF_PLATTFORMEN = Object.freeze(['sumup']);
const SCHWELLE_MIN = 1;
const SCHWELLE_MAX = 90;

export const SIGFEHLER_HEADER = 'X-Kontolux-Signaturfehler';

const ganzeZahl = (x, min, max, standard) => {
  const n = Number(x);
  return Number.isInteger(n) && n >= min && n <= max ? n : standard;
};

/** Schwellen aus den Worker-Variablen INTEGRATION_STILL_TAGE_WEBHOOK, INTEGRATION_STILL_TAGE_ABRUF und INTEGRATION_SIGFEHLER_SCHWELLE (ungültig oder fehlend: Standard). */
export function konfigAusEnv(env) {
  const e = env || {};
  return {
    stillTageWebhook: ganzeZahl(e.INTEGRATION_STILL_TAGE_WEBHOOK, SCHWELLE_MIN, SCHWELLE_MAX, STILL_TAGE_WEBHOOK),
    stillTageAbruf: ganzeZahl(e.INTEGRATION_STILL_TAGE_ABRUF, SCHWELLE_MIN, SCHWELLE_MAX, STILL_TAGE_ABRUF),
    sigfehlerSchwelle: ganzeZahl(e.INTEGRATION_SIGFEHLER_SCHWELLE, 1, 1000, SIGFEHLER_SCHWELLE),
  };
}

// ── Tagesrechnung (reine Datumsrechnung, keine Zeitzonen-Falle) ──────────────────────────────────────────────────
/** Kalendertag (YYYY-MM-DD) um k Tage zurück. Mittag UTC als Anker, damit die Sommerzeit keinen Tag verschluckt. */
export function tageZurueck(tag, k) {
  const d = new Date(`${tag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - k);
  return d.toISOString().slice(0, 10);
}
/** Feldname des Tageszählers für abgelehnte Signaturen im Dokument webhook_secrets/{plattform}. */
export const sigfehlerFeld = (tag) => `sigfehler_${String(tag).replace(/-/g, '')}`;

// ── 2. Zähler für abgelehnte Signaturen ─────────────────────────────────────────────────────────────────────────
/**
 * Zählt eine abgelehnte Signatur (atomar, increment). Nur Zahl und Zeitpunkt. Das Dokument muss existieren (currentDocument.exists):
 * nach dem Trennen der Integration entsteht so kein Rest-Dokument. Wirft bei Fehlern; der Aufrufer verschluckt sie (Zählen ist nie kritisch).
 */
export async function zaehleSignaturfehler(fs, uid, plattform, tag, jetztIso) {
  const pfad = `users/${uid}/webhook_secrets/${plattform}`;
  // Dritte Korrekturrunde (U-N5): Tagesfelder älter als 7 Tage (die Überwachung liest nur die letzten 7) werden beim Zählen mit gelöscht (Maskenfeld ohne Wert)
  const alte = []; for (let i = 8; i <= 21; i++) alte.push(sigfehlerFeld(tageZurueck(tag, i)));
  await fs.commit([schreibe.erhoehen(pfad, { sigfehler_letzter: zeitstempel(jetztIso) }, ['sigfehler_letzter', ...alte], { [sigfehlerFeld(tag)]: 1 }, { exists: true })]);
}

// ── 3. Belegzähler je Konto und Monat ───────────────────────────────────────────────────────────────────────────
// Ablage: users/{uid}/webhook_processed/zaehler_belege_{JJJJ-MM}. Die Sammlung webhook_processed (technische Kennungen) wird bei der Kontolöschung und im
// Archivlauf ohnehin geräumt, nur der Worker liest und schreibt sie (keine Regel für den Client). Die Sammlung 'zaehler' (Nummernkreis) fällt dagegen unter
// die zehnjährige Aufbewahrung und wäre für einen Statistikzähler falsch.
export const belegZaehlerPfad = (uid, monat) => `users/${uid}/webhook_processed/zaehler_belege_${monat}`;
const MONAT_MUSTER = /^\d{4}-\d{2}$/;

/** Zählt einen Plattformbeleg (atomar). Sperrt nie. Wirft bei Fehlern, der Aufrufer fängt ab. */
export async function zaehleBeleg(fs, uid, monat, jetztIso) {
  if (!uid || !MONAT_MUSTER.test(String(monat))) return;
  await fs.commit([schreibe.erhoehen(belegZaehlerPfad(uid, monat), { monat, aktualisiert_am: zeitstempel(jetztIso) }, ['monat', 'aktualisiert_am'], { anzahl: 1 })]);
}

/** Zählerstand "Belege in diesem Monat": { monat, anzahl }. Fehlendes Dokument = 0. Wirft bei Lesefehlern, der Aufrufer fängt ab. */
export async function leseBelegZaehler(fs, uid, monat) {
  const d = await fs.get(belegZaehlerPfad(uid, monat));
  const n = d && d.daten && Number.isSafeInteger(d.daten.anzahl) ? d.daten.anzahl : 0;
  return { monat, anzahl: n };
}

// ── 1. Zustand ──────────────────────────────────────────────────────────────────────────────────────────────────
const NUTZ_FELDER = ['enabled', 'letzter_empfang', 'letzter_empfang_art', 'sync_letzter_lauf', 'created_at', 'updated_at', 'konfiguriert_am', 'sigfehler_letzter', 'still_schwelle_tage'];

/** Zieht aus den Firestore-Feldern des Integrationsdokuments nur das, was die Überwachung braucht (nie Zugangsdaten). */
export function werteAusFields(fields) {
  const roh = dekodiereFelder(fields || {});
  const aus = {};
  for (const k of Object.keys(roh)) if (NUTZ_FELDER.includes(k) || /^sigfehler_\d{8}$/.test(k)) aus[k] = roh[k];
  return aus;
}

const zeitMs = (iso) => { const t = Date.parse(String(iso || '')); return Number.isFinite(t) ? t : null; };
const TAG_MS = 86400000;

/**
 * Zustand einer Integration, berechnet beim Abruf. Rückwärtskompatibel: nur zusätzliche Felder in der Antwort.
 * @param {{plattform:string, werte:object, jetztMs:number, heute:string, konfig?:object}} p
 *   werte: Ergebnis von werteAusFields; heute: Berliner Kalendertag (YYYY-MM-DD)
 * @returns {{zustand:'aus'|'wartet'|'aktiv'|'still'|'signaturfehler', still:boolean, stillTage:number|null, schwelleTage:number, quelle:'nachricht'|'abruf',
 *   letzteAktivitaet:string|null, abrufFehler:boolean, signaturfehler:{heute:number, gestern:number, summe7Tage:number, schwelle:number, gehaeuft:boolean, letzter:string|null}, hinweis:string|null}}
 */
export function ueberwachungZustand({ plattform, werte, jetztMs, heute, konfig = {} }) {
  const k = { stillTageWebhook: STILL_TAGE_WEBHOOK, stillTageAbruf: STILL_TAGE_ABRUF, sigfehlerSchwelle: SIGFEHLER_SCHWELLE, ...konfig };
  const w = werte || {};
  const istAbruf = ABRUF_PLATTFORMEN.includes(plattform);
  const standard = istAbruf ? k.stillTageAbruf : k.stillTageWebhook;
  const schwelleTage = ganzeZahl(w.still_schwelle_tage, SCHWELLE_MIN, SCHWELLE_MAX, standard); // Feld im Dokument (vom Betreiber gesetzt) hat Vorrang vor dem Standard

  // Letzte Aktivität: Webhook-Plattformen: letzter gültiger Empfang. SumUp: letzter ERFOLGREICHER Abruf (sync_letzter_lauf); ein fehlgeschlagener Abruf
  // schreibt zwar auch letzter_empfang (Art 'abruf_fehler'), zählt aber nicht als Lebenszeichen.
  let letzte = null;
  if (istAbruf) {
    letzte = w.sync_letzter_lauf || (w.letzter_empfang_art === 'abruf' ? w.letzter_empfang : null) || null;
  } else {
    letzte = w.letzter_empfang || null;
  }
  const letzteMs = zeitMs(letzte);
  const abrufFehler = istAbruf && w.letzter_empfang_art === 'abruf_fehler';

  // Signaturfehler: heute, gestern und die letzten 7 Tage (Zahlen aus den Tagesfeldern)
  const tagesZahl = (tag) => { const n = w[sigfehlerFeld(tag)]; return Number.isSafeInteger(n) && n > 0 ? n : 0; };
  const sigHeute = tagesZahl(heute);
  const sigGestern = tagesZahl(tageZurueck(heute, 1));
  let sigSumme = 0;
  for (let i = 0; i < 7; i++) sigSumme += tagesZahl(tageZurueck(heute, i));
  const sigLetzterMs = zeitMs(w.sigfehler_letzter);
  // Gehäuft nur, solange nach der letzten Ablehnung keine gültige Nachricht mehr kam (nach einer Korrektur des Geheimnisses verschwindet die Warnung von selbst)
  const seitdemKeinEmpfang = sigLetzterMs !== null && (letzteMs === null || letzteMs < sigLetzterMs);
  const gehaeuft = (sigHeute >= k.sigfehlerSchwelle || sigGestern >= k.sigfehlerSchwelle) && seitdemKeinEmpfang;

  const signaturfehler = { heute: sigHeute, gestern: sigGestern, summe7Tage: sigSumme, schwelle: k.sigfehlerSchwelle, gehaeuft, letzter: w.sigfehler_letzter || null };
  const basis = { schwelleTage, quelle: istAbruf ? 'abruf' : 'nachricht', letzteAktivitaet: letzte, abrufFehler, signaturfehler };

  if (w.enabled !== true) return { zustand: 'aus', still: false, stillTage: null, ...basis, hinweis: null };

  // Still: Zeit seit der letzten Aktivität; ohne jede Aktivität zählt ab dem Einrichten (created_at, sonst updated_at)
  // Dritte Korrekturrunde (U-M3): Bezug ist der letzte Konfigurationszeitpunkt (konfiguriert_am: setzen save mit Zugangsdaten und url_erneuern). Sonst zeigte die Karte
  // direkt nach dem Speichern oder Erneuern der URL "still seit N Tagen" ab dem alten created_at. Bestandsintegrationen ohne das Feld: wie bisher created_at, sonst updated_at.
  const konfMs = zeitMs(w.konfiguriert_am);
  const bezugMs = letzteMs !== null ? (konfMs !== null ? Math.max(letzteMs, konfMs) : letzteMs) : (konfMs ?? zeitMs(w.created_at) ?? zeitMs(w.updated_at));
  const stillTage = bezugMs === null ? null : Math.max(0, Math.floor((jetztMs - bezugMs) / TAG_MS));
  const still = stillTage !== null && stillTage >= schwelleTage;
  const nochNie = letzteMs === null;

  let zustand;
  if (gehaeuft) zustand = 'signaturfehler';
  else if (still) zustand = 'still';
  else if (nochNie) zustand = 'wartet';
  else zustand = 'aktiv';

  let hinweis = null;
  if (gehaeuft) {
    hinweis = 'Mehrere Nachrichten wurden abgelehnt, weil die Signatur nicht passt. Bitte prüfe das Geheimnis (Signing-Secret, Passphrase) in der Integration und beim Anbieter.';
  } else if (still) {
    hinweis = istAbruf
      ? `Der Abruf war seit ${stillTage} Tag(en) nicht erfolgreich. Bitte prüfe die Verbindung zu ${plattform === 'sumup' ? 'SumUp' : plattform}.`
      : (nochNie
        ? `Seit der Einrichtung (${stillTage} Tage) ist noch keine Nachricht angekommen. Bitte prüfe, ob die Webhook-Adresse beim Anbieter eingetragen ist.`
        : `Seit ${stillTage} Tagen ist keine Nachricht angekommen. Wenn du in dieser Zeit Verkäufe hattest, prüfe die Webhook-Einrichtung beim Anbieter.`);
  } else if (abrufFehler) {
    hinweis = 'Der letzte Abruf ist fehlgeschlagen. Der nächste Versuch läuft automatisch.';
  }
  return { zustand, still, stillTage, ...basis, hinweis };
}
