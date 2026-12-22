# RMS — Restaurant Management SaaS

Multi-tenant restaurant management platform: POS and billing, orders, kitchen display, menu, inventory, CRM, analytics and SaaS subscriptions. Work is tracked in Jira project `RMS`.

## Stack

| Part | Choice |
| --- | --- |
| Backend | NestJS 12 (TypeScript, ESM) — `apps/api` |
| Frontend | Next.js 16 + React 19 + Tailwind — `apps/web` |
| Database | PostgreSQL 17, one shared database, `tenant_id` on every tenant table, row-level security |
| Cache / queues | Redis 7 |
| Package manager | pnpm workspaces |

## Folder structure

```
apps/
  api/        NestJS backend (REST API, port 4000)
  web/        Next.js frontend (admin, POS, kitchen display, QR ordering; port 3000)
packages/
  shared/     Types and constants used by both apps
infra/
  docker-compose.yml   Local PostgreSQL and Redis
docs/         Architecture and decision notes
```

## Prerequisites

- Node.js 22 or newer (`.nvmrc` pins 22)
- pnpm 11 (`corepack enable` installs the pinned version)
- Docker Desktop, for local PostgreSQL and Redis

## Run locally

```bash
git clone <repository-url> rms && cd rms
pnpm install
cp .env.example .env        # then change the passwords
pnpm infra:up               # PostgreSQL on 5432, Redis on 6379, test inbox on 8025
pnpm db:migrate             # creates the database accounts and tables
pnpm dev                    # API on http://localhost:4000/api/v1, web on http://localhost:3000
```

Check that the API is healthy: open http://localhost:4000/api/v1/health. It reports `"database": "up"` and `"redis": "up"`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run API and web together in watch mode |
| `pnpm dev:api` / `pnpm dev:web` | Run one app |
| `pnpm build` | Build every app |
| `pnpm test` | Run unit tests |
| `pnpm --filter api test:e2e` | Run API integration tests (needs the database running and migrated) |
| `pnpm lint` | Lint every app |
| `pnpm infra:up` / `pnpm infra:down` | Start or stop local PostgreSQL, Redis and the test inbox |
| `pnpm db:migrate` | Run every pending database migration |
| `pnpm db:rollback` | Undo the last migration |
| `pnpm db:status` | List migrations and whether they ran |
| `pnpm --filter api db:create <name>` | Create a new empty migration file |

## Database

- Migrations live in `apps/api/src/database/migrations`, numbered in order. Each has an `up` and a `down`.
- The API uses three database accounts, all set in `.env`: an owner that only runs migrations, an app account for tenant requests, and a platform account for super admin code. `pnpm db:migrate` creates the last two.
- Every table that holds restaurant data must have a `tenant_id` column and row-level security. An automated test fails if a table is missing either. Read [docs/architecture/multi-tenancy.md](docs/architecture/multi-tenancy.md) before adding a table.

## API conventions

- Every route starts with `/api/v1`, every response carries an `x-request-id` header, and every error uses one format.
- Interactive API documentation: http://localhost:4000/api/docs (not served in production).
- The full rules for routes, errors, pagination, dates and money are in [docs/api-guidelines.md](docs/api-guidelines.md).

## Web app

- Screens are grouped by audience in `apps/web/src/app`: `(public)` for pages anyone can open, `(tenant)` for restaurant staff, `(platform)` for the SaaS owner. Each signed-in group uses the shared `AppShell` layout (sidebar and top bar).
- Call the API only through `api()` from `apps/web/src/lib/api.ts`. It adds the `/api/v1` prefix and turns every failure into one `ApiError` with a `code`, a message and the request ID.
- Colours, radius and fonts are design tokens in `apps/web/src/app/globals.css`. Use the token classes (`bg-surface`, `text-muted`, `bg-brand`) and the components in `apps/web/src/components/ui`, not raw colours.
- Wrap the content of every page in `<FreshOnVisit>` (see `apps/web/src/components/fresh-on-visit.tsx`). Next.js keeps a page alive in the background after you leave it, so without this a form would reopen with its old values and a stuck "Saving" button.
- Only variables that start with `NEXT_PUBLIC_` reach the web app, and everything in them is visible in the browser. Never put a secret in one.

## Restaurant and outlets

A restaurant has one profile and one or more outlets (branches). GST and FSSAI details belong to the outlet. Details: [docs/architecture/restaurant-and-outlets.md](docs/architecture/restaurant-and-outlets.md).

## Sign-in

Every API endpoint requires a signed-in user unless it is marked `@Public()`. Sessions live on the server and reach the browser as an HTTP-only cookie. Details: [docs/architecture/authentication.md](docs/architecture/authentication.md).

## Email

In development every email the app sends is caught by a local test inbox and never leaves your machine. Read them at http://localhost:8025. In production, set `SMTP_URL` to your email provider.

## Logs

- The API writes one JSON object per line: `time`, `level`, `message`, and the `requestId`, `tenantId` and `userId` when they are known. Set `LOG_FORMAT=pretty` in `.env` for easier reading on your own machine.
- Use the Nest logger: `new Logger('Billing').log('Bill saved')`. To add fields pass an object: `logger.log({ message: 'Bill saved', billId })`.
- Never log passwords, tokens, OTPs or card data. The logger masks the common cases as a safety net, but it cannot catch everything.
- To find everything that happened in one request, search the logs for its request ID. Users see that ID on error screens.

## Error tracking

Unexpected errors go to Sentry when the keys are set in `.env`: `SENTRY_DSN` for the API and `NEXT_PUBLIC_SENTRY_DSN` for the web app. With the keys empty nothing is sent and errors are only logged.

- Every API error in Sentry carries a `request_id` tag. It is the same ID as in the logs and the one a user sees on an error screen, so one search finds all three.
- A `tenant_id` tag shows which restaurant was affected. Names, emails, request bodies and headers are not sent, and passwords and tokens in error text are masked.
- Only failures (status 500 and above) are reported. Validation errors and "not found" are normal and are not.

## Environments

Development, staging and production each use their own configuration, database and Redis. See [docs/environments.md](docs/environments.md).

## Cache

Redis caches data that is read often. Use `CacheService` and never the Redis client directly: its keys always start with `tenant:{tenantId}:`, so one tenant cannot read another's cache. If Redis is down the API keeps working from the database.

## Branches

| Branch | Purpose |
| --- | --- |
| `main` | Production. Only receives merges from `staging`. |
| `staging` | Pre-production testing. Receives merges from `develop`. |
| `develop` | Day-to-day integration. Feature branches merge here. |

Name feature branches after the Jira key, for example `feature/RMS-9-multi-tenant-db`, and start commit messages with the key (`RMS-9: add tenant table`) so Jira links them automatically.

## Secrets

Real values live only in `.env`, which Git ignores. `.env.example` lists every variable with safe placeholders.

## Running it in production

Release checklist, backups, rollback, incidents and the load test results are linked from [docs/operations](docs/operations/README.md). How the software is tested: [docs/testing.md](docs/testing.md). Security review: [docs/security/security-review.md](docs/security/security-review.md).
