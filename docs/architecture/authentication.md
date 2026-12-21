# Authentication and sessions

How people sign up, sign in and stay signed in. Jira: RMS-16, RMS-17, RMS-18.

## Accounts

- A user belongs to exactly one restaurant (tenant) and has one role: owner, manager, cashier, waiter, kitchen or storekeeper.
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

## Emailed links: password reset and email confirmation

Both work the same way and share the `auth_tokens` table.

- The link carries a random 256-bit token. Only its SHA-256 hash is stored, so a copy of the database cannot be used to reset a password.
- A link works once. Using it is a single database update that only one request can win, so two people opening the same link at once cannot both succeed.
- Asking for a new link cancels the older ones of the same kind.
- At most 3 emails of one kind go to one account in 15 minutes.
- A link stops working if the user is deactivated or the restaurant is suspended.

| | Password reset | Email confirmation |
| --- | --- | --- |
| Valid for | 60 minutes | 48 hours |
| Sent when | Someone submits "Forgot password?" | After sign-up, and on "Send again" |
| Needs sign-in to use | No | No |
| After use | New password saved, every session ended, a "password was changed" email sent | Email marked as confirmed |

"Forgot password?" always answers the same way, whether the email is registered, unregistered, deactivated or over the limit. Otherwise the reply could be used to find out which emails have accounts. What really happened is in the audit log.

A password reset also confirms the email, lifts a sign-in pause, and replaces a temporary password.

An unconfirmed email does not limit what the user can do. They see a banner on every page until they confirm. Whether to restrict unconfirmed accounts is an open question on RMS-21.

Staff without an email address cannot use "Forgot password?". Their owner or manager issues a new temporary password from the Staff screen.

### Sending email

`MailService` sends through SMTP, which every email provider supports, so choosing or changing provider is a change to `SMTP_URL` only. Emails are sent in the background: a slow mail server does not slow sign-up, and the time a reply takes does not reveal whether an email was sent.

- Development: `pnpm infra:up` starts a test inbox (Mailpit). Every email is caught there and never leaves the machine. Read them at http://localhost:8025.
- Tests and CI: `SMTP_URL` is empty, so nothing is sent and emails are kept in memory for the tests to read.
- Production: set `SMTP_URL`, `MAIL_FROM` and `WEB_URL` (used for the links).

## Staff accounts and roles

- Staff do not sign up. An owner or manager adds them on the Staff screen with a name, a role, and a mobile number or email.
- The API returns a temporary password once (12 characters, no look-alike letters). It is never stored in readable form and cannot be shown again; a new one can be issued.
- At first sign-in the person must choose their own password. Until then every endpoint except "who am I", change password and sign out returns 403 `PASSWORD_CHANGE_REQUIRED`.
- Roles are fixed: owner, manager, cashier, waiter, kitchen, storekeeper. Each role has a built-in list of permissions in `apps/api/src/auth/permissions.ts`.
- An **owner can change what a role may do** in their restaurant (Staff → Roles and permissions; `GET /roles`, `PUT` and `DELETE /roles/:role/permissions`). The change is kept in `role_permissions` (one row per restaurant and role; no row means the built-in list) and never affects another restaurant.
  - The owner role always has everything and cannot be changed, so an owner cannot lock themselves out.
  - Managing the business and the subscription stay with the owner and cannot be given to another role.
  - Only the owner role may change permissions, whatever permissions a manager has been given.
  - A change applies to that role's very next request: permissions are read with the session on every request, so nobody needs to sign in again.
  - Every change is in the activity log (`role.permissions_updated`) with what was switched on and off.
- `@RequirePermission('a', 'b')` with several permissions lets in anyone who has at least one of them.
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

## Signed-in devices

- Every user can see where their account is signed in (device, IP address, signed in at, last active) and sign out any device, or all other devices at once, from "Signed-in devices" in the user menu.
- An owner or manager can sign a staff member out on every device from the Staff screen, for a lost or shared device. The person can sign in again with their password; this is not a deactivation.
- An ended session is rejected on its next request.
- A user can see and end only their own sessions. Another person's session id returns 404, in the same restaurant or another.

## Audit log (the Activity screen)

The `audit_logs` table records who did what and when: sign-ups, sign-ins, failed sign-ins (with the reason), sign-outs, password changes and resets, email confirmation, sessions ended, and every staff action (added, role changed with old and new role, deactivated with reason, reactivated, new temporary password, signed out everywhere). Each entry has the person, time, IP address and device.

- Owners read it on the Activity screen, split into "Sign-ins" and "Changes", with filters by person and by day. Days are days in India time (Asia/Kolkata), and times are shown in India time.
- Only the `audit.view` permission can open it. Today that is the owner role only: the log includes the manager's own actions.
- Entries can only be added. There is no API to change or delete one, and `pnpm db:migrate` removes UPDATE, DELETE and TRUNCATE rights on the table from both database accounts the API uses. A bug or a stolen API account cannot rewrite history.
- Erasing a whole restaurant removes its entries too, through the database's own cascade.
- Entries never contain passwords, temporary passwords, session tokens or reset links. A test checks this.
- A failed sign-in for an email that has no account has no restaurant, so no restaurant sees it. It is kept for the platform owner.

To record an action from a new module, insert a row in the same transaction as the change, with a dotted action name (`billing.refunded`) and the facts worth keeping in `metadata`. Add its wording to `describeActivity` in `apps/web/src/lib/activity.ts`.

## In the web app

- `SessionProvider` wraps every signed-in screen. It asks the API who is signed in and redirects to `/login` when nobody is. This decides only what the browser shows; the API checks every request itself.
- After sign-in the person returns to the page they wanted (`?next=`), limited to paths on this site.

## Not built yet

- The client's real IP address behind a load balancer. When the app is hosted (RMS-380), the API must be told to trust the proxy, or every entry will show the proxy's address.
- A limit on how long audit entries are kept. Today they are kept for ever.
- Confirming a changed email address. There is no "change my email" feature yet.
- Password reset by SMS for accounts that have only a mobile number. It needs an SMS provider.
- Mobile OTP sign-in (RMS-346) and PIN sign-in at the POS (RMS-342).
- A limit on sign-in attempts per IP address, in addition to the per-account pause.
- Inviting staff by email or SMS (RMS-345). Today the owner passes the temporary password on by hand.
