# Worker-API: Integration trennen, geheime URL erneuern, nur den Satz ändern (Stufe 1, 28.11.2026)

## Feature-Schalter `integrationen_verwalten` (nach der Gegenlesung)

`trennen_jetzt` und `url_erneuern` laufen nur, wenn in `config/features` der Schalter `integrationen_verwalten` auf `an` steht. Fehlt der Name oder ist er `aus` (oder ist `config/features` nicht lesbar), antworten beide mit 503 `{ "ok": false, "fehler": [{ "code": "VORUEBERGEHEND_ABGESCHALTET", "grund": "FEATURE_AUS" }] }`, und nichts wird verändert. Der Schalter ist ein globaler Notaus (keine Kontenliste) und hat bewusst keine AGB-Bindung (die Routen ändern weder Steuer noch Buchungen). Zusätzlich gilt je Nutzer eine Bremse: 20 Aufrufe der beiden Aktionen je 10 Minuten, danach 429 `{ "error": "Too Many Requests" }`. `get`, `prepare` und `save` sind vom Schalter nicht betroffen. Die Aktion `trennen_jetzt` löscht über dieselbe geprüfte Löschfunktion wie die alte Aktion `trennen`, ist aber nicht an `LOESCHLAUF_TRENNEN` gebunden (der Schalter gilt weiter nur für `trennen`).

Für den App-Bauer (der Worker-Teil ist fertig, die App-Seite fehlt noch):
- `regel/loader.js` der App: `integrationen_verwalten` in `FEATURES` aufnehmen und in `STANDARD_AUS` setzen. In der App gilt ein fehlender Name sonst als an, der Worker behandelt ihn als aus; Paritätstest (`scripts/test-eb-loader.mjs`) anpassen.
- Rollout: Das Drehbuch setzt den Namen in `config/features` vor dem App-Deploy ausdrücklich auf `aus` und danach nach dem Browser-Gate auf `an`. Der Worker nennt den Namen als `FEATURE_INTEGRATIONEN_VERWALTEN` / `FEATURES_INTEGRATIONEN` in `regel/gemeinsam.js` (mit `FEATURES_MAX` = 40 Features im Dokument: aktuell weit darunter).
- Die Knöpfe "Trennen" und "URL neu erzeugen" nur anzeigen, wenn der Lader den Schalter als an kennt; bei 503 `FEATURE_AUS` eine freundliche Meldung "momentan nicht verfügbar".

Alle drei Wege laufen über die bestehende Route `POST /webhook-settings` (Firebase-ID-Token im Header `Authorization: Bearer <idToken>`, erlaubte App-Origin). Die Nutzer-ID kommt immer aus dem Token, nie aus dem Body. `plattform` ist eine von `stripe`, `mollie`, `digistore24`, `copecart`, `paypal`, `sumup`, `ablefy`, `shopify`.

## 1. Integration trennen: `action: "trennen_jetzt"`

Anfrage: `{ "action": "trennen_jetzt", "plattform": "ablefy" }`

Wirkung:
- Löscht das Dokument `users/{uid}/webhook_secrets/{plattform}`: verschlüsselte Zugangsdaten, URL-Geheimnis, Satz, Verkaufsmodell, Empfangsnachweis, SumUp-Abruf-Stand.
- Der Webhook-Weg der Plattform antwortet danach mit 404 (nichts wird mehr gebucht). Der SumUp-Abruf (Cron) entfällt sofort, der Nutzer wird aus Liste und eigenem KV-Schlüssel entfernt.
- Belege und die Marker gegen Doppelbuchung bleiben. Andere Integrationen bleiben unberührt.
- Wieder verbinden: wie beim ersten Mal (`prepare` für eine neue URL, dann `save`). Es entsteht ein neues URL-Geheimnis.
- Die Aktion braucht den Feature-Schalter `integrationen_verwalten` (siehe oben) und ist unabhängig von `LOESCHLAUF_TRENNEN`.

Antworten:
| Status | Body | Bedeutung |
|---|---|---|
| 200 | `{ "ok": true, "geloescht": true }` | getrennt |
| 200 | `{ "ok": true, "geloescht": false }` | war nicht (mehr) eingerichtet, nichts zu tun |
| 400 | `{ "error": "Unbekannte Plattform" }` | unbekannte Plattform |
| 401 | `{ "error": "Unauthorized" }` | kein gültiges Token |
| 429 | `{ "error": "Too Many Requests" }` | Bremse (20 je 10 Minuten) |
| 503 | `FEATURE_AUS` (siehe oben) | Schalter aus |
| 500 | `{ "error": "Die Einstellung konnte nicht gespeichert werden. ..." }` | Fehler, Zustand unverändert lassen und erneut versuchen |

Hinweis für die App: Vor dem Trennen eine Rückfrage zeigen („Belege bleiben erhalten, die Integration muss neu eingerichtet werden“). Bei SumUp erklären, dass damit auch der Abruf alle 3 Stunden endet. Beim Anbieter muss der Nutzer den Webhook bzw. den API-Schlüssel selbst löschen.

