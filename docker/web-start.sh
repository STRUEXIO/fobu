#!/bin/sh
set -eu
set -f
umask 077
invalid() { echo "Invalid $1. Expected host or IP with optional port." >&2; exit 64; }
check() {
  case "$1" in ''|*[!a-zA-Z0-9._:\[\]-]*) invalid "$2";; esac
  printf '%s\n' "$1" | grep -Eq '^([[:alnum:]_][[:alnum:]_.-]*|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$' || invalid "$2"
  case "$1" in
    *']') ;;
    *:*) port=${1##*:}; [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || invalid "$2";;
  esac
}
check "$API_UPSTREAM" API_UPSTREAM
case "$NGINX_RESOLVER" in *[!a-zA-Z0-9.:\[\]\ ]*) invalid NGINX_RESOLVER;; esac
set -- $NGINX_RESOLVER
[ "$#" -gt 0 ] || invalid NGINX_RESOLVER
for dns do
  check "$dns" NGINX_RESOLVER
  case "$dns" in
    '['*) ;;
    *) printf '%s\n' "${dns%%:*}" | awk -F '[.]' 'NF != 4 { exit 1 } { for(i=1;i<=4;i++) if ($i+0 > 255) exit 1 }' || invalid NGINX_RESOLVER;;
  esac
  printf '%s\n' "$dns" | grep -Eq '^(([0-9]{1,3}\.){3}[0-9]{1,3}|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$' || invalid NGINX_RESOLVER
done
tmp=$(mktemp /tmp/site.XXXXXX)
trap 'rm -f "$tmp"' EXIT
sed -e 's|${API_UPSTREAM}|'"$API_UPSTREAM"'|g' -e 's|${NGINX_RESOLVER}|'"$NGINX_RESOLVER"'|g' /etc/nginx/site.template >"$tmp"
mv -f "$tmp" /tmp/site.conf
/usr/sbin/nginx -t -e stderr
exec /usr/sbin/nginx -e stderr -g 'daemon off;'
