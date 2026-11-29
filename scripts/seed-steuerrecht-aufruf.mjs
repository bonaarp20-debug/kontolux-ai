#!/usr/bin/env node
// Spielt steuerrecht_de.json als Firestore steuerrecht/de ein: Aufruf von POST /admin/seed-steuerrecht mit dem Firebase-Token des Admin-Kontos
// (Sicherheitscheck F-M5; der alte Header X-Admin-Key / ADMIN_SEED_KEY gilt nicht mehr).
//
// Anleitung: docs/anleitung-seed-steuerrecht.md. Aufruf:  node scripts/seed-steuerrecht-aufruf.mjs [datei.json] [--ohne-login-probe]
//   --pruefen   nur lokal: Datei lesen, JSON pruefen, Version und Hash zeigen (kein Login, kein Netz)
//   --probe     Login und Admin-Pruefung, aber NICHTS schreiben: Aufruf ohne Token muss 401 liefern (Worker erreichbar), dann Abbruch
// Das Passwort wird nur in diesem Terminal ohne Anzeige eingegeben, bleibt im Arbeitsspeicher und wird nie ausgegeben, gespeichert oder an einen anderen Host als
// Googles Anmeldedienst (identitytoolkit.googleapis.com) geschickt. Das Token geht nur als Authorization-Header an den Worker.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const WORKER = 'https://kontolux-main.jonadrews012.workers.dev';
// Oeffentlicher Web-Schluessel des Firebase-Projekts (derselbe wie in index.html und admin/index.html, kein Geheimnis)
const FIREBASE_API_KEY = 'AIzaSyD-U1Xg1jpQz9mY1rMYeO32siIJRU1xksc';
const standard = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'steuerrecht_de.json');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const datei = args.find((a) => !a.startsWith('--')) || standard;

function abbruch(text) { console.error('FEHLER: ' + text); process.exit(1); }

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

// Schritt 1: Worker erreichbar und geschlossen? Ohne Token muss 401 kommen.
const ohne = await fetch(`${WORKER}/admin/seed-steuerrecht`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
if (!ohne) abbruch('Worker nicht erreichbar.');
console.log(`Aufruf ohne Anmeldung: HTTP ${ohne.status} (erwartet 401${ohne.status === 401 ? ', ok' : ': NICHT ok, der Worker ist vermutlich noch nicht deployt'})`);
if (ohne.status !== 401) abbruch('Der Worker lehnt anonyme Aufrufe nicht mit 401 ab. Abbruch, nichts gesendet.');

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
  abbruch(`Anmeldung fehlgeschlagen (${code}). ${/MFA|MULTI/i.test(code) ? 'Das Konto verlangt einen zweiten Faktor: dann den Weg ueber die Browser-Konsole der Admin-Seite nehmen (siehe Anleitung).' : 'E-Mail oder Passwort pruefen.'}`);
}
const token = loginDaten.idToken;

if (flags.has('--probe')) {
  // Probe: Worker mit Token pruefen, ohne zu schreiben. /admin/uebersicht ist reine Leseabfrage und verlangt dieselbe Admin-Pruefung.
  const r = await fetch(`${WORKER}/admin/uebersicht`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
  console.log(`Admin-Pruefung (lesend): HTTP ${r ? r.status : 'kein Netz'} (erwartet 200; 403 = dieses Konto ist kein Admin oder die E-Mail ist unbestaetigt)`);
  process.exit(r && r.status === 200 ? 0 : 1);
}

// Schritt 3: Seed
const antwort = await fetch(`${WORKER}/admin/seed-steuerrecht`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: inhalt
}).catch(() => null);
if (!antwort) abbruch('Worker nicht erreichbar, unklar ob geschrieben wurde: im Admin-Protokoll (Aktion seed_steuerrecht) nachsehen.');
const text = await antwort.text();
console.log(`Seed: HTTP ${antwort.status} (erwartet 200; 401 = Anmeldung ungueltig, 403 = kein Admin)`);
if (antwort.status === 200) {
  const gespeichert = text.includes(String(json.version ?? '\u0000'));
  console.log(gespeichert ? `Antwort enthaelt die Version ${json.version}: gespeichert.` : 'Antwort enthaelt die Version nicht: bitte im Admin-Protokoll und in Firestore (steuerrecht/de) nachsehen.');
  console.log(`Im Admin-Protokoll (Aktion seed_steuerrecht) muss ein neuer Eintrag mit Hash ${hash.slice(0, 16)}... stehen.`);
  process.exit(gespeichert ? 0 : 1);
}
process.exit(1);