Die ältere Aktion `action: "trennen"` bleibt unverändert hinter `LOESCHLAUF_TRENNEN` (Standard `aus`: 503). Die App soll sie nicht benutzen.

## 2. Geheime URL neu erzeugen: `action: "url_erneuern"`

Anfrage: `{ "action": "url_erneuern", "plattform": "ablefy" }`

Wirkung:
- Neues URL-Geheimnis (192 Bit), das alte ist sofort ungültig (404).
- Zugangsdaten, Satz, Verkaufsmodell und aktiv-Status bleiben. Der Empfangsnachweis wird gelöscht (er gehörte zur alten URL), die Karte zeigt bis zur nächsten Nachricht „noch nichts empfangen“. Ausnahme SumUp: dort bleibt der Nachweis (auch eine Warnung „Abruf fehlgeschlagen“) stehen, weil der Abruf von der URL unabhängig läuft.
- Der Nutzer muss die neue URL beim Anbieter eintragen, bis dahin kommen keine Nachrichten an.

Antworten:
| Status | Body | Bedeutung |
|---|---|---|
| 200 | `{ "success": true, "webhookUrl": "https://…/webhook/{plattform}/{uid}/{neues Geheimnis}", "enabled": true }` | neue URL |
| 404 | `{ "error": "Diese Integration ist noch nicht eingerichtet.", "code": "NICHT_EINGERICHTET" }` | es gibt noch kein Dokument (zuerst `prepare`) |
| 400 / 401 / 429 / 500 / 503 | wie oben | |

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

## Digistore24: Einstellung `gutschriftMitUst`

Nur `plattform: "digistore24"`. Feld im Body von `save`: `"gutschriftMitUst": "ja" | "nein" | "unbekannt"`; `get` liefert den Wert (Standard `"unbekannt"`, auch bei Bestandsintegrationen). Gespeichert wird `gutschrift_mit_ust` im Dokument der Integration.

- `ja`: Gutschrift enthält USt, Verhalten wie bisher (Verkäuferanteil × Satz der Einstellung).
- `nein`: Digistore24 weist keine USt aus (keine USt-IdNr. hinterlegt). Der erhaltene Betrag ist brutto und die USt wird herausgerechnet: bei Regelbesteuerten mit Satz 19 in der Integration bucht der Worker den Anteil unverändert mit 19 % (Netto = Betrag / 1,19), bei Satz 7 mit 7 % (Netto = Betrag / 1,07). Bei Satz offen bleibt der Satz offen (Hinweis "Steuersatz offen: Gutschrift ohne USt …"). Kleinunternehmer (Satz `keine`) bleiben steuerfrei.
- `unbekannt`: bisheriges Rechenverhalten (bei Kleinunternehmern, die keine USt ausweisen, ohne Hinweis), sonst bekommt der Beleg den Hinweis "USt auf der Gutschrift unbestätigt: bitte in den Einstellungen der Digistore24-Integration angeben." (Hinweis steht im Buchungstext).
- Nur diese Einstellung ändern: `{ "action": "save", "plattform": "digistore24", "gutschriftMitUst": "nein" }` ohne Zugangsdaten (aktive Integration): schreibt nur dieses Feld, Empfangsnachweis bleibt. Antwort `{ "success": true, "webhookUrl": "…", "mwstSetting": "19" | null, "gutschriftMitUst": "nein" }`. Ein ungültiger Wert ändert nichts (ohne weitere Angaben 400 wie beim bisherigen Speichern ohne Zugangsdaten).
- Voller `save` (mit Zugangsdaten): übernimmt den Wert aus dem Body, sonst den gespeicherten, sonst `unbekannt`. Die Antwort enthält `gutschriftMitUst`.
- Rückfall auf den Kundenpreis (Digistore24 ohne `amount_vendor`, CopeCart ohne `transaction_earned_amount`): Beleg mit Hinweis "Verkäuferanteil nicht gesendet: Kundenpreis gebucht, bitte prüfen." im Buchungstext.

**Deploy-Kopplung:** Der Worker mit `gutschrift_mit_ust` soll nur zusammen mit dem App-Teil (Auswahl in der Digistore24-Karte) deployt werden. Bis dahin steht bei jedem Digistore24-Beleg (Standard `unbekannt`) der Hinweis "USt auf der Gutschrift unbestätigt: bitte in den Einstellungen der Digistore24-Integration angeben", obwohl der Kunde nichts einstellen kann.

## Ablefy: Zustand "nur Bestellereignisse" (`get`)
`get` für `ablefy` liefert zusätzlich `nurBestellereignisse` (true/false). `true` heißt: Zuletzt kam ein Sammelereignis (`order.installment.paid` oder `order.limited_subscription.paid`) ohne gebuchte Einzelzahlungen, also sind vermutlich nur Bestellereignisse abonniert; Raten 1 bis n−1 und Abo-Zahlungen fehlen. Die Karte soll dann zeigen: "Bitte bei Ablefy auch `payment.successful` (und `refund.successful`, `chargeback.successful`) abonnieren." Das Feld wird `false`, sobald eine Zahlung über `payment.successful` ankommt.
