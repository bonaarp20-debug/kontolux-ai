// regel/plattformbericht-positivliste-daten.js (Stufe 3, B9, Worker-Kopie der App-Daten): die Positivliste der Zusatzspalten als DATEN (kein Code, keine Logik).
// Die gleichen Daten halten App (plattformbericht-positivliste-daten.js) und Worker; Wahrheit ist docs/plattformbericht-vertrag.md (Version 5). Ein Test vergleicht diese Daten mit den JSON-Bloecken des Vertrags (Tiefenvergleich).
// Quelle und Wahrheit: docs/plattformbericht-vertrag.md Abschnitt 4.2 (JSON-Block, Vertrag Version 5). Ein Test vergleicht diese Daten mit dem Block.
// Nur diese Spalten (neben den Profilrollen) werden aus einem Bericht gelesen; alles andere wird nur gezaehlt. Kein Code, keine Logik.
export const POSITIVLISTE = Object.freeze({
  "zusatz_version": 1,
  "max_schluessel": 40,
  "hinweis": "Schluessel = normierter Kopfname (normKopf, NFKC, ohne Formatzeichen), exakter Vergleich; Typen siehe 'typen'; jede Spalte, die hier nicht steht und keine Profilrolle ist, wird nicht gelesen",
  "typen": {
    "betrag": {
      "regex": "^-?[0-9]{1,12}([.][0-9]{1,10})?$",
      "filter": []
    },
    "datum": {
      "regex": "^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T][0-9]{2}:[0-9]{2}:[0-9]{2})?$",
      "filter": []
    },
    "id": {
      "regex": "^[A-Za-z0-9_.:-]{1,64}$",
      "filter": [
        "regex_email",
        "regex_iban_ganz"
      ]
    },
    "wert": {
      "regex": "^[A-Za-z0-9 _./-]{1,40}$",
      "filter": [
        "alle"
      ]
    },
    "text": {
      "max_zeichen": 80,
      "filter": [
        "alle"
      ]
    }
  },
  "profile": {
    "stripe_payout_itemized": {
      "nur_variante": "standard",
      "spalten": {
        "available_on": "datum",
        "available_on_utc": "datum",
        "automatic_payout_effective_at": "datum",
        "automatic_payout_effective_at_utc": "datum",
        "charge_created": "datum",
        "charge_created_utc": "datum",
        "fee_net_of_withheld_tax": "betrag",
        "exchange_rate": "betrag",
        "invoice_id": "id",
        "subscription_id": "id",
        "destination_payment_id": "id",
        "connected_account_id": "id",
        "connected_account_direct_charge_id": "id",
        "trace_id": "id",
        "payout_reference_token": "id",
        "payment_method_type": "wert",
        "card_brand": "wert",
        "card_funding": "wert",
        "card_network": "wert",
        "is_link": "wert",
        "is_managed_payments": "wert",
        "trace_id_status": "wert",
        "dispute_reason": "wert",
        "regulatory_tag": "wert",
        "country": "wert",
        "connected_account_country": "wert",
        "statement_descriptor": "text",
        "payout_statement_descriptor": "text",
        "product_ids": "text"
      },
      "pruefen_wenn_ungleich_null": []
    },
    "paypal_aktivitaet": {
      "nur_variante": "en",
      "spalten": {
        "shipping and handling amount": "betrag",
        "insurance amount": "betrag",
        "sales tax": "betrag",
        "tip": "betrag",
        "discount": "betrag",
        "installment amount": "betrag",
        "installment fee": "betrag",
        "credit transactional fee": "betrag",
        "credit promotional fee": "betrag",
        "campaign fee": "betrag",
        "campaign discount": "betrag",
        "receipt id": "id",
        "escrow id": "id",
        "payflow transaction id": "id",
        "sellerid": "id",
        "payment source": "wert",
        "payment source subtype": "wert",
        "transaction event code": "wert",
        "auction site": "wert",
        "protection eligibility": "wert",
        "authorization review status": "wert",
        "number of installments": "wert",
        "credit term": "wert",
        "credit offer type": "wert",
        "campaign discount currency": "wert",
        "decline code": "wert",
        "fastlane checkout transaction": "wert",
        "quantity": "wert",
        "closing date": "datum",
        "campaign name": "text",
        "coupons": "text",
        "special offers": "text"
      },
      "pruefen_wenn_ungleich_null": [
        "campaign fee",
        "credit transactional fee",
        "installment fee",
        "sales tax",
        "tip"
      ],
      "pruefspalten_andere_varianten": {
        "de": [
          "campaign fee",
          "credit transactional fee",
          "installment fee",
          "sales tax",
          "tip",
          "umsatzsteuer",
          "mehrwertsteuer",
          "steuer",
          "trinkgeld",
          "kampagnengebuehr",
          "ratenzahlungsgebuehr",
          "gebuehr fuer ratenzahlung",
          "kreditgebuehr",
          "transaktionsgebuehr fuer kredit"
        ]
      }
    }
  }
});
