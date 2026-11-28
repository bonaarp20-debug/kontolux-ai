// regel/plattformbericht-negativliste-daten.js (Stufe 3, B9, Worker-Kopie der App-Daten): die Negativliste und der Wertfilter als DATEN (kein Code, keine Logik).
// Die gleichen Daten halten App (plattformbericht-negativliste-daten.js) und Worker; Wahrheit ist docs/plattformbericht-vertrag.md (Version 5). Ein Test vergleicht diese Daten mit den JSON-Bloecken des Vertrags (Tiefenvergleich).
// Quelle und Wahrheit: docs/plattformbericht-vertrag.md Abschnitt 4.3 (JSON-Block, Vertrag Version 5). Ein Test vergleicht diese Daten mit dem Block.
// Seit Version 4 filtert die Liste keine Spalten mehr: Sie dient dem Wertfilter (artikel, rechnung_nr, Zusatzwerte) und der Pruefung im Test.
// Kein Code, keine Logik: die Anwendung steht in plattformbericht-negativliste.js. Beide Seiten (App und Worker) halten dieselben Daten.
export const NEGATIVLISTE = Object.freeze({
  "negativliste_version": 5,
  "rollen": {
    "stripe_payout_itemized": {
      "exakt": [
        "customer_email",
        "customer_name",
        "customer_id",
        "customer_description",
        "description"
      ],
      "praefix_ausser_suffix": [
        {
          "praefix": "customer_address_",
          "ausser": [
            "_country"
          ]
        },
        {
          "praefix": "customer_shipping_address_",
          "ausser": [
            "_country"
          ]
        },
        {
          "praefix": "card_address_",
          "ausser": [
            "_country"
          ]
        },
        {
          "praefix": "shipping_address_",
          "ausser": [
            "_country"
          ]
        }
      ],
      "praefix": [
        "payment_metadata[",
        "refund_metadata[",
        "transfer_metadata["
      ]
    },
    "paypal_aktivitaet": {
      "exakt": [
        "name",
        "absender e-mail-adresse",
        "absender",
        "empfaenger e-mail-adresse",
        "from email address",
        "to email address",
        "shipping address",
        "lieferadresse",
        "name der bank",
        "bankkonto",
        "tax id",
        "tax id type",
        "town/city",
        "ort",
        "plz",
        "zip/postal code",
        "state / province / region / territory / prefecture / republic",
        "bundesland",
        "address line 1",
        "address line 2 / district / neighborhood",
        "address status",
        "adresszeile 1",
        "adresszeile 2",
        "adresszusatz",
        "contact phone number",
        "telefonnummer",
        "buyer id",
        "kaeufer-id",
        "comment 1",
        "comment 2",
        "item details",
        "option 1 value",
        "option 2 value",
        "option 1 wert",
        "option 2 wert",
        "customer reference number",
        "custom number",
        "subject",
        "betreff",
        "note",
        "hinweis",
        "loyalty card number"
      ]
    }
  },
  "rollen_ausnahmen": {
    "paypal_aktivitaet": [
      {
        "kopf": "beschreibung",
        "muster": "freitext",
        "grund": "Deutsche Profilrolle typ (Transaktionsart): wird nur als art_roh normiert, gefiltert und auf 60 Zeichen gekuerzt gelesen, nie als Freitext uebertragen; mit einer echten Datei pruefen (B7, B20)"
      }
    ]
  },
  "muster_auf_normierten_kopf": {
    "hinweis": "gilt fuer jede Spalte, die keine Rolle des Profils ist; JavaScript-Syntax, ohne Flags; B = (^|[ _/.:-]) und E = ([ _/.:-]|[0-9]|$) sind unten ausgeschrieben; 'regex' laeuft auf dem normierten Kopf, 'regex_kompakt' auf dem kompakten (nur a-z0-9)",
    "ausser_immer": [
      "_country$",
      "^card_country$",
      "^card[ _]brand$",
      "^customer_facing_(amount|currency)$",
      "^card_(funding|network)$",
      "country code$"
    ],
    "verbotene_muster": [
      {
        "name": "mail",
        "regex": "mail"
      },
      {
        "name": "name",
        "regex": "(^|[ _/.:-])(name|namen)[0-9]*$",
        "ausser": [
          "^(product|produkt|item|artikel|plan|price|preis|tarif|campaign|kampagne|option [0-9])[ _/.:-]?(name|names|namen)$"
        ],
        "regex_kompakt": "buyername|kaeufername|payername|zahlername|customername|kundenname|recipientname|empfaengername|vorname|nachname|firstname|lastname|familienname|surname|accountholder|cardholder|karteninhaber|kontoinhaber"
      },
      {
        "name": "person",
        "regex": "(^|[ _/.:-])(buyer|payer|kaeufer|zahler|empfaenger|recipient|absender|sender|inhaber|holder)([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "personenwoerter",
        "regex": "(^|[ _/.:-])(tel|login|username|fullname|benutzername)([ _/.:-]|[0-9]|$)",
        "regex_kompakt": "fullname|username|benutzername|payerid|buyerid|empfaenger|auftraggeber|beguenstigt|kontaktperson|ansprechpartner|kreditkarte|cardnumber|kartennummer|wohnort|postfach|hausnummer|steuernummer|vatnumber|geburt|birth|whatsapp"
      },
      {
        "name": "kunde",
        "regex": "(^|[ _/.:-])(customer|kunde|kunden|client)([ _/.:-]|[0-9]|$)|(^|[ _/.:-])custom[ _/.:-]?number([ _/.:-]|[0-9]|$)",
        "regex_kompakt": "customerid|customerdescription|kundennummer|kundennr|customerreference"
      },
      {
        "name": "adresse",
        "regex": "address|adress|anschrift|strasse|street|(^|[ _/.:-])(plz|postleitzahl|postal|zip)([ _/.:-]|[0-9]|$)|postal ?code",
        "regex_kompakt": "shippingaddress|billingaddress|lieferadresse|rechnungsadresse"
      },
      {
        "name": "ort",
        "regex": "(^|[ _/.:-])(ort|stadt|city|town|gemeinde)([ _/.:-]|[0-9]|$)",
        "regex_kompakt": "towncity|stadtort"
      },
      {
        "name": "region",
        "regex": "(^|[ _/.:-])(state|province|region|territory|prefecture|republic|bundesland|provinz|kanton|county|bezirk)([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "telefon",
        "regex": "telefon|phone|mobil|fax|rufnummer|handy"
      },
      {
        "name": "bank",
        "regex": "bank|iban|(^|[ _/.:-])bic([ _/.:-]|[0-9]|$)|kontonummer|(^|[ _/.:-])blz([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "karte",
        "regex": "(^|[ _/.:-])(karte|card|kartennummer)([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "ip",
        "regex": "(^|[ _/.:-])ip([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "steuer_id",
        "regex": "steuer-?id|ust-?id|tax[ _]?id"
      },
      {
        "name": "freitext",
        "regex": "(^|[ _/.:-])(notiz|note|notes|betreff|subject|nachricht|message|comment|comments|kommentar|hinweis|bemerkung|anmerkung|memo|details|detail|beschreibung|description|verwendungszweck|freitext|wert|value)([ _/.:-]|[0-9]|$)"
      },
      {
        "name": "metadata",
        "regex": "metadata"
      }
    ]
  },
  "wertfilter": {
    "hinweis": "gilt fuer Zusatzwerte der Typen text und wert (alle Filter), fuer Zusatzwerte des Typs id (nur regex_email und regex_iban_ganz), fuer das Feld artikel (alle Filter) und fuer rechnung_nr (nur regex_email; Treffer: Feld wird verworfen und bleibt leer); NICHT fuer die Typen betrag und datum und NICHT fuer ref, bezug_ref, auszahlung_ref, objekt_ref; Treffer bei den Typen id und wert machen den Wert ungueltig (Feld weggelassen, gezaehlt), bei text und artikel wird der Treffer durch den Ersatz ersetzt; regex_iban_ganz (nur Typ id, gehoert nicht zu alle): trifft nur, wenn der GANZE Wert (ohne Randleerzeichen) passt und mit iban_pruefziffer die Pruefziffer mod 97 besteht (Leerzeichen ignoriert, Buchstaben A=10 bis Z=35, die ersten vier Zeichen ans Ende, Rest 1), damit zufaellige Plattform-IDs nie verworfen werden; eingabe_max_zeichen: jeder Wert wird vor allen Filtern auf die ersten 2000 Zeichen gekappt (Rest verworfen); telefon_ausnahme_ganzer_wert: passt der GANZE Wert (ohne Randleerzeichen) auf eines dieser Muster, laeuft regex_telefon auf diesen Wert nicht, alle anderen Filter laufen weiter",
    "ersatz": "[entfernt]",
    "regex_email": "[^\\s@<>\"']+@[^\\s@<>\"']+\\.[^\\s@<>\"']+",
    "regex_iban": "[A-Za-z]{2}[0-9]{2}(?:[ ]?[A-Za-z0-9]{4}){2,7}(?:[ ]?[A-Za-z0-9]{1,3})?",
    "regex_iban_ganz": "^[A-Za-z]{2}[0-9]{2}[A-Za-z0-9]{11,30}$",
    "iban_pruefziffer": "mod97",
    "regex_ziffern": "[0-9]{12,}",
    "regex_kartengruppen": "(?:[0-9]{4}[ -]){3}[0-9]{1,4}",
    "regex_telefon": "\\+?[0-9][0-9 ()/.-]{7,}[0-9]",
    "eingabe_max_zeichen": 2000,
    "telefon_ausnahme_ganzer_wert": [
      "^[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]{1,6})?)?( ?UTC|Z|[+-][0-9]{2}:?[0-9]{2})?)?$",
      "^[0-9]{1,2}[./][0-9]{1,2}[./][0-9]{4}$",
      "^-?[0-9]{1,11}[.,][0-9]{1,6}$",
      "^-?[0-9]{1,3}([.][0-9]{3})+,[0-9]{1,6}$",
      "^-?[0-9]{1,3}(,[0-9]{3})+[.][0-9]{1,6}$"
    ]
  }
});
