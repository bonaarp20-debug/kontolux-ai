// regel/plattformbericht-erinnerung.js: Stufe 3, B13 (Bauplan Z, Schritt S17): monatliche Erinnerungsmail "Dein Auszahlungsbericht für <Monat> fehlt noch".
//
// STAND Version 4 (Vertrag 6.1a, AY B-M2, Entscheidung Jona): Einwilligung, Schalter und Merker gelten KONTOWEIT im Kontodokument users/{uid}/plattformbericht_status/_konto (ein Schalter, auch für später
// verbundene Plattformen); die Plattformdokumente tragen keine Einwilligung mehr und werden nur für die Markierung vollstaendig gelesen. Die Fassung muss aus der festen Liste stammen.
//
// ENTSCHEIDUNG Jona: die Erinnerung ist für ALLE Konten standardmäßig AUS. Nur eine ausdrückliche Einwilligung (Schalter in Einstellungen → Benachrichtigungen oder Ja im
// einmaligen Hinweisfenster) gilt; ohne Handlung bleibt sie aus; jederzeit widerrufbar (App, Abmeldelink, E-Mail). Die Einwilligung setzt nur der Worker (Aktion einstellungen,
// Datenvertrag v3 Abschnitt 6.1): erinnerung_mail = true, erinnerung_mail_zustimmung_am (Zeitpunkt der ersten Zustimmung) und erinnerung_hinweis_version (gesehene Textfassung).
// Dieses Modul rechnet nichts davon nach, es verlangt alle drei Angaben (Art. 7 Abs. 1 DSGVO: Nachweis) und liest sonst "keine Einwilligung".
//
// Lauf (Cron "0 3 * * *", nur im Fenster 8. bis 14. nach Berliner Datum, Bezug: Vormonat; ein verpasster Tag wird am nächsten nachgeholt):
//   1. Schalter: config/features bericht_erinnerung UND bericht_import (fehlt/aus/nicht lesbar = aus; dann genau EINE Lesung und sonst nichts).
//   2. Sammlungsgruppen-Abfrage plattformbericht_status mit erinnerung_mail == true (braucht das Feld-Override im Index, siehe Bericht), je Konto geprüft.
//   3. Je Konto eine Mail für alle Plattformen: Einwilligung vollständig, Plattform verbunden (webhook_secrets/{plattform}.enabled), Vormonat nicht vollständig,
//      kein Merker erinnerung_<JJJJ-MM>_am an irgendeiner Plattform des Kontos. Gesperrte Konten (keine Adresse) bekommen nichts.
//   4. Merker VOR dem Versand (Vorbedingung updateTime, im selben commit wie der Audit-Eintrag): zwei gleichzeitige Läufe senden höchstens einmal. Scheitert der Versand
//      sicher (Resend lehnt ab, auch 429), wird der Merker zurückgenommen (morgen wird nachgeholt; 429 beendet den Lauf sauber, ohne Fehlerzählung); wirft der Versand (mehrdeutig, die Mail kann
//      angenommen sein), bleibt der Merker stehen (AY B-N3); scheitert die Rücknahme oder bricht der Worker ab, bleibt der Merker stehen (bewusst at-most-once:
//      lieber eine Erinnerung zu wenig als eine doppelte Mail). Ohne geschriebenen Merker wird nie gesendet.
//   5. Grenzen je Lauf: Mails, Unteranfragen, Fehlversuche (kein Massenversand bei Fehler: nach grenzen.fehler Fehlern Abbruch), geprüfte Konten.
// Wirft nie nach außen (der Cron fängt zusätzlich ab). Logs und Audit enthalten nie die Adresse, Namen, Beträge oder die Kennung des Kontos, nur Zähler und Fehlerklassen.
//
// Abmeldelink: signiertes Token (Konto, Ablauf, HMAC-SHA256 mit eigenem Schlüssel aus TOKEN_ENCRYPTION_KEY), ohne Login wirksam. GET zeigt nur eine Bestätigungsseite
// (Mail-Scanner rufen Links vorab auf), POST meldet ab (auch für List-Unsubscribe-Post der Mailprogramme). Setzt erinnerung_mail = false und löscht die Zustimmung (Vertrag 6.1).
import { erzeugeSchicht, schreibe, FirestoreFehler, BudgetFehler } from './firestore.js';
import { CONFIG_PFAD, UID_MUSTER, configBereinigen, configFuerKonto, featureAktiv, istObjekt } from './gemeinsam.js';
import { auditSchreibvorgaenge, kopfPfad } from './audit.js';
import { ERINNERUNG_FASSUNGEN } from './plattformbericht-form.js'; // feste Liste der Fassungen (Vertrag 6.1a), dieselbe wie die Aktion einstellungen

