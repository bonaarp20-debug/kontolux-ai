# Digistore24-IPN-Signatur (sha_sign)

Fundstelle: offizielles PHP-Beispiel von Digistore24 („ipn_receiver.php“, Stand 2026, Funktion `digistore_signature`), von Jona am 05.12.2026 lokal bereitgestellt. Die Datei liegt nicht im Repo. Hier steht nur eine eigene Beschreibung.

Regel (Standardaufruf ohne Optionen, so ruft das Beispiel die Funktion auf):

1. Felder wie PHP `$_POST` auswerten (`key[sub]=v` wird verschachtelt). `sha_sign` und `SHASIGN` entfernen.
2. Feldnamen mit Groß-/Kleinschreibung als Zeichenkette sortieren (byteweise).
3. Übersprungen werden nur fehlende Werte, `""` und `false`. **`"0"` wird mitgerechnet.** (Der frühere Code hat `"0"` übersprungen. Das war eine falsche `empty()`-Annahme und führte am 05.12. zum `signature_mismatch`.)
4. Kein HTML-Dekodieren (das gibt es nur als Option).
5. Je Feld `name=wert` + Passphrase anhängen, ohne Trenner.
6. Array-Felder: je Element `name[sub]=wert` + Passphrase, in der Reihenfolge des Eingangs. Leere Elemente zählen mit, leere Arrays entfallen.
7. SHA-512, Hex in Großbuchstaben.

Der Worker prüft diese Regel als ersten Kandidaten (`offiziell`). Die älteren Varianten bleiben als Rückfall: ohne „0“, HTML-dekodiert, Feldnamen in Großbuchstaben. Jede Variante verlangt die Passphrase.

Nebenquelle [Sekundär]: Die quelloffene Bibliothek GoSuccessHQ/digistore24-ipn (`src/Security/Signature.php`) behandelt leere Werte genauso.

Für Testkonten schreibt der Worker eine Diagnosezeile `Digistore24-Signaturdiagnose`. Sie enthält die gefundene Variante (oder „keine“), die Zahl der Felder, die Zahl der „0“-Felder und ob `sha_sign` 128 Zeichen hat. Werte und die Passphrase stehen nicht darin.
