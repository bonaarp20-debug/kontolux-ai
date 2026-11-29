#!/usr/bin/env node
// Spielt steuerrecht_de.json als Firestore steuerrecht/de ein: Aufruf von POST /admin/seed-steuerrecht mit dem Firebase-Token des Admin-Kontos
// (Sicherheitscheck F-M5; der alte Header X-Admin-Key / ADMIN_SEED_KEY gilt nicht mehr).
//
// Anleitung: docs/anleitung-seed-steuerrecht.md. Aufruf:  node scripts/seed-steuerrecht-aufruf.mjs --pruefen|--probe|--einspielen [datei.json]
// Es gibt genau drei Modi; ohne Modus, mit jedem anderen Schalter oder mit ueberzaehligen Argumenten bricht das Skript ab, bevor es etwas liest oder sendet:
//   --pruefen     nur lokal: Datei lesen, JSON pruefen, Version und Hash zeigen (kein Login, kein Netz, nichts geschrieben)
//   --probe       rein lesend, schreibt NIE: Worker-Pruefung (ohne Token muss 401 mit JSON-Antwort kommen), Anmeldung, lesende Admin-Pruefung (/admin/uebersicht), Ende
//   --einspielen  schreibt: wie --probe, danach Rueckfrage j/n mit Version und Kurz-Hash. NUR "j" oder "ja" (nach trim und Kleinschreibung) schreibt
//                 steuerrecht/de in Firestore; alles andere (n, Enter, jede andere Eingabe) schreibt nichts.
// --probe und --einspielen brauchen ein Terminal (stdin UND stdout muessen TTY sein, wegen Rueckfrage und unsichtbarer Passworteingabe); ohne Terminal Abbruch vor dem ersten Netzzugriff.
// Das Passwort wird nur in diesem Terminal ohne Anzeige eingegeben, bleibt im Arbeitsspeicher und wird nie ausgegeben, gespeichert oder an einen anderen Host als
// Googles Anmeldedienst (identitytoolkit.googleapis.com) geschickt. Das Token geht nur als Authorization-Header an den Worker und wird nie ausgegeben.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const WORKER = 'https://kontolux-main.jonadrews012.workers.dev';
// Oeffentlicher Web-Schluessel des Firebase-Projekts (derselbe wie in index.html und admin/index.html, kein Geheimnis)
const FIREBASE_API_KEY = 'AIzaSyD-U1Xg1jpQz9mY1rMYeO32siIJRU1xksc';
// Bedeutung von HTTP 401 beim Seed laut Worker (handleSeedSteuerrecht / verifyFirebaseToken): kein oder ungueltiger Firebase-Token im Authorization-Header
const SEED_401 = '401 = kein gueltiges Firebase-Token (Admin-Login erforderlich; ein alter Admin-Schluessel im Header gilt nicht mehr): Anmeldung wiederholen';
const standard = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'steuerrecht_de.json');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const positionen = args.filter((a) => !a.startsWith('--'));
const datei = positionen[0] || standard;

function abbruch(text) { console.error('FEHLER: ' + text); process.exit(1); }

// Modus-Pruefung vor allem anderen: genau ein Modus, sonst Abbruch (nichts gelesen, nichts gesendet)
const ERLAUBT = ['--pruefen', '--probe', '--einspielen'];
const MODI_TEXT = 'Erlaubt sind nur --pruefen (lokal, ohne Netz), --probe (rein lesend) und --einspielen (schreibt nach Rueckfrage). Es wurde nichts gesendet.';
const unbekannt = [...flags].filter((f) => !ERLAUBT.includes(f));
if (unbekannt.length) abbruch(`Unbekannter Modus: ${unbekannt.join(' ')}. ${MODI_TEXT}`);
if (flags.size === 0) abbruch(`Kein Modus angegeben. ${MODI_TEXT}`);
if (flags.size > 1 || args.filter((a) => a.startsWith('--')).length > 1) abbruch('Es darf nur ein Modus angegeben werden. Es wurde nichts gesendet.');
if (positionen.length > 1) abbruch(`Zu viele Argumente (${positionen.length}): nach dem Modus ist hoechstens eine Datei erlaubt. Es wurde nichts gesendet.`);
const einspielen = flags.has('--einspielen');

