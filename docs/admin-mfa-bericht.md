# Admin-MFA (TOTP) — Bericht zu F-M1

Stand 29.11.2026. Zwei Zweige `admin-mfa` (Worktrees unter `/Users/jona/Desktop/mfa-wt/`): `Kontolux` (Admin-Seite) und `KontoluxWorker` (Worker plus dieser Bericht). Nichts deployt, nichts gepusht, keine Aufrufe gegen Produktion, in der Firebase-Konsole nichts umgestellt.

## Was gebaut ist

**Admin-Seite (`admin/index.html`)**
- Anmeldung: Wirft `signInWithEmailAndPassword` den Fehler `auth/multi-factor-auth-required`, erscheint ein zweiter Schritt mit 6-stelligem Code (`getMultiFactorResolver`, `TotpMultiFactorGenerator.assertionForSignIn`, `resolveSignIn`). Ohne eingerichteten Faktor läuft die Anmeldung unverändert.
- Einrichtung: Karte „Zweiter Faktor (Authenticator-App)“ in der Übersicht. Zeigt den Status und startet die Einrichtung: Geheimschlüssel in Vierergruppen plus otpauth-Link (auf dem Handy antippen), Code zur Bestätigung, `enroll`. Danach wird abgemeldet, damit die Neu-Anmeldung ein Token mit zweitem Faktor liefert.
- Kein QR-Bild: Die CSP des Admin erlaubt nur `img-src 'self' data:`, und ich wollte keine neue Bibliothek einbinden. Der manuelle Schlüssel funktioniert in jeder Authenticator-App.
- Deutsche Texte für falschen Code, abgelaufenen Code/Anmeldung, „frisch anmelden“ (requires-recent-login), unbestätigte E-Mail, zu viele Versuche, keine Verbindung.
- Ist TOTP in der Konsole nicht aktiviert (`operation-not-allowed`, `unsupported-first-factor`, `admin-restricted-operation`), steht in der Karte „in der Firebase-Konsole noch nicht aktiviert, Anmeldung funktioniert weiter wie bisher“. Die Fehlermeldung bleibt im Einrichtungsfeld, es wird nicht abgemeldet.
- SDK: Seite nutzt 12.15.0. TOTP braucht laut Firebase-Dokumentation mindestens 9.19.1 (Modular Web SDK). Die Exporte `multiFactor`, `getMultiFactorResolver`, `TotpMultiFactorGenerator`, `TotpSecret` stehen in der ausgelieferten Datei `https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js` (per curl geprüft). Keine Versionsänderung nötig.

