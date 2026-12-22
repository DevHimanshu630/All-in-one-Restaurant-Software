# Incident guide

What to do when something is wrong in production. Jira: RMS-335.

## How bad is it

| Level | Means | Example | Respond within |
|---|---|---|---|
| 1 | Restaurants cannot work | Nobody can sign in; bills cannot be made; payments fail | 15 minutes, any hour |
| 2 | A main function is broken, with a workaround | Kitchen screen not updating live; printing fails; one outlet affected | 1 hour in service hours |
| 3 | An annoyance | A report is wrong; a screen looks broken on one device | Next working day |
| Data | One restaurant may have seen another's data, or data is lost | | At once, whatever the hour. Tell the owner immediately. |

## First steps

1. **Look, do not guess.** Open the health check, the error tracker and the dashboards. Note the time it started.
2. **Say it.** Post in the team channel: what is seen, the level, who is on it.
3. **Was there a release in the last hour?** If yes and the level is 1 or 2, follow [rollback.md](rollback.md) first and investigate after.
4. **Find the request.** A restaurant can read the request id from an error on screen. Search the logs for it, or filter by their `tenantId`.
5. **Tell the restaurants affected** what is wrong and what to do meanwhile, in plain words. Bills can be written by hand and entered later.
6. **Fix or work around,** then check with one affected restaurant that it works for them.
7. **Write it up** within two working days: what happened, when, how many restaurants, the cause, and what will stop it happening again. Open Jira issues for the follow-ups.

## Common causes

| Seen | Look at |
|---|---|
| Every request fails | The health check: is the database or Redis unreachable? Was configuration changed? |
| Sign-in answers "Too many attempts" for a whole restaurant | `TRUST_PROXY` is wrong, so everyone looks like one address |
| Screens do not update by themselves | Redis. Nothing is lost; a refresh shows the truth |
| Stock is not going down after sales | Recipes, Not deducted in the application; the "stuck work" alert; the API log for "Stock deduction … failed" |
| Emails do not arrive | `SMTP_URL` and the mail provider's own status |
| Slow at peak | Database connections in use against `DATABASE_POOL_MAX`; see the [performance report](performance-report.md) |

## If data may have crossed between restaurants

Treat as the most serious incident. Take the affected function offline if that stops it; keep the logs; tell the owner at once. Indian law (the Digital Personal Data Protection Act) can require telling the authority and the people affected: the owner decides that with legal advice.

## Contacts

Kept in the team's private notes, not in this repository: on call, the owner, the hosting provider's support, the mail provider, the payment gateway.
