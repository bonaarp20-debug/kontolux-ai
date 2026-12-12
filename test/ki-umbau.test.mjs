// KI-Umbau 09.12.2026 (docs/reports/ki-bot/01-03): Cache-Aufteilung, reine Wissensbasis, Testkonto-Funktionen je Konto, Kontenliste der Prompt-Features,
// Steuer-Korrekturen aus dem Steuerwissen-Bericht.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kiPromptTeile, kiWissensbasisAuspacken, detectRequiredModules } from '../worker.js';
import { kiFeatureStand, kiFeatureStandKonto, kiZustimmungCacheLeeren, kiTestFunktionenText, kiFunktionenStandText, KI_FEATURES_AUS, KI_FEATURES_AN } from '../regel/prompts.js';
import { configBereinigen, configFuerKonto } from '../regel/gemeinsam.js';
import { ZUSAMMENSTELLUNGEN } from './prompt-messung.mjs';

const T = kiPromptTeile();
const DATEI = JSON.parse(readFileSync(new URL('../steuerrecht_de.json', import.meta.url), 'utf8'));

test('Wissensbasis: der Bot bekommt nur das Feld inhalt (kein JSON mit wörtlichen \\n), anderer Text bleibt byte-gleich', () => {
  const roh = JSON.stringify(DATEI); // so speichert /admin/seed-steuerrecht die Datei
  assert.ok(roh.includes('\\n'));
  const aus = kiWissensbasisAuspacken(roh);
  assert.equal(aus, DATEI.inhalt.trim());
  assert.ok(!aus.includes('\\n') && !aus.includes('"version"'));
  for (const t of ['# Reiner Text\n- a', '{kaputt', '{"version":"x"}', '', null]) assert.equal(kiWissensbasisAuspacken(t), t);
  const kb = T.systemBloecke('', aus, '')[0].text;
  assert.ok(kb.startsWith('## DEUTSCHES STEUERRECHT FÜR SELBSTSTÄNDIGE\nStand '), 'keine doppelte Überschrift');
});

test('Cache: Steuerrecht, Kern, euer und Rest sind eigene Blöcke (höchstens 4 Breakpoints), Text byte-gleich zum verbundenen Prompt', () => {
  for (const [name, mods] of Object.entries(ZUSAMMENSTELLUNGEN)) {
    for (const stand of [KI_FEATURES_AUS, KI_FEATURES_AN]) {
      const teile = T.teile(mods, stand);
      const bl = T.systemBloecke('DYN', 'KB', teile);
      assert.ok(bl.filter((b) => b.cache_control).length <= 4, name);
      assert.equal(bl.at(-1).text, 'DYN');
      assert.ok(!bl.at(-1).cache_control, 'dynamischer Block ohne Breakpoint');
      assert.equal(bl.slice(1, -1).map((b) => b.text).join(''), T.bauen(mods, stand), name);
      for (const b of bl.slice(0, -1)) assert.deepEqual(b.cache_control, { type: 'ephemeral', ttl: '1h' });
    }
  }
  // Gemeinsamer Präfix: der Kern ist in jeder Kombination derselbe, euer in jeder Kombination mit euer
  const kern = new Set(Object.values(ZUSAMMENSTELLUNGEN).map((m) => T.teile(m, KI_FEATURES_AN)[0]));
  assert.equal(kern.size, 1);
  const euer = new Set(Object.values(ZUSAMMENSTELLUNGEN).filter((m) => m.includes('euer')).map((m) => T.teile(m, KI_FEATURES_AN)[1]));
  assert.equal(euer.size, 1);
  assert.ok([...euer][0].startsWith('## EINZIGE QUELLE DER WAHRHEIT'));
  // Ohne Angabe (/image, /document): Teile des Datei-Prompts
  assert.equal(T.systemBloecke('D', 'K').length, 2 + T.teile(detectRequiredModules('', null, true)).length);
});

