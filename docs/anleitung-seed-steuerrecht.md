# Anleitung: Steuerrecht-Seed einspielen (ohne ADMIN_SEED_KEY)

Stand 29.11.2026. Gilt ab dem Worker-Deploy der Sicherheitsfixes (F-M5). Der alte Weg mit dem Header `X-Admin-Key` und dem Secret `ADMIN_SEED_KEY` funktioniert danach nicht mehr. Der Seed schreibt die Datei `steuerrecht_de.json` in Firestore `steuerrecht/de` (Feld `inhalt`) und ist nur mit Anmeldung des Admin-Kontos möglich.

Was du brauchst: das Admin-Konto (E-Mail und Passwort, E-Mail bestätigt, in `ADMIN_EMAILS` eingetragen), ein Terminal im Ordner des Worker-Repos und Node.js.

Regel: Das Passwort tippst du nur in das Terminal, nie in den Chat, nie in eine Datei. Das Hilfsskript zeigt es nicht an, speichert es nicht und schickt es nur an Googles Anmeldedienst.

## Reihenfolge (wichtig)

1. Worker mit den Sicherheitsfixes deployen.
2. ERST ein erfolgreicher Probe-Seed mit dem neuen Weg (unten Schritt 1 bis 4).
3. DANN das Secret `ADMIN_SEED_KEY` in Cloudflare löschen (Schritt 5).

Wird das Secret vor dem erfolgreichen Probe-Seed gelöscht und der neue Weg klappt nicht, gäbe es keinen Seed-Weg. Das Löschen selbst ist für die Sicherheit egal (der Code liest das Secret nicht mehr), aber es ist die Rückversicherung, dass der neue Weg wirklich geht.

## Schritt für Schritt

**Schritt 1: Datei prüfen (ohne Netz).**
```sh
cd /Users/jona/Desktop/KontoluxWorker
node scripts/seed-steuerrecht-aufruf.mjs --pruefen
```
Es erscheinen die Version in der Datei (derzeit `2026-11-20`), die Zeichenzahl und ein Kurz-Hash. Das ist die Version, die du nachher in Firestore erwartest.

**Schritt 2: Probe ohne Schreiben.**
```sh
node scripts/seed-steuerrecht-aufruf.mjs --probe
```
Das Skript prüft zuerst, dass der Worker anonyme Aufrufe mit 401 abweist ("Aufruf ohne Anmeldung: HTTP 401 ... ok"). Wenn dort etwas anderes steht, ist der neue Worker noch nicht deployt: Abbruch, nichts wurde gesendet. Danach fragt es E-Mail und Passwort ab (Passwort unsichtbar) und prüft lesend, ob das Konto Admin ist ("HTTP 200"). 403 heißt: das Konto ist nicht in `ADMIN_EMAILS` oder die E-Mail ist unbestätigt.

**Schritt 3: Seed einspielen.**
```sh
node scripts/seed-steuerrecht-aufruf.mjs
```
E-Mail und Passwort eingeben. Erwartet: "Seed: HTTP 200" und "Antwort enthält die Version ...: gespeichert". Eine andere Datei geht so: `node scripts/seed-steuerrecht-aufruf.mjs pfad/zur/datei.json`.

**Schritt 4: Nachweis.**
- Admin-Konsole (die Seite `admin/` der App, wie sonst geöffnet, mit dem Admin-Konto angemeldet), Bereich Protokoll, Aktion `seed_steuerrecht` eintragen, Anzeigen: Es muss ein neuer Eintrag mit deiner Admin-Adresse, dem Hash (gleiche Anfangsziffern wie im Skript) und `firestore_status 200` stehen. Der Eintrag enthält nie den Inhalt.
- Ohne Anmeldung muss der Aufruf weiter 401 geben (das prüft das Skript in jedem Lauf).

**Schritt 5: Secret löschen (erst nach Schritt 4).** Cloudflare, Workers, `kontolux` (Worker-Name wie im Dashboard), Einstellungen, Variablen und Secrets, `ADMIN_SEED_KEY`, Löschen. Oder `wrangler secret delete ADMIN_SEED_KEY` im Worker-Ordner. Danach muss der Seed (Schritt 3) weiterhin gehen, denn er braucht das Secret nicht mehr; ein erneuter `--probe` bestätigt das.

## Wenn etwas nicht klappt

| Meldung | Bedeutung |
|---|---|
| "Anmeldung fehlgeschlagen (INVALID_PASSWORD / EMAIL_NOT_FOUND ...)" | E-Mail oder Passwort falsch. Nichts wurde an den Worker gesendet. |
| Anmeldung meldet einen zweiten Faktor (MFA) | Dann Notweg unten. |
| "Aufruf ohne Anmeldung: HTTP 200/400/403" | Der neue Worker ist nicht live. Zuerst deployen. |
| "Seed: HTTP 403" | Konto ist kein Admin oder E-Mail unbestätigt (`ADMIN_EMAILS`, bestätigte E-Mail). |
| "Seed: HTTP 401" | Anmeldung abgelaufen oder Konto gesperrt; Skript erneut starten. |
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
