#!/usr/bin/env bash
set -euo pipefail
cd /opt/milenvia
umask 077
exec 9>.update.lock
flock -n 9 || exit 0

git -C repo fetch --quiet origin main
target=$(git -C repo rev-parse 'FETCH_HEAD^{commit}')
if [[ $# -gt 1 || (${1:-} != "" && ${1:-} != "--retry") ]]; then
  echo "Usage: milenvia-update [--retry]" >&2
  exit 2
fi
current=$(cat .update-status 2>/dev/null || true)
if [[ $current == "live $target" ]]; then exit 0; fi
if [[ $current == "attempt $target" && ${1:-} != "--retry" ]]; then
  echo "Previous attempt needs review. Use --retry after correcting the failure." >&2
  exit 1
fi
if [[ -n $(git -C repo status --porcelain) ]]; then
  echo "Deployment checkout contains local changes." >&2
  exit 1
fi
status() {
  printf '%s %s\n' "$1" "$target" > .update-status.tmp
  mv .update-status.tmp .update-status
}
status attempt
git -C repo checkout --quiet --detach "$target"
compose=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" build api edge
# Keep the old containers up during the build. The offline operator takes a
# verified pre-upgrade snapshot before changing the persistent SQLite schema.
"${compose[@]}" stop api
"${compose[@]}" run --rm -T --no-deps api node apps/api/operator.mjs upgrade "/backups/pre-${target:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"
"${compose[@]}" up -d --no-build --wait --wait-timeout 90 api edge
for attempt in {1..20}; do
  if curl -fsS --max-time 4 -H 'Host: pm.brandmatrix.com' http://127.0.0.1:8082/api/v1/health/ready |
      python3 -c 'import json,sys; sys.exit(json.load(sys.stdin).get("ok") is not True)' &&
      curl -fsS --max-time 4 -H 'Host: pm.brandmatrix.com' http://127.0.0.1:8082/ | grep -iq '</html>'; then
    status live
    echo "Healthy PM revision $target"
    exit 0
  fi
  sleep 2
done
echo "PM health checks failed. Inspect milenvia logs and the pre-upgrade backup." >&2
exit 1
