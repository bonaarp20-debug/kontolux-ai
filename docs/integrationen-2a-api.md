# Integrationen Stufe 2a: Antworten der Worker-Route für die App

Stand 28.11.2026, Zweig `integrationen`. Nichts deployt. Gilt für `POST /webhook-settings` mit `action: 'get'` (Firebase-Token wie bisher, `plattform` wie bisher). Alle bisherigen Felder bleiben unverändert; neu sind zwei zusätzliche Felder. Die Anzeige in der App baut ein anderer Auftrag.

## Neue Felder der get-Antwort

```json
{
  "enabled": true, "hasSecret": true, "webhookUrl": "...", "mwstSetting": "19", "letzterEmpfang": { "zeit": "...", "art": "buchung", "info": "" },

  "ueberwachung": {
    "zustand": "aktiv",
    "still": false,
    "stillTage": 2,
    "schwelleTage": 7,
    "quelle": "nachricht",
    "letzteAktivitaet": "2026-11-26T09:14:00.000Z",
    "abrufFehler": false,
    "signaturfehler": { "heute": 0, "gestern": 0, "summe7Tage": 0, "schwelle": 5, "gehaeuft": false, "letzter": null },
    "hinweis": null
  },
  "belegzaehler": { "monat": "2026-11", "anzahl": 42 }
}
```

### `ueberwachung.zustand` (Hauptzustand, genau einer)

| Wert | Bedeutung | Anzeige (Vorschlag) |
|---|---|---|
| `aus` | Integration nicht eingerichtet oder ausgeschaltet (kein Dokument, `enabled` nicht true) | keine Warnung |
| `wartet` | eingerichtet, noch nie eine Nachricht, aber noch innerhalb der Schwelle | neutral: "Warte auf die erste Nachricht" |
| `aktiv` | zuletzt innerhalb der Schwelle etwas empfangen (Webhook) bzw. erfolgreich abgerufen (SumUp) | grün |
| `still` | seit `stillTage` Tagen (>= `schwelleTage`) nichts empfangen; auch wenn seit der Einrichtung nie etwas kam | Warnung mit `hinweis` |
| `signaturfehler` | abgelehnte Signaturen gehäuft (siehe unten); hat Vorrang vor `still` | Warnung mit `hinweis` |

Die Vorrangregel: `signaturfehler`, dann `still`, dann `wartet`, dann `aktiv`. Wer beide Bedingungen einzeln braucht, liest `still` (bool) und `signaturfehler.gehaeuft` (bool); beide sind unabhängig vom Hauptzustand.

### Weitere Felder von `ueberwachung`

- `still` (bool): Schwelle überschritten. `stillTage`: ganze Tage seit der letzten Aktivität (bei "noch nie": seit der Einrichtung `created_at`, sonst `updated_at`); `null`, wenn kein Bezugszeitpunkt vorliegt (alte Dokumente ohne Zeitstempel).
- `schwelleTage`: gültige Schwelle für diese Integration. Standard 7 Tage für Webhook-Plattformen (Stripe, Mollie, Digistore24, CopeCart, PayPal, Ablefy, Shopify), 1 Tag für SumUp (Abruf).
- `quelle`: `nachricht` (Webhook) oder `abruf` (SumUp). Bei SumUp zählt der letzte ERFOLGREICHE Abruf (`sync_letzter_lauf`); ein fehlgeschlagener Abruf ist kein Lebenszeichen.
- `letzteAktivitaet`: ISO-Zeit der letzten gültigen Nachricht bzw. des letzten erfolgreichen Abrufs, `null` wenn noch nie.
- `abrufFehler` (nur SumUp): der letzte Abruf ist fehlgeschlagen (`letzterEmpfang.art === 'abruf_fehler'`). Hinweis in `hinweis`, solange kein anderer Zustand wichtiger ist.
- `signaturfehler`: `heute`, `gestern` (Berliner Kalendertage) und `summe7Tage` sind Zähler abgelehnter Signaturen; `schwelle` (Standard 5); `gehaeuft` ist true, wenn heute ODER gestern mindestens `schwelle` Ablehnungen vorliegen UND seit der letzten Ablehnung keine gültige Nachricht mehr kam (die Warnung verschwindet von selbst, wenn die Zugangsdaten korrigiert sind und wieder etwas ankommt); `letzter`: ISO-Zeit der letzten Ablehnung.
- `hinweis`: fertiger deutscher Satz zum Anzeigen (oder `null`).

