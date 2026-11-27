# Worker-API: Integration trennen, geheime URL erneuern, nur den Satz ändern (Stufe 1, 28.11.2026)

Alle drei Wege laufen über die bestehende Route `POST /webhook-settings` (Firebase-ID-Token im Header `Authorization: Bearer <idToken>`, erlaubte App-Origin). Die Nutzer-ID kommt immer aus dem Token, nie aus dem Body. `plattform` ist eine von `stripe`, `mollie`, `digistore24`, `copecart`, `paypal`, `sumup`, `ablefy`, `shopify`.

## 1. Integration trennen: `action: "trennen_jetzt"`

Anfrage: `{ "action": "trennen_jetzt", "plattform": "ablefy" }`

Wirkung:
- Löscht das Dokument `users/{uid}/webhook_secrets/{plattform}`: verschlüsselte Zugangsdaten, URL-Geheimnis, Satz, Verkaufsmodell, Empfangsnachweis, SumUp-Abruf-Stand.
- Der Webhook-Weg der Plattform antwortet danach mit 404 (nichts wird mehr gebucht). Der SumUp-Abruf (Cron) entfällt sofort, der Nutzer wird aus Liste und eigenem KV-Schlüssel entfernt.
- Belege und die Marker gegen Doppelbuchung bleiben. Andere Integrationen bleiben unberührt.
- Wieder verbinden: wie beim ersten Mal (`prepare` für eine neue URL, dann `save`). Es entsteht ein neues URL-Geheimnis.
- Die Aktion ist unabhängig vom Löschlauf-Schalter `LOESCHLAUF_TRENNEN`.

Antworten:
| Status | Body | Bedeutung |
|---|---|---|
| 200 | `{ "ok": true, "geloescht": true }` | getrennt |
| 200 | `{ "ok": true, "geloescht": false }` | war nicht (mehr) eingerichtet, nichts zu tun |
| 400 | `{ "error": "eingabe" }` | unbekannte Plattform |
| 401 | `{ "error": "Unauthorized" }` | kein gültiges Token |
| 500 | `{ "error": "Die Einstellung konnte nicht gespeichert werden. ..." }` | Fehler, Zustand unverändert lassen und erneut versuchen |

Hinweis für die App: Vor dem Trennen eine Rückfrage zeigen („Belege bleiben erhalten, die Integration muss neu eingerichtet werden“). Bei SumUp erklären, dass damit auch der Abruf alle 3 Stunden endet. Beim Anbieter muss der Nutzer den Webhook bzw. den API-Schlüssel selbst löschen.

Die ältere Aktion `action: "trennen"` bleibt unverändert hinter `LOESCHLAUF_TRENNEN` (Standard `aus`: 503). Die App soll sie nicht benutzen.

## 2. Geheime URL neu erzeugen: `action: "url_erneuern"`

Anfrage: `{ "action": "url_erneuern", "plattform": "ablefy" }`

Wirkung:
- Neues URL-Geheimnis (192 Bit), das alte ist sofort ungültig (404).
- Zugangsdaten, Satz, Verkaufsmodell und aktiv-Status bleiben. Der Empfangsnachweis wird gelöscht (er gehörte zur alten URL), die Karte zeigt bis zur nächsten Nachricht „noch nichts empfangen“.
- Der Nutzer muss die neue URL beim Anbieter eintragen, bis dahin kommen keine Nachrichten an.

Antworten:
| Status | Body | Bedeutung |
|---|---|---|
| 200 | `{ "success": true, "webhookUrl": "https://…/webhook/{plattform}/{uid}/{neues Geheimnis}", "enabled": true }` | neue URL |
| 404 | `{ "error": "Diese Integration ist noch nicht eingerichtet.", "code": "NICHT_EINGERICHTET" }` | es gibt noch kein Dokument (zuerst `prepare`) |
| 400 / 401 / 500 | wie oben | |

## 3. Nur den Satz ändern: `action: "save"` ohne Zugangsdaten

Anfrage: `{ "action": "save", "plattform": "stripe", "mwstSetting": "7" }` (bei Ablefy zusätzlich oder allein `"verkaufsmodell": "eigener_name" | "reseller"`).

Wirkung:
- Sind in der Anfrage KEINE Zugangsdatenfelder gefüllt (`signingSecret`, `apiKey`, `passphrase`, `webhookSecret`, `clientId`/`clientSecret`/`webhookId`) und ist die Integration bereits aktiv und vollständig eingerichtet (alle Zugangsdaten gespeichert), schreibt der Worker nur `mwst_setting` (und `verkaufsmodell`). Zugangsdaten, URL, aktiv-Status, SumUp-Abruf-Stand und Empfangsnachweis bleiben. Antwort: `{ "success": true, "webhookUrl": "…", "mwstSetting": "7" }`.
- Gültige Sätze: `19`, `7`, `keine`, `offen`. Ein ungültiger oder fehlender Satz ohne Zugangsdaten führt zur bisherigen Prüfung (400, Hinweis auf die fehlenden Zugangsdaten bzw. `MWST_PFLICHT`).
- Sind Zugangsdaten gefüllt, oder ist die Integration noch nicht aktiv oder unvollständig: unverändert das bisherige Speichern (alle Zugangsdaten Pflicht, Dokument wird ersetzt).
- Teil-Eingaben (z. B. bei PayPal nur die Client-ID) bleiben 400.

App-Hinweis: Beim bloßen Ändern des Satzes die Zugangsdatenfelder leer lassen bzw. nicht mitsenden. Die Antwort enthält die unveränderte URL.

## Bestehende, unveränderte Aktionen
`get` (Status, URL, Satz, Empfangsnachweis) und `prepare` (URL anlegen, ohne zu aktivieren).
