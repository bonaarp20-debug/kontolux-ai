# Anleitung: Steuerrecht-Seed einspielen (ohne ADMIN_SEED_KEY)

Stand 29.11.2026. Gilt ab dem Worker-Deploy der Sicherheitsfixes (F-M5). Der alte Weg mit dem Header `X-Admin-Key` und dem Secret `ADMIN_SEED_KEY` funktioniert danach nicht mehr. Der Seed schreibt die Datei `steuerrecht_de.json` in Firestore `steuerrecht/de` (Feld `inhalt`) und ist nur mit Anmeldung des Admin-Kontos möglich.

Was du brauchst: das Admin-Konto (E-Mail und Passwort, E-Mail bestätigt, in `ADMIN_EMAILS` eingetragen), ein Terminal im Ordner des Worker-Repos und Node.js.

Regel: Das Passwort tippst du nur in das Terminal, nie in den Chat, nie in eine Datei. Das Hilfsskript zeigt es nicht an, speichert es nicht und schickt es nur an Googles Anmeldedienst.

## Reihenfolge (wichtig)

1. Worker mit den Sicherheitsfixes deployen.
2. ERST ein erfolgreicher Seed mit dem neuen Weg (`--probe` zur Vorprüfung, dann `--einspielen`; unten Schritt 1 bis 4).
3. DANN das Secret `ADMIN_SEED_KEY` in Cloudflare löschen (Schritt 5).

Wird das Secret vor dem ersten erfolgreichen Seed mit dem neuen Weg gelöscht und der neue Weg klappt nicht, gäbe es keinen Seed-Weg. Das Löschen selbst ist für die Sicherheit egal (der Code liest das Secret nicht mehr), aber es ist die Rückversicherung, dass der neue Weg wirklich geht.

## Schritt für Schritt

**Schritt 1: Datei prüfen (ohne Netz).**
```sh
cd /Users/jona/Desktop/KontoluxWorker
node scripts/seed-steuerrecht-aufruf.mjs --pruefen
```
Es erscheinen die Version in der Datei (derzeit `2026-11-20`), die Zeichenzahl und ein Kurz-Hash. Das ist die Version, die du nachher in Firestore erwartest.

**Schritt 2: Probe, rein lesend (schreibt nie).**
```sh
node scripts/seed-steuerrecht-aufruf.mjs --probe
```
Das Skript kennt genau drei Modi: `--pruefen` (lokal, ohne Netz), `--probe` (lesend) und `--einspielen` (schreibt nach Rückfrage). Ohne Modus, mit jedem anderen Schalter, mit zwei Modi oder mit mehr als einer Datei als Argument bricht es mit einer Fehlermeldung ab und sendet nichts. `--probe` und `--einspielen` brauchen ein echtes Terminal (Eingabe und Ausgabe); in einer Pipe oder einem Hintergrundlauf bricht das Skript sofort ab, bevor es etwas sendet.

Ablauf der Probe: Zuerst ruft es den Seed-Endpunkt ohne Anmeldung auf. Der NEUE Worker antwortet darauf mit HTTP 401 und JSON (`{"error":"Unauthorized"}`), das Skript meldet dann "neuer Worker live, ok". Der alte Worker antwortet mit 401 als reinem Text oder mit etwas anderem: Meldung "Worker noch nicht deployt", Abbruch, nichts gesendet. Danach fragt es E-Mail und Passwort ab (Passwort unsichtbar), meldet bei Google an und prüft lesend über `/admin/uebersicht`, ob das Konto Admin ist ("HTTP 200"). Danach endet die Probe; sie schreibt nie, es gibt keine Schreib-Rückfrage.

**Schritt 3: Einspielen (schreibt).**
```sh
node scripts/seed-steuerrecht-aufruf.mjs --einspielen
```
Eine andere Datei geht so: `node scripts/seed-steuerrecht-aufruf.mjs --einspielen pfad/zur/datei.json`. Der Ablauf ist wie bei der Probe (Worker-Prüfung, Anmeldung, Admin-Prüfung), danach kommt die Rückfrage mit Version und Kurz-Hash: **Geschrieben wird nur bei `j` oder `ja`** (Groß- oder Kleinschreibung und Leerzeichen am Rand egal). `n`, Enter oder jede andere Eingabe beendet das Skript mit "nichts geschrieben". Bei `j` erwartet das Skript "Seed: HTTP 200" und "Antwort enthält die Version ...: gespeichert". Das Token wird nie ausgegeben.

**Schritt 4: Nachweis.**
- Admin-Konsole (die Seite `admin/` der App, wie sonst geöffnet, mit dem Admin-Konto angemeldet), Bereich Protokoll, Aktion `seed_steuerrecht` eintragen, Anzeigen: Es muss ein neuer Eintrag mit deiner Admin-Adresse, dem Hash (gleiche Anfangsziffern wie im Skript) und `firestore_status 200` stehen. Der Eintrag enthält nie den Inhalt.
- Ohne Anmeldung muss der Aufruf weiter 401 mit JSON geben (das prüft das Skript in jedem Lauf).

