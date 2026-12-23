# Backup and restore

How the database is backed up, how to bring it back, and the drill that proves it works. Jira: RMS-326, RMS-327.

## What is backed up

| What | How | Where it is in a backup |
|---|---|---|
| The database (every restaurant's data) | `pg_dump` in custom format | `rms-<time>.dump.enc` |
| Uploaded files (menu photos), when kept on the server | A compressed archive | `rms-<time>.files.tgz.enc` |

With `STORAGE_DRIVER=s3` the files are in a bucket; turn on versioning for that bucket instead of archiving it.

Every file is encrypted with AES-256 before it touches the disk. Without `BACKUP_PASSPHRASE` a backup cannot be read, by anyone.

## Policy

Until the owner decides otherwise:

| | |
|---|---|
| Full backup | Every night at 03:30 IST, when restaurants are closed |
| Kept for | 14 days of nightly backups |
| Continuous backup (point in time) | To be switched on at the hosting provider, which brings the worst-case loss from 24 hours down to about 5 minutes |
| Stored | In object storage in a different region from the database |
| Who can read them | Only the people named in the operations guide, through the secret manager |
| Restore drill | Before the first release, then every three months |

## Making a backup

```bash
BACKUP_DATABASE_URL=...      # the owner account's address of the database
BACKUP_DIR=/var/backups/rms  # synced to storage elsewhere
BACKUP_PASSPHRASE=...        # from the secret manager
BACKUP_KEEP_DAYS=14
BACKUP_ALERT_WEBHOOK=...     # where a failure is reported
infra/backup/backup.sh
```

Run it from the host's scheduler. It writes the backup, a checksum beside it, removes backups older than the retention, and writes the time into `last-success`. If anything fails it exits with an error and posts to the alert webhook.

**A missing backup must also raise an alert**, not only a failed one: the monitoring checks that `last-success` is less than 26 hours old (RMS-328).

## Restoring

Never restore over the running database. Restore into a new, empty one and point the application at it.

1. Create an empty database on a server where the accounts `rms_app` and `rms_platform` exist (`pnpm db:migrate` creates them on a new server).
2. Restore:
   ```bash
   RESTORE_DATABASE_URL=...   # the owner account's address of the EMPTY database
   BACKUP_PASSPHRASE=...
   infra/backup/restore.sh /var/backups/rms/rms-20261222T112855Z.dump.enc
   ```
   It checks the checksum first and refuses a database that already has tables.
3. Check it:
   ```bash
   VERIFY_APP_ACCOUNT=rms_app:<password> infra/backup/verify.sh "$SOURCE_URL" "$RESTORE_DATABASE_URL"
   ```
   When the source is gone, read its output for the restored side only: tables, migrations and security rules must be the numbers in the drill record below or higher.
4. Run `pnpm db:migrate` against it. It must report nothing to do, or apply only migrations newer than the backup.
5. Point the API at it (`DATABASE_URL`, `DATABASE_PLATFORM_URL`), start it, open `/api/v1/health`, and sign in as a test restaurant.
6. Restore uploaded files if they were kept on the server: decrypt `rms-<time>.files.tgz.enc` with the same passphrase and unpack it into `STORAGE_LOCAL_DIR`.

On a machine without the PostgreSQL 17 tools, set `PG_DOCKER_CONTAINER` to a running PostgreSQL container and the scripts run them inside it.

## Drill record

| Date | Where | Backup | Restore | Size | Result |
|---|---|---|---|---|---|
| 22 Dec 2026 | Developer machine, development database (20 restaurants, 76 tables) | 0.2 s | 0.5 s | 488 KB | Pass |
| 23 Dec 2026 | The team's server copy, into a separate database on the same PostgreSQL (2 restaurants, 76 tables) | 0.8 s | 3.2 s | 360 KB | Pass |

What the drill checked:

- The backup file is encrypted (it cannot be read as a dump).
- Restoring twice into the same database is refused.
- Tables (76), migrations (21, latest `0021_recipes_purchasing`), row-level security rules (74) and tables with the rule forced (74) are the same as the source.
- The rule that the stock ledger cannot be rewritten is present.
- Restaurants, users, bills with their total, stock movements with their total and audit entries have the same counts and sums.
- The application account sees no rows without a restaurant set.
- The API started on the restored database and an owner signed in.

The times above are for a small database and say nothing about production. **The drill must be repeated on staging with a production-sized database, by someone who did not write this page, and the time written here** before the first release.

## Still to decide or do

| | |
|---|---|
| How often, how long to keep, and how much loss is acceptable | The policy above is the proposal; the owner confirms |
| Target time to be back after a failure | Proposed: 2 hours |
| Scheduler, storage bucket and point-in-time recovery | Depend on the hosting provider (RMS-330, RMS-331) |
