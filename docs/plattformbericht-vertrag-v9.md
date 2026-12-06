vertrag_version: 9
basis_version: 8
sha256_inhalt: 30bdf04e34f8e733ebc5ce5c2cf2bf8c02f4f288504f2c9feb16155b04016ca0
stand: 2026-12-06

# Datenvertrag Bericht-Import, Ergänzung Version 9 (Etsy-Monatsabrechnung, Steuerprofil-Register)

Verbindlich für Worker (`POST /plattformbericht`) und App (Parser, Bericht-Import). Diese Datei liegt mit gleichem Inhalt in beiden Repos (`docs/plattformbericht-vertrag-v9.md`). Sie ist **additiv** zu Version 6 (`docs/plattformbericht-vertrag.md`), 7 und 8; diese bleiben unverändert und gelten weiter. Sie enthält keinen Code. Herkunft: `docs/roadmap-endspurt/16-etsy-entwurf.md` (Phase 1), Rechtsfragen `16-etsy-rechtsfragen.md`. Rechenhilfe, keine Steuer- oder Rechtsberatung.

**Nummer:** `08-markt-bauplan.md` hatte „Version 9“ für das Paket M0 (Spaltenzuordnung, neue Zeilenarten, volles Register) vorgesehen. M0 ist nicht gebaut; es wird **Version 10**. Diese Ergänzung nimmt nur Etsy auf und legt das Register mit einem Eintrag an.

## 1. Etsy in der Tabelle der ungeprüften Profile (Vertrag 4.9)

1. Die Tabelle der ungeprüften Profile (Version 6, 4.9) wird um den Eintrag `etsy` des Datenblocks (Abschnitt 3, `profile`) ergänzt. Für `etsy` gilt **alles aus 4.9 unverändert**: Formprüfung kennt die Plattform nur mit dem Schalter `bericht_import_ungeprueft` (zusätzlich zu `bericht_import`; beide unter `BERICHT_NUR_TESTKONTEN`), Pflichtfelder `pruefstufe`/`kopf_quelle` gleich der Tabelle, Opt-in `ungeprueft_hinweis_bestaetigt` mit Fassung `bericht-ungeprueft-v1` vor jeder Aktion außer `einstellungen`, Kennzeichnung „zu prüfen“, Doppelerfassung (Weg 2), Korrektur ohne Schalter.
2. **Kopfherkunft `dritt` → `nur_vorschau: true`** (Regel O29): `buchen` ist 403 `NUR_VORSCHAU`. `vorschau` ist erlaubt.
3. **Positivliste der Zusatzspalten: leer.** Jeder Schlüssel in `zusatz` ist `SCHLUESSEL_UNBEKANNT`. Title, Info (außer der Bestellnummer als `objekt_ref`, nur Ziffern) und Tax Details verlassen den Browser nie.
4. Die Zeilenform ist die von Version 6, Abschnitt 2. Zusätzlich für Etsy (Parser, App): `zeit_utc` ist 12:00 Uhr Berliner Zeit des Kalendertags der Datei (die Datei nennt nur den Tag); `ref` ist `et_` + 32 Hex (Hash, Abschnitt 4.9 `ref_aus`); Auszahlungszeilen haben `art: 'auszahlung'`, `brutto_cent = netto_cent < 0`, `gebuehr_cent: 0`, `auszahlung_ref = ref` (Betrag aus dem Titel, nur lokal gelesen).
5. **Anbieterland:** Das Register führt für `etsy_monatsabrechnung` das Land `IE` (Etsy Ireland UC, Kennzeichen [Doku]). Der Plan (`ANBIETER_LAND`) bleibt in dieser Version **unverändert** (nur Stripe `IE`, PayPal `LU`): Eine bestätigte Steuerart `RC_13B_EU` zeigt bei Etsy in der Vorschau `ANBIETER_LAND_FEHLT` wie bei den fünf Profilen der Version 6. Das Land aus dem Register wird erst mit der Buchen-Freigabe (eigene Version) in den Plan übernommen; vorher bucht Etsy ohnehin nicht (1.2).
6. Regeln (Vertrag 5): wie bei jedem Profil; `ART_UNBEKANNT` (z. B. `tax`, `payment`, Versandetiketten) ordnet der Nutzer zu.

