# Operations guide

What runs, how it is configured, and how it is kept safe and watched. Jira: RMS-335.

## What runs

| Part | What it is | Needs |
|---|---|---|
| Web app | Next.js 16, `apps/web` | Node.js 22; the address of the API |
| API | NestJS 12, `apps/api`, listens on `PORT` | Node.js 22, PostgreSQL 17, Redis 7, an SMTP server, file storage |
| Database | PostgreSQL 17, one database for all restaurants, separated by row-level security | See [multi-tenancy](../architecture/multi-tenancy.md) |
| Redis | Live updates between screens, cache, request limits | Losing it loses no data; screens stop updating live until it is back |
| Background work | Inside the API process: stock deduction after a sale, recipe costs after a purchase | Nothing extra; safe with several API processes |

## Environments

| | Development | Test | Staging | Production |
|---|---|---|---|---|
| Where | A developer's machine | CI and local test runs | Not set up yet | Not set up yet |
| Data | Made up | Made and thrown away | Made up only; never real restaurants | Real |
| Payments and messages | None | None | Sandbox keys only | Live |
| Open to | The developer | Nobody | The team only; hidden from search engines | Everyone |

Details and rules: [environments.md](../environments.md).

## Configuration

Every setting is an environment variable, listed with a placeholder in `.env.example`. The API refuses to start when a required one is missing. **Names only here; values are in the secret manager.**

| Name | Secret | Meaning |
|---|---|---|
| `NODE_ENV` | No | `staging` or `production` on servers. Turns on HTTPS-only cookies and HSTS. |
| `PORT` | No | Port of the API |
| `CORS_ORIGINS` | No | The web app's address; only it may call the API from a browser |
| `TRUST_PROXY` | No | Load balancers in front of the API (usually 1). Wrong value: request limits see one address for everyone, or none |
| `WEB_URL` | No | Address of the web app, for links in emails |
| `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_ENV` | No | Read by the web app when it is built |
| `DATABASE_MIGRATION_URL` | **Yes** | Owner account. Used by `pnpm db:migrate` and by backups only |
| `DATABASE_URL` | **Yes** | Application account; row-level security always applies |
| `DATABASE_PLATFORM_URL` | **Yes** | Platform account; bypasses row-level security. Platform code only |
| `DATABASE_POOL_MAX` | No | Database connections per API process (default 10) |
| `REDIS_URL` | **Yes** | Redis |
| `SMTP_URL` | **Yes** | Mail server. Empty sends nothing |
| `MAIL_FROM` | No | The sender shown on emails |
| `STORAGE_DRIVER`, `STORAGE_S3_*`, `STORAGE_PUBLIC_URL` | Keys are | Where uploaded files are kept |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT` | No | Error tracking |
| `SENTRY_AUTH_TOKEN` | **Yes** | Uploads source maps during the build |
| `BACKUP_PASSPHRASE` | **Yes** | Encrypts backups. Lose it and the backups are useless |
| `BACKUP_ALERT_WEBHOOK` | **Yes** | Where a failed backup is reported |
| `RATE_LIMIT` | No | Leave unset. `off` only on a server being load-tested |

Staging and production never share a value marked secret.

## Database

- Migrations: `pnpm db:migrate`, run by the deployment before the new version starts. It refuses to run if the application or platform address uses the owner account.
- The application account is not a superuser and owns no table; it cannot switch row-level security off. A test proves this on every CI run.
- The database must not be reachable from the internet, only from the API.

## Backups

Nightly, encrypted, kept 14 days, stored in another region; a restore drill every three months. Everything is in [backup-and-restore.md](backup-and-restore.md).

## Monitoring and alerts

Built into the application today:

- `GET /api/v1/health` answers with the environment and whether the database and Redis are reachable. Point the uptime check and the load balancer at it.
- Logs are one JSON object per line with `requestId`, `tenantId` and `userId`, so they can be filtered by restaurant and matched to an error. Passwords and tokens are never logged.
- Errors go to error tracking when `SENTRY_DSN` is set, with the same request id.

To set up with the hosting provider (RMS-328, RMS-329):

| Alert | Fires when | Goes to |
|---|---|---|
| Down | The health check fails twice in a row from outside | On call, at once |
| Errors | More than 2% of requests fail for 5 minutes | On call |
| Slow | p95 above 1 second for 10 minutes | On call |
| Disk | Database disk above 80% | Team channel |
| Backup | `last-success` older than 26 hours, or a backup failed | Team channel |
| Stuck work | Stock deductions or cost jobs waiting more than 15 minutes | Team channel |
| New error | An error not seen before in production | Team channel |

## People

To fill in before the first release. Names and phone numbers go in the team's private notes, not in this repository.

| Role | Who |
|---|---|
| Approves a production release | |
| Decides a rollback | The product owner |
| On call | |
| Can read production secrets | |
| Can read backups | |
