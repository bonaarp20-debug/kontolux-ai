# PayPal-Rückbuchung (REVERSED) und CopeCart-Protokoll: Kurzbericht (05.12.2026)

Zweig `paypal-rueckbuchung` (von `main`), nicht deployt, nicht gepusht. Grundlage: Bericht DC (P-M1, C-S2, C-S5).

## 1. PayPal `PAYMENT.CAPTURE.REVERSED` (Muss, P-M1)

Doku: Webhook-Ereignisliste (developer.paypal.com/api/rest/webhooks/event-names/) nennt `PAYMENT.CAPTURE.REVERSED` „PayPal reverses a payment capture.“, zugehörige Methode „Refund captured payment“. Die Ressource ist also ein Refund wie bei `REFUNDED`. Refund-Felder laut Payments-v2-Schema (developer.paypal.com/api/payments/v2/schema.yaml): `id`, `amount`, `status` (COMPLETED, PENDING, FAILED, CANCELLED), `seller_payable_breakdown` (u. a. `gross_amount`), `links`. Den Capture-Status `REVERSED` gibt es im Schema nicht.

Umsetzung in `handlePaypalWebhook` (worker.js):
- Läuft wie `REFUNDED`: Geldabfluss (`rechnung_eingehend`), Name und Text „PayPal-Rückbuchung“, Bezug auf die Capture über den Link `rel: up` (gemeinsamer Helfer `paypalCaptureAusLinks`), `erstattungInfo.art = 'rueckbuchung'`. Mit Schalter `erstattung_korrektur` entsteht ein Korrekturbeleg mit Hinweis „Streit offen“. Plattform-Weg (Steuerfall) und Fremdwährung wie bei der Erstattung.
- Betrag: `amount.value` ohne Vorzeichen, sonst `seller_payable_breakdown.gross_amount.value`.
- Idempotenz (nach Gegenlesung 05.12. atomar): Dedup über `event.id` wie bisher. Die Beleg-ID von Erstattung und Rückbuchung kommt jetzt aus der Refund-ID (`dedupKey = paypal_rueck_<id>`, Schreiben mit `currentDocument.exists=false`). Melden `REFUNDED` und `REVERSED` dieselbe Refund-ID, wird nur einmal gebucht, auch bei gleichzeitiger Zustellung oder Abbruch vor dem Merker. Der Merker je Refund-ID spart nur den Lauf bis zum Schreiben. Alte Erstattungsbelege (ID aus `event.id`) schützt bei einer Wiederholung der `event.id`-Merker. Einziger Rest: Eine alte Erstattung, deren Beleg geschrieben wurde, deren `event.id`-Merker aber fehlt, würde bei einer Wiederholung neu gebucht. Das setzt einen Abbruch genau zwischen Beleg und Merker vor diesem Stand voraus.
- Unklare Fälle: Fehlt der Capture-Bezug oder ist der Status nicht COMPLETED, wird trotzdem gebucht, mit „zu prüfen: …“ und Weg im Buchungstext. Ohne Betrag ist kein Beleg möglich (`writeBelegAsAdmin` schreibt keinen 0-Beleg). Dann gibt es ein Fehlerprotokoll (`console.error`) und die Antwort 200 `ignored: rueckbuchung_ohne_betrag_zu_pruefen`, `event.id` wird nicht als verarbeitet markiert. **Rest:** Dieser Fall ist nur im Betreiber-Protokoll sichtbar, nicht in der App. Er ist fast theoretisch, weil ein Refund laut Schema `amount` trägt. Für einen Hinweis in der App wären eine App-Änderung oder ein Klärfall-Kanal nötig.
- Verhaltensänderung bei `REFUNDED`: Betrag und Felder wie vorher. Neu sind die Beleg-ID aus der Refund-ID und der Merker je Refund-ID (ein Lese- und ein Schreibzugriff). Die Rückfalltests gegen das Golden bee6c57 führen nur diese ID zurück (`test/paypal-rueck-golden.mjs`), der Inhalt ist byte-gleich.

Weitere Geld-Rück-Ereignisse beim PayPal-Weg (geprüft, nicht geändert):
- `PAYMENT.SALE.REFUNDED` und `.REVERSED` (v1, Abos): Der Weg bucht auch `PAYMENT.SALE.COMPLETED` nicht, deshalb ist keine Einnahme zu hoch.
- `CUSTOMER.DISPUTE.*`: Das Geld wird nur gehalten, die endgültige Umkehrung kommt als `REVERSED`. Wird weiter ignoriert.
- `PAYMENT.CAPTURE.DENIED` und `DECLINED`: Vorher wurde nichts gebucht, also kein Problem.
- `PAYMENT.REFUND.PENDING` und `.FAILED`: Es wird nur `REFUNDED` gebucht, kein Problem.

## 2. CopeCart

- `payment.charge_back`: Die IPN-Doku v1.6.7 nennt nur `payment.charged_back`. Die andere Schreibweise steht nur in einem WordPress-Plugin (Bericht Q). Weil die Doku sie nicht belegt, bucht sie **nicht**. Neu: Sie wird protokolliert.
- `payment.recurring.upcoming`: Bucht weiter nichts, die Antwort bleibt `OK`. Neu ist nur ein `console.warn` mit Ereignistyp und gekürzter Nutzer-ID für diesen Typ und für alle in der Doku nicht genannten Typen. Bekannte Typen ohne Buchung erzeugen kein Protokoll. Ob Folgeraten zusätzlich als `payment.made` kommen, bleibt offen (Support-Frage 2 in DC 3.5). Bis zur Antwort CopeCart-Webhook nicht einschalten.

## 3. Tests

- Neu: `test/paypal-rueckbuchung.test.mjs` mit 12 Tests, zuerst rot committet: Buchung, Dedup, gleichzeitige Zustellung, Abbruch vor dem Merker, Wiederholung alter Erstattung, REFUNDED/REVERSED mit gleicher und mit verschiedener Refund-ID, kein Bezug, Status PENDING, Betrag (Vorzeichen, `gross_amount`, fehlt), Korrekturbeleg mit Schalter, andere Ereignisse weiter ignoriert.
- `npm test`: 2926 bestanden, 0 fehlgeschlagen (ein todo-Test, wie im Bestand), DATEV-Teil 199/199, Testskripte 19/19.
- Vor dem Deploy nötig: Opus-Gegenlesung, weil der Fix Kunden betrifft.
