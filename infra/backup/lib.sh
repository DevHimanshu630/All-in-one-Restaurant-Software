#!/usr/bin/env bash
# Shared by backup.sh, restore.sh and verify.sh.
set -euo pipefail

die() { echo "ERROR: $*" >&2; exit 1; }
need() { [ -n "${!1:-}" ] || die "Set $1. See docs/operations/backup-and-restore.md."; }

# The PostgreSQL tools must be version 17, like the server. On a machine that
# has none, name a running PostgreSQL container and they are run inside it.
pg() {
  local tool="$1"; shift
  if [ -n "${PG_DOCKER_CONTAINER:-}" ]; then
    docker exec -i "$PG_DOCKER_CONTAINER" "$tool" "$@"
  else
    command -v "$tool" >/dev/null || die "$tool not found. Install the PostgreSQL 17 client, or set PG_DOCKER_CONTAINER."
    "$tool" "$@"
  fi
}

# AES-256, key stretched from the passphrase. The passphrase is read from the
# environment, so it never shows in the list of running programs.
encrypt() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE; }
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE; }

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }

# The database name in a connection address, for messages and safety checks.
db_name() { echo "$1" | sed -E 's#^[a-z]+://[^/]+/([^?]+).*#\1#'; }

# Tells the team when a backup fails. Set BACKUP_ALERT_WEBHOOK to a Slack or
# similar incoming webhook; without it the failure is only in the log.
alert() {
  echo "ALERT: $1" >&2
  if [ -n "${BACKUP_ALERT_WEBHOOK:-}" ]; then
    curl -fsS -m 10 -H 'content-type: application/json' --data "{\"text\":\"RMS backup: $1\"}" "$BACKUP_ALERT_WEBHOOK" >/dev/null || true
  fi
}
