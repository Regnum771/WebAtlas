#!/usr/bin/env bash
# Adds the public addresses to the webatlas realm's clients and removes retired ones. Safe to rerun:
# an address already there is not added twice. Keycloak's realm import (platform/keycloak) only runs
# on the first start, so changes to a running realm go through its admin API, here via kcadm.
# Design: docs/superpowers/specs/2026-11-17-public-access-design.md ("Settings that change").
#
#   infra/public/keycloak-clients.sh            # needs infra/.env (KC_ADMIN_PASSWORD) and the container
set -euo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
CONTAINER=${KEYCLOAK_CONTAINER:-webatlas-keycloak-1}
# Keycloak's own address inside its container; /auth on this server (KC_HTTP_RELATIVE_PATH).
SERVER=${KEYCLOAK_SERVER:-http://localhost:8080/auth}
WEB=https://webatlas.datasphere.id.vn
CAT=https://webatlas-catalogue.datasphere.id.vn

# infra/.env is not in git; from a worktree, point ENV_FILE at the main checkout's.
ENV_FILE=${ENV_FILE:-$REPO/infra/.env}
PASSWORD=$(sed 's/\r$//' "$ENV_FILE" | grep -E '^KC_ADMIN_PASSWORD=' | cut -d= -f2-)
[ -n "$PASSWORD" ] || { echo "keycloak-clients: KC_ADMIN_PASSWORD missing from $ENV_FILE" >&2; exit 1; }
kc() { docker exec "$CONTAINER" /opt/keycloak/bin/kcadm.sh "$@" --config /tmp/kcadm-public.config; }
# The password goes through stdin, never onto a command line another user's `ps` could read.
docker exec -i "$CONTAINER" sh -c 'read -r p; /opt/keycloak/bin/kcadm.sh config credentials --server "$1" \
  --realm master --user admin --password "$p" --config /tmp/kcadm-public.config >/dev/null' _ "$SERVER" <<<"$PASSWORD"
trap 'docker exec "$CONTAINER" rm -f /tmp/kcadm-public.config' EXIT

# client  add-redirect  add-origin  add-post-logout  remove (space-separated, any of the three)
update() {
  local client=$1 redirect=$2 origin=$3 logout=$4 remove=${5:-}
  local id; id=$(kc get clients -r webatlas -q "clientId=$client" --fields id | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["id"])')
  kc get "clients/$id" -r webatlas | python3 -c '
import json, sys
c = json.load(sys.stdin)
redirect, origin, logout, remove = sys.argv[1:5]
remove = set(remove.split())
def merged(current, add):
    out = [u for u in current if u not in remove]
    return out + ([add] if add not in out else [])
attrs = c.get("attributes") or {}
post = [u for u in (attrs.get("post.logout.redirect.uris") or "").split("##") if u]
print(json.dumps({
    "redirectUris": merged(c.get("redirectUris") or [], redirect),
    "webOrigins": merged(c.get("webOrigins") or [], origin),
    "attributes": {"post.logout.redirect.uris": "##".join(merged(post, logout))},
}))' "$redirect" "$origin" "$logout" "$remove" \
    | docker exec -i "$CONTAINER" /opt/keycloak/bin/kcadm.sh update "clients/$id" -r webatlas -f - --config /tmp/kcadm-public.config
  echo "keycloak-clients: $client updated"
}

# The retired LAN demo (192.168.88.15:5173, 2026-11-17).
LAN="http://192.168.88.15:5173/api/auth/oidc/callback http://192.168.88.15:5173 http://192.168.88.15:5173/*"

update webatlas-api "$WEB/api/auth/oidc/callback" "$WEB" "$WEB/*" "$LAN"
# GeoNode's first planned hostname, two levels deep (catalogue.webatlas.…), which Cloudflare's free
# certificate does not cover; replaced by webatlas-catalogue.… on 2026-11-30.
OLD_CAT=https://catalogue.webatlas.datasphere.id.vn
OLD_CAT_URIS="$OLD_CAT/account/geonode_openid_connect/login/callback/ $OLD_CAT $OLD_CAT/*"

update geonode "$CAT/account/geonode_openid_connect/login/callback/" "$CAT" "$CAT/*" "$OLD_CAT_URIS"
# GeoNode on the LAN (edge listener 4001) until the public catalogue name resolves; remove these when
# it does (add them to the removal list of the line above).
LAN_CAT=http://192.168.88.15:4001
update geonode "$LAN_CAT/account/geonode_openid_connect/login/callback/" "$LAN_CAT" "$LAN_CAT/*"
# GeoNode under the WebATLAS hostname (https://webatlas.datasphere.id.vn/catalogue/, FORCE_SCRIPT_NAME).
PATH_CAT=https://webatlas.datasphere.id.vn/catalogue
update geonode "$PATH_CAT/account/geonode_openid_connect/login/callback/" "https://webatlas.datasphere.id.vn" "$PATH_CAT/*"

# GeoNode's sign-in gate (oauth2-proxy `catalogue-gate`, docker-compose.server.yml): created once, with
# the secret from infra/.env, like the realm import's `dagster` client (PKCE, and its own audience in
# the access token, which oauth2-proxy checks). A rerun leaves an existing client as it is.
GATE_SECRET=$(sed 's/\r$//' "$ENV_FILE" | grep -E '^KC_GEONODE_GATE_SECRET=' | cut -d= -f2-)
if [ -z "$(kc get clients -r webatlas -q clientId=geonode-gate --fields id | python3 -c 'import json,sys; print("".join(c["id"] for c in json.load(sys.stdin)))')" ]; then
  [ -n "$GATE_SECRET" ] || { echo "keycloak-clients: KC_GEONODE_GATE_SECRET missing from $ENV_FILE" >&2; exit 1; }
  python3 -c '
import json, re, sys
cat, env_file = sys.argv[1:3]
# Read here, not passed as an argument: arguments show in `ps` to every user.
secret = next(l.split("=", 1)[1].strip() for l in open(env_file) if re.match(r"KC_GEONODE_GATE_SECRET=", l))
print(json.dumps({
    "clientId": "geonode-gate", "name": "GeoNode sign-in gate", "enabled": True, "protocol": "openid-connect",
    "publicClient": False, "secret": secret, "standardFlowEnabled": True, "directAccessGrantsEnabled": False,
    "implicitFlowEnabled": False, "serviceAccountsEnabled": False,
    "redirectUris": [cat + "/oauth2/callback"], "webOrigins": [cat],
    "attributes": {"pkce.code.challenge.method": "S256", "post.logout.redirect.uris": cat + "/*"},
    "protocolMappers": [{"name": "geonode-gate-audience", "protocol": "openid-connect",
        "protocolMapper": "oidc-audience-mapper", "config": {"included.client.audience": "geonode-gate",
        "id.token.claim": "false", "access.token.claim": "true"}}],
}))' "$CAT" "$ENV_FILE" \
    | docker exec -i "$CONTAINER" /opt/keycloak/bin/kcadm.sh create clients -r webatlas -f - --config /tmp/kcadm-public.config >/dev/null
  echo "keycloak-clients: geonode-gate created"
else
  echo "keycloak-clients: geonode-gate exists, left as it is"
fi
