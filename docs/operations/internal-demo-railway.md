# Internal demo on Railway

How to put the whole product on Railway so the internal team can try it from one link. Jira: RMS-330.

This is **not production**. Production goes to AWS when every sprint is done. Use made-up restaurants only; this database may be wiped at any time.

## What gets created

One Railway project with four services:

| Service | From | Public address |
|---|---|---|
| `web` | This repository, `apps/web/Dockerfile` | **Yes: the link you share** |
| `api` | This repository, `apps/api/Dockerfile` | No |
| `Postgres` | Railway's PostgreSQL 17 | No |
| `Redis` | Railway's Redis | No |

Only the web app is public. The browser calls `/api/...` on the web app's own address, and the web server passes those calls to the API over Railway's private network. That way the sign-in cookie belongs to one address and works in every browser, and the API and database cannot be reached from the internet.

## Steps

### 1. Project and databases

1. Sign in at railway.com with GitHub and create a **New Project**.
2. **Add → Database → PostgreSQL.** Check its version is 17 (Settings → Source image `postgres:17`).
3. **Add → Database → Redis.**

### 2. The API

1. **Add → GitHub Repo →** this repository. Name the service `api`.
2. Settings → **Source → Branch:** `develop`.
3. Settings → **Config-as-code → Railway config file:** `apps/api/railway.json`. Leave the root directory empty (the build needs the whole repository).
4. Settings → **Networking:** do **not** generate a public domain.
5. Variables → **Raw editor**, paste this, and replace the two passwords with long random ones of your own (letters and digits only):

   ```
   NODE_ENV=staging
   PORT=4000
   TRUST_PROXY=1
   LOG_FORMAT=json
   DATABASE_MIGRATION_URL=${{Postgres.DATABASE_URL}}
   DATABASE_URL=postgresql://rms_app:CHANGE_ME_APP@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
   DATABASE_PLATFORM_URL=postgresql://rms_platform:CHANGE_ME_PLATFORM@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
   REDIS_URL=${{Redis.REDIS_URL}}
   CORS_ORIGINS=https://${{web.RAILWAY_PUBLIC_DOMAIN}}
   WEB_URL=https://${{web.RAILWAY_PUBLIC_DOMAIN}}
   SMTP_URL=
   STORAGE_DRIVER=local
   ```

   `rms_app` and `rms_platform` are two database accounts the first deployment creates with the passwords you put here. The application account can never see one restaurant's data as another.

### 3. The web app

1. **Add → GitHub Repo →** the same repository. Name the service `web`.
2. Settings → **Source → Branch:** `develop`.
3. Settings → **Config-as-code → Railway config file:** `apps/web/railway.json`.
4. Settings → **Networking → Generate Domain.** This is the link for the team.
5. Variables → **Raw editor:**

   ```
   NEXT_PUBLIC_API_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
   NEXT_PUBLIC_APP_ENV=staging
   API_PROXY_TARGET=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000
   ```

   These three are read when the web app is **built**. After changing any of them, redeploy `web`.

### 4. Deploy and check

1. Deploy `api` first. Its log should show `ok   migrate 0001_base` … then `API listening`.
2. Deploy `web`.
3. Open `https://<the web domain>/api/v1/health`. It should say `"database":"up","redis":"up"` and `"environment":"staging"`.
4. Open `https://<the web domain>/signup` and create a restaurant.

From then on every push to `develop` deploys both by itself.

## What is different from production

| | On this demo |
|---|---|
| Emails | Not sent (`SMTP_URL` is empty). "Forgot password" and email confirmation will not arrive. Add an SMTP address to change that |
| Menu photos | Kept on the API's own disk and lost on each deployment. Attach a Railway volume at `/repo/apps/api/storage` to keep them |
| Backups | None. Do not put anything here you cannot lose |
| Request limits | On: 10 sign-ins a minute and 5 new restaurants an hour from one office address |
| Search engines | The link is public to anyone who has it. Share it only with the team |

## If something goes wrong

| Seen | Cause |
|---|---|
| `api` fails with "permission denied to create role" | `DATABASE_MIGRATION_URL` is not the PostgreSQL service's own `DATABASE_URL` |
| `api` fails with "Invalid environment configuration" | A variable is missing or misspelt; the log lists which |
| The web app opens but every screen says it could not load | `API_PROXY_TARGET` is wrong, or `web` was built before `api` had its private domain: redeploy `web` |
| Sign-in works, then you are signed out at once | `NEXT_PUBLIC_API_URL` is not the web app's own `https://` address |
| "Too many attempts" for everyone | `TRUST_PROXY` is not 1 |

## Checked before this was written

The two images were built and run on a developer machine with a new, empty PostgreSQL 17 and Redis 7: all 21 migrations ran and created the two accounts; sign-up and sign-in worked through the web address alone; the sign-in cookie belonged to that address; live updates connected and stayed open; a screen loaded its data. It has **not** been run on Railway itself yet: the variable names such as `${{Postgres.PGHOST}}` are Railway's, and the first deployment is the test of them.
