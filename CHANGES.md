# FoBu 0.1.2 · 2026-12-24

FoBu 0.1.2 is the first self-hosted release. Build a registration form with conditional questions, manage a waiting list, run live polls and export responses to PDF or Excel.

- Download `docker-compose.yml` and `init-env.sh` into an empty directory. Run `sh init-env.sh`, set `ADMIN_EMAIL` in `.env` and start with `docker compose up -d --wait`.
- Open http://localhost:8080/app/ on the Docker host. Set `FOBU_PORT` to change the host port. Use a reverse proxy and set `PUBLIC_BASE_URL` for remote access.
- Follow the [English handbook](https://github.com/STRUEXIO/fobu/blob/v0.1.2/docs/guide/README.md) or [deutsches Handbuch](https://github.com/STRUEXIO/fobu/blob/v0.1.2/docs/guide/README.de.md) for Portainer, email and backups.
- The web and API containers run as non-root users. The web service includes the corresponding application source at `/fobu-source.tar.gz`.

# FoBu

The initial source package includes separate web and API images, PostgreSQL, a visual form editor, conditional questions, registrations, live polls and PDF and spreadsheet exports.
