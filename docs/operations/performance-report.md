# Performance and load test report

What was measured, against which targets, and what it showed. Jira: RMS-323, RMS-324.

- **Run on:** 22 and 23 December 2026, on a developer machine.
- **Against:** the same Docker images the team's server runs (web, API, PostgreSQL 17, Redis 7), each application limited to 768 MB, with every request going through the web address as a real visitor's does. This is a staging copy on a local machine, never production.
- **Result:** every target met.

## Planning numbers

Decided on 23 December 2026 as the plan for the first year. Change them when real numbers are known.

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
| A sale reaching an open screen as a live update | at most 1,000 ms |
| A screen opening in the browser, with its data | at most 2,500 ms |
| Failed requests | at most 0.1% |

## Result 1: main API endpoints (RMS-323)

`node infra/loadtest/api.mjs` — 60 people working at once across 30 restaurants for 45 seconds: 26,625 requests, 590 a second, no errors.

| Endpoint | p50 | p95 | p99 | Target | Result |
|---|---|---|---|---|---|
| Who am I | 9 ms | 14 ms | 24 ms | 300 ms | Pass |
| Menu items | 55 ms | 76 ms | 95 ms | 300 ms | Pass |
| Stock list | 51 ms | 70 ms | 87 ms | 300 ms | Pass |
| Outlet menu for billing | 62 ms | 85 ms | 101 ms | 300 ms | Pass |
| Open bills | 98 ms | 127 ms | 147 ms | 300 ms | Pass |
| New bill | 248 ms | 288 ms | 334 ms | 500 ms | Pass |
| Add a line to a bill | 313 ms | 359 ms | 401 ms | 500 ms | Pass |

Sixty people hammering without a pause is far more than sixty cashiers, who spend most of their time talking to guests; it is the ceiling, not a normal day.

### Slow queries and indexes

PostgreSQL's own statistics were collected during the run (`pg_stat_statements`):

- The slowest statement averaged **0.2 ms** (the list of open bills). Nothing in the database is slow; the time above is spent in the application doing many small statements for each request.
- The cost of row-level security is one extra comparison per row and did not show in any statement.
- The open-bills query read the whole `bills` table during the run, which is right for a table of 3,000 rows. To check it does not do so when the table is large, 550,000 paid bills were added for one outlet (ten years of that outlet's business): the query then used the index `bills_outlet_status_idx` and took **0.06 ms**.
- No missing index was found.

## Result 2: peak hour at the POS (RMS-324)

`LOAD_OUTLETS=100 node infra/loadtest/pos-peak.mjs` — the full target scenario: 100 outlets with 3 terminals each; every sale is a new bill, three lines and a UPI payment. A restaurant that takes no part is read four times a second throughout, and a screen at one outlet stays connected for live updates.

| Bills a minute | Whole sale p50 | Whole sale p95 | The other restaurant, p95 | Result |
|---|---|---|---|---|
| 150 | 61 ms | 76 ms | 16 ms | Pass |
| 300 | 56 ms | 66 ms | 13 ms | Pass |
| **450 (target)** | 46 ms | 72 ms | 12 ms | **Pass** |

At 450 a minute each step took at most 19 ms at the 95th percentile, against a target of 500 ms.

Correctness, checked by reading every bill back from the server (449 sales in this run; 2,358 more in the earlier runs below):

| Check | Result |
|---|---|
| Every sale that finished is on the server and paid | Pass |
| No bill number was given twice | Pass |
| Bill numbers have no gap within an outlet | Pass |
| Every bill holds exactly the items rung up | Pass |
| Failed sales | 0 |
| The open screen stayed connected and heard of every sale at its outlet within 1 second | Pass |
| A restaurant taking no part was served without errors | Pass |

### Finding the limit

A separate run with 20 outlets and no memory limit, raising the load until it broke:

| Bills a minute | Whole sale p95 | Result |
|---|---|---|
| 1,500 | 76 ms | Pass |
| 3,000 | 181 ms | Pass |
| 6,000 | 10.1 s | Too slow |

**Highest load handled:** 3,000 bills a minute on one API process, twenty times the planned peak. **First bottleneck:** between 3,000 and 6,000 a minute requests queue for the one API process and its pool of 10 database connections. Nothing is lost or numbered twice even then; sales only wait. The remedy when it is ever needed is a second API process and a larger pool (`DATABASE_POOL_MAX`), not a change to the code.

## Result 3: how fast the screens open (RMS-323)

`node infra/loadtest/pages.mjs` — a real browser opens each screen seven times in a restaurant with 150 menu items and 30 recipes, and waits until the page and its data have arrived. Target: 2.5 seconds.

| Screen | Median | Slowest | Result |
|---|---|---|---|
| Dashboard | 0.49 s | 0.52 s | Pass |
| Billing | 0.50 s | 0.56 s | Pass |
| Orders | 0.49 s | 0.55 s | Pass |
| Kitchen | 0.50 s | 0.51 s | Pass |
| Menu (150 items) | 0.50 s | 0.52 s | Pass |
| Stock | 0.50 s | 0.54 s | Pass |
| Recipes (150 dishes) | 0.50 s | 0.56 s | Pass |
| Purchase orders | 0.50 s | 0.52 s | Pass |
| Profit by dish | 0.50 s | 0.51 s | Pass |

These are on the same machine as the server, so they leave out the visitor's internet connection. On a restaurant's connection expect the network's own delay on top.

## What these figures do not tell you

| | |
|---|---|
| Speed over a real internet connection | Everything here ran on one machine. A restaurant's broadband adds its own delay to every request |
| Production hardware | The limits are for this machine and these memory limits. They are repeated on the production servers before the launch, with the same commands |
| A year of data in every table | Checked for bills, the largest and busiest table. Reports are not built yet and will need their own check |

## Running them again

```bash
# The server under test must run with RATE_LIMIT=off, and must be a test server:
# the scripts refuse an address that does not look like staging.
LOAD_API_URL=https://staging.example/api/v1 node infra/loadtest/api.mjs
LOAD_API_URL=https://staging.example/api/v1 LOAD_OUTLETS=100 node infra/loadtest/pos-peak.mjs
LOAD_WEB_URL=https://staging.example node infra/loadtest/pages.mjs      # needs: npm install --no-save puppeteer-core
```

All three exit with an error when a target is missed. The restaurants they create have addresses ending in `@load-test.example`.
