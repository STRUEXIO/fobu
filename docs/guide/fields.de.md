# Feldtypen und Inhalte

[Handbuch](README.de.md) · [English](fields.md)

Wähle einen Block aus, um Beschriftung und Regeln festzulegen. Die folgenden Bezeichner findest du in der Formulardefinition. Die Beispiele zeigen, was du vor dem Öffnen testen solltest.

| Typ | Anwendung |
|---|---|
| `short_text` | Kurztext für Namen. Prüfe einen Doppelnamen mit Bindestrich. |
| `long_text` | Mehrzeiliges Feedback. Kontrolliere den Umbruch im PDF. |
| `email` | Empfänger für Bestätigungen. Teste eine unvollständige Adresse. |
| `phone` | Telefonnummer. Prüfe führende Nullen und Landesvorwahl. |
| `url` | Portfolio-Link. Teste eine vollständige HTTPS-Adresse. |
| `number` | Menge. Teste Unter- und Obergrenze. |
| `date` | Kalendertag, etwa der Kursbeginn. |
| `time` | Uhrzeit ohne Datum. Gib die Zeitzone an. |
| `datetime` | Datum mit Uhrzeit. Prüfe den exportierten Wert. |
| `date_range` | Zeitraum. Teste ein Ende vor dem Beginn. |
| `single_choice` | Genau einen Termin aus sichtbaren Optionen wählen. |
| `multiple_choice` | Mehrere Interessen wählen. Prüfe Auswahlgrenzen. |
| `dropdown` | Eine Abteilung aus einer langen Liste auswählen. |
| `yes_no` | Ja/Nein-Entscheidung als Auslöser einer Rückfrage. |
| `consent` | Ausdrückliche Zustimmung. Teste ein leeres Kästchen. |
| `rating` | Schnelle Bewertung. Erkläre die Randwerte. |
| `nps` | Weiterempfehlung von 0 bis 10. Frage separat nach Gründen. |
| `scale` | Meinung zwischen zwei beschrifteten Polen. |
| `slider` | Wert auf einem Schieberegler. Teste Tastaturschritte. |
| `matrix` | Mehrere Aussagen mit gleichen Spalten. Prüfe die mobile Ansicht. |
| `ranking` | Prioritäten sortieren. Prüfe die Reihenfolge im Export. |
| `file_upload` | Beleg hochladen. Teste Dateityp, Größe und Download. |
| `signature` | Gezeichnete Unterschrift. Teste Touch und Löschen. |
| `lookup` | Nachschlagen in einer Liste. Teste unbekannte Einträge. |
| `group` | Fragen zusammenfassen, etwa für Begleitpersonen. |
| `address` | Strukturierte Adresse. Prüfe Postleitzahlen mit führender Null. |
| `amount` | Geldbetrag. Prüfe die angezeigte Summe beim Bezahlen. |
| `order` | Artikel und Mengen. Vergleiche Summen gemischter Warenkörbe. |
| `sepa` | Mandatsangaben erfassen. Den Einzug separat organisieren. |
| `poll` | Verfügbarkeit je Termin. Vergleiche mehrere Teilnehmende. |

## Inhaltsblöcke

Nutze `heading` für Überschriften, `paragraph` für Anleitungen, `banner` für Hinweise und `divider` zur Trennung. Ergänze mit `image`, `document` oder `video` ein Bild, ein Dokument oder ein Video. Teste den Zugriff ohne Editor-Anmeldung. Biete wichtige Hinweise aus Medien auch als Text an.

---

[Formulare erstellen und testen](editor.de.md) · [Handbuch](README.de.md) · [English](fields.md) · [Freigeben, einbetten und einladen](sharing.de.md)
