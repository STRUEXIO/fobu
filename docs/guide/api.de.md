# API und Webhooks

[Handbuch](README.de.md) · [English](api.md)

## Eine Seite Antworten abrufen

Erstelle unter **Administration → API-Schlüssel** einen Leseschlüssel für das Skript. Speichere ihn bei der Anzeige und übergib ihn über deinen Passwortmanager als `FOBU_TOKEN`. `FOBU_URL` und `FORM_ID` sind Shell-Variablen für dieses Beispiel. Entnimm die Formular-ID der ersten Abfrage. Verwende ein Testformular mit erfundenen Daten.

```sh
FOBU_URL=https://forms.example.org
curl -fsS -H "Authorization: Bearer $FOBU_TOKEN" "$FOBU_URL/api/v1/forms"
FORM_ID=replace-with-form-id
curl -fsS -H "Authorization: Bearer $FOBU_TOKEN" \
  "$FOBU_URL/api/v1/forms/$FORM_ID/submissions?format=keyed&limit=50&offset=0"
```

Unter `/api/v1/forms/{id}` liefert `/submissions/{sid}` Details, `/summary` Frageergebnisse, `/stats` Beteiligung, `/attendees` die Einlassliste und `/export.xlsx` oder `/export.csv` Dateien. Speichere Binärdaten mit `curl -o`. Ein Schreibschlüssel kann Daten ändern und Formulare freigeben. Trenne ihn von Berichtsaufgaben. Passwörter, Team und andere Schlüssel lassen sich damit nicht verwalten.

## Schrittweiser Import

Ergänze für regelmäßige Importe `&since=2026-01-01T00:00:00Z`. Neuere Ergebnisse erscheinen mit den ältesten zuerst. Lies Seiten mit bis zu 200 Zeilen und erhöhe den Offset bei gleichem Startzeitpunkt. Im Schlüsselformat enthält `answers` Maschinenwerte und `display` Beschriftungen. Erkenne Duplikate über die Antwort-ID und speichere den letzten Zeitpunkt erst nach erfolgreichem Schreiben. Plane Überlappung für gleiche Zeitstempel ein. Gleiche spätere Änderungen gesondert ab.

## Ereignisse an einen Workflow senden

Lege in den Automationen einen HTTPS-Webhook für den Empfänger an. Nutze die Testzustellung, bevor du Folgeaktionen aktivierst. Prüfe Ereignistyp und Antwort-ID. Prüfe `X-Fobu-Signature` an den unveränderten Bytes vor der JSON-Auswertung. FoBu signiert Zeitstempel, Punkt und Inhalt mit HMAC-SHA256. Nutze den zeitkonstanten Vergleich einer Bibliothek, weise veraltete Zustellungen ab und verhindere doppelte Datensätze bei Wiederholungen.

Trage für interne Empfänger nur die benötigten Hostnamen kommagetrennt in `WEBHOOK_ALLOWED_HOSTS` ein. Belasse `WEBHOOK_ALLOW_PRIVATE` auf false. Prüfe den Zustellverlauf auf gesperrte Ziele, Anmeldefehler und Zeitüberschreitungen. Widerrufe alte Schlüssel nach einem erfolgreichen Wechsel.

---

[E-Mail, Anbindungen und Zahlungen](integrations.de.md) · [Handbuch](README.de.md) · [English](api.md) · [HTTPS, Sicherung und Wiederherstellung](operations.de.md)
