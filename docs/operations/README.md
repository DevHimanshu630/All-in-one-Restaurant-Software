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
| [Deployment: the team's server](vps-demo.md) | Installing, updating and going back on the server the internal team uses |
| [Internal demo on Railway](internal-demo-railway.md) | The same on Railway, if a paid plan is taken |
| [Getting started, for restaurants](../guides/getting-started.md) | A new restaurant sets itself up |
| [Platform administrator guide](../guides/platform-admin.md) | You look after the platform itself |

## What is left, and why

| Left | Waits for |
|---|---|
| Production on AWS (RMS-331), with point-in-time recovery and backups in another region | Every sprint being done |
| Production monitoring and alerts (RMS-328) | Production |
| Error tracking switched on (RMS-329) | A Sentry account; the code is ready |
| HTTPS and a name for the team's server | A DNS record |
| The nightly backup switched on on the team's server | The owner asking for a server update |
| Acceptance testing by the business users (RMS-333) and the pilot (RMS-334) | People |
