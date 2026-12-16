# Authentication and sessions

How people sign up, sign in and stay signed in. Jira: RMS-16, RMS-17, RMS-18.

## Accounts

- A user belongs to exactly one restaurant (tenant) and has one role: owner, manager, cashier, waiter or kitchen.
- An email address and a mobile number can each be used by one account on the whole platform. That lets sign-in find the user before it knows the restaurant.
- Emails are stored in lower case. Mobile numbers are stored as `+91XXXXXXXXXX`, however they were typed.
- Sign-up creates the restaurant and its owner in one database transaction. If any step fails, nothing is created.

## Passwords

- Rules: 8 to 128 characters, not a common password, not the person's own email or mobile number. No forced symbols or capitals.
- Stored only as a scrypt hash with a random salt. The password is never logged or returned.
- After 5 wrong passwords in a row, sign-in for that account pauses for 15 minutes.
- An unknown account and a wrong password get the same error and take the same time, so the reply does not reveal whether an account exists.

## Sessions

Sessions are kept on the server, not in a token the browser can read.

1. On sign-in the API creates a random 256-bit session token, stores only its SHA-256 hash in the `sessions` table, and sends the token in the `rms_session` cookie.
2. The cookie is `HttpOnly` (page scripts cannot read it), `SameSite=Lax` (other sites cannot send it with their requests), and `Secure` outside development.
3. On every request the session middleware looks up the token. A valid session sets the tenant for the rest of the request, so the database shows only that restaurant's rows, and log lines carry the tenant and user ids.
4. A session ends on sign-out, after 7 days without use, 30 days after sign-in, or as soon as the user is deactivated or the restaurant is suspended. Because the session is checked on every request, an ended session stops working at once.

This replaces the access token and refresh token first described in the stories. A server-side session can be ended immediately, which a self-contained token cannot.

## Protecting endpoints

- Every endpoint requires a session unless it is marked `@Public()`. A new endpoint is private by default.
- Read the signed-in user with `@CurrentAuth()`.
- Reach tenant data only through `TenantDbService.run()`. See `multi-tenancy.md`.
- Check permissions, never role names. The list and the role mapping are in `apps/api/src/auth/permissions.ts`.

## Staff accounts and roles

- Staff do not sign up. An owner or manager adds them on the Staff screen with a name, a role, and a mobile number or email.
- The API returns a temporary password once (12 characters, no look-alike letters). It is never stored in readable form and cannot be shown again; a new one can be issued.
- At first sign-in the person must choose their own password. Until then every endpoint except "who am I", change password and sign out returns 403 `PASSWORD_CHANGE_REQUIRED`.
- Roles are fixed: owner, manager, cashier, waiter, kitchen. Each role maps to a list of permissions in `apps/api/src/auth/permissions.ts`.
- An endpoint names the permission it needs with `@RequirePermission('staff.manage')`. A user without it gets 403 `FORBIDDEN`.
- The role is read on every request, so a role change or a deactivation takes effect on the person's next action, not their next sign-in.

Rules the API enforces on staff management:

| Rule | Why |
| --- | --- |
| Nobody changes their own role or deactivates themselves | Prevents locking yourself out or raising your own access |
| Only an owner can create, change or deactivate an owner | A manager cannot take over the restaurant |
| A restaurant always keeps one active owner | Someone must always be able to manage it. Checked under a row lock, so two owners acting at once cannot both succeed |
| A staff member of another restaurant returns 404 | The other restaurant's rows are invisible, and 404 does not confirm they exist |

Deactivating keeps the account and its history, records the reason, and ends every session at once. Reactivating restores the same role.

In the web app the menu shows only what the role may open, and a page opened by typing its address shows "no access". Those are for a clear screen; the API is what enforces the rules.

## Audit log

The `audit_logs` table records sign-ups, sign-ins, failed sign-ins (with the reason), sign-outs, password changes, and every staff action (added, role changed, deactivated with reason, reactivated, new temporary password), with who did it, time, IP address and device. Rows are only ever added.

## In the web app

- `SessionProvider` wraps every signed-in screen. It asks the API who is signed in and redirects to `/login` when nobody is. This decides only what the browser shows; the API checks every request itself.
- After sign-in the person returns to the page they wanted (`?next=`), limited to paths on this site.

## Not built yet

- Email verification (RMS-21) and password reset (RMS-19, RMS-20).
- Mobile OTP sign-in (RMS-346) and PIN sign-in at the POS (RMS-342).
- A limit on sign-in attempts per IP address, in addition to the per-account pause.
- A "my devices" screen to end other sessions (RMS-24).
- Letting an owner switch individual permissions on or off for a role (RMS-23). Today the mapping is fixed in code.
- Inviting staff by email or SMS (RMS-345). Today the owner passes the temporary password on by hand.