export const FEATURE_BERICHT_ERINNERUNG = 'bericht_erinnerung';
export const FEATURE_BERICHT_IMPORT = 'bericht_import';
export const STATUS_SAMMLUNG = 'plattformbericht_status';
export const FENSTER_VON = 8;
export const FENSTER_BIS = 14;
export const TOKEN_GUELTIG_TAGE = 400;
export const ABMELDE_PFAD = '/bericht-erinnerung-abmelden';
export const ABMELDE_BASIS = 'https://kontolux-main.jonadrews012.workers.dev';
export const APP_URL = 'https://app.kontolux-ai.de';
// B-M3 (AY, § 7 Abs. 2 Nr. 3 UWG, § 5 DDG): Anbieterkennzeichnung in der Mail. Name und ladungsfähige Anschrift legt der ANWALT fest (Frage 20); bis dahin stehen hier PLATZHALTER, die vor dem
// Einschalten von bericht_erinnerung durch die echten Angaben zu ersetzen sind (die Mail trägt den Text dann unverändert). Der Impressum-Link ist die kanonische Seite der Landing.
// Angaben wie im Impressum (KontoluxLanding/impressum.html), Zustimmung Jona 04./05.12.2026; Fußzeile nach CP-anwaltsfragen-empfehlungen.md, Frage (e)
export const ANBIETER = Object.freeze({
  name: 'Jona Drews',
  anschrift: 'Hermann-Bote-Str. 5, 23879 Mölln',
  email: 'info@kontolux-ai.de',
  impressum: 'https://kontolux-ai.de/impressum',
  datenschutz: 'https://kontolux-ai.de/datenschutz',
});
export const anbieterVollstaendig = (a) => !!a && nichtLeer(a.name) && nichtLeer(a.anschrift) && !/PLATZHALTER/i.test(`${a.name} ${a.anschrift}`);
// Grenzen je Lauf. Der Lauf teilt sich den Cron-Aufruf mit anderen Aufgaben (Löschläufe, Fristen, Kurse): 800 Unteranfragen sind gut 8 % des Limits (Paid: 10.000).
// Je Mail rund 8 Unteranfragen (Liste, Verbindungsprüfung, Kopf, Merker-commit, Adresse, Versand; bei Fehlschlag Kopf und Rücknahme).
export const GRENZEN = Object.freeze({ mails: 100, unteranfragen: 800, fehler: 5, konten: 300 });
const KOSTEN_JE_KONTO = 10;
const ABFRAGE_LIMIT = 2000;
const PLATTFORMEN = Object.freeze(['paypal', 'stripe']); // die Plattformen des Bericht-Imports (Vertrag 1), alphabetisch; verbunden heißt webhook_secrets/{plattform}.enabled
const MONAT_MUSTER = /^\d{4}-\d{2}$/;
const MONATSNAMEN = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const PLATTFORM_NAMEN = { stripe: 'Stripe', paypal: 'PayPal', shopify: 'Shopify', mollie: 'Mollie', sumup: 'SumUp', digistore24: 'Digistore24', copecart: 'CopeCart', ablefy: 'Ablefy' };

export const KONTO_DOKUMENT = '_konto';
export const merkerFeld = (monat) => `erinnerung_${monat}_am`;
export const monatsName = (monat) => `${MONATSNAMEN[Number(monat.slice(5, 7)) - 1]} ${monat.slice(0, 4)}`;
export const plattformName = (p) => PLATTFORM_NAMEN[p] || (p.charAt(0).toUpperCase() + p.slice(1));
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fehlerArt = (e) => String((e && e.name) || 'Error').slice(0, 40);

