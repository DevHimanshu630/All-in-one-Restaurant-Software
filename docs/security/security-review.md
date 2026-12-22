# Security review

An internal review of the platform before release: what was checked, what was found, and the state of each finding. Jira: RMS-322.

- **Reviewed:** 22 December 2026, code on `develop`.
- **Kind:** internal review of the code and of the running API. Not an external penetration test (see "Still to do").
- **Result:** no critical or high finding is open.

## Findings

Severity: **High** can lead to someone else's account or data. **Medium** weakens a defence. **Low** is small or unlikely. **Info** is a note, not a weakness.

| # | Severity | Finding | Status | How it was verified |
|---|---|---|---|---|
| 1 | High | One address could try passwords, create accounts and trigger password emails without limit. Only a single account locked after five wrong passwords; many accounts could be tried. | **Fixed.** Limits per address: 10 sign-ins a minute, 5 sign-ups an hour, 5 password or verification emails in 15 minutes, 20 token checks in 15 minutes, 1,200 requests a minute overall. Over the limit the API answers 429 with `Retry-After`. | `rate-limit.spec.ts`, `security.e2e-spec.ts` (against real Redis) |
| 2 | High | Eight known high-severity weaknesses in packages (`undici`, `tmp`) that come in through the deployment tool. | **Fixed** by pinning the patched versions in `pnpm-workspace.yaml`. `pnpm audit` now reports one low finding. | `pnpm audit --audit-level high` passes; runs in CI |
| 3 | Medium | Neither the API nor the web app sent protective headers, so pages could be shown inside another site's frame (clickjacking) and browsers could guess file types. | **Fixed.** Both send `X-Content-Type-Options`, `X-Frame-Options: DENY`, `frame-ancestors 'none'`, a referrer policy, and HSTS in staging and production. The server no longer names its software. | `security.e2e-spec.ts` |
| 4 | Medium | A manager could raise the purchase approval limit that applies to managers. | **Fixed** in Sprint 9: only the owner can change it. | `purchasing.e2e-spec.ts` |
| 5 | Low | Nothing checked packages or the repository for weaknesses and secrets automatically. | **Fixed.** CI runs `pnpm audit` and a secret scan of the whole history on every pull request. | `.github/workflows/ci.yml`, job "Dependencies and secrets" |
| 6 | Medium | The web app has no full Content-Security-Policy for scripts. Today's policy stops framing, plugins and `<base>` changes, but would not stop an injected script from running. No place where a script could be injected was found (see XSS below). | **Open, accepted for release.** Plan: a nonce-based policy, tested page by page, before the public launch. | |
| 7 | Low | Menu photos can be opened by anyone who has the address. The address contains 24 random hex characters and is only shown to signed-in staff, and photos of dishes are not private. | **Accepted by design.** | |
| 8 | Low | One low-severity weakness remains in `minimatch`, used only by the build tool on a developer's machine. | **Open**, waits for the tool's next release. | |

## What was checked and found sound

**Sign-in and sessions**
- Passwords are stored with scrypt (N=2^15, r=8, p=3) and compared in constant time.
- A session is a random token; only its SHA-256 hash is stored, so a copy of the database cannot be used to sign in.
- The session cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` in staging and production. The token is never returned in a response body.
- Five wrong passwords lock an account for 15 minutes. A session ends after 7 idle days and at most 30 days.
- Password reset and email verification links are single-use, expire, and are stored hashed. The reply to "forgot password" does not reveal whether the address exists.

**Permissions**
- All 253 API routes were listed by script. 231 require a named permission. The other 22 are: sign-up, sign-in and the password and verification links (public by nature), the person's own account and sessions, the health check, menu photos, and reading the menu (any signed-in member of the restaurant).
- Direct access to another restaurant's record by its id answers 404 on every checked route, and the database itself refuses: see `isolation-sweep.e2e-spec.ts`.
- Access to an outlet a person is not assigned to answers 403.

**Common web attacks**
- *SQL injection:* every query goes through Kysely with bound parameters. The one use of raw SQL is in the migration tool, with values it builds itself.
- *XSS:* the web app renders all text through React, which escapes it. `dangerouslySetInnerHTML` is used nowhere.
- *CSRF:* the session cookie is not sent on requests started by other sites (`SameSite=Lax`), and only the web addresses in `CORS_ORIGINS` may call the API from a browser with cookies.
- *File upload:* menu photos are size-limited and re-encoded with sharp, so what is stored is always a clean image, never the uploaded bytes. A path containing `..` is refused.
- *Error messages:* replies carry a code, a message and a request id; stack traces go to the log only. API documentation is not served in production.

**Secrets**
- No `.env` file is tracked by git. A pattern scan of the whole history (cloud keys, private keys, payment gateway keys, tokens) found nothing. The CI secret scan repeats this on every change.
- CI uses throwaway database passwords that exist only inside the job.

## Still to do

| What | Why it is not done yet |
|---|---|
| Check HTTPS, HSTS and the headers on the real staging address | Staging does not exist yet (RMS-330) |
| Review payment webhooks | Online payments are not built yet (RMS-268) |
| Review super admin APIs | The platform admin area is not built yet |
| Full Content-Security-Policy (finding 6) | Planned before the public launch |
| External penetration test | Recommended before the public launch, after the pilot, by a CERT-In empanelled firm. This needs the owner to commission it. |

## Rule for release

No critical or high finding may be open. A medium finding may be open only with a written plan and the owner's acceptance; finding 6 is the only one.
