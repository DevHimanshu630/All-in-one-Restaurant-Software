#!/usr/bin/env bash
# Makes one encrypted backup of the database, and of uploaded files when they
# are kept on this machine, then removes backups older than the retention.
# Run it from a scheduler (cron or the host's scheduled jobs). Jira: RMS-326.
#
#   BACKUP_DATABASE_URL   the owner account's address of the database
#   BACKUP_DIR            where backups are written; sync this folder to
#                         storage in another location
#   BACKUP_PASSPHRASE     encrypts the backup; keep it in the secret manager
#   BACKUP_KEEP_DAYS      days to keep backups (default 14)
#   BACKUP_FILES_DIR      folder of uploaded files, when STORAGE_DRIVER=local
#   BACKUP_ALERT_WEBHOOK  where to report a failure (optional)
#   PG_DOCKER_CONTAINER   run the PostgreSQL tools inside this container
source "$(dirname "$0")/lib.sh"
need BACKUP_DATABASE_URL; need BACKUP_DIR; need BACKUP_PASSPHRASE
keep="${BACKUP_KEEP_DAYS:-14}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
file="$BACKUP_DIR/rms-$stamp.dump.enc"
trap 'rm -f "$file.part"; alert "the backup of $(db_name "$BACKUP_DATABASE_URL") failed at $stamp"' ERR

started=$(date +%s)
# Custom format: compressed, and restorable table by table.
pg pg_dump --format=custom --no-password "$BACKUP_DATABASE_URL" | encrypt > "$file.part"
[ -s "$file.part" ] || die "The backup is empty."
mv "$file.part" "$file"
sha "$file" > "$file.sha256"

if [ -n "${BACKUP_FILES_DIR:-}" ] && [ -d "$BACKUP_FILES_DIR" ]; then
  tar -C "$BACKUP_FILES_DIR" -czf - . | encrypt > "$BACKUP_DIR/rms-$stamp.files.tgz.enc"
fi

# Old backups go; the newest is always kept, whatever its age.
find "$BACKUP_DIR" -name 'rms-*.enc*' -type f -mtime "+$keep" ! -name "rms-$stamp.*" -delete

date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/last-success"
echo "Backup written: $file ($(du -h "$file" | cut -f1), $(( $(date +%s) - started )) s). Kept for $keep days."