// ── Fenster ──────────────────────────────────────────────────────────────────────────────────────────────
// heuteIso: Berliner Datum JJJJ-MM-TT. Im Fenster, wenn der Tag 8 bis 14 ist; monat = Vormonat (JJJJ-MM).
export function erinnerungFenster(heuteIso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(heuteIso || ''));
  if (!m) return { imFenster: false, monat: null };
  const jahr = Number(m[1]), mon = Number(m[2]), tag = Number(m[3]);
  if (mon < 1 || mon > 12) return { imFenster: false, monat: null };
  const vj = mon === 1 ? jahr - 1 : jahr, vm = mon === 1 ? 12 : mon - 1;
  return { imFenster: tag >= FENSTER_VON && tag <= FENSTER_BIS, monat: `${vj}-${String(vm).padStart(2, '0')}` };
}

// ── Abmelde-Token ────────────────────────────────────────────────────────────────────────────────────────
async function signatur(uid, exp, schluessel) {
  const roh = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('bericht-erinnerung|' + schluessel));
  const k = await crypto.subtle.importKey('raw', roh, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${uid}|${exp}`));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}
const gleich = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

export async function abmeldeTokenErzeugen({ uid, schluessel, jetzt }) {
  if (!UID_MUSTER.test(String(uid || '')) || typeof schluessel !== 'string' || !schluessel) throw new Error('Token nicht erzeugbar');
  const exp = Math.floor(Date.parse(jetzt) / 1000) + TOKEN_GUELTIG_TAGE * 86400;
  if (!Number.isSafeInteger(exp)) throw new Error('Token nicht erzeugbar');
  return `${uid}.${exp}.${await signatur(uid, exp, schluessel)}`;
}
// → { ok: true, uid } | { ok: false, grund: 'ungueltig' | 'abgelaufen' }
export async function abmeldeTokenPruefen(token, { schluessel, jetzt } = {}) {
  const nein = (grund) => ({ ok: false, grund });
  if (typeof token !== 'string' || token.length > 300 || typeof schluessel !== 'string' || !schluessel) return nein('ungueltig');
  const m = /^([A-Za-z0-9]{6,128})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return nein('ungueltig');
  const exp = Number(m[2]);
  if (!gleich(m[3], await signatur(m[1], exp, schluessel))) return nein('ungueltig');
  const jetztMs = Date.parse(jetzt);
  if (!Number.isFinite(jetztMs) || exp * 1000 < jetztMs) return nein('abgelaufen');
  return { ok: true, uid: m[1] };
}
export const abmeldeLink = async ({ uid, schluessel, jetzt, basis = ABMELDE_BASIS }) => `${basis}${ABMELDE_PFAD}?t=${await abmeldeTokenErzeugen({ uid, schluessel, jetzt })}`;

// ── Mail ─────────────────────────────────────────────────────────────────────────────────────────────────
// Sachlicher Text nach AM 11.2 (Anwalt prüft): nur Plattform und Monat, keine Beträge, keine Kundendaten, keine Tarif- oder Funktionshinweise.
// huelle(vorschau, innen) ist der gemeinsame Mail-Rahmen des Workers (emailShell); ohne Angabe nur der Inhalt.
export function erinnerungMail({ monat, plattformen, link, huelle = (v, h) => h, anbieter = ANBIETER }) {
  const name = monatsName(monat);
  const liste = plattformen.map((p) => `<strong>${esc(plattformName(p))}</strong>`).join(', ');
  const betreff = `Dein Auszahlungsbericht für ${name} fehlt noch`;
  const email = anbieter.email || ANBIETER.email, impressum = anbieter.impressum || ANBIETER.impressum, datenschutz = anbieter.datenschutz || ANBIETER.datenschutz;
  const ohneSchema = (u) => String(u).replace(/^https?:\/\//, '');
  const html = huelle(esc(betreff), `
        <h1 style="font-size:19px;color:#0f1f2e;margin:0 0 16px">${esc(betreff)}</h1>
        <p style="font-size:14px;color:#0f1f2e;line-height:1.6;margin:0 0 16px">Hallo,</p>
        <p style="font-size:14px;color:#0f1f2e;line-height:1.6;margin:0 0 24px">für ${esc(name)} ist der Bericht für ${liste} in Kontolux noch nicht vollständig. Du kannst ihn jederzeit in der App nachtragen.</p>
        <a href="${APP_URL}" style="display:inline-block;background:#1d5d96;color:#ffffff;padding:13px 28px;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px">Kontolux AI öffnen</a>
        <p style="font-size:12.5px;color:#5d6e7f;line-height:1.6;margin:24px 0 0">Kontolux AI · ${esc(anbieter.name)} · ${esc(anbieter.anschrift)} · <a href="mailto:${esc(email)}" style="color:#1d5d96">${esc(email)}</a><br>Impressum: <a href="${esc(impressum)}" style="color:#1d5d96">${esc(ohneSchema(impressum))}</a> · Datenschutz: <a href="${esc(datenschutz)}" style="color:#1d5d96">${esc(ohneSchema(datenschutz))}</a></p>
        <p style="font-size:12.5px;color:#5d6e7f;line-height:1.6;margin:8px 0 0">Du bekommst diese E-Mail, weil du die Erinnerung an fehlende Plattformberichte eingeschaltet hast. Abmelden: <a href="${esc(link)}" style="color:#1d5d96">Abmelden</a> (wirkt sofort). Widerruf auch per E-Mail an ${esc(email)}.</p>
      `);
  return { betreff, html };
}

// ── Adresse (B-M4) ───────────────────────────────────────────────────────────────────────────────────────
// user: Eintrag aus accounts:lookup (identitytoolkit). Gibt die Adresse zurück oder null (gesperrt, keine Adresse). Mit nurBestaetigt zusätzlich nur eine BESTÄTIGTE Adresse (Firebase emailVerified, oder ein
// Google-Anbieter mit derselben Adresse wie das Konto, dieselbe Regel wie verifyFirebaseToken im Worker); sonst { grund: 'unbestaetigt' } (keine Mail, im Lauf gezählt). Ohne nurBestaetigt (Fristen-Erinnerung) unverändert.
export function adresseFuerErinnerung(user, { nurBestaetigt = false } = {}) {
  if (!istObjekt(user) || user.disabled || typeof user.email !== 'string' || !user.email) return null;
  if (!nurBestaetigt) return user.email;
  const google = (Array.isArray(user.providerUserInfo) ? user.providerUserInfo : []).some((p) => istObjekt(p) && p.providerId === 'google.com' && String(p.email || '').toLowerCase() === user.email.toLowerCase());
  return user.emailVerified === true || google ? user.email : { grund: 'unbestaetigt' };
}

// ── Prüfung eines Statusdokuments ────────────────────────────────────────────────────────────────────────
const nichtLeer = (t) => typeof t === 'string' && t.trim() !== '';
// Einwilligung vollständig: Schalter ausdrücklich true (nur Boolean), Zeitpunkt der Zustimmung UND Textfassung gespeichert.
export function einwilligungVollstaendig(d) {
  return istObjekt(d) && d.erinnerung_mail === true && nichtLeer(d.erinnerung_mail_zustimmung_am)
    && typeof d.erinnerung_hinweis_version === 'string' && Object.hasOwn(ERINNERUNG_FASSUNGEN, d.erinnerung_hinweis_version); // nur Fassungen der festen Liste (AY B-M1)
}
const monatVollstaendig = (d, monat) => istObjekt(d.monate) && istObjekt(d.monate[monat]) && d.monate[monat].vollstaendig === true;
const uidAus = (pfad) => String(pfad).split('/')[1];
// Pfad des Kontodokuments eines Kontos: users/{uid}/plattformbericht_status/_konto (nur dieses zählt; Plattformdokumente sind nie Kandidaten)
const gueltigerPfad = (pfad) => { const t = String(pfad).split('/'); return t.length === 4 && t[0] === 'users' && t[2] === STATUS_SAMMLUNG && UID_MUSTER.test(t[1]) && t[3] === KONTO_DOKUMENT; };

function abfrage() {
  return {
    from: [{ collectionId: STATUS_SAMMLUNG, allDescendants: true }],
    where: { fieldFilter: { field: { fieldPath: 'erinnerung_mail' }, op: 'EQUAL', value: { booleanValue: true } } },
    limit: ABFRAGE_LIMIT,
  };
}

// commit mit Audit-Kette; ein Wiederholungsversuch, wenn nur der Kopf der Kette gleichzeitig weitergerückt ist
async function commitMitAudit(fs, uid, writes, auditArgs, versuche = 2) {
  for (let i = 0; i < versuche; i++) {
    const audit = await auditSchreibvorgaenge(uid, await fs.get(kopfPfad(uid)), auditArgs);
    try { await fs.commit([...writes, ...audit.writes]); return true; } catch (e) {
      if (!(e instanceof FirestoreFehler && e.art === 'konflikt')) throw e;
    }
  }
  return false; // Vorbedingung verletzt (anderer Lauf oder Änderung dazwischen)
}

// ── Lauf ─────────────────────────────────────────────────────────────────────────────────────────────────
// deps: token, fetchFn, heute (Berlin, JJJJ-MM-TT), jetzt (ISO), adresse(uid) -> Adresse | null (null = gesperrt oder keine), sende(an, betreff, html, headers) -> boolean,
//       schluessel (Token-Schlüssel), huelle (Mail-Rahmen), basis (Link-Basis), grenzen (nur für Tests).
export async function erinnerungLauf({ token, fetchFn, heute, jetzt, adresse, sende, schluessel, huelle, basis, anbieter = ANBIETER, grenzen = {} }) {
  const g = { ...GRENZEN, ...grenzen };
  const ergebnis = { gesendet: 0, fehler: 0, uebersprungen: 0, geprueft: 0, unbestaetigt: 0, unklar: 0, abbruch: null };
  const fenster = erinnerungFenster(heute);
  if (!fenster.imFenster) return { ...ergebnis, aussenFenster: true };
  const monat = fenster.monat;
  const merker = merkerFeld(monat);
  let extern = 0;
  let fs = null;
  const rest = () => g.unteranfragen - (fs ? fs.unteranfragen : 0) - extern;
  try {
    fs = erzeugeSchicht({ token, fetchFn, budget: g.unteranfragen });
    const cfgDok = await fs.get(CONFIG_PFAD);
    const config = configBereinigen(cfgDok ? cfgDok.daten : null);
    if (!featureAktiv(config, FEATURE_BERICHT_ERINNERUNG) || !featureAktiv(config, FEATURE_BERICHT_IMPORT)) return { ...ergebnis, aus: true };
    // BB-M2: technische Sperre gegen den Versand ohne echte Anbieterkennzeichnung (§ 7 Abs. 2 Nr. 3 UWG): Platzhalter oder leere Angaben, vor jeder weiteren Abfrage, kein Versand, kein Merker
    if (!anbieterVollstaendig(anbieter)) { console.error('Berichts-Erinnerung: Anbieterangaben fehlen, kein Versand'); return { ...ergebnis, abbruch: 'anbieter_fehlt' }; }

    // Kandidaten: Konten mit mindestens einer Plattform mit Einwilligung und ohne Merker dieses Monats (die Abfrage liefert nur erinnerung_mail == true)
    const zeilen = await fs.runQuery('', abfrage());
    const kandidaten = new Set();
    for (const z of zeilen) {
      if (!gueltigerPfad(z.pfad) || !einwilligungVollstaendig(z.daten) || z.daten[merker] !== undefined) continue;
      const uid = uidAus(z.pfad);
      const konto = configFuerKonto(config, uid);
      if (featureAktiv(konto, FEATURE_BERICHT_ERINNERUNG) && featureAktiv(konto, FEATURE_BERICHT_IMPORT)) kandidaten.add(uid);
    }
    let uids = [...kandidaten].sort();
    // Rotation nach Kalendertag: beständig fehlschlagende Konten am Anfang der Liste verdrängen nicht jeden Tag dieselben Nachfolger
    if (uids.length > 1) { const s = (Number(heute.slice(8, 10)) * 7919) % uids.length; uids = [...uids.slice(s), ...uids.slice(0, s)]; }

    for (const uid of uids) {
      if (ergebnis.gesendet >= g.mails) { ergebnis.abbruch = 'mails'; break; }
      if (ergebnis.fehler >= g.fehler) { ergebnis.abbruch = 'fehlerlimit'; break; }
      if (ergebnis.geprueft >= g.konten) { ergebnis.abbruch = 'konten'; break; }
      if (rest() < KOSTEN_JE_KONTO) { ergebnis.abbruch = 'budget'; break; }
      ergebnis.geprueft++;
      let ausgang;
      try { ausgang = await kontoVerarbeiten(uid); } catch (e) {
        if (e instanceof BudgetFehler) { ergebnis.abbruch = 'budget'; break; }
        ergebnis.fehler++;
        console.error('Berichts-Erinnerung Fehler:', fehlerArt(e), e && e.klasse ? String(e.klasse).slice(0, 40) : '');
        continue;
      }
      if (ausgang === 'rate') { ergebnis.abbruch = 'rate'; break; } // Resend 429: kein Fehler, der Lauf endet sauber, die übrigen Konten folgen morgen (der Merker dieses Kontos ist zurückgenommen)
      if (ausgang === 'gesendet') ergebnis.gesendet++;
      else if (ausgang === 'fehler') ergebnis.fehler++;
      else if (ausgang === 'unklar') { ergebnis.fehler++; ergebnis.unklar++; }
      else if (ausgang === 'unbestaetigt') { ergebnis.uebersprungen++; ergebnis.unbestaetigt++; }
      else ergebnis.uebersprungen++;
    }
  } catch (e) {
    if (e instanceof BudgetFehler) ergebnis.abbruch = 'budget';
    else { ergebnis.fehler++; ergebnis.abbruch = 'fehler'; console.error('Berichts-Erinnerung abgebrochen:', fehlerArt(e), e && e.klasse ? String(e.klasse).slice(0, 40) : ''); }
  }
  console.log(`Berichts-Erinnerung: ${ergebnis.gesendet} gesendet, ${ergebnis.uebersprungen} übersprungen, ${ergebnis.fehler} Fehler${ergebnis.unklar ? `, davon ${ergebnis.unklar} Versand unklar (Merker bleibt)` : ''}${ergebnis.unbestaetigt ? `, ${ergebnis.unbestaetigt} Adresse unbestätigt` : ''}${ergebnis.abbruch ? `, Abbruch ${ergebnis.abbruch}` : ''}`);
  return ergebnis;

  // → 'gesendet' | 'fehler' | 'unklar' | 'rate' | 'unbestaetigt' | 'uebersprungen'
  async function kontoVerarbeiten(uid) {
    // Frischer Stand in EINER Anfrage (Widerruf seit der Abfrage zählt): Kontodokument, Statusdokumente und Verbindungen der Plattformen
    const kPfad = `users/${uid}/${STATUS_SAMMLUNG}/${KONTO_DOKUMENT}`;
    const sPfad = (p) => `users/${uid}/${STATUS_SAMMLUNG}/${p}`; const gPfad = (p) => `users/${uid}/webhook_secrets/${p}`;
    const docs = await fs.batchGet([kPfad, ...PLATTFORMEN.map(sPfad), ...PLATTFORMEN.map(gPfad)]);
    const kd = docs.get(kPfad);
    if (!kd || !istObjekt(kd.daten) || kd.daten[merker] !== undefined) return 'uebersprungen'; // ein Merker dieses Monats sperrt das Konto
    if (!einwilligungVollstaendig(kd.daten)) return 'uebersprungen';
    const ziele = PLATTFORMEN.filter((p) => {
      const s = docs.get(gPfad(p)); const st = docs.get(sPfad(p));
      return s && istObjekt(s.daten) && s.daten.enabled === true && !(st && istObjekt(st.daten) && monatVollstaendig(st.daten, monat));
    });
    if (!ziele.length) return 'uebersprungen';

    extern++;
    const a = await adresse(uid);
    const an = typeof a === 'string' && a ? a : null;
    if (!an) return a && a.grund === 'unbestaetigt' ? 'unbestaetigt' : 'uebersprungen'; // B-M4: unbestätigte Adresse: keine Mail, kein Merker, nur gezählt

    // Merker VOR dem Versand, mit Vorbedingung auf den gelesenen Stand des Kontodokuments, im selben commit wie der Audit-Eintrag
    const plattformen = ziele;
    const jetztIso = new Date(jetzt).toISOString();
    const reservieren = [schreibe.aendern(kPfad, { [merker]: jetztIso }, [merker], kd.updateTime ? { updateTime: kd.updateTime } : { exists: true })];
    const reserviert = await commitMitAudit(fs, uid, reservieren, { aktion: 'bericht_erinnerung', ziel: monat, zeit: jetztIso, details: { monat, plattformen: plattformen.length, stufe: 'reserviert' } });
    if (!reserviert) return 'uebersprungen'; // anderer Lauf war schneller oder das Dokument hat sich geändert: heute nichts, morgen neu geprüft

    // Mail bauen: scheitert das, ist sicher nichts gesendet (Merker zurück). Der Versand selbst: true = gesendet, 'rate' (Resend 429) und false = sicher NICHT gesendet (Merker zurück);
    // eine Ausnahme beim Versand ist mehrdeutig (die Mail kann angenommen worden sein): der Merker bleibt stehen (höchstens eine Mail, nie ein Doppelversand).
    let ausgang = 'fehler';
    let mail = null; let link = null;
    try { link = await abmeldeLink({ uid, schluessel, jetzt, basis }); mail = erinnerungMail({ monat, plattformen, link, huelle, anbieter }); } catch (e) { console.error('Berichts-Erinnerung Versand:', fehlerArt(e)); }
    if (mail) {
      extern++;
      try {
        const r = await sende(an, mail.betreff, mail.html, { 'List-Unsubscribe': `<${link}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
        ausgang = r === true ? 'gesendet' : (r === 'rate' ? 'rate' : 'fehler');
      } catch (e) { console.error('Berichts-Erinnerung Versand unklar:', fehlerArt(e)); ausgang = 'unklar'; }
    }
    if (ausgang === 'gesendet') return 'gesendet';
    if (ausgang === 'unklar') return 'unklar';

    // Fehlschlag: Merker zurücknehmen (nur wenn das Dokument noch existiert); misslingt das, bleibt er stehen (at-most-once, nie ein zweiter Versand)
    try {
      const zurueck = [schreibe.aendern(kPfad, {}, [merker], { exists: true })];
      await commitMitAudit(fs, uid, zurueck, { aktion: 'bericht_erinnerung', ziel: monat, zeit: jetztIso, details: { monat, plattformen: plattformen.length, stufe: 'zurueckgenommen' } });
    } catch (e) { console.error('Berichts-Erinnerung: Merker nicht zurückgenommen:', fehlerArt(e)); }
    return ausgang === 'rate' ? 'rate' : 'fehler';
  }
}

