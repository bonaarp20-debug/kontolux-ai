// Schaltet TOTP (Authenticator-App) als zweiten Faktor für das Firebase-Projekt kontolux-ai ein.
// Quelle: https://firebase.google.com/docs/auth/web/totp-mfa (REST: PATCH admin/v2/projects/PROJEKT/config, Körper mfa.providerConfigs).
//   node scripts/admin-mfa-einschalten.mjs --pruefen      nur lesen: zeigt, ob TOTP an ist
//   node scripts/admin-mfa-einschalten.mjs --einschalten  zeigt den Ist-Stand, fragt j/n (Terminal nötig), schaltet nur TOTP ein
// Voraussetzung: gcloud auth application-default login (Konto mit Rechte am Projekt), google-auth-library erreichbar
// (BEREINIGUNG_AUTH_LIB=<Pfad>). SMS und andere Einstellungen werden nicht angefasst: updateMask ist exakt mfa.providerConfigs,
// bestehende Einträge ohne TOTP bleiben unverändert in der Liste. Nichts hiervon wurde bisher gegen das echte Projekt ausgeführt.
import { PROJEKT, standardAuth, baueHttp, istTerminal, frageTerminal, istCli } from './admin-mfa-lib.mjs';

const ADJACENT = 1;
const url = (projekt, maske) => `https://identitytoolkit.googleapis.com/admin/v2/projects/${projekt}/config${maske ? `?updateMask=${maske}` : ''}`;
const istTotp = (p) => !!p && typeof p === 'object' && 'totpProviderConfig' in p;

export function totpStand(config) {
  const p = (config?.mfa?.providerConfigs || []).find(istTotp);
  return { an: !!p && p.state === 'ENABLED', state: p?.state || 'nicht gesetzt', adjacentIntervals: p?.totpProviderConfig?.adjacentIntervals ?? null };
}
const zeigeStand = (config, ausgabe) => {
  const m = config?.mfa || {};
  const t = totpStand(config);
  ausgabe(`MFA-Gesamtzustand: ${m.state || 'nicht gesetzt'}; aktivierte Anbieter: ${(m.enabledProviders || []).join(', ') || 'keine'}`);
  ausgabe(`TOTP: ${t.an ? 'AN' : 'AUS'} (state ${t.state}${t.adjacentIntervals != null ? `, adjacentIntervals ${t.adjacentIntervals}` : ''})`);
};

// optionen: { modus, projekt, auth, fetch, frage, terminal, ausgabe } (alles außer modus nur für Tests überschreibbar)
export async function fuehreAus(optionen) {
  const projekt = optionen.projekt || PROJEKT;
  const ausgabe = optionen.ausgabe || ((t) => console.log(t));
  const modus = optionen.modus;
  if (modus !== '--pruefen' && modus !== '--einschalten') { ausgabe('Aufruf: --pruefen | --einschalten'); return 1; }
  const terminal = optionen.terminal || istTerminal;
  if (modus === '--einschalten' && !terminal()) { ausgabe('Abbruch: --einschalten braucht ein Terminal (Rückfrage j/n).'); return 1; }
  const http = baueHttp(optionen.auth || await standardAuth(), projekt, optionen.fetch);

  const lesen = await http('GET', url(projekt));
  if (!lesen.json) { ausgabe(`Lesen fehlgeschlagen (HTTP ${lesen.status}${lesen.fehler ? ' ' + lesen.fehler : ''}).`); return 1; }
  zeigeStand(lesen.json, ausgabe);
  if (modus === '--pruefen') return totpStand(lesen.json).an ? 0 : 2;

  if (totpStand(lesen.json).an) { ausgabe('TOTP ist bereits eingeschaltet. Nichts zu tun.'); return 0; }
  const frage = optionen.frage || frageTerminal;
  const antwort = String(await frage(`TOTP für Projekt ${projekt} einschalten (adjacentIntervals ${ADJACENT}, SMS bleibt unberührt)? j/n: `)).trim().toLowerCase();
  if (antwort !== 'j') { ausgabe('Abgebrochen, nichts geändert.'); return 1; }

  const vorher = lesen.json.mfa || {};
  const behalten = (vorher.providerConfigs || []).filter((p) => !istTotp(p));
  const neu = [...behalten, { state: 'ENABLED', totpProviderConfig: { adjacentIntervals: ADJACENT } }];
  const r = await http('PATCH', url(projekt, 'mfa.providerConfigs'), { mfa: { providerConfigs: neu } });
  if (!r.json) { ausgabe(`Einschalten fehlgeschlagen (HTTP ${r.status}${r.fehler ? ' ' + r.fehler : ''}). Nichts weiter geändert.`); return 1; }

  // Antwort prüfen: TOTP an, andere Anbieter und SMS-Felder unverändert
  const nach = r.json;
  const fehler = [];
  if (!totpStand(nach).an) fehler.push('TOTP ist in der Antwort nicht ENABLED');
  if (JSON.stringify((nach.mfa?.providerConfigs || []).filter((p) => !istTotp(p))) !== JSON.stringify(behalten)) fehler.push('andere Anbieter-Einträge haben sich verändert');
  if ((nach.mfa?.state || '') !== (vorher.state || '') || JSON.stringify(nach.mfa?.enabledProviders || []) !== JSON.stringify(vorher.enabledProviders || [])) fehler.push('mfa.state oder enabledProviders haben sich verändert');
  if (fehler.length) { ausgabe('ACHTUNG, Antwort passt nicht: ' + fehler.join('; ') + '. Bitte Stand mit --pruefen ansehen.'); return 1; }
  const kontrolle = await http('GET', url(projekt));
  if (!kontrolle.json || !totpStand(kontrolle.json).an) { ausgabe('ACHTUNG: Kontrolllesen zeigt TOTP nicht als AN.'); return 1; }
  ausgabe('TOTP ist jetzt eingeschaltet (Kontrolllesen bestätigt).');
  return 0;
}

if (istCli(import.meta.url)) {
  const args = process.argv.slice(2);
  fuehreAus({ modus: args.length === 1 ? args[0] : '' }).then((c) => process.exit(c), (e) => { console.error('Fehler:', e.message); process.exit(1); });
}
