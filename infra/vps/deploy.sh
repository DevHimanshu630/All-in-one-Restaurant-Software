#!/usr/bin/env bash
# Updates the copy on this server to the newest code of a branch.
#
#   infra/vps/deploy.sh [branch]        (default: develop)
#
# Keeps the images that were running as "previous", so rollback.sh can put
# them back in seconds without building. Jira: RMS-330, RMS-332.
set -euo pipefail
cd "$(dirname "$0")"
branch="${1:-develop}"
port="$(grep -E '^WEB_PORT=' .env | cut -d= -f2)"; port="${port:-3100}"
log=/var/log/rms-deploy-history.log
started=$(date +%s)

from="$(git rev-parse --short HEAD)"
# What runs now is kept, to go back to.
for part in api web; do
  if docker image inspect "rms-$part:latest" >/dev/null 2>&1; then docker tag "rms-$part:latest" "rms-$part:previous"; fi
done
echo "$from" > .previous-version

git fetch -q origin
git checkout -q "$branch"
git pull -q --ff-only origin "$branch"
to="$(git rev-parse --short HEAD)"
echo "Deploying $from -> $to ($branch)"

# The database is migrated first; the applications are replaced only if that worked.
# The version is shown on the platform's Health screen.
APP_VERSION="$to" docker compose --env-file .env up -d --build

healthy=""
for _ in $(seq 1 40); do
  if curl -fsS -m 5 "http://127.0.0.1:$port/api/v1/health" 2>/dev/null | grep -q '"database":"up"'; then healthy=yes; break; fi
  sleep 3
done
took=$(( $(date +%s) - started ))
if [ -z "$healthy" ]; then
  echo "$(date -u +%FT%TZ) FAILED $from -> $to after ${took}s by ${SUDO_USER:-$USER}" >> "$log"
  echo "The health check failed after the update. To go back to $from: infra/vps/rollback.sh" >&2
  exit 1
fi
echo "$(date -u +%FT%TZ) deployed $from -> $to in ${took}s by ${SUDO_USER:-$USER}" >> "$log"
echo "Running $to. Health check passed. Took ${took}s."
