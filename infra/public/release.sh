#!/usr/bin/env bash
# Publishes WebATLAS from a checkout of its own, ~/webatlas-release, and not from ~/webatlas, the
# working tree the running stack mounts its configuration from (edge, GeoNode, Compose). The public
# API runs from this checkout (webatlas-public-api.service) and the web build is made from it, so
# changing the release never changes the stack, and the other way round.
#
#   infra/public/release.sh <commit>     # e.g. origin/main, after `git fetch` in ~/webatlas
#   infra/public/release.sh rollback     # back to the release before: API and web build together
#   infra/public/release.sh status
#
# A release that changes edge, Compose or GeoNode configuration also needs ~/webatlas moved to the
# same commit (docs/09_RELEASE_VA_TRIEN_KHAI.md §3.4). A migration is run by hand before the release.
set -euo pipefail

REPO=${WEBATLAS_REPO:-$HOME/webatlas}
# build-web.sh and rollback-web.sh are taken from here, not from the release checkout: an older
# release may not have them, or have a build-web.sh that drops the previous build.
HERE=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
REL=${WEBATLAS_RELEASE_DIR:-$HOME/webatlas-release}
STATE=${WEBATLAS_RELEASE_STATE:-$HOME/webatlas-data/release}
WEB=${PUBLIC_WEB_ROOT:-$HOME/webatlas-data/public-web}
NODE_BIN=${NODE_BIN:-$HOME/.local/opt/node-v22.23.4-linux-x64/bin}
export PATH="$NODE_BIN:$PATH"
# The root disk is full and shared: npm and Vite temporary files go to /home.
export TMPDIR=${TMPDIR:-$HOME/.cache/webatlas-build}
mkdir -p "$STATE" "$TMPDIR"

say() { echo "release: $*"; }

# The checkout at <sha>, with its dependencies and the built @webatlas/shared the API imports.
checkout() {
  local sha=$1
  if [ -d "$REL" ]; then
    git -C "$REL" checkout -q --detach "$sha"
  else
    git -C "$REPO" worktree add -q --detach "$REL" "$sha"
  fi
  # npm ci only when the lockfile changed: it rewrites ~450 MB on a disk that is nearly full.
  local lock
  lock=$(sha256sum "$REL/package-lock.json" | cut -c1-16)
  if [ "$(cat "$REL/node_modules/.release-lock" 2>/dev/null)" != "$lock" ]; then
    say "installing dependencies"
    (cd "$REL" && npm ci --no-audit --no-fund --loglevel=error)
    echo "$lock" > "$REL/node_modules/.release-lock"
  fi
  (cd "$REL" && npm run --silent build:shared)
}

restart_api() {
  # The unit file is linked from ~/webatlas (webatlas-public-api.service): pick up any change to it.
  systemctl --user daemon-reload
  systemctl --user restart webatlas-public-api
  local i
  for i in $(seq 1 45); do
    if curl -fsS -o /dev/null http://127.0.0.1:13010/health; then
      say "API healthy, running from $(readlink -f /proc/"$(systemctl --user show -p MainPID --value webatlas-public-api)"/cwd)"
      return 0
    fi
    sleep 2
  done
  say "the API did not come up: see ~/webatlas-data/logs/public-api.log; 'release.sh rollback' goes back" >&2
  return 1
}

case "${1:-}" in
  status)
    echo "release:  $(cat "$STATE/current" 2>/dev/null || echo none)  (before: $(cat "$STATE/previous" 2>/dev/null || echo none))"
    echo "checkout: $(git -C "$REL" rev-parse --short HEAD 2>/dev/null || echo none) in $REL"
    echo "web:      $(cat "$WEB/current/.commit" 2>/dev/null || echo none)  (previous build: $(cat "$WEB/previous/.commit" 2>/dev/null || echo none))"
    echo "api:      $(systemctl --user is-active webatlas-public-api), cwd $(readlink -f /proc/"$(systemctl --user show -p MainPID --value webatlas-public-api)"/cwd 2>/dev/null || echo '?')"
    ;;
  rollback)
    prev=$(cat "$STATE/previous" 2>/dev/null) || { say "no release to go back to" >&2; exit 1; }
    cur=$(cat "$STATE/current")
    say "rolling back ${cur:0:7} -> ${prev:0:7}"
    checkout "$prev"
    # The previous web build is kept (build-web.sh): swap it back rather than rebuild, if the web app
    # it was built from is the same as this release's.
    kept=$(cat "$WEB/previous/.commit" 2>/dev/null || true)
    if [ -n "$kept" ] && git -C "$REPO" diff --quiet "$kept" "$prev" -- apps/web packages/shared packages/theme 2>/dev/null; then
      "$HERE/rollback-web.sh"
    else
      WEBATLAS_BUILD_REPO="$REL" "$HERE/build-web.sh"
    fi
    echo "$cur" > "$STATE/previous"
    echo "$prev" > "$STATE/current"
    restart_api
    ;;
  ""|-*)
    sed -n '2,13p' "$0"
    exit 2
    ;;
  *)
    sha=$(git -C "$REPO" rev-parse --verify "$1^{commit}")
    cur=$(cat "$STATE/current" 2>/dev/null || true)
    say "publishing ${sha:0:7}${cur:+ (was ${cur:0:7})}"
    checkout "$sha"
    WEBATLAS_BUILD_REPO="$REL" "$HERE/build-web.sh"
    if [ -n "$cur" ] && [ "$cur" != "$sha" ]; then echo "$cur" > "$STATE/previous"; fi
    echo "$sha" > "$STATE/current"
    restart_api
    ;;
esac