**Schritt 5: Secret löschen (erst nach Schritt 4).** Cloudflare, Workers, `kontolux` (Worker-Name wie im Dashboard), Einstellungen, Variablen und Secrets, `ADMIN_SEED_KEY`, Löschen. Oder `wrangler secret delete ADMIN_SEED_KEY` im Worker-Ordner. Der Seed braucht das Secret nicht mehr. Ein erneuter `--probe` bestätigt danach nur Worker-Erkennung, Anmeldung und Admin-Prüfung (er schreibt nichts); dass das Schreiben selbst weiter geht, zeigt erst ein weiteres `--einspielen`, das du nur bei Bedarf ausführst.

## Wenn etwas nicht klappt

| Meldung | Bedeutung |
|---|---|
| "Kein Modus angegeben" / "Unbekannter Modus" / "Zu viele Argumente" | Nur `--pruefen`, `--probe` oder `--einspielen`, dazu höchstens eine Datei. Nichts wurde gesendet. |
| "Kein interaktives Terminal (TTY ...)" | Skript in einem normalen Terminal starten (Eingabe und Ausgabe nicht umleiten). Nichts wurde gesendet. |
| "Worker noch nicht deployt" | Der Aufruf ohne Anmeldung kam nicht als HTTP 401 mit JSON zurück (alter Worker: 401 als reiner Text, oder anderer Status). Zuerst den Worker mit den Sicherheitsfixes deployen. Nichts wurde gesendet. |
| "Worker nicht erreichbar" | Kein Netz oder Worker down. Nichts wurde gesendet. |
| "Anmeldung fehlgeschlagen (INVALID_LOGIN_CREDENTIALS / INVALID_PASSWORD / EMAIL_NOT_FOUND)" | E-Mail oder Passwort falsch. |
| "Anmeldung fehlgeschlagen (USER_DISABLED)" | Das Konto ist in Firebase deaktiviert. |
| "Anmeldung fehlgeschlagen (TOO_MANY_ATTEMPTS_TRY_LATER)" | Zu viele Fehlversuche; einige Minuten warten, nicht weiter probieren. |
| "Anmeldung fehlgeschlagen" mit API-Schlüssel, Referrer oder "blocked" | Der öffentliche Web-Schlüssel wird vom Anmeldedienst abgewiesen, vermutlich eine Beschränkung auf bestimmte Webseiten, die ein Terminal nicht erfüllt. Dann Notweg unten. |
| Anmeldung meldet einen zweiten Faktor (MFA) | Dann Notweg unten. |
| "Admin-Pruefung (lesend): HTTP 403" | `/admin/uebersicht` antwortet bei jedem Fehlschlag mit 403, nicht nur bei fehlender Berechtigung. Gemeint sein kann also: Konto nicht in `ADMIN_EMAILS`, E-Mail unbestätigt, ODER das Token konnte nicht geprüft werden (ungültig, abgelaufen, Prüfung bei Google fehlgeschlagen). Einmal neu starten; bleibt es bei 403, `ADMIN_EMAILS` und die E-Mail-Bestätigung des Kontos prüfen. Nichts wurde geschrieben. |
| "Seed: HTTP 403" | Konto ist kein Admin oder E-Mail unbestätigt. |
| "Seed: HTTP 401" | Der Worker hat kein gültiges Firebase-Token bekommen: Admin-Login ist erforderlich, der alte Header `X-Admin-Key` gilt nicht mehr. Skript erneut starten und neu anmelden. Nichts wurde geschrieben. |
| "Seed: HTTP 5xx" oder "kein Netz" | Unklar, ob geschrieben wurde: im Admin-Protokoll nachsehen. Seit Fix N-9 steht auch bei einem Netzfehler ein Eintrag (`firestore_status` `netzfehler`). Danach den Seed wiederholen; er überschreibt nur dasselbe Dokument. |

## Notweg: Browser-Konsole der Admin-Seite (nicht getestet)

Nur, falls das Skript nicht geht (zum Beispiel wegen zweitem Faktor). In der Admin-Seite liegen Anmeldung und `auth` im Modul und sind von der Konsole aus nicht direkt erreichbar. Möglich ist dies, angemeldet auf der Admin-Seite, in der Konsole (Datei muss vorher als Text vorliegen; große Texte einfügen kann der Browser bremsen):

```js
const { getApp } = await import('https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js');
const { getAuth } = await import('https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js');
const token = await getAuth(getApp('admin')).currentUser.getIdToken();   // nie ausgeben, nie kopieren
// dann fetch('https://kontolux-main.jonadrews012.workers.dev/admin/seed-steuerrecht', { method:'POST', headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' }, body: <Dateitext> })
```
Das Token nicht in `console.log` ausgeben. Verwende lieber das Skript. Wenn dir dieser Weg nötig wird, melde dich vorher, damit er einmal getestet wird.

## Hinweis zum Hash

Der Hash im Protokoll ist der SHA-256 der Form, die der Worker speichert (`JSON.stringify` der gelesenen Datei). Das Skript rechnet genau diese Form; die Datei selbst hat wegen der Leerzeichen einen anderen Datei-Hash.
