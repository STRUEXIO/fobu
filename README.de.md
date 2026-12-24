![FoBu – Formulare, Umfragen und Live-Quiz zum Selbsthosten](docs/header-de.png)

[English](README.md) · [Installation](#lokal-starten) · [Handbuch](docs/guide/README.de.md) · [Feldtypen](docs/guide/fields.de.md) · [Sicherheit](SECURITY.md)

Mit FoBu organisierst du beispielsweise einen Workshop. Du baust die Anmeldung im Editor, zeigst je nach Antwort passende Folgefragen und wertest die Anmeldungen auf deinem eigenen Server aus.

![Umfrage mit Pflichtfragen und Abschnitten bearbeiten](docs/screenshots/editor.png)

| Vorbereiten | Antworten sammeln | Auswerten |
| --- | --- | --- |
| Vorlagen anpassen und Verzweigungen einrichten | Anmeldungen, Einwilligungen und Dateien annehmen | Antworten bearbeiten, Status setzen und PDF oder Excel exportieren |
| Darstellung auf verschiedenen Geräten prüfen | Live-Umfragen, Quiz und Fragerunden durchführen | Einladungen verschicken und Teilnahme oder Zahlungen verfolgen |

| Vorschau im Editor | Workshop-Anmeldung |
| --- | --- |
| ![Vorschau](docs/screenshots/preview.png) | ![Anmeldeformular](docs/screenshots/workshop.png) |

## Lokal starten

Lade **docker-compose.yml** und **init-env.sh** aus demselben Release herunter. Du brauchst Docker Compose v2 und OpenSSL.

1. Starte `sh init-env.sh` und setze ADMIN_EMAIL vor dem ersten Start in der erzeugten .env. Bewahre die Zugangsdaten vertraulich auf.
2. Starte `docker compose up -d` und prüfe `docker compose ps`.
3. Öffne http://localhost:8080/app/ und melde dich mit ADMIN_EMAIL und ADMIN_PASSWORD an. Wähle **Neues Formular**, ergänze eine Pflichtfrage und prüfe die Vorschau. Öffne das Formular für Antworten und teste den Link in einem privaten Browserfenster. Unter **Antworten** siehst du die Eingabe.

Compose verwendet ghcr.io/struexio/fobu-api:0.1.2 und ghcr.io/struexio/fobu-web:0.1.2. Vor dem ersten Release baust du die Images mit `docker compose -f docker-compose.build.yml up -d --build` selbst. Mit FOBU_PORT änderst du den externen Port. [Hinweise zu Portainer, HTTPS und Backups](docs/guide/operations.de.md).

FoBu gibt es auch [als Abo bei STRUEX](https://fobu-app.de).

[Mitwirken](CONTRIBUTING.md) · [AGPL-3.0-only](LICENSE) · [Abhängigkeiten](THIRD_PARTY_NOTICES.txt) · [Laufzeitbibliotheken](RUNTIME_NOTICES.txt)
