# Team, Zugänge und Umgebung

[Handbuch](README.de.md) · [English](settings.md)

## Einen Ordner freigeben

Erstelle eine Gruppe für das Workshop-Team, füge ein Testmitglied hinzu und gib einen Ordner für die Gruppe frei. Freigaben können alle Formulare, einen Ordner einschließlich Unterordnern oder ein einzelnes Formular betreffen. Prüfe mit dem Mitgliedskonto. Bleibt nach dem Entzug ein Zugriff bestehen, prüfe übergeordnete Ordner und Gruppen. Kontrolliere Ordner der Dateibibliothek und Empfängerlisten gesondert.

Wähle **Ansehen** zum Lesen, **Antworten** zur Bearbeitung von Einsendungen, **Bearbeiten** für Formularänderungen und **Verwalten** unter anderem für Freigaben und Automationen. Beginne mit dem kleinsten passenden Umfang. Verbinde unter **Administration → Anmeldung** einen OpenID-Connect-Anbieter über dessen Aussteller- und Clientdaten. Registriere die angezeigte Rücksprungadresse beim Anbieter. Teste ein neues Mitglied im privaten Fenster vor Änderungen der Anmelderegeln. Behalte einen funktionierenden lokalen Adminzugang.

## Welche Variablen erreichen den Container?

Compose liest `.env` zum Ersetzen von Variablen. Nur einem Dienst zugeordnete Werte erreichen den jeweiligen Container. Hinterlege optionale Werte in `.env` oder Portainer und ergänze Einträge unter dem vorhandenen `services.api.environment`. Dieses Beispiel ist eine ergänzende Compose-Datei namens `mail.yml`. Verwende bei Updates dieselbe Dateikombination.

```yaml
services:
  api:
    environment:
      SMTP_HOST: "${SMTP_HOST:?Set SMTP_HOST}"
      SMTP_PORT: "${SMTP_PORT:-587}"
      SMTP_USER: "${SMTP_USER:-}"
      SMTP_PASS: "${SMTP_PASS:-}"
      MAIL_FROM: "${MAIL_FROM:?Set MAIL_FROM}"
      TRUST_PROXY_HOPS: "${TRUST_PROXY_HOPS:-1}"
```

Starte mit `docker compose -f docker-compose.yml -f mail.yml up -d --wait`. Übernimm in Portainer die Einträge in die API-Umgebung, ohne den Dienst doppelt anzulegen. Übergib dem Webdienst niemals die gesamte Datei mit Zugangsdaten.

## Konfigurationsübersicht

- `ADMIN_EMAIL` bestimmt das Startkonto. `ADMIN_PASSWORD` benötigt produktiv mindestens zwölf Zeichen. Eine Änderung allein belässt ein vorhandenes Passwort. Zur Wiederherstellung setze `ADMIN_RESET_PASSWORD=true` an der API mit passender Adresse und neuem Passwort. Erstelle den Container einmal neu, entferne den Schalter, erstelle ihn erneut und teste die Anmeldung.

- `POSTGRES_PASSWORD` liefert das Kennwort in `DATABASE_URL`. Nutze den erzeugten Hexwert. Ein bestehendes Volume enthält bereits eigene Datenbank-Zugangsdaten. `SESSION_SECRET` muss gleich bleiben und mindestens 32 Zeichen haben. Belasse `SEED_EXAMPLES` bei echten Installationen auf false.

- `PUBLIC_BASE_URL` ist die externe Basisadresse. `FOBU_PORT` bestimmt den Host-Port. Web löst `API_UPSTREAM` (Standard `api:3000`) über `NGINX_RESOLVER` (Docker-DNS `127.0.0.11`) auf. `PORT` ist der API-Port. Eine Änderung erfordert angepasste Healthchecks und ein passendes Upstream-Ziel.

- `COOKIE_SECURE` akzeptiert `auto`, `true` oder `false`. Passe `TRUST_PROXY_HOPS` an die vertrauenswürdigen Proxys an. `RATE_LIMIT_LOGIN_PER_MINUTE` liegt standardmäßig bei 10 und `RATE_LIMIT_SUBMIT_PER_MINUTE` bei 20. Prüfe die Proxy-Weiterleitung vor einer Erhöhung für gemeinsame Netze.

- Die Images setzen `NODE_ENV`, `APP_VERSION`, `UPLOAD_DIR` und `MIGRATIONS_DIR`. Behalte das Upload-Volume unter `/data`. `BACKUP_STATUS_FILE` liest standardmäßig eine externe Statusdatei unter `/backups/status.json`. Dadurch werden keine Sicherungen geplant.

---

[Antworten, Freigaben und Berichte](responses.de.md) · [Handbuch](README.de.md) · [English](settings.md) · [E-Mail, Anbindungen und Zahlungen](integrations.de.md)
