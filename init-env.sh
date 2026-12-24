#!/bin/sh
set -euC
umask 077
cd "$(dirname "$0")"
if [ -e .env ] || [ -L .env ]; then echo 'Refusing to overwrite .env' >&2; exit 1; fi
db=$(openssl rand -hex 24)
session=$(openssl rand -hex 32)
admin=$(openssl rand -hex 20)
printf 'POSTGRES_PASSWORD=%s\nSESSION_SECRET=%s\nADMIN_EMAIL=admin@example.org\nADMIN_PASSWORD=%s\nFOBU_PORT=8080\n' "$db" "$session" "$admin" > .env
echo 'Set ADMIN_EMAIL in .env before first start. Keep this file private.'
