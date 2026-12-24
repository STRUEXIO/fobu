# Freigeben, einbetten und einladen

[Handbuch](README.de.md) · [English](sharing.md)

## Ansicht für Teilnehmende prüfen

Prüfe den Entwurf in der Vorschau und behebe Validierungshinweise. Kontrolliere das URL-Kürzel und die Zugangsregeln vor der Formularfreigabe. Öffne den kopierten Link in einem privaten Browserfenster ohne Teamanmeldung. Eine gültige Einsendung muss unter **Antworten** erscheinen. Ändere eine Beschriftung im Entwurf und vergleiche den Link vor und nach der erneuten Freigabe. Behalte das Kürzel bei, sobald QR-Codes gedruckt sind.

Kopiere über **Teilen & Einbetten** den Direktlink oder speichere den QR-Code als PNG oder SVG. Scanne einen Probedruck aus der vorgesehenen Entfernung. Der Link sollte `PUBLIC_BASE_URL` verwenden. Verweist er auf localhost, korrigiere die Konfiguration und erstelle das Material vor dem Verteilen neu.

## In eine Website einbetten

Ersetze Host und Kürzel durch die Werte aus dem Teilen-Dialog. Binde das Skript einmal pro Seite ein und wähle eines der drei Elemente. Das erste zeigt das Formular direkt, das zweite öffnet ein Popup und das dritte eine Seitenleiste.

```html
<script src="https://forms.example.org/embed.js" async></script>
<div data-fobu="workshop" data-fobu-params="source=club"></div>
<button data-fobu-popup="workshop">Register</button>
<button data-fobu-slider="workshop">Feedback</button>
```

Nutze ein verborgenes Feld `source`, um Antworten nach Kampagne auszuwerten. URL-Parameter lassen sich ändern. Verwende sie weder für persönliche Daten noch für Zugriffsentscheidungen. Reagiere am Element auf `fobu:submitted` und prüfe `event.detail.waitlisted`, bevor die Seite eine Zusage anzeigt. Weiterleitungen übernimmt die einbettende Seite. Bleibt die Einbettung leer, prüfe den Direktlink und die Skript- und Frame-Regeln der Website.

## Persönliche Einladungen

Richte zuerst den Mailversand ein. Füge unter **Antworten → Einladungen** eine Adresse pro Zeile ein oder nutze eine Empfängerliste. Teste mit deinem eigenen Postfach, bevor du über **Neue einladen** die Gruppe anschreibst. Ein persönlicher Link kann Angaben vorbelegen und erlaubt eine Antwort. Aktiviere **Nur mit persönlichem Link** für eine geschlossene Umfrage. Prüfe, dass ein gewöhnlicher Link dann abgewiesen wird.

Verfolge Einladungen vom Versand über das Öffnen bis zur Antwort. Lege für ausstehende Antworten einen Abstand und höchstens eine bis drei Erinnerungen fest. Teste die Abmeldung. Wenn du Zwischenspeichern erlaubst, teste die Fortsetzung in einem zweiten Browser und behandle den Fortsetzungslink vertraulich.

---

[Feldtypen und Inhalte](fields.de.md) · [Handbuch](README.de.md) · [English](sharing.md) · [Buchungen, Einlass und Live-Runden](events.de.md)
