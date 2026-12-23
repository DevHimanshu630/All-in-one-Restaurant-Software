# Platform administrator area

The part of RMS for the people who run RMS itself: the "super admin". It is where they see every restaurant, suspend or activate one, manage their own team, change platform settings, send announcements and watch usage and health. Jira: RMS-302 to RMS-316.

Code: `apps/api/src/platform`, `apps/web/src/components/platform`, pages under `/platform`.

## The rule that shapes everything

A platform user can see across restaurants. So the area is built to be hard to reach by mistake and to leave a record:

- **Separate accounts.** Platform users are in `platform_users`, not in `users`. A restaurant user can never be given a platform role, because there is no column that could hold one.
- **Separate sign-in.** Its own cookie (`rms_platform_session`), its own sessions table, its own sign-in page at `/platform/login`. The restaurant cookie means nothing here and the platform cookie means nothing on the restaurant side.
- **Two steps, always.** Password, then a six-digit code sent to the person's email (10 minutes, 5 guesses). A stolen password alone is not enough.
- **No email, no production sign-in.** The code and the invitation links travel by email. With no mail server set, production refuses to send them; a developer machine or team server writes them to the API log instead, so the area can be used before email is set up.
- **Private by default.** A controller is marked `@PlatformArea()`. The global auth guard then asks for a platform session: nobody signed in gets 401, a restaurant user gets 403, whatever their role. A test calls every platform endpoint both ways.
- **The database account of the restaurant side is refused** on every platform table (`protectPlatformTables` in `migrate.ts`). A bug in restaurant code cannot read the team or the audit log.
- **Reading across restaurants is explicit.** Platform services use `PlatformDbService`. Nothing switches row-level security off for a request.
- **Counts, never contents.** The screens show account facts and counts (outlets, people, bills, orders). They never show what was sold, to whom, or for how much, and never staff details beyond the owner's contact.

## Roles

Fixed in code (`platform.permissions.ts`); changing them is a code change, reviewed like one.

| | Owner | Support | Finance |
|---|---|---|---|
| See restaurants and usage | Yes | Yes | Yes |
| Activate and suspend a restaurant | Yes | Yes | No |
| Change plans and prices | Yes | No | No |
| Record payments, extend trials and grace periods | Yes | No | Yes |
| Subscription numbers and revenue | Yes | No | Yes |
| Announcements and automatic messages | Yes | Yes | No |
| Health | Yes | Yes | No |
| Read settings | Yes | Yes | Yes |
| Change settings | Yes | No | No |
| Manage the team | Yes | No | No |
| Read the audit log | Yes | No | No |

Finance also records payments made outside the gateway, extends trials and grace periods, and reads the subscription numbers and revenue.

The platform always has an owner who can sign in: the last active owner cannot be deactivated or given another role. Nobody can deactivate their own account.

## The first owner

There is no sign-up page for the platform area. The first owner is made with a command on the server, which prints a one-time link (48 hours) to choose a password:

```bash
# On a developer machine, from apps/api
pnpm platform:owner -- --name "Asha Verma" --email asha@example.com

# On a server that runs the product with Docker Compose, from infra/vps
docker compose --env-file .env run --rm api node dist/platform/create-owner.js --name "Asha Verma" --email asha@example.com
```

Run it again for the same email to get a new link: that is also the way back in for an owner who is locked out. Everyone else is invited from the Team screen, and gets a new link from there when they forget their password.

## Restaurants

- A new restaurant is **active as soon as it signs up**. Nobody approves it first.
- **Suspend** needs a reason. It sets the status, ends every session of that restaurant in the same transaction, and emails the owner the reason. Sign-in and every request check the restaurant's status, so a session from before stops at once. Nothing is deleted.
- A suspended restaurant's people **cannot sign in at all**. With the right password they are told the account is suspended and how to reach support; with a wrong one they learn nothing.
- **Activate** puts everything back as it was and emails the owner.
- Doing either twice changes nothing and says so.
- Opening a restaurant's page writes an audit entry every time.
- There is **no "sign in as the restaurant"**. If support ever needs it, it is its own piece of work, with a reason, a time limit and a full record.

## Audit log

`platform_audit_logs`: who, what, which restaurant, old and new values, a note, the address and device, when. Every sensitive action writes through `PlatformAuditService.record`, in the same transaction as the change.

- No endpoint changes or removes an entry, and both API database accounts have had the right to update or delete taken away.
- Anything that looks like a secret (password, token, code, hash) is dropped before an entry is stored.
- The CSV export is itself recorded. Cells are written so a spreadsheet will not run them as formulas.
- Entries are kept for as long as the platform runs. A retention rule can be added when there is a reason for one.

## Settings

A fixed list of keys, each with its own shape (`SETTING_SHAPES`): billing identity, support contact, trial and grace period, maintenance mode. Stored in `platform_settings`; every API process re-reads them at most every 10 seconds, so a change is used without a restart. Each change is recorded with the old and the new value.

Secrets (the mail server password, storage keys) are **not** settings. They stay in the server's environment and are never shown on a screen.

**Maintenance mode** closes the restaurant side: every restaurant request, sign-in included, gets `503 MAINTENANCE` with the message. Health checks, `/platform-status` and the whole platform area stay open, so the team can switch it off.

## Announcements and automatic messages

- An announcement is an in-app banner for every restaurant or for chosen ones, between a start and an end. Everyone signed in at the restaurant sees it. A person can close it on their device; an urgent one stays.
- The restaurant side reads announcements through its own database connection. Which "chosen restaurants" announcements it can see is decided by row-level security on `announcement_tenants`, so a restaurant cannot learn about one sent to another.
- Automatic messages (account suspended, account activated) have built-in wording that can be changed. A text with an unknown placeholder, an unclosed one, or without a required one cannot be saved.
- Email is the only other channel today. SMS and WhatsApp, the "one plan" audience, and the messages about trials and payments come with those modules.

## Usage

`tenant_usage_daily`: one row per restaurant per India day with people signed in, active outlets, bills and orders. A job works out today and yesterday every hour; working a day out again replaces its row, so nothing is ever counted twice. A restaurant is **inactive** after 14 days with no sign-in, bill or order (and is not called inactive in its first 14 days).

## Health

- `GET /health/live`: the process is running. `GET /health` and `/health/ready`: the database and Redis answer. Both need no sign-in and say nothing internal.
- The Health screen shows the API, database, Redis, each background job (last good run, last failure and its error) and the work waiting for them. A job reports a change of state at once, so a failure shows within the screen's 30-second refresh.
- Outside services (email, file storage today) record each call. The screen shows last success, last failure, the share that failed in 24 hours and recent errors. Addresses, email addresses and anything after a password-like word are removed from an error before it is stored.

## Plans, subscriptions and revenue

Built in the sprint after this area: see [subscriptions.md](subscriptions.md). Two more permissions came with it: `subscriptions.manage` (owner and finance: record payments, extend trials and grace periods) and `reports.view` (owner and finance: subscription numbers and revenue). Only the owner changes plans and prices; support and finance can read them.

## Not built yet, and why

| | Waits for |
|---|---|
| Payment gateway, SMS, WhatsApp on the Health screen | Those services being connected |
