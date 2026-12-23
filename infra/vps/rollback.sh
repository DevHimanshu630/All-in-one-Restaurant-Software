#!/usr/bin/env bash
# Puts back the version that ran before the last deploy.sh. No build: the
# images that were running were kept. The database is not touched, so what
# was entered since the update is still there. Jira: RMS-332.
#
#   infra/vps/rollback.sh
set -euo pipefail
cd "$(dirname "$0")"
port="$(grep -E '^WEB_PORT=' .env | cut -d= -f2)"; port="${port:-3100}"
log=/var/log/rms-deploy-history.log
started=$(date +%s)
[ -f .previous-version ] || { echo "No earlier version was kept on this server." >&2; exit 1; }
back="$(cat .previous-version)"
now="$(git rev-parse --short HEAD)"
for part in api web; do
  docker image inspect "rms-$part:previous" >/dev/null 2>&1 || { echo "The earlier image of $part is gone." >&2; exit 1; }
done
echo "Going back $now -> $back"
for part in api web; do
  docker tag "rms-$part:latest" "rms-$part:undone"
  docker tag "rms-$part:previous" "rms-$part:latest"
done
# The code folder follows, so the next deploy.sh starts from what is running.
git checkout -q "$back"
APP_VERSION="$(git rev-parse --short HEAD)" docker compose --env-file .env up -d --no-build

healthy=""
for _ in $(seq 1 40); do
  if curl -fsS -m 5 "http://127.0.0.1:$port/api/v1/health" 2>/dev/null | grep -q '"database":"up"'; then healthy=yes; break; fi
  sleep 3
done
took=$(( $(date +%s) - started ))
[ -n "$healthy" ] || { echo "$(date -u +%FT%TZ) ROLLBACK FAILED $now -> $back by ${SUDO_USER:-$USER}" >> "$log"; echo "The health check failed after going back." >&2; exit 1; }
echo "$(date -u +%FT%TZ) rolled back $now -> $back in ${took}s by ${SUDO_USER:-$USER}" >> "$log"
echo "Running $back again. Health check passed. Took ${took}s."