// ── Abmelden ────────────────────────────────────────────────────────────────────────────────�
// Wirkt kontoweit: erinnerung_mail = false im Kontodokument, Zustimmung gelöscht (Vertrag 6.1a); Fassung und Merker bleiben. Idempotent. Wirft bei Firestore-Fehlern
// (der Aufrufer antwortet dann mit 503, der Link bleibt gültig).
export async function erinnerungAbmelden({ token, fetchFn, uid, jetzt }) {
  if (!UID_MUSTER.test(String(uid || ''))) return { ok: false, geaendert: 0 };
  const fs = erzeugeSchicht({ token, fetchFn, budget: 8 });
  const pfad = `users/${uid}/${STATUS_SAMMLUNG}/${KONTO_DOKUMENT}`;
  const kd = await fs.get(pfad);
  if (!kd || !istObjekt(kd.daten) || !(kd.daten.erinnerung_mail === true || kd.daten.erinnerung_mail_zustimmung_am !== undefined)) return { ok: true, geaendert: 0 };
  const writes = [schreibe.aendern(pfad, { erinnerung_mail: false }, ['erinnerung_mail', 'erinnerung_mail_zustimmung_am'], { updateTime: kd.updateTime })];
  const zeit = new Date(jetzt).toISOString();
  const ok = await commitMitAudit(fs, uid, writes, { aktion: 'bericht_erinnerung_abmeldung', ziel: 'abmeldelink', zeit, details: { weg: 'link', konten: 1 } }, 3);
  if (!ok) throw new Error('Abmeldung nicht gespeichert');
  return { ok: true, geaendert: 1 };
}
