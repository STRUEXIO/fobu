# HTTPS, Sicherung und Wiederherstellung

[Handbuch](README.de.md) · [English](operations.md)

## Die gesamte Domain weiterleiten

Setze `PUBLIC_BASE_URL=https://forms.example.org` und erstelle den Stack neu. Leite auf demselben Host die gesamte Domain an den lokalen Port weiter. Hier ein einfaches Caddy-Beispiel. Richte DNS und Zertifikatsausstellung vor dem Test ein. Bei anderen Proxys behalte den ursprünglichen Host bei und überschreibe weitergereichte Protokoll-Header am vertrauenswürdigen Eingang.

```text
forms.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Prüfe extern `/app/`, `/api/health`, einen Formularlink, einen Upload und `/fobu-source.tar.gz`. Kontrolliere die Links einer Bestätigung. Gib nur den Webzugang frei. Bewahre die exakten Release-Dateien und alle Ergänzungen auf.

## Zusammengehörige Sicherung erstellen

Nutze ein Wartungsfenster. Starte im Release-Verzeichnis mit ausgewähltem Compose-Projekt. Verwende ein neues Verzeichnis außerhalb des Quellbaums. Die folgenden Befehle stoppen Schreibzugriffe und lassen PostgreSQL laufen. Prüfe bei Fehlern den Speicherplatz, starte Dienste kontrolliert und verwirf unvollständige Kopien.

```sh
set -eu
umask 077
dest=$(mktemp -d "$HOME/fobu-backup.XXXXXXXX")
echo "$dest"
docker compose stop web api
docker compose exec -T postgres pg_dump -U fobu -Fc fobu > "$dest/database.dump"
docker compose run --rm --no-deps -T api tar -C /data -czf - uploads > "$dest/uploads.tgz"
docker compose start api web
docker compose exec -T postgres pg_restore -l < "$dest/database.dump" > /dev/null
tar -tzf "$dest/uploads.tgz" > /dev/null
```

Bewahre Datenbank und Uploads gemeinsam mit einer verschlüsselten Kopie der `.env` auf. Lagere eine Kopie außerhalb des Hosts. Plane Sicherungen extern und kontrolliere Alter, Größe, freien Platz und fehlgeschlagene Läufe. Ein aufgelistetes Archiv bestätigt nur grundlegende Lesbarkeit. Übe die Wiederherstellung.

## In ein isoliertes Projekt zurückspielen

Nutze denselben Release und die ursprünglichen Zugangsdaten auf einem Testhost ohne ausgehende Verbindungen zu Mail-, Webhook- und Zahlungsdiensten. Verwende einen unbenutzten Projektnamen und leere Volumes. Setze `dest` in dieser Shell auf das Sicherungsverzeichnis. Wähle einen freien Port und eine lokale Testadresse.

```sh
export FOBU_PORT=8090 PUBLIC_BASE_URL=http://localhost:8090
docker compose -p recovered up -d --wait postgres
docker compose -p recovered exec -T postgres pg_restore --exit-on-error -U fobu -d fobu < "$dest/database.dump"
docker compose -p recovered run --rm --no-deps -T api tar -C /data -xzf - < "$dest/uploads.tgz"
docker compose -p recovered up -d --wait
```

Teste Anmeldung, Antwortzahlen, einen bekannten Anhang und einen neuen Upload mit der API unter UID 1000. Wechsle für den Produktivbetrieb in eine neue Shell. Sichere vor Updates, lies die [Änderungen](../../CHANGES.md), vergleiche Compose-Dateien und starte `docker compose pull` sowie `docker compose up -d --wait`. Gehe nach Schemaänderungen mit passenden Daten und Images zurück. Lösche beim Update keine Volumes.

## Fehler eingrenzen

Nutze `docker compose ps` und `docker compose logs --tail 80 web api postgres`. Entferne persönliche Daten und Geheimnisse vor der Weitergabe. Vergleiche bei 502 den API-Healthcheck mit Upstream und DNS. Prüfe bei Uploadfehlern Proxy-Größenlimits, Speicherplatz und Schreibrechte. Kontrolliere bei fehlenden E-Mails **Administration → System** und den Aufgabenverlauf vor einem erneuten Versuch.

---

[API und Webhooks](api.de.md) · [Handbuch](README.de.md) · [English](operations.md)
