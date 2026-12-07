#!/usr/bin/env bash
# Puts the previous web build back (infra/public/build-web.sh keeps one): current/ and previous/ trade
# places, so running it a second time rolls forward again. No rebuild, no restart; the edge serves
# the swapped folder on the next request.
#
#   infra/public/rollback-web.sh
#
# The web app and the API must match: roll the API back with infra/public/release.sh rollback, which
# calls this script.
set -euo pipefail

ROOT=${PUBLIC_WEB_ROOT:-$HOME/webatlas-data/public-web}
if [ ! -d "$ROOT/previous" ]; then
  echo "rollback-web: no previous build in $ROOT" >&2
  exit 1
fi
from=$(cat "$ROOT/current/.commit" 2>/dev/null || echo none)
mv "$ROOT/current" "$ROOT/.swap-$$"
mv "$ROOT/previous" "$ROOT/current"
mv "$ROOT/.swap-$$" "$ROOT/previous"
echo "rollback-web: $from -> $(cat "$ROOT/current/.commit")"