`ueberwachung` ist `null`, wenn die Berechnung scheitert (kommt praktisch nie vor); die App zeigt dann nichts.

### Welche Plattformen zählen Signaturfehler?

Stripe, Digistore24, CopeCart, PayPal (Prüf-API sagt "ungültig") und Shopify. Gezählt wird nur, wenn die geheime URL stimmte und die Integration aktiv ist (eine geratene URL zählt nicht). Mollie (Prüfung per API-Abruf) und Ablefy/SumUp (keine Signatur) zählen nichts; dort bleibt `signaturfehler` immer 0.

Datenschutz: gespeichert wird je Integration und Kalendertag nur eine Zahl (`sigfehler_JJJJMMTT` im Dokument `users/{uid}/webhook_secrets/{plattform}`) und der Zeitpunkt der letzten Ablehnung (`sigfehler_letzter`). Kein Teil der abgelehnten Anfrage (Inhalt, Header, IP) wird gespeichert. Ein neues Speichern der Zugangsdaten (`action: 'save'` mit Zugangsdaten) ersetzt das ganze Dokument und setzt die Zähler damit zurück; ein bloßes Ändern des Satzes lässt sie stehen.

### Schwellen konfigurieren

Ohne Änderung an `wrangler.toml` im Code; vorgesehen sind Worker-Variablen (später setzbar): `INTEGRATION_STILL_TAGE_WEBHOOK`, `INTEGRATION_STILL_TAGE_ABRUF`, `INTEGRATION_SIGFEHLER_SCHWELLE` (Ganzzahlen; ungültig oder fehlend: Standard). Je Integration kann der Betreiber zusätzlich im Dokument das Feld `still_schwelle_tage` (1 bis 90) setzen; es hat Vorrang. Es gibt bewusst noch keine Nutzeraktion zum Ändern der Schwelle.

## `belegzaehler`

`{ monat: 'JJJJ-MM', anzahl: N }`: Zahl der automatisch erzeugten Plattformbelege dieses KONTOS im laufenden Berliner Monat (alle Integrationen zusammen, nicht je Plattform). Jede der acht Karten bekommt dieselbe Zahl. `null`, wenn der Zähler nicht lesbar war. Fehlendes Dokument heißt `anzahl: 0`.

- Der Zähler zählt nur und sperrt nie: Es gibt keine Grenze. Fehler beim Zählen verhindern nie das Buchen eines Belegs (der Beleg wird gebucht, die Zählung fehlt dann).
- Zählt jeden Beleg, den `writeBelegAsAdmin` für Webhooks und den SumUp-Abruf angelegt hat (an denselben neun Stellen wie bisher der KV-Zähler). Ein bereits verarbeitetes Ereignis (Wiederholung der Zustellung) zählt nicht; nur bei gleichzeitigem Doppeleingang kann eine Zählung zu viel entstehen (der Zähler ist informativ).
- Beginn der Zählung: ab Deploy. Der alte KV-Zähler (`webhook_belege:*`) wird nicht mehr geschrieben und nicht übernommen; es gibt keine Anzeige davon in der App.
- Ablage: `users/{uid}/webhook_processed/zaehler_belege_JJJJ-MM`, Felder `anzahl` (Ganzzahl, atomar per Firestore-increment), `monat`, `aktualisiert_am`.

## Neue Stripe-Ereignisse (Texte der Stripe-Karte)

Damit eine gescheiterte Erstattung gegengebucht werden kann, muss der Nutzer bei Stripe zusätzlich `refund.failed` (und besser auch `refund.updated`) abonnieren. Ohne das Abonnement bleibt es wie bisher. Die Karte sollte das erklären (Aufgabe für den App-Auftrag). Es entsteht eine Einnahme-Buchung "Stripe: Erstattung gescheitert (Gegenbuchung)" mit Hinweis im Buchungstext.

## Unverändert

Alle Aktionen (`save`, `prepare`, `trennen_jetzt`, `url_erneuern`, ...) und alle bisherigen Felder der get-Antwort. Neu ist nur die Vergrößerung der get-Antwort um die beiden Felder.
