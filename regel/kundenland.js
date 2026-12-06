// regel/kundenland.js: Länderliste für den Klärweg „Kundenland angeben“ (Welle A, B2, 06.12.2026; Schnittstelle docs/roadmap-endspurt/13-schnittstelle-kundenland.md im App-Repo).
// Der Nutzer wählt das Land seines Kunden, wenn die Plattform keines übermittelt hat. Kontolux rät nie (nicht aus Währung oder Karte). Rein, ohne Netz.
// LAENDER: ISO 3166-1 alpha-2 (249 Codes) plus XK (Kosovo, von Zahlungsanbietern benutzt). Nicht enthalten: XI (Nordirland, im Kern ungeklärt), EL (Code der USt-IdNr., Land ist GR),
// UK (Land ist GB), IC/EA (keine ISO-Ländercodes). Die Lage kommt aus dem Kern (EU_LAENDER über istEuLand): Sondergebiete mit eigenem ISO-Code (AX, GP, GF, MQ, RE, YT, BL, MF) sind dort Drittland.
import { istEuLand } from '../steuerkern/index.js';

export const LAENDER = Object.freeze([
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ',
  'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ',
  'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ',
  'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET',
  'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
  'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY',
  'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
  'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT',
  'JE', 'JM', 'JO', 'JP',
  'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
  'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY',
  'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ',
  'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ',
  'OM',
  'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY',
  'QA',
  'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ',
  'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ',
  'UA', 'UG', 'UM', 'US', 'UY', 'UZ',
  'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU',
  'WF', 'WS',
  'XK',
  'YE', 'YT',
  'ZA', 'ZM', 'ZW',
]);
const MENGE = new Set(LAENDER);
export const KUNDENLAND_FORM = /^[A-Z]{2}$/;

// 'inland' (DE), 'eu' (anderer Mitgliedstaat, MC = FR), 'drittland' oder null (kein Code der Liste, ungeklärt). Nur Großbuchstaben (die Form prüft der Aufrufer).
export function kundenlandLage(code) {
  if (typeof code !== 'string' || !KUNDENLAND_FORM.test(code) || !MENGE.has(code)) return null;
  if (code === 'DE') return 'inland';
  const eu = istEuLand(code);
  if (eu === null) return null;
  return eu ? 'eu' : 'drittland';
}
