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
cp .env.example .env        # then edit the values
pnpm infra:up               # PostgreSQL on 5432, Redis on 6379
pnpm dev                    # API on http://localhost:4000, web on http://localhost:3000
```

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run API and web together in watch mode |
| `pnpm dev:api` / `pnpm dev:web` | Run one app |
| `pnpm build` | Build every app |
| `pnpm test` | Run all tests |
| `pnpm lint` | Lint every app |
| `pnpm infra:up` / `pnpm infra:down` | Start or stop local PostgreSQL and Redis |

## Branches

| Branch | Purpose |
| --- | --- |
| `main` | Production. Only receives merges from `staging`. |
| `staging` | Pre-production testing. Receives merges from `develop`. |
| `develop` | Day-to-day integration. Feature branches merge here. |

Name feature branches after the Jira key, for example `feature/RMS-9-multi-tenant-db`, and start commit messages with the key (`RMS-9: add tenant table`) so Jira links them automatically.

## Secrets

Real values live only in `.env`, which Git ignores. `.env.example` lists every variable with safe placeholders.