function frage(text) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => rl.question(text, (a) => { rl.close(); ok(a.trim()); }));
}

// Eingabe ohne Anzeige (Passwort): schaltet das Echo fuer die Dauer der Eingabe ab
function geheimeFrage(text) {
  return new Promise((ok) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const schreibe = rl._writeToOutput;
    rl._writeToOutput = function (s) { if (!rl._stille) schreibe.call(rl, s); };
    process.stdout.write(text);
    rl._stille = true;
    rl.question('', (a) => { rl._stille = false; rl.close(); process.stdout.write('\n'); ok(a); });
  });
}

let inhalt;
try { inhalt = readFileSync(datei, 'utf8'); } catch (e) { abbruch(`Datei nicht lesbar: ${datei}`); }
let json;
try { json = JSON.parse(inhalt); } catch (e) { abbruch('Die Datei ist kein gueltiges JSON, nichts wurde gesendet.'); }
// Der Worker liest den Text als JSON und speichert JSON.stringify(...) davon; der Hash im Admin-Protokoll ist der SHA-256 genau dieser Form
const hash = createHash('sha256').update(JSON.stringify(json)).digest('hex');
console.log(`Datei: ${datei}`);
console.log(`Version in der Datei: ${json.version ?? '(keine)'}, ${inhalt.length} Zeichen, SHA-256 ${hash.slice(0, 16)}...`);
if (flags.has('--pruefen')) { console.log('Nur geprueft, nichts gesendet.'); process.exit(0); }

// Ab hier folgt Netzzugriff mit Anmeldung (--einspielen auch mit Schreiben): ohne Terminal Abbruch (nie stillschweigend schreiben)
if (!process.stdin.isTTY || !process.stdout.isTTY) abbruch('Kein interaktives Terminal (TTY an Eingabe und Ausgabe): unsichtbare Passworteingabe und die Rueckfrage j/n sind nicht moeglich. Abbruch, nichts gesendet.');

// Schritt 1: Ist der NEUE Worker live? Der neue Worker antwortet ohne Token mit 401 und JSON {"error":"Unauthorized"}, der alte mit 401 und reinem Text "Unauthorized".
const ohne = await fetch(`${WORKER}/admin/seed-steuerrecht`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
if (!ohne) abbruch('Worker nicht erreichbar. Nichts gesendet.');
const ohneText = await ohne.text().catch(() => '');
let ohneJson = null;
try { ohneJson = JSON.parse(ohneText); } catch (e) { /* kein JSON */ }
const neuerWorker = ohne.status === 401 && ohneJson && ohneJson.error === 'Unauthorized';
console.log(`Aufruf ohne Anmeldung: HTTP ${ohne.status}${neuerWorker ? ' mit JSON-Antwort: neuer Worker live, ok' : ': NICHT ok'}`);
if (!neuerWorker) abbruch('Worker noch nicht deployt (erwartet: HTTP 401 mit JSON {"error":"Unauthorized"}). Abbruch, nichts gesendet.');

// Schritt 2: Anmeldung des Admin-Kontos
const email = await frage('E-Mail des Admin-Kontos: ');
const passwort = await geheimeFrage('Passwort (wird nicht angezeigt): ');
const login = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_API_KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: passwort, returnSecureToken: true })
}).catch(() => null);
if (!login) abbruch('Anmeldedienst nicht erreichbar.');
const loginDaten = await login.json().catch(() => ({}));
if (!login.ok || !loginDaten.idToken) {
  const code = loginDaten?.error?.message || `HTTP ${login.status}`;
  let ursache;
  if (/MFA|MULTI/i.test(code)) ursache = 'Das Konto verlangt einen zweiten Faktor: dann den Weg ueber die Browser-Konsole der Admin-Seite nehmen (siehe Anleitung).';
  else if (/USER_DISABLED/i.test(code)) ursache = 'Das Konto ist in Firebase deaktiviert (gesperrt).';
  else if (/TOO_MANY_ATTEMPTS/i.test(code)) ursache = 'Zu viele Fehlversuche, Google sperrt voruebergehend: einige Minuten warten, nicht wiederholt probieren.';
  else if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_EMAIL|MISSING_PASSWORD/i.test(code)) ursache = 'E-Mail oder Passwort falsch.';
  else if (/API.?KEY|REFERER|REFERRER|PERMISSION_DENIED|BLOCKED|IP_ADDRESS/i.test(code) || login.status === 403) ursache = 'Der oeffentliche API-Schluessel wird vom Anmeldedienst abgewiesen (vermutlich Beschraenkung auf bestimmte Webseiten/Referrer, die ein Terminal nicht erfuellt): dann den Weg ueber die Browser-Konsole der Admin-Seite nehmen (siehe Anleitung).';
  else ursache = 'Ursache unbekannt, die Meldung oben nennt Googles Code.';
  abbruch(`Anmeldung fehlgeschlagen (${code}). ${ursache} Nichts an den Worker gesendet.`);
}
const token = loginDaten.idToken;

