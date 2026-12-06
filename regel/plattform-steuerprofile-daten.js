// regel/plattform-steuerprofile-daten.js (Zweig etsy, 06.12.2026): Steuerprofil-Register des Berichtsimports (08-markt-bauplan 3.1), zuerst NUR Etsy. DATEN, keine Logik.
// Liegt mit gleichem Inhalt in App und Worker (je ein Test vergleicht mit dem JSON-Block im Vertrag plattformbericht-vertrag-v9.md, Abschnitt 3).
// Rechenhilfe, keine Steuerberatung. Begründungen und Quellen: docs/roadmap-endspurt/16-etsy-rechtsfragen.md.
// Grundsatz: nichts vorausgewählt (vorausgewaehlt: null); der Nutzer bestätigt die Gebühren-Steuerart anhand der Etsy-Gebührenrechnung (VAT invoice) des Monats.
export const ETSY_STEUERPROFIL = Object.freeze({
  plattform: 'etsy',
  profil_id: 'etsy_monatsabrechnung',
  vertragspartner: Object.freeze({ name: 'Etsy Ireland UC', land: 'IE', kennz: 'Doku', quelle: 'https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL' }),
  auszahlender: Object.freeze({ name: 'Etsy Payments Ireland Limited', land: 'IE', kennz: 'Doku', quelle: 'https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL' }),
  // physische Ware: der Händler verkauft selbst an den Käufer (Etsy ist Vermittler); digitale Artikel: Etsy führt die USt ab (Leistungskette offen, R3) -> nur OFFEN
  rolle: 'vermittler',
  einnahme_werte: Object.freeze({ regel: Object.freeze(['DE_19', 'DE_7', 'OFFEN']), ku: Object.freeze(['KU', 'OFFEN']) }),
  gebuehr_vorschlag: Object.freeze({
    vorausgewaehlt: null,
    // laut Etsy-Hilfe (360040584433): Verkäufer in der EU außer Irland MIT USt-IdNr. -> keine USt, Rechnung "not charged" -> RC_13B_EU (auch beim Kleinunternehmer);
    // OHNE USt-IdNr. -> Etsy berechnet USt auf die Gebühren -> DE_UST_AUSGEWIESEN nur, wenn die Rechnung deutsche USt ausweist; sonst UNKLAR
    mit_ust_idnr: 'RC_13B_EU', ohne_ust_idnr: 'DE_UST_AUSGEWIESEN_NUR_LAUT_RECHNUNG', sonst: 'UNKLAR',
    anbieter_land: 'IE',
  }),
  zufluss: 'zeile',
  oss_relevant: true,
  warnungen: Object.freeze([
    'gebuehr_rechnung_usd',          // die Gebührenrechnung lautet auf USD (Etsy-Hilfe): Umrechnung für die Steuer klären
    'ku_ohne_ust_idnr_13b',          // Kleinunternehmer ohne USt-IdNr.: Etsy berechnet USt, rechtlich kann trotzdem § 13b greifen (R2)
    'digitale_artikel_ust_etsy',     // digitale Artikel: Etsy führt USt ab und zieht sie vor der Gutschrift ab (R3)
    'kein_kaeuferland',              // die Monatsabrechnung nennt kein Käuferland: Auslandsverkäufe und OSS nicht erkennbar (R4)
    'zeitzone_unbelegt',             // Datum ohne Uhrzeit, Zeitzone von Etsy unbelegt
  ]),
  weg: 'bericht',
  quellen: Object.freeze([
    Object.freeze({ url: 'https://help.etsy.com/hc/en-us/articles/360040584433-How-VAT-Is-Collected-on-Seller-Fees', abgerufen: '2026-12-06', kennz: 'Doku' }),
    Object.freeze({ url: 'https://help.etsy.com/hc/en-gb/articles/115015587567-How-VAT-Works-on-Digital-Items', abgerufen: '2026-12-06', kennz: 'Doku' }),
    Object.freeze({ url: 'https://help.etsy.com/hc/en-gb/articles/25021886246935-What-is-EPIL', abgerufen: '2026-12-06', kennz: 'Doku' }),
  ]),
});

export const STEUERPROFILE = Object.freeze({ etsy: ETSY_STEUERPROFIL });
// Sitzland des Anbieters je Profil aus dem Register (für ANBIETER_LAND des Plans; nur Einträge mit belegtem Land, kennz Doku oder Gesetz).
export const ANBIETER_LAND_REGISTER = Object.freeze(Object.fromEntries(Object.values(STEUERPROFILE)
  .filter((p) => p.vertragspartner && ['Doku', 'Gesetz'].includes(p.vertragspartner.kennz) && /^[A-Z]{2}$/.test(p.gebuehr_vorschlag.anbieter_land || ''))
  .map((p) => [p.profil_id, p.gebuehr_vorschlag.anbieter_land])));
