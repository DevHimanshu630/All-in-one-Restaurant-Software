# Environments

How development, staging and production are kept apart. Jira: RMS-12.

## Status

| Environment | Purpose | Status |
| --- | --- | --- |
| Development | Each developer's own machine | Ready |
| Test | Automated tests, locally and in GitHub Actions | Ready |
| Staging | Try a release before customers get it | Not set up: waits for the hosting decision |
| Production | Real restaurants | Not set up: waits for the hosting decision |

For now the application runs on a local server, and on Railway as an internal demo for the team (see [operations/internal-demo-railway.md](operations/internal-demo-railway.md)). Production will be on AWS once every sprint is done. Everything below is written so the choice does not change the application: it reads its configuration only from environment variables and runs anywhere Node.js 22, PostgreSQL 17 and Redis 7 are available.

## The rules

1. **Configuration comes only from environment variables.** No environment name is hard-coded in the application, and no file with real values is committed.
2. **Nothing is shared.** Each environment has its own PostgreSQL database, its own database accounts and passwords, and its own Redis. A staging bug must never be able to touch production data.
3. **Secrets live outside Git.** On a developer machine they are in `.env`, which Git ignores. On a server they go in the host's secret store or in an `.env` file readable only by the service user. GitHub Actions secrets hold anything CI or deployment needs.
4. **`NODE_ENV` names the environment.** The health endpoint returns it, so you can always check what you are talking to.

## Variables

Every variable is listed with a placeholder in `.env.example`. The API refuses to start if a required one is missing or invalid.

| Variable | Used by | Meaning |
| --- | --- | --- |
| `NODE_ENV` | API | `development`, `test`, `staging` or `production` |
| `PORT` | API | Port the API listens on (default 4000) |
| `CORS_ORIGINS` | API | Web addresses allowed to call the API from a browser |
| `LOG_FORMAT`, `LOG_LEVEL` | API | `json` or `pretty`; `debug` to `fatal` |
| `DATABASE_MIGRATION_URL` | Migrations only | Owner account that changes the database structure |
| `DATABASE_URL` | API | App account; row-level security always applies |
| `DATABASE_PLATFORM_URL` | API | Platform account for super admin code |
| `REDIS_URL` | API | Redis address |
| `NEXT_PUBLIC_API_URL` | Web | Address of the API. Visible in the browser, so never a secret |
| `NEXT_PUBLIC_APP_ENV` | Web | Environment name shown in error reports |
| `SMTP_URL` | API | Mail server address. Empty sends nothing. In development it points at the local test inbox |
| `MAIL_FROM` | API | Name and address emails are sent from |
| `WEB_URL` | API | Address of the web app, for the links inside emails |
| `SENTRY_DSN` | API | Sentry key of the API project. Empty turns error tracking off |
| `NEXT_PUBLIC_SENTRY_DSN` | Web | Sentry key of the web project. Visible in the browser; it can only send errors |
| `SENTRY_ORG`, `SENTRY_PROJECT` | Web build | Sentry organisation and web project names |
| `SENTRY_AUTH_TOKEN` | Web build, CI only | Secret. Uploads source maps so stack traces are readable. Never in `.env.example` or Git |

## What differs per environment

| Setting | Development | Staging | Production |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | `staging` | `production` |
| Database and Redis | Docker on the developer's machine | Own instance | Own instance |
| Passwords | Placeholders from `.env.example` | Unique, generated | Unique, generated |
| API docs at `/api/docs` | On | On | Off |
| `LOG_FORMAT` | `json` or `pretty` | `json` | `json` |
| `CORS_ORIGINS` | `http://localhost:3000` | The staging web address | The production web address |

## Set up the development environment

1. Install Node.js 22, pnpm (`corepack enable`) and Docker Desktop.
2. Clone the repository and run `pnpm install`.
3. Copy `.env.example` to `.env`.
4. Start the database, Redis and the test inbox: `pnpm infra:up`.
5. Create the database accounts and tables: `pnpm db:migrate`.
6. Start both apps: `pnpm dev`.
7. Emails the app sends (password reset, email confirmation) appear at http://localhost:8025. They never leave your machine.
8. Check: http://localhost:4000/api/v1/health shows `"environment":"development"` with the database and Redis `up`, and http://localhost:3000/dashboard shows all three services as Up.

## To decide before staging and production

- Hosting provider and region in India.
- Whether the database is managed (for example AWS RDS) or runs on the same server. The platform database account needs the right to bypass row-level security; see `docs/architecture/multi-tenancy.md`.
- Domain names for the web app and the API.
- How deployments are triggered (the deploy workflow in RMS-13).
- Backups and their retention (RMS-326).
