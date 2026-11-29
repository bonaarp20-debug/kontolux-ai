# Admin-MFA (TOTP) — Bericht zu F-M1

Stand 29.11.2026. Zwei Zweige `admin-mfa` (Worktrees unter `/Users/jona/Desktop/mfa-wt/`): `Kontolux` (Admin-Seite) und `KontoluxWorker` (Worker plus dieser Bericht). Nichts deployt, nichts gepusht, keine Aufrufe gegen Produktion, in der Firebase-Konsole nichts umgestellt.

Fixrunde nach Gegenlesung (gleicher Tag): Skripte zum Einschalten und Zurücksetzen, Schalter als Secret, Hinweise zu Sicherung und Sitzungen, Kosten, zusätzliche Tests. Die Abschnitte unten sind auf den neuen Stand gebracht.

## Was gebaut ist

**Admin-Seite (`admin/index.html`)**
- Anmeldung: Wirft `signInWithEmailAndPassword` den Fehler `auth/multi-factor-auth-required`, erscheint ein zweiter Schritt mit 6-stelligem Code (`getMultiFactorResolver`, `TotpMultiFactorGenerator.assertionForSignIn`, `resolveSignIn`). Ohne eingerichteten Faktor läuft die Anmeldung unverändert.
- Einrichtung: Karte „Zweiter Faktor (Authenticator-App)“ in der Übersicht. Zeigt den Status und startet die Einrichtung: Geheimschlüssel in Vierergruppen plus otpauth-Link (auf dem Handy antippen), Code zur Bestätigung, `enroll`. Danach wird abgemeldet, damit die Neu-Anmeldung ein Token mit zweitem Faktor liefert.
- Kein QR-Bild: Die CSP des Admin erlaubt nur `img-src 'self' data:`, und ich wollte keine neue Bibliothek einbinden. Der manuelle Schlüssel funktioniert in jeder Authenticator-App.
- Deutsche Texte für falschen Code, abgelaufenen Code/Anmeldung, „frisch anmelden“ (requires-recent-login), unbestätigte E-Mail, zu viele Versuche, keine Verbindung.
- Ist TOTP noch nicht aktiviert (`operation-not-allowed`, `unsupported-first-factor`, `admin-restricted-operation`), steht in der Karte „noch nicht aktiviert: Jona oder Claude schaltet ihn mit dem Skript ein“ und die Anmeldung funktioniert weiter wie bisher. Die Fehlermeldung bleibt im Einrichtungsfeld, es wird nicht abgemeldet.
- Vor „Einrichtung bestätigen“ steht ein deutlicher roter Hinweis: Schlüssel auf Papier abschreiben und offline aufbewahren oder sofort in eine zweite Authenticator-App/auf ein zweites Gerät eintragen.
- Schlüssel und otpauth-Link werden beim Abbrechen, bei Fehlern und nach `enroll` aus der Seite geleert.
- SDK: Seite nutzt 12.15.0. TOTP braucht laut Firebase-Dokumentation mindestens 9.19.1 (Modular Web SDK). Die Exporte `multiFactor`, `getMultiFactorResolver`, `TotpMultiFactorGenerator`, `TotpSecret` stehen in der ausgelieferten Datei `https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js` (per curl geprüft). Keine Versionsänderung nötig.

