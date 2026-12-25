![FoBu – self-hosted forms, surveys and live quizzes](docs/header-en.png)

[Deutsch](README.de.md) · [Installation](#run-locally) · [Handbook](docs/guide/README.md) · [Field types](docs/guide/fields.md) · [Security](SECURITY.md)

Create a workshop registration, route participants to follow-up questions and export responses from your own server. FoBu includes a visual editor, a public form renderer and a PostgreSQL-backed API. Use the editor in English or German and choose the languages of each form separately. [Create a bilingual form](docs/guide/languages.md).

![Edit workshop feedback in English](docs/guide/images/editor.png)

| Plan | Collect | Follow up |
| --- | --- | --- |
| Start from a template and add conditional sections. | Collect sign-ups, attachments and consent. | Review individual answers, assign a status and export XLSX or PDF. |
| Preview layouts on different screens. | Run live polls, quizzes and Q&A sessions. | Send invitations and track attendance or payments. |

### From editor to participant

| Participant view | Response analytics |
| --- | --- |
| ![English feedback form](docs/guide/images/form.png) | ![Workshop results](docs/guide/images/responses.png) |

## Run locally

Download **docker-compose.yml** and **init-env.sh** from the same release. You need Docker Compose v2 and OpenSSL.

1. Run `sh init-env.sh`. Set ADMIN_EMAIL in the generated .env file before first start. Keep its credentials private.
2. Run `docker compose up -d` and check `docker compose ps`.
3. Open http://localhost:8080/app/ and sign in with ADMIN_EMAIL and ADMIN_PASSWORD. Create a form with **Neues Formular**, add a required question, preview it and open it for responses. Submit a test via the shared link and check **Antworten**.

Compose uses ghcr.io/struexio/fobu-api:0.2.0 and ghcr.io/struexio/fobu-web:0.2.0. For an unreleased checkout use `docker compose -f docker-compose.build.yml up -d --build` instead. Set FOBU_PORT to change the host port. For Portainer, HTTPS, upgrades and backups see the [operator guide](docs/guide/README.md).

Prefer a subscription? [FoBu hosting by STRUEX](https://fobu-app.de).

## Development and licensing

[Contribute](CONTRIBUTING.md) · [Changes](CHANGES.md) · [AGPL-3.0-only](LICENSE) · [Application dependencies](THIRD_PARTY_NOTICES.txt) · [Runtime sources and licenses](RUNTIME_NOTICES.txt)

Each web image serves its corresponding source at `/fobu-source.tar.gz`. Keep the source link available to network users and update SOURCE.txt when changing files.
