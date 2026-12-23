# Operations

Everything needed to release, run and support the platform, linked from this one page. Jira: RMS-335. No page here contains a password, key or token: secrets are named, never written.

| Document | Use it when |
|---|---|
| [Release checklist](release-checklist.md) | Before, during and after every production release |
| [Operations guide](operations-guide.md) | You need to know what runs where, how it is configured, backed up and watched |
| [Backup and restore](backup-and-restore.md) | Setting up backups, or bringing the database back |
| [Rollback](rollback.md) | A release has caused a problem |
| [Incident guide](incident-guide.md) | Something is wrong in production |
| [Performance report](performance-report.md) | You want the load test results, or to run them again |
| [Security review](../security/security-review.md) | You want the findings and their state |
| [Testing](../testing.md) | Running or writing tests |
| [Acceptance test plan](uat-plan.md) | The owner and business users test before release |
| [Release notes](release-notes.md) | What is in a version, and its known problems |
| [On your own server (VPS)](vps-demo.md) | Running the whole product on one Linux server for the internal team |
| [Internal demo on Railway](internal-demo-railway.md) | The same on Railway, if a paid plan is taken |
| [Getting started, for restaurants](../guides/getting-started.md) | A new restaurant sets itself up |
| [Platform administrator guide](../guides/platform-admin.md) | You look after the platform itself |

## What still waits for a decision

These pages are complete for what exists. Parts marked "not done yet" in them wait for:

| Decision | Blocks |
|---|---|
| Hosting provider and region | Staging and production (RMS-330, RMS-331), scheduled backups (RMS-326), production monitoring (RMS-328), the rollback drill (RMS-332), load tests on staging (RMS-323, RMS-324) |
| Domain names | Production (RMS-331) |
| Monitoring and error tracking accounts | RMS-328, RMS-329 |
| Who tests, and which pilot restaurants | RMS-333, RMS-334 |
