# Subscriptions

How a restaurant pays for RMS and what it gets for it: plans, the free trial, invoices, payments, renewals, and holding each restaurant to its plan. Jira: RMS-285 to RMS-300, RMS-308 to RMS-310.

Code: `apps/api/src/subscriptions`, `apps/web/src/components/subscription`, and the Plans, Subscriptions and Revenue screens of the platform area.

## The rules that shape it

- **Only the server gives a plan.** A subscription becomes active when this server itself knows the money arrived: a message from the payment gateway whose signature checks out, or a platform user recording a payment by hand. Nothing the browser sends can do it.
- **Nothing is ever deleted for money reasons.** A trial that ends, a missed renewal, a downgrade, a cancellation: the restaurant keeps every record. The worst that happens is read-only.
- **The restaurant's database account cannot change any of it.** It may read its own subscription, invoices and payments, and the plan catalogue; the right to write them is taken away by the migration command. A bug in restaurant code cannot make a restaurant "paid".
- **Money is whole paise**, never a decimal number.

## Plans

A plan has a code (never changes), a name, a status and, for each billing cycle (monthly, yearly), a price.

- **Status:** draft (being set up) → active (on offer) → archived (hidden from new choices; restaurants on it carry on and renew). A plan can be made active only when every feature and limit has a value and it has at least one price. A plan that anyone is on, or was ever invoiced for, cannot be deleted.
- **Prices are never edited.** A new price is a new row that takes effect from its date. Invoices copy the amount, and a restaurant keeps the price it subscribed at until it changes plan.
- **What a plan includes** is a fixed list in code (`entitlements.ts`): features that are on or off (kitchen screen, inventory, recipes, purchasing) and limits (outlets, staff accounts, menu items; empty means no limit). A key that is not in the list cannot be stored.

The product starts with three plans (Starter, Growth, Pro). Their names, prices and contents are a starting point: the platform owner changes them on the Plans screen.

## A restaurant's subscription

One row per restaurant, always. Its status:

| Status | Meaning | Can the restaurant work? |
|---|---|---|
| trial | Free trial, no payment asked | Yes, in full |
| pending | Signed up with no trial, not paid yet | Read-only |
| active | Paid | Yes |
| grace | Renewal not paid, inside the grace period | Yes, in full |
| restricted | Trial over, or renewal unpaid after the grace period | Read-only |
| cancelled | Ended by the owner | Read-only |

**Read-only** means: sign in, read and export everything, and pay. Any other change is refused by the server with `SUBSCRIPTION_READ_ONLY`.

The allowed changes of status are a table in code (`STATUS_CHANGES`); anything else is refused.

### What the owner can do

| Action | When | What happens |
|---|---|---|
| Choose a plan | In a trial, read-only or after cancelling | An invoice for one cycle; the period starts when it is paid |
| Upgrade | While paying, to a dearer plan on the same cycle | Pays the difference for the days left; applies the moment it is paid; the renewal date does not move |
| Switch at renewal | While paying, to a cheaper plan or the other cycle | Booked; applied when the paid period ends; no refund. What is over the new limits stays, and adding more is blocked |
| Cancel | Any time | A paid period runs to its end and is not renewed; otherwise it ends at once. Can be taken back before the period ends |

Only the owner role (`subscription.manage`) can see or do any of this.

## The trial

A new restaurant starts a trial at sign-up, in the same transaction that creates it: 14 days on the Pro plan by default (both are platform settings; 0 days means no trial). There is no way to get a second one, because a restaurant has exactly one subscription row. The owner is reminded 3 days and 1 day before the end. When it ends without a payment the restaurant becomes read-only. A platform user can extend a trial, with a reason.

## Invoices

Every charge (first payment, renewal, upgrade) gets a tax invoice.

- **Number:** `RMS/2627/000001`: financial year, then a running number that restarts each April. The counter is locked while it is read and the number is taken in the same transaction as the invoice, so two invoices made at the same moment get two numbers and a failure leaves no gap.
- **GST:** the rate and the SAC code are platform settings (18% and 997331 by default: **confirm both with the accountant**). Inside the platform's own state the tax is CGST + SGST in two equal halves; to another state it is one IGST. Each part is rounded on its own so the parts always add up to the total.
- **Never changed.** The seller, the buyer, the plan and the amounts are copied onto the invoice on the day. An unpaid invoice that is no longer wanted is voided; its number is never reused.
- The platform's own legal name and state must be set (Settings → Billing identity) before any invoice can be made, and the restaurant must give a legal name and state. A GSTIN is optional and must belong to the state given.
- E-invoicing (IRN) is not built.

