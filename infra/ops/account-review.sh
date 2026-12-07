#!/usr/bin/env bash
# The monthly account review (docs/09 P-09; webatlas-account-review.timer, the 1st of each month):
# who holds which accounts and rights in WebATLAS, Keycloak, GeoNode and GeoServer, written to
# ~/webatlas-data/reports/account-review-<date>.txt (mode 600). The person in charge of releases
# reads it and removes what nobody needs any more. notify.sh sends the summary.
#
#   infra/ops/account-review.sh
set -euo pipefail

HERE=$(dirname "$(readlink -f "$0")")
# shellcheck source=notify.sh
. "$HERE/notify.sh"
REPO=${WEBATLAS_REPO:-$HOME/webatlas}
OUT_DIR=${REVIEW_DIR:-$HOME/webatlas-data/reports}
MAX_ADMINS=${REVIEW_MAX_ADMINS:-3}
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
OUT="$OUT_DIR/account-review-$(date -u +%F).txt"
umask 077

getv() { grep -E "^$1=" "$REPO/infra/.env" | head -1 | cut -d= -f2-; }
psql_wa() { docker exec -i webatlas-db-1 psql -U webatlas -d webatlas -X -q -P pager=off "$@"; }
kc() {
  docker exec webatlas-keycloak-1 /opt/keycloak/bin/kcadm.sh "$@" --no-config --server http://localhost:8080/auth \
    --realm master --user admin --password "$(getv KC_ADMIN_PASSWORD)"
}

{
  echo "WebATLAS account review, $(date -u '+%F %H:%M') UTC, $(hostname -s)"
  echo
  echo "== WebATLAS accounts (app.users)"
  psql_wa -c "SELECT role, is_active AS active, count(*) FROM app.users GROUP BY 1, 2 ORDER BY 1, 2"
  echo "-- administrators (role admin: every right everywhere, no group needed)"
  psql_wa -c "SELECT email, full_name, is_active AS active, oidc_subject IS NOT NULL AS sso_linked, created_at::date AS created
              FROM app.users WHERE role = 'admin' ORDER BY is_active DESC, email"
  echo "-- viewers and their groups"
  psql_wa -c "SELECT u.email, u.is_active AS active, coalesce(string_agg(g.name, '; ' ORDER BY g.name), '(no group)') AS groups
              FROM app.users u LEFT JOIN app.user_groups ug ON ug.user_id = u.id LEFT JOIN app.access_groups g ON g.id = ug.group_id
              WHERE u.role <> 'admin' GROUP BY u.email, u.is_active ORDER BY u.email"
  echo "-- permission groups"
  psql_wa -c "SELECT g.name,
                (SELECT count(*) FROM app.user_groups ug WHERE ug.group_id = g.id) AS members,
                (SELECT string_agg(p.permission::text, ', ' ORDER BY p.permission::text) FROM app.access_group_permissions p WHERE p.group_id = g.id) AS permissions,
                (SELECT string_agg(au.unit_code, ', ' ORDER BY au.unit_code) FROM app.access_group_units au WHERE au.group_id = g.id) AS units
              FROM app.access_groups g ORDER BY g.name"

  echo
  echo "== Keycloak, realm webatlas"
  kc get users -r webatlas --fields username,email,enabled,createdTimestamp --format csv --noquotes 2>/dev/null |
    awk -F, 'BEGIN { print "username, email, enabled, created" }
             { cmd = "date -u -d @" int($4 / 1000) " +%F"; cmd | getline d; close(cmd); print $1 ", " $2 ", " $3 ", " d }'
  echo "-- realm role dieu-phoi (Dagster)"
  kc get roles/dieu-phoi/users -r webatlas --fields username --format csv --noquotes 2>/dev/null || echo "(could not read)"

  echo
  echo "== GeoNode superusers and staff"
  docker exec webatlas-django-1 python manage.py shell -c "
from django.contrib.auth import get_user_model
for u in get_user_model().objects.filter(is_active=True).order_by('username'):
    if u.is_superuser or u.is_staff:
        print(f'{u.username}, superuser={u.is_superuser}, staff={u.is_staff}, last_login={u.last_login:%F}' if u.last_login else f'{u.username}, superuser={u.is_superuser}, staff={u.is_staff}, never signed in')
print('active accounts:', get_user_model().objects.filter(is_active=True).count())" 2>/dev/null | tail -n 20

  echo
  echo "== GeoServer accounts"
  curl -s -u "$(getv GEOSERVER_ADMIN_USER):$(getv GEOSERVER_ADMIN_PASSWORD)" \
    http://127.0.0.1:18081/geoserver/rest/security/usergroup/users.json |
    python3 -c 'import json,sys; [print(u["userName"], "enabled" if u["enabled"] else "disabled") for u in json.load(sys.stdin)["users"]]'
} > "$OUT" 2>&1

admins=$(psql_wa -At -c "SELECT count(*) FROM app.users WHERE role = 'admin' AND is_active")
demo=$(psql_wa -At -c "SELECT count(*) FROM app.users WHERE email ILIKE 'demo%' AND is_active")
summary="Report: $OUT
Active WebATLAS administrators: $admins (target at most $MAX_ADMINS)
Active demo accounts: $demo"
[ "$admins" -gt "$MAX_ADMINS" ] && summary="$summary
ACTION: more administrators than the target; move people to permission groups."
notify "Monthly account review" "$summary"
echo "$summary"