## 2. Steuerprofil-Register (Daten)

Je Plattform ein Eintrag (`regel/plattform-steuerprofile-daten.js` in beiden Repos, gleicher Inhalt wie Abschnitt 3, `steuerprofile`). Felder wie `08-markt-bauplan.md` 3.1: `vertragspartner`, `auszahlender`, `rolle`, `einnahme_werte` (nur Werte aus Version 8), `gebuehr_vorschlag` (**nie vorausgewählt**, `vorausgewaehlt: null`; der Nutzer bestätigt anhand der Gebührenrechnung), `zufluss`, `oss_relevant`, `warnungen[]`, `weg`, `quellen[]`. Ein Land gilt nur mit Kennzeichen `Doku` oder `Gesetz`. Das Register ändert in dieser Version **keine** Steuerwirkung (auch das Anbieterland noch nicht, 1.5).

## 3. Datenblock

```json
{
  "profile_v9_version": 1,
  "profile": {
    "etsy": {
      "profil_id": "etsy_monatsabrechnung",
      "anzeige": "Etsy",
      "profil_version": 1,
      "pruefstufe": "ungeprueft",
      "kopf_quelle": "dritt",
      "wiederverkaeufer": false,
      "nur_vorschau": true,
      "positivliste": {
        "nur_variante": "en",
        "spalten": {},
        "pruefen_wenn_ungleich_null": []
      }
    }
  },
  "steuerprofile": {
    "etsy": {
      "plattform": "etsy",
      "profil_id": "etsy_monatsabrechnung",
      "vertragspartner": {
        "name": "Etsy Ireland UC",
        "land": "IE",
        "kennz": "Doku",
        "quelle": "https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL"
      },
      "auszahlender": {
        "name": "Etsy Payments Ireland Limited",
        "land": "IE",
        "kennz": "Doku",
        "quelle": "https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL"
      },
      "rolle": "vermittler",
      "einnahme_werte": {
        "regel": [
          "DE_19",
          "DE_7",
          "OFFEN"
        ],
        "ku": [
          "KU",
          "OFFEN"
        ]
      },
      "gebuehr_vorschlag": {
        "vorausgewaehlt": null,
        "mit_ust_idnr": "RC_13B_EU",
        "ohne_ust_idnr": "DE_UST_AUSGEWIESEN_NUR_LAUT_RECHNUNG",
        "sonst": "UNKLAR",
        "anbieter_land": "IE"
      },
      "zufluss": "zeile",
      "oss_relevant": true,
      "warnungen": [
        "gebuehr_rechnung_usd",
        "ku_ohne_ust_idnr_13b",
        "digitale_artikel_ust_etsy",
        "kein_kaeuferland",
        "zeitzone_unbelegt"
      ],
      "weg": "bericht",
      "quellen": [
        {
          "url": "https://help.etsy.com/hc/en-us/articles/360040584433-How-VAT-Is-Collected-on-Seller-Fees",
          "abgerufen": "2026-12-06",
          "kennz": "Doku"
        },
        {
          "url": "https://help.etsy.com/hc/en-gb/articles/115015587567-How-VAT-Works-on-Digital-Items",
          "abgerufen": "2026-12-06",
          "kennz": "Doku"
        },
        {
          "url": "https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL",
          "abgerufen": "2026-12-06",
          "kennz": "Doku"
        }
      ]
    }
  }
}
```

## 4. Nicht Teil dieser Version

Buchen für Etsy (erst nach einer echten Datei: `kopf_quelle` mindestens `teils_offiziell`, neue `profil_version`), Käuferland/OSS aus der Bestell-CSV, digitale Artikel (Etsy führt die USt ab), Spaltenzuordnung durch den Nutzer (Version 10), weitere Register-Einträge.
