# Performance and load test report

What was measured, against which targets, and what it showed. Jira: RMS-323, RMS-324.

- **Run on:** 22 December 2026, on a developer laptop (one API process, PostgreSQL 17 and Redis 7 in Docker on the same machine).
- **Not yet run on staging.** These are baseline figures that prove the scripts and the code. The stories ask for staging results; the same two commands are run there once staging exists (RMS-330), and this report is updated.

## Planning numbers

Used to set the targets. They are an assumption for the first year, to be confirmed by the owner.

| | |
|---|---|
| Restaurants | 200 |
| Outlets | 300 |
| Bills per outlet per day | 150 |
| Bills per outlet in the busiest hour | 30 |
| Bills a minute across all outlets in that hour | 150 |

The peak test runs at **450 bills a minute**, three times that.

## Targets

Times are the 95th percentile, measured at the client. They live in [`infra/loadtest/targets.json`](../../infra/loadtest/targets.json).

| Target | Value |
|---|---|
| Reading (a list, a menu) | at most 300 ms |
| Writing (a bill, a line, a payment) | at most 500 ms |
| A whole counter sale (new bill, three lines, payment) | at most 1,500 ms |
| Failed requests | at most 0.1% |

## Result 1: main API endpoints (RMS-323)

`node infra/loadtest/api.mjs` — 20 people working at once across 10 restaurants for 20 seconds: 15,278 requests, 764 a second, no errors.

| Endpoint | p50 | p95 | p99 | Target | Result |
|---|---|---|---|---|---|
| Who am I | 5 ms | 8 ms | 11 ms | 300 ms | Pass |
| Menu items | 15 ms | 20 ms | 26 ms | 300 ms | Pass |
| Stock list | 12 ms | 17 ms | 21 ms | 300 ms | Pass |
| Open bills | 22 ms | 28 ms | 34 ms | 300 ms | Pass |
| Outlet menu for billing | 21 ms | 26 ms | 33 ms | 300 ms | Pass |
| New bill | 57 ms | 69 ms | 83 ms | 500 ms | Pass |
| Add a line to a bill | 81 ms | 94 ms | 103 ms | 500 ms | Pass |

## Result 2: peak hour at the POS (RMS-324)

`node infra/loadtest/pos-peak.mjs` — 20 outlets with 3 terminals each; every sale is a new bill, three lines and a UPI payment. A restaurant that takes no part is read four times a second throughout.

| Bills a minute | Whole sale p50 | Whole sale p95 | The other restaurant, p95 | Result |
|---|---|---|---|---|
| 150 | 132 ms | 147 ms | 24 ms | Pass |
| 300 | 101 ms | 115 ms | 14 ms | Pass |
| **450 (target)** | 82 ms | 94 ms | 10 ms | **Pass** |
| 1,500 | 64 ms | 76 ms | 8 ms | Pass |
| 3,000 | 135 ms | 181 ms | 14 ms | Pass |
| 6,000 | 8.6 s | 10.1 s | 385 ms | Too slow |

Correctness, checked by reading every bill back from the server after each run (2,358 sales in all):

| Check | Result |
|---|---|
| Every sale that finished is on the server and paid | Pass |
| No bill number was given twice | Pass |
| Bill numbers have no gap within an outlet | Pass |
| Every bill holds exactly the items rung up | Pass |
| Failed sales | 0 |
| A restaurant taking no part was served without errors | Pass |

**Highest load handled:** 3,000 bills a minute on this single process, twenty times the planned peak. **First bottleneck:** between 3,000 and 6,000 a minute requests queue for the one API process and its pool of 10 database connections. Nothing is lost or numbered twice even then; sales only wait. The remedy when it is ever needed is a second API process and a larger pool (`DATABASE_POOL_MAX`), not a change to the code.

## Not measured yet

| What | Why |
|---|---|
| The same tests on staging | Staging does not exist yet (RMS-330) |
| The target scenario at its full width of 100 outlets | Run with 20 here to keep a laptop run short; the outlet count is one setting (`LOAD_OUTLETS=100`) |
| Page load times of the web screens in a browser | Needs the deployed web app behind its real network path |
| Slow-query review with production-sized tables (a year of bills) | Needs a seeded staging database; no query was slow at this size |
| Live kitchen updates under load | Not in the scripts yet |

## Running them again

```bash
# The server under test must run with RATE_LIMIT=off, and must be a test server:
# the scripts refuse an address that does not look like staging.
LOAD_API_URL=https://api.staging.example/api/v1 node infra/loadtest/api.mjs
LOAD_API_URL=https://api.staging.example/api/v1 LOAD_OUTLETS=100 node infra/loadtest/pos-peak.mjs
```

Both exit with an error when a target is missed. The restaurants they create have addresses ending in `@load-test.example`.
