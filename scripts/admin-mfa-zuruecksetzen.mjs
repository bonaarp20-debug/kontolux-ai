// NOTFALL: entfernt alle zweiten Faktoren eines Kontos (z. B. Handy verloren). Danach geht die Anmeldung wieder mit Passwort allein;
// neue Einrichtung auf der Admin-Seite. Bestehende Sitzungen laufen weiter, bis ihr Token abläuft (Passwort ändern widerruft sie).
//   node scripts/admin-mfa-zuruecksetzen.mjs --email adresse@beispiel.de
//   node scripts/admin-mfa-zuruecksetzen.mjs --uid <uid>
// Request laut Firebase Admin SDK (auth-api-request.ts, updateUser mit enrolledFactors null): POST v1/projects/PROJEKT/accounts:update,
// Körper { localId, mfa: {} } (leeres mfa entfernt alle Faktoren). Lesen: accounts:lookup (localId/email), Feld mfaInfo.
// Dokumentation der SDK-Seite: https://firebase.google.com/docs/auth/admin/manage-mfa-users . Terminal und Rückfrage j/n sind Pflicht.
// Anmeldung wie admin-mfa-einschalten.mjs. Nicht gegen das echte Projekt ausgeführt.
import { PROJEKT, standardAuth, baueHttp, istTerminal, frageTerminal, istCli } from './admin-mfa-lib.mjs';

const base = (projekt, pfad) => `https://identitytoolkit.googleapis.com/v1/projects/${projekt}/${pfad}`;

export function liesArgumente(args) {
  if (args.length !== 2 || !['--email', '--uid'].includes(args[0]) || !args[1] || args[1].startsWith('--')) return null;
  return args[0] === '--email' ? { email: args[1] } : { uid: args[1] };
}

export async function fuehreAus(optionen) {
  const projekt = optionen.projekt || PROJEKT;
  const ausgabe = optionen.ausgabe || ((t) => console.log(t));
  const ziel = optionen.ziel;
  if (!ziel || (!ziel.email && !ziel.uid)) { ausgabe('Aufruf: --email <adresse> | --uid <uid>'); return 1; }
  if (!(optionen.terminal || istTerminal)()) { ausgabe('Abbruch: braucht ein Terminal (Rückfrage j/n).'); return 1; }
  const http = baueHttp(optionen.auth || await standardAuth(), projekt, optionen.fetch);
  const suche = ziel.email ? { email: [String(ziel.email)] } : { localId: [String(ziel.uid)] };

  const l = await http('POST', base(projekt, 'accounts:lookup'), suche);
  if (!l.json) { ausgabe(`Lesen fehlgeschlagen (HTTP ${l.status}${l.fehler ? ' ' + l.fehler : ''}).`); return 1; }
  const nutzer = l.json.users || [];
  if (nutzer.length !== 1) { ausgabe(`Abbruch: ${nutzer.length} Konten gefunden, erwartet genau 1.`); return 1; }
  const u = nutzer[0];
  const faktoren = u.mfaInfo || [];
  ausgabe(`Konto: ${u.email || '(ohne E-Mail)'} (uid ${u.localId}); eingerichtete zweite Faktoren: ${faktoren.length}${faktoren.map((f) => ` [${f.displayName || f.mfaEnrollmentId || 'Faktor'}]`).join('')}`);
  if (!faktoren.length) { ausgabe('Keine Faktoren eingerichtet. Nichts zu tun.'); return 0; }
  const antwort = String((await (optionen.frage || frageTerminal)('ALLE zweiten Faktoren dieses Kontos entfernen? j/n: ')).trim()).toLowerCase();
  if (antwort !== 'j') { ausgabe('Abgebrochen, nichts geändert.'); return 1; }

  const r = await http('POST', base(projekt, 'accounts:update'), { localId: u.localId, mfa: {} });
  if (!r.json) { ausgabe(`Zurücksetzen fehlgeschlagen (HTTP ${r.status}${r.fehler ? ' ' + r.fehler : ''}).`); return 1; }
  const k = await http('POST', base(projekt, 'accounts:lookup'), { localId: [u.localId] });
  if (!k.json || (k.json.users?.[0]?.mfaInfo || []).length) { ausgabe('ACHTUNG: Kontrolllesen zeigt noch Faktoren (oder Lesen schlug fehl).'); return 1; }
  ausgabe('Alle zweiten Faktoren entfernt (Kontrolllesen bestätigt). Neu einrichten auf der Admin-Seite.');
  return 0;
}

if (istCli(import.meta.url)) {
  const ziel = liesArgumente(process.argv.slice(2));
  if (!ziel) { console.error('Aufruf: node scripts/admin-mfa-zuruecksetzen.mjs --email <adresse> | --uid <uid>'); process.exit(1); }
  fuehreAus({ ziel }).then((c) => process.exit(c), (e) => { console.error('Fehler:', e.message); process.exit(1); });
}
