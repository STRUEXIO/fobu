# Operating FoBu

## Install or use Portainer

Use the release Compose file as a stack. Keep the two FoBu image versions together. The web service reaches the API at api:3000 using Docker DNS. Only web binds to the host. The default 127.0.0.1:8080 is local to that host.

Run `sh init-env.sh` once or generate independent secrets with `openssl rand -hex 32`. Import the values below into the Portainer stack environment. Keep real credentials out of Git and screenshots.

| Variable | Purpose |
| --- | --- |
| POSTGRES_PASSWORD | Hexadecimal password for the internal database URL. Set before creating the volume. |
| SESSION_SECRET | Stable random value of at least 32 characters. Keep it with the backup. |
| ADMIN_EMAIL, ADMIN_PASSWORD | Bootstrap account on first start. Change existing credentials in the application. |
| FOBU_PORT | Host port, e.g. 8090. The web container listens on 80. |
| PUBLIC_BASE_URL | External HTTPS origin for links. Defaults to the local address and port. |

For a public service, terminate TLS at a reverse proxy, forward Host and overwrite X-Forwarded-Proto with the actual protocol. Connect the proxy to the web network or use the loopback binding on the same host. Verify sign-in, a private test form and the generated sharing URL before inviting anyone. Disable public access to the API and database ports. Configure email before using invitations.

## Back up and restore

Run from the Compose directory. Stop writes before taking both copies. Keep a separate encrypted copy of .env. Protect backups as personal data.

```sh
set -eu
umask 077
docker compose stop web api
docker compose exec -T postgres pg_dump -U fobu -Fc fobu > database.dump
docker compose cp api:/data/uploads ./uploads
docker compose start api web
```

Restore into a new Compose project with fresh volumes and the same release. Use the original .env and a free host port. Keep the old project until you verify the restore.

```sh
docker compose -p recovered up -d --wait postgres
docker compose -p recovered exec -T postgres pg_restore --exit-on-error -U fobu -d fobu < database.dump
docker compose -p recovered create api
docker compose -p recovered cp ./uploads/. api:/data/uploads/
docker compose -p recovered up -d --wait
```

Verify login, counts, downloads and a new upload. The API runs as UID 1000. Ensure restored uploads are writable by that UID. For upgrades back up first, review CHANGES.md and the Compose diff, then run `docker compose pull` and `docker compose up -d --wait`. Never use down -v to upgrade. Use `docker compose logs --tail 80 api web` for diagnosis and redact private details.

## Betrieb

In Portainer die Compose-Datei als Stack laden und die Werte aus der Tabelle als Umgebungsvariablen setzen. Für einen anderen externen Port beispielsweise FOBU_PORT=8090 verwenden. Der interne Webport bleibt 80. Über einen Reverse Proxy die öffentliche HTTPS-Adresse als PUBLIC_BASE_URL setzen. Die Datenbank und die API bleiben intern.

Vor jedem Update den Schreibzugriff stoppen, Datenbank und Uploads gemeinsam sichern und .env separat verschlüsselt aufbewahren. Die Befehle oben zeigen Sicherung und Wiederherstellung in ein neues Projekt. Zugang, Antworten, Anhänge und einen neuen Upload prüfen, bevor der alte Stand entfernt wird. Bei Portainer müssen Projektname und Volumes zum tatsächlich laufenden Stack passen.

## Runtime sources

FoBu publishes two application images. Both use a minimal filesystem. The API contains the Node runtime and the database client inside the application bundle. The web container serves the editor, forms, notices and matching source. PostgreSQL is pulled separately from the official image. [Runtime notices](../../RUNTIME_NOTICES.txt) list the component versions and license texts. For the unmodified GCC runtime libraries, obtain [GCC 15.2.0](https://gcc.gnu.org/pub/gcc/releases/gcc-15.2.0/gcc-15.2.0.tar.xz) and the [exact Alpine build recipe and patches](https://github.com/alpinelinux/aports/tree/21530a8b7b00b34c648a6b3744d461f32203a885/main/gcc). Use the SHA-512 entries in APKBUILD to check every source file. Review these materials again before updating either base image.

## Maintenance and proxy settings

Both images provide a non-root BusyBox shell. Use `docker compose exec api sh` or `docker compose exec web sh`. The available commands include tar, gzip, wget, ps and sha256sum. BusyBox is not Bash. There is no package manager. Use `docker compose exec -T api tar -C /data -czf - uploads > uploads.tar.gz` while writes are paused for an upload archive. Keep the matching database dump and environment file separately.

| Web variable | Default | Example |
| --- | --- | --- |
| API_UPSTREAM | api:3000 | forms-api:3000 |
| NGINX_RESOLVER | 127.0.0.11 | 127.0.0.11:53 |

Set these in .env or your stack environment. Use a trusted internal HTTP host and port without a URL scheme or path. The resolver accepts literal IP addresses with optional ports, separated by spaces. Use brackets around IPv6 addresses. The resolver must be able to resolve the upstream name. Recreate web with `docker compose up -d --no-deps --force-recreate web`. The generated site file lives under /tmp. Provide writable /tmp if the container root is read-only. Check `docker compose exec web wget -qO- http://127.0.0.1/healthz` for the expected response "ok". Check /api/health separately for the API.

Beide Images enthalten eine BusyBox-Shell ohne Root-Rechte. Die Shell öffnest du mit `docker compose exec api sh` oder `docker compose exec web sh`. API_UPSTREAM und NGINX_RESOLVER lassen sich in der .env oder in Portainer ändern. Den Webcontainer danach neu erstellen. Verwende für die API nur vertrauenswürdige interne Ziele. Bei falschen Werten das Web-Log prüfen. Der Web-Healthcheck ruft /healthz über HTTP ab. Die API hat ihren eigenen Test unter /api/health.

BusyBox 1.38.0-r9 is distributed under GPL-2.0-only. The complete Alpine source package with build recipe and configuration is provided in [docker/busybox-source.tar.gz](../../docker/busybox-source.tar.gz) and in both images under /licenses/busybox-source.tar.gz. The archive is also part of the application source download.
