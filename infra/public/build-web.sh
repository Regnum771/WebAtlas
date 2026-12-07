#!/usr/bin/env bash
# Builds the public web app and swaps it in for the edge nginx (infra/platform/edge/default.conf).
#
#   infra/public/build-web.sh            # from the checkout to publish
#
# The build uses same-origin addresses (`/api`, `/geoserver`), so it works on the public hostname
# and on 192.168.88.15:4000 alike. nginx serves $ROOT/current; the new build is written next to it
# and renamed into place, so a request never sees a half-written folder.
set -euo pipefail

# The checkout to build: this script's own, or WEBATLAS_BUILD_REPO (release.sh builds an older
# release's checkout with this newer script).
REPO=${WEBATLAS_BUILD_REPO:-$(cd "$(dirname "$0")/../.." && pwd)}
ROOT=${PUBLIC_WEB_ROOT:-$HOME/webatlas-data/public-web}
# The root disk is full and shared: Vite and npm temporary files go to /home.
export TMPDIR=${TMPDIR:-$HOME/.cache/webatlas-build}
mkdir -p "$ROOT" "$TMPDIR"

STAGE=$(mktemp -d "$ROOT/.build-XXXXXX")
trap 'rm -rf "$STAGE"' EXIT

cd "$REPO/apps/web"
# Empty, not unset: an unset VITE_API_BASE_URL falls back to http://localhost:3001.
VITE_API_BASE_URL= VITE_GEOSERVER_URL=/geoserver \
  npx --no-update-notifier vite build --outDir "$STAGE" --emptyOutDir --logLevel warn

# Built with localhost addresses means the variables did not reach the build: refuse to publish it.
if grep -rqE 'localhost:(3001|8080)' "$STAGE"; then
  echo "build-web: the build still points at localhost; not published" >&2
  exit 1
fi
chmod -R a+rX "$STAGE"
git -C "$REPO" rev-parse --short HEAD > "$STAGE/.commit"

# Swap: the running build becomes previous/ (one step back: infra/public/rollback-web.sh), the new
# one current/. Only the build before that is removed.
if [ -d "$ROOT/previous" ]; then mv "$ROOT/previous" "$ROOT/.old-$$"; fi
if [ -d "$ROOT/current" ]; then mv "$ROOT/current" "$ROOT/previous"; fi
mv "$STAGE" "$ROOT/current"
trap - EXIT
rm -rf "$ROOT/.old-$$"
echo "build-web: published $(cat "$ROOT/current/.commit") to $ROOT/current" \
  "(previous: $(cat "$ROOT/previous/.commit" 2>/dev/null || echo none))"
