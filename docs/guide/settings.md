# Team, access and environment

[Handbook](README.md) · [Deutsch](settings.de.md)

## Delegate a folder

Create a group for the workshop team, add one test member and share a folder with that group. Grants may apply to all forms, a folder including descendants or a single form. Check access with the member account. If removing a grant has no visible effect, inspect parent folders and group memberships. Check file library folders and recipient lists separately.

Use **Ansehen** for viewing, **Antworten** for handling responses, **Bearbeiten** for changing the form and **Verwalten** for management including sharing and automations. Start with the narrowest scope. Under **Administration → Anmeldung** connect an OpenID Connect provider using its issuer and client settings. Register the displayed callback with the provider. Test a new member in a private window before changing signup restrictions. Keep a working local administrator account.

## Which variables reach the container?

Compose reads `.env` for substitution. Only variables mapped into a service reach that container. For optional settings, put the values in `.env` or Portainer and add entries under the existing `services.api.environment`. This example is a Compose override called `mail.yml`. Use the same file combination on later updates.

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

Run `docker compose -f docker-compose.yml -f mail.yml up -d --wait`. In Portainer merge the entries into the API environment instead of duplicating the service. Never attach the entire secrets file to web.

## Configuration reference

- `ADMIN_EMAIL` identifies the bootstrap user. `ADMIN_PASSWORD` needs at least 12 characters in production. Changing it alone leaves an existing password intact. For recovery set `ADMIN_RESET_PASSWORD=true` on the API with the matching address and a new password. Recreate once, remove the flag, recreate again and test sign-in.

- `POSTGRES_PASSWORD` supplies the password embedded in `DATABASE_URL`. Use the generated hexadecimal value. A volume already contains its own database role credentials. `SESSION_SECRET` must be stable and at least 32 characters. Keep `SEED_EXAMPLES` false on real installations.

- `PUBLIC_BASE_URL` is the external origin. `FOBU_PORT` controls the host binding. Web resolves `API_UPSTREAM` (default `api:3000`) with `NGINX_RESOLVER` (Docker DNS `127.0.0.11`). `PORT` is the API listener. Changing it also requires adjusting health checks and the upstream.

- `COOKIE_SECURE` accepts `auto`, `true` or `false`. Match `TRUST_PROXY_HOPS` to trusted proxies. `RATE_LIMIT_LOGIN_PER_MINUTE` defaults to 10 and `RATE_LIMIT_SUBMIT_PER_MINUTE` to 20. Check proxy forwarding before raising limits for a shared network.

- The images set `NODE_ENV`, `APP_VERSION`, `UPLOAD_DIR` and `MIGRATIONS_DIR`. Preserve the upload mount at `/data`. `BACKUP_STATUS_FILE` reads an external status file at `/backups/status.json` by default. It does not schedule backups.

---

[Responses, approvals and reports](responses.md) · [Handbook](README.md) · [Deutsch](settings.de.md) · [Email, integrations and payments](integrations.md)