// Admin-Pruefung ohne Schreiben: /admin/uebersicht ist reine Leseabfrage und verlangt dieselbe Admin-Pruefung.
{
  const r = await fetch(`${WORKER}/admin/uebersicht`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
  console.log(`Admin-Pruefung (lesend): HTTP ${r ? r.status : 'kein Netz'} (erwartet 200; 403 = dieses Konto ist kein Admin, die E-Mail ist unbestaetigt ODER das Token konnte nicht geprueft werden: der Worker meldet an dieser Stelle jeden Fehlschlag als 403)`);
  if (!r || r.status !== 200) abbruch('Admin-Pruefung nicht bestanden. Nichts geschrieben.');
}
if (!einspielen) { console.log('--probe: Anmeldung und Admin-Pruefung bestanden. Es wurde nichts geschrieben (dieser Modus schreibt nie).'); process.exit(0); }

// Rueckfrage vor dem Schreiben: nur ein ausdrueckliches "j" (oder "ja") schreibt
const bestaetigung = (await frage(`Jetzt steuerrecht/de in Firestore ueberschreiben (Version ${json.version ?? '(keine)'}, SHA-256 ${hash.slice(0, 16)}...)? Schreiben nur mit j, alles andere bricht ab [j/n]: `)).trim().toLowerCase();
if (bestaetigung !== 'j' && bestaetigung !== 'ja') { console.log('Nicht bestaetigt: nichts geschrieben.'); process.exit(1); }

// Schritt 3: Seed
const antwort = await fetch(`${WORKER}/admin/seed-steuerrecht`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: inhalt
}).catch(() => null);
if (!antwort) abbruch('Worker nicht erreichbar, unklar ob geschrieben wurde: im Admin-Protokoll (Aktion seed_steuerrecht) nachsehen.');
const text = await antwort.text();
console.log(`Seed: HTTP ${antwort.status} (erwartet 200; ${SEED_401}; 403 = kein Admin oder E-Mail unbestaetigt)`);
if (antwort.status === 200) {
  const gespeichert = text.includes(String(json.version ?? '\u0000'));
  console.log(gespeichert ? `Antwort enthaelt die Version ${json.version}: gespeichert.` : 'Antwort enthaelt die Version nicht: bitte im Admin-Protokoll und in Firestore (steuerrecht/de) nachsehen.');
  console.log(`Im Admin-Protokoll (Aktion seed_steuerrecht) muss ein neuer Eintrag mit Hash ${hash.slice(0, 16)}... stehen.`);
  process.exit(gespeichert ? 0 : 1);
}
process.exit(1);
