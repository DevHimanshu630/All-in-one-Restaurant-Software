# Testing

How the software is tested, how to run each kind of test, and how to add one. Jira: RMS-318 to RMS-321.

## The three kinds

| Kind | Command | Needs | What it proves |
|---|---|---|---|
| Unit | `pnpm test` | Nothing | One piece of logic gives the right answer: money, quantities, dates, recipe costing, rate limits |
| Integration | `pnpm test:integration` | PostgreSQL and Redis (`pnpm infra:up`, `pnpm db:migrate`) | The API does the right thing against a real database: permissions, row-level security, stock, bills |
| Browser | `pnpm test:e2e` | The same, and Chrome | A person can do the job in the real screens, from sign-in to a paid bill |

All three run in GitHub Actions on every pull request and on every push to `develop`, `staging` and `main`. A failure in any of them fails the run.

`pnpm test:coverage` runs the unit tests and writes a coverage report to `apps/api/coverage` and `apps/web/coverage`. CI keeps both as the `coverage` artifact.

### Why there is no minimum coverage percentage

Most rules of this product (tenancy, permissions, stock, GST) can only be proved against a real database, so they are covered by integration tests, which the unit coverage figure does not count. A percentage gate on unit tests would push people to write tests that prove little. What blocks a merge instead: every test passes, and the checks below that fail when a table or a module is left unprotected.

## Unit tests

- Sit beside the code: `apps/api/src/**/*.spec.ts`, `apps/web/src/**/*.test.ts`.
- Use no database, no Redis and no network. If a test needs one of those, it is an integration test.
- Fake the clock with `vi.useFakeTimers()`, and stand in for a dependency by passing a small object that has the same methods.

Examples to copy:

- API: [`apps/api/src/common/rate-limit.spec.ts`](../apps/api/src/common/rate-limit.spec.ts) tests a rule with an in-memory store and a clock the test moves.
- API: [`apps/api/src/recipes/recipe-book.spec.ts`](../apps/api/src/recipes/recipe-book.spec.ts) builds its data with two small builder functions.
- Web: [`apps/web/src/lib/recipes.test.ts`](../apps/web/src/lib/recipes.test.ts).

## Integration tests

- Live in `apps/api/test/*.e2e-spec.ts` and run one file at a time against the database in `.env` (your local one, or the throwaway one CI creates).
- Connect as the **application's own database account**, which is not a superuser, so row-level security is active exactly as in production. `isolation-sweep.e2e-spec.ts` proves this in its first test.
- Each file signs up its own restaurants with addresses ending in `-test.example`, so files do not depend on each other and can run in any order.
- Emails are never sent: with `SMTP_URL` empty they are kept in `MailService.outbox`, which tests read.
- Request limits are off in tests unless a test switches them on (see `security.e2e-spec.ts`).

A new module adds its own file. The usual start is to copy the top of [`purchasing.e2e-spec.ts`](../apps/api/test/purchasing.e2e-spec.ts): it has the helpers to sign up an owner, add staff of a role and call the API as any of them.

### Tenant isolation

Three tests guard the most important rule of the product, that one restaurant never sees another's data:

| Test | Fails when |
|---|---|
| `rls-guard.e2e-spec.ts` | A new table has no `tenant_id`, no row-level security, or no policy |
| `isolation-sweep.e2e-spec.ts` | Any table shows a row with no restaurant set, or shows one restaurant a row of another; the application account could bypass the rule; the API answers anything but 404 for another restaurant's record |
| `tenant-isolation.e2e-spec.ts` and each module's own file | A specific endpoint leaks or lets another restaurant change something |

The first two need no change when a table is added: they read the list of tables from the database.

## Browser tests

- Live in `apps/e2e` and use Playwright.
- Start their own copy of the API (port 4100) and the web app (port 3100), built into `dist-e2e` and `.next-e2e`, so a development server on 4000 and 3000 is left alone.
- Before the tests, `support/global-setup.ts` builds one restaurant through the API: an owner, one person of each role, a small menu, some stock and a recipe. Their sign-ins are saved, so a test starts as a role with one line: `test.use({ storageState: stateOf("cashier") })`.
- Run on desktop Chrome, and tests tagged `@phone` also on an Android phone size.

```bash
pnpm test:e2e                                  # all, with Playwright's own browser
PW_CHANNEL=chrome pnpm test:e2e                # with the Chrome already on your machine
pnpm --filter e2e exec playwright test sale    # one file
pnpm --filter e2e run report                   # open the last report
```

When a test fails, Playwright keeps a screenshot and a trace in `apps/e2e/test-results`; in CI they are in the `browser-test-report` artifact.

### Critical flows

The flows a restaurant cannot work without. Each gets a browser test; the list is the plan for the tests still to write.

| Flow | Browser test |
|---|---|
| Sign in; each role lands on its own screen | `sign-in.spec.ts` |
| Counter sale: bill, payment, stock deducted by the recipe | `sale.spec.ts` |
| Table order: waiter takes it, kitchen cooks it, cashier bills it | To write |
| Cash register: open, sale by cash, close with the count | To write |
| Refund and cancel of a bill | To write |
| Stock: purchase, count, approve | To write |
| Purchase order: create, approve, send | To write |
| New restaurant: sign up and the setup wizard | To write |

Until a flow has its Playwright test, it is covered by the integration tests of its module.
