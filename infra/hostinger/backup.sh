#!/usr/bin/env bash
# Nightly snapshot of the SQLite database and uploaded files into the `backups` volume (on this VPS only).
# Off-host copies are not configured yet: until they are, a lost VPS disk loses these backups too.
set -euo pipefail
cd /opt/milenvia
umask 077
# Share the updater's lock: never snapshot while a deployment is stopping the API or migrating.
exec 9>.update.lock
flock -w 1800 9
compose=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
name="nightly-$(date -u +%Y%m%dT%H%M%SZ)"
"${compose[@]}" exec -T api node apps/api/operator.mjs backup "/backups/$name"
"${compose[@]}" exec -T api node apps/api/operator.mjs verify
# Keep the 14 newest nightly snapshots.
"${compose[@]}" exec -T api sh -c 'cd /backups && ls -1d nightly-* 2>/dev/null | sort | head -n -14 | xargs -r rm -rf --'
echo "Backup $name written and verified"
