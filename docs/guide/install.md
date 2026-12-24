# Installation and first sign-in

[Handbook](README.md) · [Deutsch](install.de.md)

## Choose a deployment

For a tagged release, download `docker-compose.yml` and `init-env.sh` from **the same release** into an empty directory. The stack pulls a matching pair of web and API images. PostgreSQL 18 holds responses and settings. The API stores uploaded files on a separate volume. Reserve room for both volumes and a backup before you start.

With a source checkout, use `docker-compose.build.yml` from the repository root instead. Before the first release the registry images may be unavailable. Run the following checks on the Docker host. Use Compose v2 with support for `--wait`.

```sh
docker compose version
openssl version
sh init-env.sh
```

The script creates a private `.env` next to itself and refuses to replace an existing file. Replace `ADMIN_EMAIL` with your address **before** startup. Save the generated admin password in a password manager. Leave the database and session values intact. For a second instance use a separate directory, a distinct Compose project name (`-p` on every command), fresh secrets and another host port.

## Start and verify

For a source build, run `export COMPOSE_FILE=docker-compose.build.yml` in this shell and repeat it in new shells. Use `docker compose up -d --build --wait` for the first build. With the release files, run the commands below directly.

```sh
docker compose config --quiet
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:8080/healthz
curl -fsS http://127.0.0.1:8080/api/health
```

Expect `ok` from the web server and a successful API response. Visit [the editor](http://localhost:8080/app/) on that host. Sign in, create a disposable form and send one test response. Restart the stack and confirm the response persists. A green web check alone only verifies the web listener.

## Portainer and external ports

In **Stacks**, add a standalone Docker stack, paste the release Compose file and supply the generated values as stack environment variables. Do not paste credentials into the YAML. Deploy and inspect all three containers. When editing the stack, preserve its name and volumes. A remote browser's `localhost` points to that browser's machine.

For example, set `FOBU_PORT=8090` and recreate the stack. Test `http://localhost:8090/app/` on the server. The binding is `127.0.0.1:8090:80`. Route a host proxy there. For a proxy in another container, join it to the web service on a shared network and use a unique network alias on port 80. Keep the database and API off that network where possible.

---

[Handbook](README.md) · [Deutsch](install.de.md) · [Build and test a form](editor.md)
