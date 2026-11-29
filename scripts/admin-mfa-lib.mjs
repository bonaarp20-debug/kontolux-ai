// Gemeinsame Helfer für admin-mfa-einschalten.mjs und admin-mfa-zuruecksetzen.mjs.
// Anmeldung: Standard-Anmeldedaten (gcloud auth application-default login), Bibliothek google-auth-library,
// bei Bedarf Pfad über BEREINIGUNG_AUTH_LIB (gleiches Muster wie scripts/bereinigung-plattform-altdaten.mjs im App-Repo).
// Es wird nie ein Token, Schlüssel oder Passwort ausgegeben.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import readline from 'node:readline';

export const PROJEKT = 'kontolux-ai';

export async function ladeAuthBibliothek() {
  const pfade = [process.env.BEREINIGUNG_AUTH_LIB, 'google-auth-library'].filter(Boolean);
  for (const p of pfade) {
    try { return await import(p.startsWith('/') ? pathToFileURL(createRequire(p.endsWith('/') ? p : p + '/').resolve(p)).href : p); } catch (_) { /* nächster Versuch */ }
    try { return createRequire(import.meta.url)(p); } catch (_) { /* nächster Versuch */ }
  }
  throw new Error('google-auth-library nicht gefunden (BEREINIGUNG_AUTH_LIB=<Pfad zu google-auth-library> setzen)');
}

export async function standardAuth() {
  const lib = await ladeAuthBibliothek();
  return new lib.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
}

// Kopfzeilen mit Bearer-Token und x-goog-user-project; Objekt oder Headers-Instanz.
export async function baueKopf(auth, projekt) {
  const client = await auth.getClient();
  const roh = await client.getRequestHeaders();
  const h = roh && typeof roh.forEach === 'function' && typeof roh.get === 'function' ? Object.fromEntries([...roh.entries()]) : { ...roh };
  if (!Object.keys(h).some((k) => k.toLowerCase() === 'x-goog-user-project')) h['x-goog-user-project'] = projekt;
  h['Content-Type'] = 'application/json';
  return h;
}

// Ein Netzzugriff, Fehler nennen nur Status und Google-Statuscode, nie Inhalte.
export function baueHttp(auth, projekt, holen = fetch) {
  return async function http(methode, url, body) {
    const r = await holen(url, { method: methode, headers: await baueKopf(auth, projekt), body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.ok) return { status: r.status, json: await r.json() };
    let code = '';
    try { code = (await r.json()).error?.status || ''; } catch (_) { /* Antwort nie ausgeben */ }
    return { status: r.status, fehler: code, json: null };
  };
}

export const istTerminal = () => !!(process.stdin.isTTY && process.stdout.isTTY);

export function frageTerminal(text) {
  return new Promise((ok) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(text, (a) => { rl.close(); ok(a); });
  });
}

export function istCli(importMetaUrl) {
  return !!process.argv[1] && importMetaUrl === pathToFileURL(process.argv[1]).href;
}
