#!/usr/bin/env bash
# Checks WebATLAS on this server every 5 minutes (webatlas-watch.timer) and reports through notify.sh
# when something goes wrong and when it comes right again; a problem that lasts is reported again
# every 6 hours. A quiet run writes nothing but the heartbeat file.
#
#   infra/ops/watch.sh          # one check, as the timer runs it
#   infra/ops/watch.sh --print  # the same, printing what it found
#
# Checks: every long-running container of the `webatlas` Compose project is running and not
# unhealthy; the public API service is active; edge, API, GeoServer, Keycloak and GeoNode answer on
# this host; the public address answers through the organisation's edge proxy; / and /home keep
# enough free space (WATCH_MIN_FREE_GB_ROOT, WATCH_MIN_FREE_GB_HOME in ops.env).
set -uo pipefail

# shellcheck source=notify.sh
. "$(dirname "$(readlink -f "$0")")/notify.sh"

STATE=${WATCH_STATE_DIR:-$HOME/webatlas-data/ops}
MIN_ROOT=${WATCH_MIN_FREE_GB_ROOT:-5}
MIN_HOME=${WATCH_MIN_FREE_GB_HOME:-8}
REMIND_SECONDS=${WATCH_REMIND_SECONDS:-21600}
PUBLIC_URL=${WATCH_PUBLIC_URL:-https://webatlas.datasphere.id.vn/healthz}
mkdir -p "$STATE"

problems=()

# Containers. One-shot services (geoserver-data-dir, geonode-init, tools) are not expected to run.
for svc in db geoserver keycloak redis django celery geonode edge worker catalogue-gate \
           dagster-webserver dagster-daemon dagster-frame dagster-auth; do
  s=$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "webatlas-$svc-1" 2>/dev/null) ||
    { problems+=("container $svc: missing"); continue; }
  case "$s" in
    "running unhealthy") problems+=("container $svc: unhealthy") ;;
    running*) ;;
    *) problems+=("container $svc: ${s% }") ;;
  esac
done

systemctl --user is-active --quiet webatlas-public-api || problems+=("service webatlas-public-api: $(systemctl --user is-active webatlas-public-api)")

probe() { # <name> <expected codes regex> <curl args...>
  local name=$1 want=$2 code
  shift 2
  code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$@")
  [[ $code =~ ^($want)$ ]] || problems+=("$name: HTTP $code")
}
probe "edge" 200 http://127.0.0.1:4000/healthz
probe "API" 200 http://127.0.0.1:13010/health
probe "GeoServer WMS" 200 'http://127.0.0.1:18081/geoserver/ows?service=WMS&request=GetCapabilities'
probe "Keycloak" 200 http://127.0.0.1:8180/auth/realms/webatlas/.well-known/openid-configuration
probe "GeoNode" 200 -H 'Host: webatlas.datasphere.id.vn' -H 'X-Forwarded-Proto: https' http://127.0.0.1:4000/catalogue/
probe "public address" 200 "$PUBLIC_URL"

free_gb() { df --output=avail -B1G "$1" | tail -1 | tr -d ' '; }
r=$(free_gb /); h=$(free_gb /home)
[ "$r" -ge "$MIN_ROOT" ] || problems+=("disk /: ${r} GB free (alert under $MIN_ROOT)")
[ "$h" -ge "$MIN_HOME" ] || problems+=("disk /home: ${h} GB free (alert under $MIN_HOME)")

now=$(printf '%s\n' "${problems[@]}" | sed '/^$/d' | sort)
before=$(cat "$STATE/watch.problems" 2>/dev/null || true)
date -u +%FT%TZ > "$STATE/watch.heartbeat"

if [ "${1:-}" = --print ]; then
  echo "free: / ${r} GB, /home ${h} GB"
  [ -n "$now" ] && printf '%s\n' "$now" || echo "all checks pass"
fi

new=$(comm -13 <(printf '%s\n' "$before" | sed '/^$/d') <(printf '%s\n' "$now" | sed '/^$/d'))
gone=$(comm -23 <(printf '%s\n' "$before" | sed '/^$/d') <(printf '%s\n' "$now" | sed '/^$/d'))
[ -n "$new" ] && notify "PROBLEM" "$new"
[ -n "$gone" ] && notify "RECOVERED" "$gone"
if [ -z "$new" ] && [ -n "$now" ] && [ -f "$STATE/watch.reminded" ] &&
   [ $(( $(date +%s) - $(stat -c %Y "$STATE/watch.reminded") )) -ge "$REMIND_SECONDS" ]; then
  notify "STILL FAILING" "$now"
  touch "$STATE/watch.reminded"
fi
[ -n "$new" ] && touch "$STATE/watch.reminded"
printf '%s\n' "$now" > "$STATE/watch.problems"
exit 0
