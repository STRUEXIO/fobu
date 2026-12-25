# FoBu 0.2.0 · English and German

- Choose English or German for the editor on the sign-in screen or toolbar. This preference stays in your browser. Existing questions, answers and user templates keep their original language.
- Start from any of 51 English templates. Booking slots use the current dates. Open a sample with `?lang=en` or `?lang=de`.
- Use **More → Languages and translations** to set the form language independently. Participants can switch languages without losing answers. The mobile selector now sits above the form title.
- Review English administration, approval requests, reports and exports. Existing spreadsheet mappings keep their column names. New English mappings use **Response ID**.
- Follow the [bilingual workshop tutorial](docs/guide/languages.md) with desktop and mobile screenshots.

Before upgrading, back up PostgreSQL, uploaded files and your configuration. Keep the existing environment file and secrets. Review changes to Compose, then run `docker compose pull` and `docker compose up -d --wait`. Check sign-in, a draft and an existing form. No new environment variables are required for English.

# FoBu 0.1.2 · 2026-12-24

FoBu 0.1.2 is the first self-hosted release. Build a registration form with conditional questions, manage a waiting list, run live polls and export responses to PDF or Excel.

- Download `docker-compose.yml` and `init-env.sh` into an empty directory. Run `sh init-env.sh`, set `ADMIN_EMAIL` in `.env` and start with `docker compose up -d --wait`.
- Open http://localhost:8080/app/ on the Docker host. Set `FOBU_PORT` to change the host port. Use a reverse proxy and set `PUBLIC_BASE_URL` for remote access.
- Follow the [English handbook](https://github.com/STRUEXIO/fobu/blob/v0.1.2/docs/guide/README.md) or [deutsches Handbuch](https://github.com/STRUEXIO/fobu/blob/v0.1.2/docs/guide/README.de.md) for Portainer, email and backups.
- The web and API containers run as non-root users. The web service includes the corresponding application source at `/fobu-source.tar.gz`.

# FoBu

The initial source package includes separate web and API images, PostgreSQL, a visual form editor, conditional questions, registrations, live polls and PDF and spreadsheet exports.
