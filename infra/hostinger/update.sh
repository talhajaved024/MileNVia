#!/usr/bin/env bash
# Deploys the newest CI-verified revision. CI (.github/workflows/verify.yml, job "promote") moves the `production`
# branch to a main commit only after every verification job passed, so this never builds an unverified commit.
set -euo pipefail
if [[ $# -gt 1 || (${1:-} != "" && ${1:-} != "--retry") ]]; then
  echo "Usage: milenvia-update [--retry]" >&2
  exit 2
fi
cd /opt/milenvia
umask 077
exec 9>.update.lock
flock -n 9 || exit 0

branch=${PM_DEPLOY_BRANCH:-production}
domain=$(sed -n 's/^DOMAIN=//p' .env | tail -n 1)
if [[ -z $domain ]]; then
  echo "Set DOMAIN in /opt/milenvia/.env." >&2
  exit 1
fi

git -C repo fetch --quiet origin "$branch"
target=$(git -C repo rev-parse 'FETCH_HEAD^{commit}')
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
echo "Deploying $target"
# The checkout gets ordinary modes (umask 077 above keeps only our own status files private): the code is public, the
# containers run as a non-root user, and /opt/milenvia itself stays root-only.
(umask 022 && git -C repo checkout --quiet --detach "$target")
compose=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" build api edge
# Keep the old containers up during the build. The offline operator takes a
# verified pre-upgrade snapshot before changing the persistent SQLite schema.
"${compose[@]}" stop api
"${compose[@]}" run --rm -T --no-deps api node apps/api/operator.mjs upgrade "/backups/pre-${target:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"
"${compose[@]}" up -d --no-build --wait --wait-timeout 90 api edge
for attempt in {1..20}; do
  # Quiet while the containers start: early attempts are refused or answer empty, which is expected.
  if curl -fsS --max-time 4 -H "Host: $domain" http://127.0.0.1:8082/api/v1/health/ready 2>/dev/null |
      python3 -c 'import json,sys; sys.exit(json.load(sys.stdin).get("ok") is not True)' 2>/dev/null &&
      curl -fsS --max-time 4 -H "Host: $domain" http://127.0.0.1:8082/ 2>/dev/null | grep -iq '</html>'; then
    status live
    # Keep the 10 newest pre-upgrade snapshots; every deployment adds one.
    "${compose[@]}" exec -T api sh -c 'cd /backups && ls -1d pre-* 2>/dev/null | sort -t- -k3 | head -n -10 | xargs -r rm -rf --' || true
    docker image prune -f --filter "label=com.docker.compose.project=milenvia" >/dev/null || true
    echo "Healthy PM revision $target"
    exit 0
  fi
  sleep 2
done
echo "PM health checks failed. Inspect milenvia logs and the pre-upgrade backup." >&2
exit 1
