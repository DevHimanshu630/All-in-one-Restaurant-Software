#!/usr/bin/env bash
# Restores a backup into an EMPTY database. Jira: RMS-327.
#
#   restore.sh <backup file>
#
#   RESTORE_DATABASE_URL  the owner account's address of the empty database
#   BACKUP_PASSPHRASE     the passphrase the backup was made with
#   PG_DOCKER_CONTAINER   run the PostgreSQL tools inside this container
#
# It refuses a database that already has tables. To bring production back
# after a failure, restore into a new database and point the application at
# it; never restore over the one that is running.
source "$(dirname "$0")/lib.sh"
file="${1:-}"; [ -f "$file" ] || die "Give the backup file to restore."
need RESTORE_DATABASE_URL; need BACKUP_PASSPHRASE
if [ -f "$file.sha256" ]; then
  [ "$(sha "$file")" = "$(cat "$file.sha256")" ] || die "The backup file is damaged: its checksum does not match."
fi
tables=$(pg psql --no-password -Atc "select count(*) from pg_tables where schemaname = 'public'" "$RESTORE_DATABASE_URL")
[ "$tables" = "0" ] || die "$(db_name "$RESTORE_DATABASE_URL") already has $tables tables. Restore into an empty database."

started=$(date +%s)
# The accounts (rms_app, rms_platform) belong to the server, not to one
# database, and must exist before this runs: `pnpm db:migrate` creates them.
decrypt < "$file" | pg pg_restore --no-password --exit-on-error --dbname "$RESTORE_DATABASE_URL"
echo "Restored into $(db_name "$RESTORE_DATABASE_URL") in $(( $(date +%s) - started )) s."
