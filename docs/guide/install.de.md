# Installation und erste Anmeldung

[Handbuch](README.de.md) · [English](install.md)

## Betriebsart wählen

Lade für eine veröffentlichte Version `docker-compose.yml` und `init-env.sh` aus **demselben Release** in ein leeres Verzeichnis. Der Stack lädt zusammenpassende Web- und API-Images. PostgreSQL 18 speichert Antworten und Einstellungen. Die API schreibt hochgeladene Dateien auf ein eigenes Volume. Plane Platz für beide Volumes und eine Sicherung ein.

Bei einem Quellcode-Checkout verwendest du im Hauptverzeichnis `docker-compose.build.yml`. Vor dem ersten Release sind die Registry-Images eventuell noch nicht verfügbar. Prüfe auf dem Docker-Host zunächst die Werkzeuge. Du brauchst Compose v2 mit Unterstützung für `--wait`.

```sh
docker compose version
openssl version
sh init-env.sh
```

Das Skript legt neben sich eine geschützte `.env` an und überschreibt keine vorhandene Datei. Trage **vor** dem Start deine Adresse als `ADMIN_EMAIL` ein. Lege das erzeugte Admin-Passwort im Passwortmanager ab. Lass Datenbank- und Sitzungswerte unverändert. Verwende für eine zweite Instanz ein eigenes Verzeichnis, einen anderen Compose-Projektnamen (`-p` bei jedem Aufruf), neue Zugangsdaten und einen freien Port.

## Starten und prüfen

Für den lokalen Build setzt du in jeder neuen Shell `export COMPOSE_FILE=docker-compose.build.yml` und startest zuerst mit `docker compose up -d --build --wait`. Mit den Release-Dateien kannst du direkt folgende Befehle verwenden.

```sh
docker compose config --quiet
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/api/health
```

Der Webserver sollte `ok` liefern und die API erfolgreich antworten. Öffne auf diesem Rechner [den Editor](http://localhost:8080/app/). Melde dich an, erstelle ein Testformular und sende eine Antwort ab. Starte den Stack neu und prüfe, ob die Antwort erhalten bleibt. Ein grüner Webcheck allein bestätigt nur die Erreichbarkeit des Webservers.

## Portainer und externe Ports

Lege unter **Stacks** einen Stack für Docker Standalone an, füge die Release-Compose-Datei ein und hinterlege die erzeugten Werte als Stack-Umgebungsvariablen. Halte Kennwörter aus der YAML-Datei heraus. Starte den Stack und prüfe alle drei Container. Behalte beim Bearbeiten Namen und Volumes bei. Im Browser eines entfernten Rechners zeigt `localhost` auf diesen Rechner.

Setze beispielsweise `FOBU_PORT=8090` und erstelle die Container neu. Teste auf dem Server `http://localhost:8090/app/`. Die Bindung lautet `127.0.0.1:8090:80`. Ein Proxy auf dem Host leitet dorthin weiter. Einen Proxy im Container verbindest du über ein gemeinsames Netz mit dem Webdienst und verwendest einen eindeutigen Netzwerkalias auf Port 80. Halte Datenbank und API möglichst aus diesem Netz heraus.

---

[Handbuch](README.de.md) · [English](install.md) · [Formulare erstellen und testen](editor.de.md)
