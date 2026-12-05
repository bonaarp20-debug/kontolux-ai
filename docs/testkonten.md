# Testkonten (Phase 3, Live-Test der Plattformen)

Worker-Secret `WEBHOOK_TESTKONTEN`: kommagetrennte Kontolux-UIDs. Fehlt es oder ist es leer, ist niemand Testkonto.
Nur für diese Konten nimmt der Worker **echte Testmodus-Ereignisse** der Plattformen an, prüft sie voll (Signatur bzw. Abruf über die
Test-API der Plattform) und bucht sie wie echte. Alle anderen Konten: unverändert, Testereignisse werden weiter verworfen.

- Test-Belege beginnen in Name und Buchungstext mit `TEST · ` (im Belegarchiv nach „TEST“ suchen, danach löschen).
- `WEBHOOK_TESTMODUS` (alte, globale Variable mit Abkürzungen) wird dafür **nicht** gebraucht und bleibt aus.
- Wirkt erst, wenn der Worker-Stand mit dieser Änderung deployt ist.

## Secret setzen / löschen (im Ordner KontoluxWorker)

```sh
npx wrangler secret put WEBHOOK_TESTKONTEN      # fragt den Wert ab: UID1,UID2 (keine Leerzeichen nötig)
npx wrangler secret delete WEBHOOK_TESTKONTEN   # nach dem Test: niemand ist mehr Testkonto
```

Die UID steht in der Firebase-Konsole unter Authentication → Users (Spalte „User UID“).
Hinweis: `secret put`/`delete` aktiviert den Wert sofort im laufenden Worker (kein eigenes Deploy nötig).

## PayPal (Sandbox)

Weg: Sandbox-Ereignisse (Zertifikat von `api.sandbox.paypal.com`) eines Testkontos werden gegen `api-m.sandbox.paypal.com` geprüft
(Token + `verify-webhook-signature`), der Order-Abruf (Kundenland) läuft ebenfalls gegen die Sandbox. Live-Ereignisse des Testkontos
gehen wie bisher gegen `api-m.paypal.com`.

**PayPal ist pausiert.** Für das Testkonto `integration_paypal` per Kontenliste freigeben (Firestore `config/features`:
`features.integration_paypal = "an"` und `features_konten.integration_paypal = [UID]`), sonst antwortet der Worker 503.

### Im PayPal-Entwicklerportal (developer.paypal.com) – Menüwege ungeprüft
1. Oben auf **Sandbox** stellen. *(ungeprüft)*
2. **Apps & Credentials → Create App** (Typ Merchant), Client ID und Secret notieren. *(ungeprüft)*
3. In der App **Add Webhook**: URL = die PayPal-Webhook-URL aus Kontolux (Einstellungen → Integrationen → PayPal). *(ungeprüft)*
4. Ereignisse genau diese drei abonnieren:
   - `PAYMENT.CAPTURE.COMPLETED` (Zahlung → Einnahme)
   - `PAYMENT.CAPTURE.REFUNDED` (Erstattung → Ausgabe)
   - `PAYMENT.CAPTURE.REVERSED` (Rückbuchung → Ausgabe)
5. Die **Webhook ID** des angelegten Webhooks notieren.
6. **Testing Tools → Sandbox Accounts**: ein Personal-Konto (Käufer) mit Login ansehen. *(ungeprüft)*

Nicht den **Webhooks Simulator** nutzen: Simulator-Ereignisse sind nicht echt signiert, Kontolux lehnt sie ab (400).

### In Kontolux (Testkonto)
Einstellungen → Integrationen → PayPal: **Sandbox**-Client-ID, -Secret und Sandbox-Webhook-ID eintragen, MwSt-Satz wählen, einschalten.

### Capture und Erstattung in der Sandbox erzeugen (Orders API v2)
Werte selbst einsetzen; nichts davon in Dateien speichern.

```sh
SB=https://api-m.sandbox.paypal.com
# 1. Token
TOKEN=$(curl -s -u "$CLIENT_ID:$CLIENT_SECRET" -d grant_type=client_credentials $SB/v1/oauth2/token | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
# 2. Order anlegen (Betrag brutto, EUR)
curl -s -X POST $SB/v2/checkout/orders -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"intent":"CAPTURE","purchase_units":[{"custom_id":"Kontolux-Test-1","amount":{"currency_code":"EUR","value":"11.90"}}]}'
#    Antwort: "id" (ORDER_ID) und ein Link mit "rel":"approve" (bzw. "payer-action")
# 3. Approve-Link im Browser öffnen, mit dem Sandbox-Käuferkonto anmelden und zustimmen
# 4. Capture -> Webhook PAYMENT.CAPTURE.COMPLETED; Antwort enthält purchase_units[0].payments.captures[0].id (CAPTURE_ID)
curl -s -X POST $SB/v2/checkout/orders/$ORDER_ID/capture -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json'
# 5. Erstattung -> Webhook PAYMENT.CAPTURE.REFUNDED (leerer Body = voll, sonst Teilbetrag)
curl -s -X POST $SB/v2/payments/captures/$CAPTURE_ID/refund -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"amount":{"value":"5.00","currency_code":"EUR"}}'
```

Erwartung: je Ereignis ein Beleg `TEST · PayPal…` (Einnahme 11,90 €, Ausgabe 5,00 € „PayPal-Rückerstattung“), Karte zeigt Empfang.
`PAYMENT.CAPTURE.REVERSED` (Streitfall) lässt sich in der Sandbox nicht einfach auslösen; geprüft durch Tests.
