# HTTPS, backup and recovery

[Handbook](README.md) · [Deutsch](operations.de.md)

## Serve the whole origin

Set `PUBLIC_BASE_URL=https://forms.example.org` and recreate the stack. On the same host, forward the entire domain to the loopback binding. A minimal Caddy example follows. Point DNS to the proxy and configure certificate issuance before testing. With another proxy preserve the original host and overwrite forwarded protocol headers at the trusted edge.

```text
forms.example.org {
    reverse_proxy 127.0.0.1:8080
}
```

Test `/app/`, `/api/health`, a shared form, an upload and `/fobu-source.tar.gz` externally. Check the generated links in a confirmation. Publish only the web endpoint. Keep a working copy of the exact release files and all overrides.

## Take a consistent backup

Use a maintenance window. Run from the release directory with the correct Compose project selected. Use a fresh directory outside the source tree. The following shell stops writers but leaves PostgreSQL running. If a command fails, check disk space, restart services deliberately and discard incomplete copies.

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

Keep the database and uploads together with an encrypted copy of `.env`. Store a copy off the host. Schedule backups externally and monitor age, size, free disk space and failed runs. Listing an archive only checks basic readability. Practise a restore.

## Restore to an isolated project

Use the same release and original secrets on a test host isolated from outgoing mail, webhooks and payment services. Use an unused project name and empty volumes. Set `dest` to the backup directory in this shell. Choose a free port and keep the test origin local.

```sh
export FOBU_PORT=8090 PUBLIC_BASE_URL=http://localhost:8090
docker compose -p recovered up -d --wait postgres
docker compose -p recovered exec -T postgres pg_restore --exit-on-error -U fobu -d fobu < "$dest/database.dump"
docker compose -p recovered run --rm --no-deps -T api tar -C /data -xzf - < "$dest/uploads.tgz"
docker compose -p recovered up -d --wait
```

Check login, response counts, a known attachment and a new upload as API user 1000. Use a new shell for production. For upgrades back up first, review [changes](../../CHANGES.md), compare Compose files, run `docker compose pull` and `docker compose up -d --wait`. Roll back with matching data and images if migrations changed the schema. Never remove volumes as an upgrade step.

## Troubleshoot

Use `docker compose ps` and `docker compose logs --tail 80 web api postgres`. Redact personal data and secrets. For 502 errors compare the API health check with the configured upstream and DNS. For a failed upload check proxy size limits, disk space and write permissions. For missing mail inspect **Administration → System** and the job history before retrying.

---

[API and webhooks](api.md) · [Handbook](README.md) · [Deutsch](operations.de.md)