**Worker (`worker.js`)**
- `istAdmin`: Adressliste wie bisher. Zusätzlich, nur wenn `env.ADMIN_MFA_PFLICHT === '1'`, muss das Token den zweiten Faktor tragen. 
- Prüfung über das Token-Claim `firebase.sign_in_second_factor` (Werte z. B. `totp`, `phone`). Die Nutzlast wird erst gelesen, nachdem `accounts:lookup` das Token bei Google als echt bestätigt hat (`tokenZweiterFaktor`, auch im 60-Sekunden-Cache). Alle Admin-Pfade laufen über `istAdmin`, also auch `adminRahmen` und der Seed-Endpunkt.
- Warum Claim statt `mfaInfo`: `mfaInfo` aus `accounts:lookup` zeigt nur, dass ein Faktor eingerichtet ist, nicht, dass diese Anmeldung ihn benutzt hat. Das Claim belegt die konkrete Anmeldung.
- Quelle: Firebase Admin SDK Referenz `DecodedIdToken` (`firebase.sign_in_second_factor`, `firebase.second_factor_identifier`): https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken . Einschränkung: Firebase-Mitarbeiter bestätigten in einem Forum-Thread, dass die Claims in der Prosa-Doku fehlten (https://groups.google.com/g/firebase-talk/c/7EZfxETa_jk/m/4e0FRCpWAgAJ); der Wert `totp` ist nur über einen Fremdbeleg (FlutterFire-PR 18895) und nicht in der offiziellen Prosa belegt. Deshalb verlangt der Worker nur „irgendein nichtleerer Faktortyp“, nicht genau `totp`.

## Getestet

- Worker: neue `test/admin-mfa.test.mjs`, 14 Tests (nach der Fixrunde; dazu je eine Route über `adminRahmen` und eine Direktroute sowie ein expliziter Cache-Test): Schalter fehlt/`0`/`true` = Admin ohne Faktor kommt durch (HTTP 200 auf `/admin/features`, auch mit Faktor); Schalter `1` ohne Faktor, mit leerem Claim, mit Nicht-JWT = 403; mit `totp`-Claim = 200; Nicht-Admin mit Faktor = 403; Wächter auf Quelltext und `wrangler.toml`. Mutation (Faktorprüfung durch `false` ersetzt): 4 Tests schlagen fehl. Neu `test/admin-mfa-skripte.test.mjs` (19 Tests, absolute Pfade, Fake-Anmeldung und Fake-Netz): Modi, TTY-Pflicht, j/n, exakter updateMask und Körper, SMS-Felder unverändert, verfälschte Antwort = Fehler, Zurücksetzen mit `mfa: {}` und Kontrolllookup, kein Token in der Ausgabe; vier Mutationen (Maske, Erhalt fremder Einträge, Körper, Rückfrage `antwort === n`) werden erkannt; Rückfrage nur bei exakt `j` (leer, „ja“, „ja nein“ schreiben nichts).
- Worker vollständig (`npm test`): 1221 von 1221 und 118 von 118 bestanden, Testskripte 18 ok, 0 fehlgeschlagen. Zusätzlich `node test-admin-zugang.mjs`: 7 bestanden.
- Admin-Seite: das Repo hat keine UI-Tests für `admin/`; neue statische Wächter `scripts/test-admin-mfa.mjs` (12 bestanden, inkl. Leeren von Schlüssel/Link und Papier-Hinweis). Mutation (Fehlertext-Bedingung verändert): 2 Fehlschläge. `scripts/test-csp.mjs --ohne-browser` grün (keine neuen Fremdquellen). Lauf aller 343 `scripts/test-*.mjs` im App-Repo-Zweig (vor der Fixrunde; danach nur die Skripte, die `admin/` berühren, neu gelaufen: Wächter und CSP grün, ein roter ist derselbe wie auf `main`) (jeweils `--ohne-browser`, ohne Emulatoren): 316 grün, 26 rot (25 Exit 1, 1 Zeitüberschreitung; Firestore-/Storage-Regeln, Bughunt-Server, einzelne Kern-Tests). Dieselben 26 laufen auf `main` genauso rot (am selben Rechner nachgeprüft, Ursache nicht untersucht, vermutlich fehlende Emulatoren/Umgebung); keiner berührt `admin/index.html`.

## Skripte (neu, Worker-Zweig, `scripts/`)

Beide nutzen Standard-Anmeldedaten (`gcloud auth application-default login`, Konto mit Rechten am Projekt `kontolux-ai`), die Bibliothek `google-auth-library` (bei Bedarf `BEREINIGUNG_AUTH_LIB=<Pfad>`) und senden `x-goog-user-project: kontolux-ai`. Es wird nie ein Token oder Schlüssel ausgegeben. Beide verlangen ein Terminal und eine Rückfrage j/n. **Beide wurden nur mit Fake-Anmeldung und Fake-Netz getestet, nie gegen das echte Projekt.**

- `node scripts/admin-mfa-einschalten.mjs --pruefen`: nur GET der Projekt-Konfiguration, zeigt, ob TOTP an ist (Exit 0 an, 2 aus, 1 Fehler).
- `node scripts/admin-mfa-einschalten.mjs --einschalten`: zeigt den Ist-Stand, fragt j/n, dann `PATCH https://identitytoolkit.googleapis.com/admin/v2/projects/kontolux-ai/config?updateMask=mfa.providerConfigs` mit nur dem TOTP-Eintrag (`state ENABLED`, `adjacentIntervals 1`). Bestehende Einträge ohne TOTP in `providerConfigs` bleiben unverändert in der Liste; `mfa.state` und `enabledProviders` (SMS) werden nicht gesendet und die Antwort wird darauf geprüft, danach liest das Skript zur Kontrolle nochmal. Quelle: https://firebase.google.com/docs/auth/web/totp-mfa . Die Doku nennt `updateMask=mfa`; ich habe die engere Maske `mfa.providerConfigs` gewählt, damit nichts anderes überschrieben wird. Ob die API diese Teilmaske akzeptiert, ist nicht geprüft; bei einem Fehler bricht das Skript ab, ohne etwas anderes zu ändern.
- `node scripts/admin-mfa-zuruecksetzen.mjs --email <adresse>` oder `--uid <uid>` (Notfall, verlorenes Handy): liest das Konto (`accounts:lookup`, zeigt Anzahl der Faktoren), fragt j/n, `POST https://identitytoolkit.googleapis.com/v1/projects/kontolux-ai/accounts:update` mit `{ "localId": "<uid>", "mfa": {} }`, liest danach zur Kontrolle. Beleg: Das Admin SDK sendet für `updateUser(uid, { multiFactor: { enrolledFactors: null } })` genau `mfa: {}` (Quelltext `firebase-admin-node/src/auth/auth-api-request.ts`; die Seite https://firebase.google.com/docs/auth/admin/manage-mfa-users beschreibt nur den SDK-Aufruf, keinen REST-Request). Die REST-Form ist also aus dem SDK-Quelltext abgeleitet, nicht aus einer REST-Doku.

## Kosten und Tarif

- TOTP braucht den Upgrade auf Firebase Authentication mit Identity Platform (Firebase-Doku TOTP-Seite: „If you've upgraded to Firebase Authentication with Identity Platform, you can add TOTP“).
- Belegt auf https://firebase.google.com/docs/auth : Der Upgrade braucht keine Migration, bestehender Client- und Admin-SDK-Code läuft weiter. **Im Spark-Tarif werden die meisten Anbieter auf 3.000 aktive Nutzer pro Tag begrenzt**, deshalb vor dem Upgrade prüfen, ob das Projekt im Blaze-Tarif ist. Abrechnung nach monatlich aktiven Nutzern: 50.000 MAU frei, darüber 0,0025 bis 0,0055 US-Dollar je MAU (E-Mail, Social, anonym, benutzerdefiniert); SAML/OIDC 0,015 US-Dollar je MAU.
- Der Upgrade ist als **nicht rücknehmbar** zu behandeln: Die Seite sagt dazu nichts und rät nur, die Abrechnungsfolgen vorher zu verstehen.
- SMS-Faktor kostet pro Nachricht. Wir nutzen kein SMS, nur TOTP; die App-Code-Faktoren selbst verursachen keine Nachrichtenkosten.
- Ungeprüft: ob der Upgrade Einfluss auf die Kunden-Anmeldung hat (Kunden und Admin teilen das Projekt); laut Doku läuft bestehender Code unverändert weiter.

## NICHT live geprüft

- Kein echter Lauf von Einrichtung, Code-Anmeldung oder Fehlerfällen in einem Browser gegen Firebase. Die Seite ist nur statisch geprüft, das Zusammenspiel mit der echten SDK-Antwort ist ungetestet.
- Beide Skripte nie gegen das echte Projekt gelaufen (nur Mock). Teilmaske `mfa.providerConfigs` und REST-Form von `mfa: {}` sind aus Dokumentation bzw. SDK-Quelltext abgeleitet.
- Ob das Token direkt nach `enroll` den Claim trägt, ist nicht geprüft; deshalb meldet die Seite danach ab und verlangt Neu-Anmeldung.
- Ob das Token im echten Betrieb genau `firebase.sign_in_second_factor` führt, ist nur aus der Dokumentation belegt (siehe oben), nicht aus einem echten Token. Genau das belegt die Abnahme in Schritt 7.
- Exakte Fehlercodes bei nicht aktiviertem TOTP sind in der Doku nicht genannt; abgefangen werden drei wahrscheinliche. Sonst erscheint „Das hat nicht geklappt“.
- Mit Pflicht an, aber ohne eingerichteten Faktor, sperrt sich der Admin selbst aus (403, Seite meldet ab). Gegen diesen 403 hilft das Secret zu löschen (Schritt 8a). Gegen einen verlorenen Code hilft **nur** das Zurücksetzen-Skript, das Entfernen des Secrets nicht.

## Voraussetzung: das Admin-Konto muss ein reines Admin-Konto sein

Die Kunden-App (`index.html`) behandelt `auth/multi-factor-auth-required` nicht (Anmeldung etwa Zeile 5247, Reauthentifizierung 5335-5339, 5449, 6545). Hat das Admin-Konto einen zweiten Faktor, kommt es in der Kunden-App nicht mehr hinein: Passwort-Login, Google-Login, Konto löschen und jede Reauthentifizierung schlagen dort fehl. **Nur einschalten, wenn die Admin-Adresse ausschließlich als Admin-Konto genutzt wird und kein echtes Kundenkonto ist (oder du auf dessen Nutzung in der App verzichtest).** Sonst vorher ein eigenes Admin-Konto anlegen und dieses in `ADMIN_EMAILS` eintragen.

## Reihenfolge für Jona

Die Firebase-Konsole bietet TOTP nicht an; es wird mit dem Skript eingeschaltet.

1. Beide Zweige prüfen und mergen; Worker und Admin-Seite deployen. Das Secret ist nicht gesetzt, nichts ändert sich für dich.
2. Upgrade auf Firebase Authentication mit Identity Platform (Konsole: Authentication, dort „Upgrade“). Vorher die offene Frage „rückgängig machbar?“ und Kosten (Abschnitt oben) klären. Nur du entscheidest das.
3. Anmeldedaten (gcloud liegt unter `/opt/homebrew/share/google-cloud-sdk/bin`, ggf. in den PATH nehmen): `gcloud auth application-default login` (dann `gcloud auth application-default set-quota-project kontolux-ai`). Alle Aufrufe mit Präfix `BEREINIGUNG_AUTH_LIB=/usr/local/lib/node_modules/firebase-tools/node_modules/google-auth-library` (Pfad existiert auf diesem Rechner), im Worker-Ordner: `BEREINIGUNG_AUTH_LIB=/usr/local/lib/node_modules/firebase-tools/node_modules/google-auth-library node scripts/admin-mfa-einschalten.mjs --pruefen` (Soll: TOTP AUS), dann `--einschalten`, danach wieder `--pruefen` (Soll: AN). Auch Claude kann das mit dir zusammen im Terminal ausführen.
4. Admin-Seite öffnen, anmelden, Karte „Zweiter Faktor“: „Authenticator einrichten“. **Pflicht vor dem Bestätigen: Schlüssel auf Papier abschreiben und offline verwahren oder sofort in eine zweite Authenticator-App/auf ein zweites Gerät eintragen.** Dann Code bestätigen. Bei „frisch anmelden“ erst ab- und neu anmelden und sofort wiederholen. Die E-Mail des Admin-Kontos muss bestätigt sein.
5. Nach der Einrichtung alte Sitzungen widerrufen: Die Admin-Seite hat keinen Passwortwechsel, und die Kunden-App scheitert mit einem Konto mit Faktor an der Reauthentifizierung. Gangbarer Weg: „Passwort vergessen“ (Worker `/send-password-reset`, in der Kunden-App etwa `index.html` Zeile 5022) **nach** `enroll` auslösen und über den Link ein neues Passwort setzen; das widerruft die Refresh-Tokens. Danach mit Passwort und Code neu anmelden.
6. Neu anmelden mit Passwort und Code und prüfen, dass die Übersicht lädt (Pflicht noch aus).
7. Pflicht einschalten: `npx wrangler secret put ADMIN_MFA_PFLICHT` (Wert `1`). Ein Secret gilt sofort, überlebt `wrangler deploy` und wird nicht von `wrangler.toml` überschrieben. Abnahme: (a) sofort neu anmelden mit Code, Übersicht lädt; (b) die Seite **nach über einer Stunde** neu laden bzw. neu anmelden, sobald das erste Token abgelaufen ist, Übersicht lädt wieder nach der Code-Anmeldung. Erst (b) belegt, dass dein Token den zweiten Faktor wirklich trägt. Schlägt (a) oder (b) fehl: Rückweg 8a. Erst wenn beides geklappt hat, bleibt die Pflicht dauerhaft an.
8. Rückwege: (a) 403 vom Worker trotz Code, Worker-Seite: `npx wrangler secret delete ADMIN_MFA_PFLICHT`. (b) Handy verloren und Schlüssel nicht mehr da: `BEREINIGUNG_AUTH_LIB=/usr/local/lib/node_modules/firebase-tools/node_modules/google-auth-library node scripts/admin-mfa-zuruecksetzen.mjs --email <adresse>` (braucht gcloud-Anmeldedaten mit Projektrechten, nicht die Admin-Seite), danach neu einrichten. Das Entfernen des Secrets hilft hier nicht, da das Konto trotzdem nach dem Code fragt.

## Vorschlag (nicht umgesetzt): Admin-Adresse als Secret

`ADMIN_EMAILS` steht mit persönlicher Adresse in `wrangler.toml` im Repo. Vorschlag: Zeile entfernen, `npx wrangler secret put ADMIN_EMAILS` (kommaseparierte Liste, Code liest `env.ADMIN_EMAILS` unverändert, kein Codewechsel nötig). Vorher Secret setzen, dann deployen, sonst ist die Liste leer und niemand kommt in die Admin-Konsole. Die Adresse bleibt in der Git-Historie. Tests nutzen `erzeugeTestEnv({ ADMIN_EMAILS })` und bleiben unberührt.
