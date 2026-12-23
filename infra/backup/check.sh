#!/usr/bin/env bash
# Raises the alarm when the last good backup is too old. A backup that never
# ran sends no failure of its own, so this is checked separately, from the
# scheduler, a few hours after the backup's time. Jira: RMS-326.
#
#   BACKUP_DIR            where backup.sh writes
#   BACKUP_MAX_AGE_HOURS  how old the last good backup may be (default 26)
#   BACKUP_ALERT_WEBHOOK  where to report (optional)
source "$(dirname "$0")/lib.sh"
need BACKUP_DIR
max="${BACKUP_MAX_AGE_HOURS:-26}"
stamp="$BACKUP_DIR/last-success"
if [ ! -f "$stamp" ]; then alert "no backup has ever succeeded in $BACKUP_DIR"; exit 1; fi
last="$(cat "$stamp")"
# The time is written in UTC as 2026-12-23T03:30:00Z; read on Linux and on macOS.
then=$(date -u -d "$last" +%s 2>/dev/null || date -u -j -f %Y-%m-%dT%H:%M:%SZ "$last" +%s)
age=$(( ( $(date -u +%s) - then ) / 3600 ))
if [ "$age" -ge "$max" ]; then alert "the last good backup is $age hours old (made $last); the limit is $max hours"; exit 1; fi
newest="$(ls -t "$BACKUP_DIR"/rms-*.dump.enc 2>/dev/null | head -1)"
[ -n "$newest" ] && [ -s "$newest" ] || { alert "last-success says $last but no backup file is in $BACKUP_DIR"; exit 1; }
echo "Backups are current: the last good one was made $last ($age hours ago), $(du -h "$newest" | cut -f1)."
