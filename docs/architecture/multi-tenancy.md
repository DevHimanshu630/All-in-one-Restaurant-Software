# Multi-tenancy

How the platform keeps each restaurant's data separate. Read this before adding a table or a database query. Jira: RMS-9.

## The model

- A **tenant** is one restaurant business. It has one row in the `tenants` table.
- All tenants share one PostgreSQL database and the same tables.
- Every table that holds restaurant data has a `tenant_id` column. Tables that belong to one outlet also have an `outlet_id` column.
- PostgreSQL **row-level security (RLS)** enforces the separation inside the database. The application does not rely on remembering a `WHERE tenant_id = ...` clause.

## How a request is limited to one tenant

1. The auth layer works out which tenant the signed-in user belongs to and calls `TenantContext.run(tenantId, ...)`.
2. Services reach the database only through `TenantDbService.run(fn)` (or `withTenant(tenantId, fn)`).
3. That opens one transaction and sets `app.tenant_id` for that transaction only.
4. Every tenant table has a policy `tenant_id = app.current_tenant_id()`. PostgreSQL applies it to every read and write.
5. When the transaction ends, the setting is gone, so the pooled connection cannot carry it to the next request.

If no tenant is set, `app.current_tenant_id()` is NULL and every tenant table looks empty. A missing tenant fails closed, not open.

## Database accounts

| Account | Variable | Used by | Row-level security |
| --- | --- | --- | --- |
| Owner | `DATABASE_MIGRATION_URL` | `pnpm db:migrate` only | Not applicable; owns the tables |
| App | `DATABASE_URL` | All tenant requests | Always applies; cannot be bypassed |
| Platform | `DATABASE_PLATFORM_URL` | Platform code only | Bypassed |

The API never connects as the owner. `pnpm db:migrate` refuses to run if the app or platform URL uses the owner account.

### The platform path

Some work is not limited to one tenant: creating a tenant at sign-up, super admin screens, jobs that run across tenants. That code injects `PlatformDbService`. Rules:

- Never inject `PlatformDbService` into a tenant-facing module.
- The platform administrator area is the main user of this path. Its own tables (team, sessions, audit log, settings) are refused to the app account altogether: see [platform-admin.md](platform-admin.md).
- Record sensitive use in the audit log.
- Creating the platform account needs a database user that may grant `BYPASSRLS` (a superuser, or `rds_superuser` on AWS RDS). Check this when the hosting provider is chosen.

## Adding a table

1. Create a migration: `pnpm --filter api db:create add_<name>`.
2. Add `tenant_id uuid not null references tenants(id)`, and `outlet_id` if the data belongs to one outlet.
3. In the same migration call `enableTenantIsolation(db, '<table>')` from `src/database/rls.ts`.
4. Start every index that serves tenant queries with `tenant_id`.
5. Add the table to the `Database` interface in `src/database/types.ts`.
6. Check the migration against the [migration rule](../operations/rollback.md#the-migration-rule): the version of the application that is running now must still work after it.

A table that really is platform-wide (for example subscription plans) goes in `PLATFORM_WIDE_TABLES` in `src/database/rls-exempt.ts`. That is a security decision and needs review.

## Tests that protect this

| Test file | What it proves |
| --- | --- |
| `apps/api/test/tenant-isolation.e2e-spec.ts` | Tenant A cannot read, update, delete or insert tenant B data; a query with no tenant returns nothing; the setting does not leak between requests; the app account cannot bypass RLS |
| `apps/api/test/rls-guard.e2e-spec.ts` | Every table has RLS enabled and forced, a policy, and a `tenant_id` column. A new table without them fails this test |

## Limits to know

- Unique constraints are checked across all tenants. Make them per tenant, for example `unique (tenant_id, code)`. Only `tenants.slug` is unique platform-wide.
- Cache keys, file storage paths and background jobs are outside the database, so RLS does not protect them. Each must carry the tenant id itself (cache keys: RMS-10).
