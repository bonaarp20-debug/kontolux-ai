// regel/plattformbericht-profile-v6-daten.js: Datenvertrag Version 6, Abschnitt 4.9: die fünf Berichtsprofile Shopify, Mollie, SumUp, Digistore24 und CopeCart als DATEN (kein Code).
// Alle fünf sind "ungeprueft" (Prüfstufe) und stehen hinter dem Schalter bericht_import_ungeprueft (Standard aus). Ein Test vergleicht diese Datei mit dem JSON-Block 4.9 des Vertrags
// (Tiefenvergleich) und mit der Kopie in der App (PROFILE_5, POSITIVLISTE_5_PROFILE); beide müssen gleich bleiben.
// Die Positivliste der Zusatzspalten (Vertrag 4.2, Version 5: nur Stripe und PayPal) bleibt unverändert; die fünf Einträge hier gelten NUR für die fünf Profile und nur mit der Freigabe.
// wiederverkaeufer: die Plattform kauft und verkauft weiter (Beleg ist die Gutschrift); nur_vorschau: der Worker bucht nie (NUR_VORSCHAU), bis eine echte Datei vorliegt: gilt bei Wiederverkäufern und bei Kopfherkunft dritt oder vermutet (ein Test hält das konsistent).
// Kopfherkunft (kopf_quelle): 'offiziell' (Spaltennamen in der Anbieter-Doku), 'teils_offiziell', 'dritt' (Drittquelle, nicht selbst gelesen), 'vermutet' (keine Quelle).
export const PROFILE_V6 = Object.freeze({
  shopify: {
    profil_id: 'shopify_zahlungen', anzeige: 'Shopify', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'offiziell', wiederverkaeufer: false, nur_vorschau: false,
    positivliste: {
      nur_variante: 'en',
      spalten: { 'card brand': 'wert', 'payout status': 'wert', 'payout date': 'datum', 'available on': 'datum', checkout: 'id', vat: 'betrag', gst: 'betrag', 'effective fee': 'betrag' },
      pruefen_wenn_ungleich_null: ['vat', 'gst'],
    },
  },
  mollie: {
    profil_id: 'mollie_abrechnung', anzeige: 'Mollie', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'teils_offiziell', wiederverkaeufer: false, nur_vorschau: false,
    positivliste: { nur_variante: 'en', spalten: { 'payment method': 'wert' }, pruefen_wenn_ungleich_null: [] },
  },
  sumup: {
    profil_id: 'sumup_transaktionen', anzeige: 'SumUp', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'dritt', wiederverkaeufer: false, nur_vorschau: true,
    positivliste: {
      nur_variante: 'en',
      spalten: { 'payment type': 'wert', 'entry mode': 'wert', 'payout date': 'datum', 'tip amount': 'betrag', 'vat amount': 'betrag' },
      pruefen_wenn_ungleich_null: ['tip amount', 'vat amount'],
    },
  },
  digistore24: {
    profil_id: 'digistore24_bericht', anzeige: 'Digistore24', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'vermutet', wiederverkaeufer: true, nur_vorschau: true,
    positivliste: { nur_variante: 'en', spalten: {}, pruefen_wenn_ungleich_null: [] },
  },
  copecart: {
    profil_id: 'copecart_bericht', anzeige: 'CopeCart', profil_version: 1, pruefstufe: 'ungeprueft', kopf_quelle: 'teils_offiziell', wiederverkaeufer: true, nur_vorschau: true,
    positivliste: { nur_variante: 'en', spalten: { 'order count': 'wert' }, pruefen_wenn_ungleich_null: [] },
  },
});

// Fassungen des Hinweises "ungeprüftes Profil" (Opt-in, Vertrag 6.3 und 7.1). Feste Liste, wie ERINNERUNG_FASSUNGEN.
export const UNGEPRUEFT_FASSUNGEN = Object.freeze(['bericht-ungeprueft-v1']);
export const PRUEFSTUFEN = Object.freeze(['ungeprueft', 'geprueft']);
export const KOPF_QUELLEN = Object.freeze(['offiziell', 'teils_offiziell', 'dritt', 'vermutet']);

// abgeleitet (kein eigener Inhalt): plattform -> profil_id, profil_id -> Eintrag, Positivliste je profil_id
export const PLATTFORMEN_V6 = Object.freeze(Object.fromEntries(Object.entries(PROFILE_V6).map(([p, d]) => [p, d.profil_id])));
export const PROFIL_V6_NACH_ID = Object.freeze(Object.fromEntries(Object.entries(PROFILE_V6).map(([p, d]) => [d.profil_id, { plattform: p, ...d }])));
export const POSITIVLISTE_V6_PROFILE = Object.freeze(Object.fromEntries(Object.values(PROFILE_V6).map((d) => [d.profil_id, d.positivliste])));
