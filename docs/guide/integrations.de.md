# E-Mail, Anbindungen und Zahlungen

[Handbuch](README.de.md) · [English](integrations.md)

## Bestätigungen und geplante E-Mails

Verwende die [Mail-Ergänzung](settings.de.md) mit `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` und einer freigegebenen Absenderadresse in `MAIL_FROM`. `SMTP_SECURE` verwendet bei Port 465 standardmäßig direkt TLS. Prüfe bei Port 587 die STARTTLS-Vorgaben des Anbieters. Ohne Host protokolliert FoBu Nachrichten lokal. Schütze diese Protokolle wie das Postfach selbst.

Sende unter **Administration → System** eine Testmail. Öffne im Editor **Automationen**, wähle für die Bestätigung das Empfängerfeld aus dem Formular und füge den Namen als Platzhalter ein. Richte eine interne Benachrichtigung an ein zweites Testpostfach ein. Sende mit zwei verschiedenen Namen ab und vergleiche die Empfänger. Prüfe fehlgeschlagene Aufgaben vor einem erneuten Versand auf Doppelzustellungen.

## Sheets und Excel

Aktiviere für Google Sheets die Sheets-API und registriere einen Webclient mit `GOOGLE_CLIENT_ID` und `GOOGLE_CLIENT_SECRET`. Nutze `/api/v1/integrations/google/callback` unter deiner HTTPS-Adresse. Alternativ hinterlege `GOOGLE_SERVICE_ACCOUNT_JSON` und teile nur die gewünschte Tabelle mit diesem Dienstkonto. Bewahre das JSON einschließlich maskierter Zeilenumbrüche.

Nutze für Excel 365 `MS_CLIENT_ID`, `MS_CLIENT_SECRET` und `MS_TENANT_ID` mit `/api/v1/integrations/microsoft/callback`. Verbinde das Konto in den Anbindungseinstellungen des Formulars und wähle das Ziel. Sende einen Test mit Datum und Mehrfachauswahl. Kontrolliere Tabellenzeile und Rechte. Bei Anmeldeschleifen vergleiche Protokoll, Host und Rücksprungpfad exakt.

## Eine Zahlung testen

Verwende Testzugangsdaten des Anbieters und ein eigenes Testformular. Ergänze einen Betrag oder eine Bestellung, richte die Zahlung ein und kontrolliere die Summe. Setze für Stripe `STRIPE_SECRET_KEY` und `STRIPE_WEBHOOK_SECRET`. Registriere unter der öffentlichen HTTPS-Adresse `/api/v1/public/payments/stripe/webhook` für `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded` und `checkout.session.async_payment_failed`.

Setze für Mollie `MOLLIE_API_KEY`. FoBu übermittelt bei einer öffentlichen Installation `/api/v1/public/payments/mollie/webhook` beim Anlegen der Zahlung. Belasse `STRIPE_API_BASE` und `MOLLIE_API_BASE` auf den Anbieterstandards. Teste Erfolg und Abbruch. Vergleiche den Status in FoBu mit dem Anbieter, bevor du lieferst. Eine Rückkehr vom Checkout allein bestätigt keine Zahlung.

## Optionale KI-Unterstützung

Übergebe `ANTHROPIC_API_KEY` an die API. Wähle in `AI_MODEL` ein verfügbares Modell und kontrolliere `AI_BASE_URL` vor dem Einsatz. Teste mit „Zwei kurze Feedbackfragen für einen Workshop“. Prüfe Pflichtfelder und Logik selbst. Lass den Schlüssel weg, wenn Inhalte auf der Instanz bleiben müssen.

---

[Team, Zugänge und Umgebung](settings.de.md) · [Handbuch](README.de.md) · [English](integrations.md) · [API und Webhooks](api.de.md)
