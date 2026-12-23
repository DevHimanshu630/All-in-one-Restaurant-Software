#!/usr/bin/env bash
# Switches on the nightly backup on a server that runs the product with
# infra/vps/docker-compose.yml. Run it once, as root. Running it again
# replaces the schedule; it never adds a second one. Jira: RMS-326.
#
#   infra/backup/install-schedule.sh            switch on
#   infra/backup/install-schedule.sh --remove   switch off (backups are kept)
#
#   BACKUP_DIR            default /var/backups/rms
#   BACKUP_KEEP_DAYS      default 14
#   BACKUP_ALERT_WEBHOOK  where a failed or missing backup is reported (optional)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="$(cd "$here/../vps" && pwd)"
cron=/etc/cron.d/rms-backup
secrets=/etc/rms-backup.env
if [ "${1:-}" = "--remove" ]; then rm -f "$cron"; echo "The nightly backup is switched off. Existing backups and $secrets are kept."; exit 0; fi
[ "$(id -u)" = "0" ] || { echo "Run this as root." >&2; exit 1; }
[ -f "$app/.env" ] || { echo "$app/.env not found: the product is not installed here." >&2; exit 1; }
owner="$(grep -E '^DB_OWNER_PASSWORD=' "$app/.env" | cut -d= -f2)"
dir="${BACKUP_DIR:-/var/backups/rms}"
mkdir -p "$dir"; chmod 700 "$dir"
umask 077
# The passphrase is made once and kept: changing it would make older backups unreadable.
pass="$( [ -f "$secrets" ] && grep -E '^BACKUP_PASSPHRASE=' "$secrets" | cut -d= -f2 || true )"
[ -n "$pass" ] || pass="$(openssl rand -hex 32)"
cat > "$secrets" <<ENV
PG_DOCKER_CONTAINER=rms-app-postgres-1
BACKUP_DATABASE_URL=postgresql://rms:${owner}@localhost:5432/rms
BACKUP_DIR=${dir}
BACKUP_PASSPHRASE=${pass}
BACKUP_KEEP_DAYS=${BACKUP_KEEP_DAYS:-14}
BACKUP_FILES_DIR=/var/lib/docker/volumes/rms-app_uploads/_data
BACKUP_ALERT_WEBHOOK=${BACKUP_ALERT_WEBHOOK:-}
ENV
chmod 600 "$secrets"
# 22:00 UTC is 03:30 in India, when restaurants are closed. The check runs four hours later.
cat > "$cron" <<CRON
# Nightly backup of the restaurant software. Written by infra/backup/install-schedule.sh.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 22 * * * root set -a; . $secrets; set +a; $here/backup.sh >> /var/log/rms-backup.log 2>&1
0 2 * * * root set -a; . $secrets; set +a; $here/check.sh >> /var/log/rms-backup.log 2>&1
CRON
chmod 644 "$cron"
echo "The nightly backup is switched on: every night at 03:30 India time, into $dir, kept ${BACKUP_KEEP_DAYS:-14} days."
echo "IMPORTANT: copy the passphrase in $secrets to a safe place away from this server. Without it the backups cannot be read."
echo "To make the first backup now:  set -a; . $secrets; set +a; $here/backup.sh"