test('Testkonto-Funktionen: nur wenn der Schalter für DIESES Konto an ist, nur im dynamischen Teil', () => {
  const cfg = configBereinigen({ kern_max: 'an', features: { klaerungsdialog: 'an', klaerung_fremd: 'an', elster_dateien: 'an', elster_zm_datei: 'an', bericht_lesen: 'an', bericht_import: 'an', ust_jahreserklaerung: 'an' },
    features_konten: { klaerungsdialog: ['testkontoABC1'], klaerung_fremd: ['testkontoABC1'], elster_dateien: ['testkontoABC1'], elster_zm_datei: ['testkontoABC1'], ust_jahreserklaerung: ['testkontoABC1'] } });
  const test1 = kiTestFunktionenText(configFuerKonto(cfg, 'testkontoABC1'));
  for (const p of ['„Beleg klären“', '„Fremdwährung klären“', '„Datei für die Zusammenfassende Meldung“', '„Umsatzsteuer-Jahreserklärung {Jahr}“', '„Angaben für ELSTER-Dateien“', 'übermittelt nichts']) assert.ok(test1.includes(p), p);
  assert.ok(!test1.includes('Auszahlungsbericht'), 'Bericht-Schalter ohne eigene Kontenliste bleibt aus (BERICHT_NUR_TESTKONTEN)');
  assert.equal(kiTestFunktionenText(configFuerKonto(cfg, 'kundeXYZ12345')), '', 'fremdes Konto: nichts');
  assert.equal(kiTestFunktionenText(null), '', 'Konfiguration nicht lesbar: nichts');
  assert.equal(kiTestFunktionenText(configBereinigen({ kern_max: 'an', features: {} })), '', 'fehlende Namen = aus');
  // Kassen-Rückgabe nur mit Kassenbuch
  const k = configBereinigen({ kern_max: 'an', features: { kasse: 'an', kasse_retoure: 'an' } });
  assert.ok(!kiTestFunktionenText(k, KI_FEATURES_AUS).includes('Rückgabe'));
  assert.ok(kiTestFunktionenText(k, { ...KI_FEATURES_AUS, kasse: true }).includes('„Rückgabe aus früherem Tag“'));
  // dynamischer Block: angehängt; statischer Block: nie
  const dyn = T.dynamisch('Profil', '09.12.2026', null, false, null, test1);
  assert.ok(dyn.endsWith(test1) && dyn.includes('## AKTUELLE NUTZERDATEN'));
  assert.equal(T.dynamisch('Profil', '09.12.2026'), T.dynamisch('Profil', '09.12.2026', null, false, null, ''));
  assert.ok(!T.bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools'], KI_FEATURES_AN).includes('Beleg klären'));
});

test('Kontenliste für die globalen Prompt-Features (heute: ausland) gilt je Konto', async () => {
  const roh = { kern_max: 'an', features: { ausland: 'an', zahlung: 'an' }, features_konten: { ausland: ['testkontoABC1'] } };
  const stand = kiFeatureStand(roh);
  assert.equal(stand.ausland, true);
  assert.deepEqual(stand.ki_konten, { ausland: ['testkontoABC1'] });
  assert.equal(kiFeatureStand({ kern_max: 'an', features: { ausland: 'an' } }).ki_konten, undefined, 'ohne Liste wie bisher');
  const lauf = async (uid) => {
    kiZustimmungCacheLeeren();
    const liste = { documents: [{ name: `projects/p/databases/(default)/documents/users/${uid}/agb_zustimmung/z`, fields: { version: { stringValue: '2026-11-25-1' } } }] };
    return kiFeatureStandKonto({ uid, stand, tokenFn: async () => 't', fetchFn: async () => new Response(JSON.stringify(liste), { status: 200 }), jetzt: 1 });
  };
  const auf = await lauf('testkontoABC1');
  const ab = await lauf('kundeXYZ12345');
  assert.equal(auf.ausland, true);
  assert.equal(ab.ausland, false, 'nicht auf der Liste: aus');
  assert.equal(ab.zahlung, true, 'Funktionen ohne Liste unverändert');
  kiZustimmungCacheLeeren();
});

test('Funktionen des Stands im Kern: Knöpfe nur, wenn freigeschaltet', () => {
  assert.equal(kiFunktionenStandText(KI_FEATURES_AUS), '');
  const an = kiFunktionenStandText(KI_FEATURES_AN);
  for (const p of ['„Zahlung erfassen“', '„Korrigieren“', '„E-Rechnung einlesen“', 'Wie soll dein Kauf zählen?', 'Kassenbuch']) assert.ok(an.includes(p), p);
  assert.ok(!T.bauen([], KI_FEATURES_AUS).includes('„Zahlung erfassen“'));
  assert.ok(T.bauen([], KI_FEATURES_AN).includes(an));
  assert.ok(!kiFunktionenStandText({ ...KI_FEATURES_AUS, kasse: true }).includes('Zahlung erfassen'));
});

test('Funktionsbericht 01: falsche Wege und Namen sind weg, neue Wege da', () => {
  const alles = T.bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools'], KI_FEATURES_AN);
  for (const alt of ['Finanzkalender (📅)', '+ Button im Finanzkalender', 'Tab "Abschlüsse"', 'Tab "Angebote"', 'Tab Zeiten', 'Tab "Sammelbelege"', 'DATEV-Import: Buchungsstapel-CSV aus anderen',
    'Belegarchiv (📥)', 'alle eigenen Daten als JSON', '(Einstellungen → Exporte)', 'Dann speichere ich sie als Tageseinnahme', 'im App-Bereich "Integrationen"', 'einheitlich je Jahr)']) {
    assert.ok(!alles.includes(alt), alt);
  }
  for (const neu of ['Leiste: Start | Chat | Belege & Geld | Rechnungen & Kunden | Steuern', '„Datei auswählen …“', 'keinen Import aus anderen Buchhaltungsprogrammen außer dem DATEV-Buchungsstapel', '„Alle meine Daten exportieren“ (ZIP)', '90 Tage', '„Umsatzsteuer-Voranmeldung anzeigen“',
    '„Steuerprofil bestätigen“', '„Belegpaket (ZIP)“', 'SumUp', 'Konto › Verbindungen & Import']) {
    assert.ok(alles.includes(neu), neu);
  }
});

test('Steuerwissen-Bericht 02: Korrekturen in Prompt und Wissensbasis', () => {
  const alles = T.bauen(['steuer', 'euer', 'rechnungen', 'integrationen', 'tools'], KI_FEATURES_AN);
  const kb = DATEI.inhalt;
  // GRENZEN 10-12 (F1-F3) und Test-Fehler 1-5
  for (const p of ['Zinsen und Gebühren des betrieblichen Kontos sind betrieblich (§ 20 Abs. 8 EStG)', '10 bis 50 % wahlweise Betriebsvermögen', 'unter 10 % Privatvermögen', '§ 15 Abs. 1 S. 2 UStG',
    'NIE "steuerfrei"', 'Kz 21 (Z. 35) und ZM', 'Kz 45 (Z. 36)', '§ 3a Abs. 3', 'nie mit "Ja" oder "Nein"', 'Ende eine Antwort nie damit', 'Bei Sollversteuerung zählt die Leistung',
    // F5, F7, F8, F9, F10, F11, L10
    '§ 6 Abs. 2a S. 5 EStG', '(mit Zustimmung des Empfängers)', 'nur § 34a UStDV prüfen', 'für das Jahr eine Umsatzsteuererklärung', 'nicht zum Betriebsvermögen gehört',
    'An- und Abreisetag je 14 € ohne 8-Stunden-Grenze', 'nach 3 Monaten am selben Ort', '(Wochenende/Feiertag → nächster Werktag); Waren']) {
    assert.ok(alles.includes(p), p);
  }
  // Wissensbasis: F6, F12-F21, L1-L8
  for (const alt of ['26.02.2021', 'Finanzamt entscheidet', 'Im Zweifel Finanzamt fragen', 'im Einzelfall Finanzamt fragen', 'Jahressteuer min. 400', 'MÜSSEN trotzdem', '8200 Erlöse (steuerfrei)',
    'steuerlich neutraler Effekt', 'Referentenentwurf des BMF', 'SEPA-Lastschrift', '600-1.800', 'Alt (bis 2024): 22.000']) assert.ok(!kb.includes(alt), alt);
  for (const neu of ['BMF 22.02.2022', '§ 37 Abs. 5 EStG', '§ 56 EStDV', '02.08.2027', 'keinen Wert für 2027 nennen', '§ 14a Abs. 5 UStG', '8336', '8338', 'steuerfreie Arbeitgeber-Erstattung',
    'kein durchlaufender Posten', 'BT-Drs. 21/8867', '### Fristen 2027', 'Q1 12.04/10.05', '18.05', '§ 18 Abs. 4 S. 1', '§ 48 Abs. 1 UStDV', '§ 4 Abs. 5b EStG', '§ 146a Abs. 4',
    '§ 34a UStDV', '12.500 € Erwerbsschwelle', '§ 9b Abs. 1 EStG', 'Kz 147']) assert.ok(kb.includes(neu), neu);
  assert.equal(DATEI.version, '2026-12-09');
});