## Payments

`payment-providers.ts` is the whole of what the product knows about a gateway: create an order, and read a signed message. A real gateway is added by writing those two methods for it.

| Provider | What it is |
|---|---|
| `test` | A stand-in used in development, tests and on the team's server. It takes no money, and behaves like a real gateway where it matters: only a message signed with the server's secret confirms a payment. Refused in production |
| `none` | No online payment. The owner is told to pay by transfer, and the platform team records it. The default in production until a gateway is connected |

Set with `PAYMENT_PROVIDER`.

What happens to a message from the gateway (`POST /payments/webhook`):

1. The signature is checked against the exact bytes received. A wrong one is rejected (401), written down and shown on the Health screen.
2. The message's id is stored. The same message arriving again is answered "duplicate" and does nothing.
3. A failed payment is recorded with its reason. Nothing else changes.
4. A payment whose amount is not the invoice's, or for an invoice that is no longer open, is marked **to check**. Nothing is activated.
5. Otherwise the payment and the invoice are marked paid and the subscription gets what was bought, all in one transaction.

No card number, UPI id or PIN is ever stored: only the method ("upi"), the gateway's references and the amount.

**By hand:** a platform user with `subscriptions.manage` (owner, finance) can settle an open invoice, or activate a plan in one step (invoice + payment), for money that arrived outside the gateway. A reason is required and both are in the audit log.

## The clock

`SubscriptionLifecycleService.run` runs every hour. Every step can be repeated safely.

| When | What |
|---|---|
| A trial's end has passed | → read-only; the owner is emailed |
| 7 days before a paid period ends | The renewal invoice is made (once), for the plan booked for the renewal if there is one, at the price the restaurant has |
| 7, 3 and 1 days before | A reminder email, each once |
| The period ends, renewal paid | Already extended by one cycle when it was paid |
| The period ends, cancelled | → cancelled |
| The period ends, not paid | → grace for 7 days (a setting); everything still works |
| Days 1, 3 and 5 of grace | A reminder email |
| The grace period ends | → read-only; the unpaid renewal invoice is voided, so paying later starts a fresh period |

Renewals are paid by the owner each time. Automatic debit (UPI AutoPay, card mandate) is not built.

## Holding a restaurant to its plan

All on the server (`EntitlementsService`, and the auth guard):

- A controller marked `@RequireFeature('inventory')` answers 403 `FEATURE_NOT_IN_PLAN` for a restaurant whose plan does not include it.
- Creating an outlet, a staff account or a menu item calls `assertRoomFor`, which answers 403 `PLAN_LIMIT_REACHED` at the limit. It takes a lock for the restaurant and the limit first, so two requests at the same moment cannot both slip under.
- What exists above a limit is never touched.
- The answer is cached in Redis for a minute and thrown away the moment the plan or status changes, so an upgrade works without signing in again.

The web app marks what the plan leaves out with a lock in the menu and shows an explanation in place of the screen; that is for clarity, not for safety.

## For the platform team

| Screen | What |
|---|---|
| Plans | Create and edit plans, prices and contents; put on offer, archive, delete. A warning before a change that reaches restaurants already on the plan |
| Subscriptions | Where every restaurant stands, what happened between two dates (trials, conversion, new paying, upgrades, downgrades, cancellations, churn) with the restaurants behind each number; renewals coming up and renewals not paid |
| Revenue | Paid invoices by invoice date: revenue before GST, CGST, SGST and IGST apart, by month, plan and restaurant; unpaid invoices, failed payments, payments to check; CSV export (recorded) |
| A restaurant's page | Its subscription, invoices and history; record a payment, activate, extend a trial, give more time to pay |

Definitions: **trial conversion** = of the trials that started in the period, the share that has paid since. **Churn** = cancellations in the period as a share of the restaurants that were paying when it began.

## Not built yet

| | Why |
|---|---|
| A real payment gateway | None is chosen (RMS-268). It plugs into `PaymentProvider` |
| Automatic debit for renewals | Needs the gateway |
| Refunds and credit notes | No case for them yet: there is no refund on a downgrade or a cancellation |
| E-invoicing (IRN) | Required only above a turnover threshold; confirm with the accountant |
| Storage as a plan limit, "one plan" as an announcement audience, editable wording of the subscription emails | Small follow-ups |
