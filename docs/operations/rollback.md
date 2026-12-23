# Rollback

What to do when a release causes a problem in production. Jira: RMS-332.

## When to roll back

Roll back, do not debug in production, when after a release any of these is true and a fix is not minutes away:

- Restaurants cannot sign in, take orders, bill or take payment.
- The error rate or response time alert fires and stays on.
- Data is being written wrongly (wrong totals, wrong stock, bills without numbers).

A problem in one screen that has a workaround is fixed forward with a new release instead.

## Who decides

| | |
|---|---|
| Decides a rollback | The product owner. If the owner cannot be reached within 15 minutes during service hours, the person on call decides. (Decided 23 Dec 2026.) |
| Must be told | The owner, and every pilot restaurant if they were affected |
| Does it | The person on call |

## Steps

1. **Say so.** Post in the team channel: what is wrong, that a rollback is starting, and the time.
2. **Deploy the previous version.** On the team's server: `infra/vps/rollback.sh`. It puts back the images that ran before the last update, without building. In production (once it exists): run the deployment workflow with the previous release's version. Either way it is the same build that ran before, not a rebuild.
3. **Do not touch the database.** Migrations are written so the previous version works with the newer database (see the rule below). Do not run `db:rollback` in production.
4. **Check.** `/api/v1/health` answers; the version shown in the application is the previous one; a test restaurant can sign in, make a bill and take a payment; the error rate is back to normal.
5. **Check the data made in between.** Bills and orders created between the release and the rollback are still there. Open the last few bills of a pilot restaurant.
6. **Write it down.** Time taken, what was wrong, what was checked. Open a Jira issue for the cause.

## The migration rule

Every migration must work with the application version before it. That is what makes step 3 safe.

- **Add first, remove later.** A release may add tables, add columns that are nullable or have a default, and add indexes. It may not drop or rename a column or table that the previous version reads or writes.
- **Renaming takes two releases:** add the new column and write both; in a later release, stop using the old one and drop it.
- **A new rule on existing data** (NOT NULL, a check, a unique index) goes in only after a release that already writes data that meets it.
- **No destructive change and its code change in the same release.**
- Reviewed in code review: the reviewer asks "does the version running now still work after this migration?"

`down` migrations exist for development. In production the way back is the previous application version, and for the database a restore.

## When the database itself is damaged

Rare: a migration or a bug has destroyed or corrupted data, and the previous version cannot repair it.

1. Stop writes: put the application in maintenance (scale the API to zero).
2. Restore the last good backup, or with point-in-time recovery the moment before the damage, into a **new** database. Steps: [backup-and-restore.md](backup-and-restore.md).
3. Point the previous application version at it and run the checks of step 4 and 5.
4. Tell restaurants what time the data goes back to. Bills made after that moment are lost from the system; they have them on paper.

## Drill record

| Date | Where | Time taken | Result |
|---|---|---|---|
| 23 Dec 2026 | The team's server copy | 5 seconds | Pass. `infra/vps/rollback.sh` put back the version that ran before; the health check passed; the older version was confirmed to be the one answering; a restaurant created between the update and the rollback was still there. Going forward again with `deploy.sh` took 10 seconds. |
| | Production | | Not done yet: production does not exist (RMS-331) |