**Worker (`worker.js`)**
- `istAdmin`: Adressliste wie bisher. Zusätzlich, nur wenn `env.ADMIN_MFA_PFLICHT === '1'`, muss das Token den zweiten Faktor tragen. Schalter nicht gesetzt (Standard, auch in `wrangler.toml` nicht gesetzt, dort nur Kommentar) = Verhalten wie vorher.
- Prüfung über das Token-Claim `firebase.sign_in_second_factor` (Werte z. B. `totp`, `phone`). Die Nutzlast wird erst gelesen, nachdem `accounts:lookup` das Token bei Google als echt bestätigt hat (`tokenZweiterFaktor`, auch im 60-Sekunden-Cache). Alle Admin-Pfade laufen über `istAdmin`, also auch `adminRahmen` und der Seed-Endpunkt.
- Warum Claim statt `mfaInfo`: `mfaInfo` aus `accounts:lookup` zeigt nur, dass ein Faktor eingerichtet ist, nicht, dass diese Anmeldung ihn benutzt hat. Das Claim belegt die konkrete Anmeldung.
- Quelle: Firebase Admin SDK Referenz `DecodedIdToken` (`firebase.sign_in_second_factor`, `firebase.second_factor_identifier`): https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken . Einschränkung: Firebase-Mitarbeiter bestätigten in einem Forum-Thread, dass die Claims in der Prosa-Doku fehlten (https://groups.google.com/g/firebase-talk/c/7EZfxETa_jk/m/4e0FRCpWAgAJ); der Wert `totp` ist nur über einen Fremdbeleg (FlutterFire-PR 18895) und nicht in der offiziellen Prosa belegt. Deshalb verlangt der Worker nur „irgendein nichtleerer Faktortyp“, nicht genau `totp`.

## Getestet

- Worker: neue `test/admin-mfa.test.mjs`, 11 Tests: Schalter fehlt/`0`/`true` = Admin ohne Faktor kommt durch (HTTP 200 auf `/admin/features`, auch mit Faktor); Schalter `1` ohne Faktor, mit leerem Claim, mit Nicht-JWT = 403; mit `totp`-Claim = 200; Nicht-Admin mit Faktor = 403; Wächter auf Quelltext und `wrangler.toml`. Mutation (Faktorprüfung durch `false` ersetzt): 4 Tests schlagen fehl.
- Worker vollständig (`npm test`): 1202 von 1202 und 118 von 118 bestanden, Testskripte 18 ok, 0 fehlgeschlagen. Zusätzlich `node test-admin-zugang.mjs`: 7 bestanden.
- Admin-Seite: das Repo hat keine UI-Tests für `admin/`; neue statische Wächter `scripts/test-admin-mfa.mjs` (10 bestanden). Mutation (Fehlertext-Bedingung verändert): 2 Fehlschläge. `scripts/test-csp.mjs --ohne-browser` grün (keine neuen Fremdquellen). Lauf aller 343 `scripts/test-*.mjs` im App-Repo-Zweig (jeweils `--ohne-browser`, ohne Emulatoren): 316 grün, 26 rot (25 Exit 1, 1 Zeitüberschreitung; Firestore-/Storage-Regeln, Bughunt-Server, einzelne Kern-Tests). Dieselben 26 laufen auf `main` genauso rot (am selben Rechner nachgeprüft, Ursache nicht untersucht, vermutlich fehlende Emulatoren/Umgebung); keiner berührt `admin/index.html`.

## NICHT live geprüft

- Kein echter Lauf von Einrichtung, Code-Anmeldung oder Fehlerfällen in einem Browser gegen Firebase. Die Seite ist nur statisch geprüft, das Zusammenspiel mit der echten SDK-Antwort ist ungetestet.
- Ob das Token direkt nach `enroll` den Claim trägt, ist nicht geprüft; deshalb meldet die Seite danach ab und verlangt Neu-Anmeldung.
- Ob `accounts:lookup`/Token im echten Betrieb genau `firebase.sign_in_second_factor` führt, ist nur aus der Dokumentation, nicht aus einem echten Token belegt.
- Exakte Fehlercodes bei nicht aktiviertem TOTP sind in der Doku nicht genannt; abgefangen werden die drei wahrscheinlichen. Kommt ein anderer Code, erscheint die allgemeine Meldung „Das hat nicht geklappt“.
- Hinweis: Mit Pflicht an, aber ohne eingerichteten Faktor, sperrt sich der Admin selbst aus (403, Seite meldet ab). Rückweg: Schalter in Cloudflare auf leer/`0`.

## Reihenfolge für Jona

1. Zweig `admin-mfa` im App-Repo und im Worker prüfen und mergen; Worker und Admin-Seite deployen (Schalter bleibt aus, nichts ändert sich für dich).
2. Firebase-Konsole: Authentication, Anmeldemethode, Mehrstufige Authentifizierung aktivieren (Identity Platform nötig, Upgrade im selben Menü), dort TOTP als zweiten Faktor aktivieren. Nur du entscheidest das.
3. Admin-Seite öffnen, anmelden, Karte „Zweiter Faktor“: „Authenticator einrichten“, Schlüssel in die App eintragen, Code bestätigen. Bei „frisch anmelden“ erst ab- und neu anmelden und sofort wiederholen. E-Mail des Admin-Kontos muss bestätigt sein.
4. Abmelden/Neu-Anmeldung testen: Passwort, dann Code. Mit einem Zweitgerät oder dem Sicherungsschlüssel absichern (Schlüssel gut verwahren, ohne ihn und ohne Handy ist das Konto nur über die Konsole zu retten).
5. Erst jetzt in Cloudflare die Variable `ADMIN_MFA_PFLICHT = 1` setzen (Worker neu starten/deployen nach der Cloudflare-Art). Danach prüfen: Übersicht lädt nach Anmeldung mit Code.
6. Klappt etwas nicht: Variable löschen oder auf `0`, Verhalten wie vorher.

## Vorschlag (nicht umgesetzt): Admin-Adresse als Secret

`ADMIN_EMAILS` steht mit persönlicher Adresse in `wrangler.toml` im Repo. Vorschlag: Zeile entfernen, `npx wrangler secret put ADMIN_EMAILS` (kommaseparierte Liste, Code liest `env.ADMIN_EMAILS` unverändert, kein Codewechsel nötig). Vorher Secret setzen, dann deployen, sonst ist die Liste leer und niemand kommt in die Admin-Konsole. Die Adresse bleibt in der Git-Historie; wer das stört, kann nur die Adresse rotieren. Tests nutzen `erzeugeTestEnv({ ADMIN_EMAILS })` und bleiben unberührt.
