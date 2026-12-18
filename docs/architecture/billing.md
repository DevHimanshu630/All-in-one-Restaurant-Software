# Billing

Bills are made on the **POS & Billing** screen (`/pos`), at the outlet the person is working at. This document covers a bill while it is being made (a *draft*). Invoices, payments, the cash register, refunds and printing are added to it as they ship.

## Tables

| Table | Holds |
|---|---|
| `bills` | One bill: outlet, status, order type, table, customer, the bill discount, the service charge, how tax was worked out, and every total in paise. |
| `bill_lines` | One line per item: a **copy** of the item's name, size, add-ons, unit price, GST rate and HSN code at the moment it was added, the quantity, its own discount and its share of every bill amount. |
| `invoice_sequences` | The next invoice number per outlet and financial year. Used when a bill is finalised. |

All have `tenant_id` and row-level security. A bill also belongs to one outlet, and only people assigned to that outlet can see or change it.

## Life of a bill

`draft` → `finalised` → `partially_paid` → `paid`, or `cancelled`.

Only a draft can be changed. Every change goes through one path in `BillsService.change()`:

1. check the person may work at the bill's outlet;
2. lock the bill row, so two tills cannot change it at the same moment;
3. refuse if it is no longer a draft (`409 BILL_NOT_EDITABLE`);
4. apply the change;
5. work out every amount again and store it;
6. check the discount limit of the person.

If any step fails, nothing is saved.

## How the amounts are worked out

The arithmetic is one pure function, `calculateBill` in `apps/api/src/billing/bill-calc.ts`, with its own unit tests. Everything is whole paise; there is no decimal arithmetic.

For each line, in this order:

1. **Gross** = unit price × quantity. The unit price already includes the size and the add-ons.
2. **Item discount**: a percentage of the gross (rounded half up) or an amount.
3. **Bill discount**: a percentage or an amount of what is left on the whole bill, **spread over the lines in proportion** (largest-remainder method, so the shares always add up exactly). This keeps the GST of each line right when lines have different rates.
4. **Service charge**: the outlet's percentage of what is left after discounts, spread over the lines the same way. It is part of the taxable value.
5. **GST** at the line's rate, shown as CGST and SGST in equal halves, each rounded half up per line.
   - Prices *without* tax (the default): GST is added on top.
   - Prices that *include* tax (a restaurant setting): GST is taken out of the amount, and the total does not change.
6. The bill total is the sum of the lines, **rounded to the nearest rupee** if the outlet's setting says so. The difference is shown as "Round off".

A voided line stays on the bill and counts for nothing.

### Rules that decide the inputs

| Rule | Where it comes from |
|---|---|
| Is GST charged at all? | Only when the outlet is a **regular** GST taxpayer. A composition or unregistered outlet charges none. |
| Do prices include GST? | The restaurant profile. |
| Service charge | The outlet's settings: the percentage, and the order types it is added to (dine-in unless the outlet chooses otherwise). A guest may ask for it to be taken off a bill: that needs a reason and is recorded. |
| Rounding | The outlet's settings: nearest rupee, or none. |
| Order types | The outlet's settings. A bill has one; it can change only while the bill has no items, because each order type has its own menu and prices. |

These are read again on every change to a draft, and stored on the bill, so a finished bill never changes when a setting changes later.

## Items

`POST /bills/:id/lines` checks the item against the outlet's menu **for the bill's order type** (`OutletMenuService.outletMenu`): it must be sold there and available now. A size is required when the item has sizes, and each add-on group's minimum and maximum are enforced. The price is the one that menu gives (order type → outlet → shared menu).

The same item with the same size and add-ons at the same price adds to the quantity of the line already on the bill, unless that line has its own discount or has gone to the kitchen.

A line not yet sent to the kitchen can be removed freely. One that was sent can only be **voided**: by a manager or owner, with a reason, and it stays on the bill.

## Discounts and who may give them

- Every discount needs a reason and is written to the activity log.
- **Cashiers** may give discounts up to **10% of the bill** in total (item and bill discounts together, measured against the amount before discounts). `CASHIER_DISCOUNT_LIMIT_BPS` in `bills.service.ts`.
- **Managers and owners** (permission `billing.manage`) have no limit.
- A discount can never be more than the amount it is taken from.

## Endpoints

All need `billing.use` and assignment to the outlet.

| | |
|---|---|
| `GET /outlets/:outletId/bills/setup` | Order types, service charge, how GST is charged, and the caller's discount limit. |
| `GET /outlets/:outletId/bills` | Open bills, oldest first. |
| `POST /outlets/:outletId/bills` | Start a draft. |
| `GET /bills/:id` · `PATCH /bills/:id` | Read; change order type, table, customer, note. |
| `POST /bills/:id/lines` · `PATCH` / `DELETE /bills/:id/lines/:lineId` | Add, change quantity or discount, remove or void. |
| `PUT` / `DELETE /bills/:id/discount` | Bill discount. |
| `PUT /bills/:id/service-charge` | Take the service charge off, or put it back. |
| `POST /bills/:id/cancel` | Cancel a draft, with a reason. The bill is kept. |

Every response is the whole bill with its amounts, so a screen never calculates money itself.

## The screen

`apps/web/src/components/pos/`: `pos-page.tsx` (menu, open bills, state), `bill-panel.tsx` (the bill), `item-chooser.tsx` (sizes and add-ons), `bill-dialogs.tsx` (discount, reason, customer).

- Changes are sent **one after another** in the order they were tapped, so fast taps never overtake each other.
- `/` jumps to search; ↑ and ↓ move through the matches; Enter adds the marked one. A short code matches before a name.
- A quantity can be changed with plus and minus or typed. Fewer of an item already sent to the kitchen needs a manager or owner and a reason.
- On a desktop or tablet the bill is beside the menu. On a phone it is behind a "View bill" bar that shows the total.
- The bill in hand is remembered for the browser tab, so a reload comes back to it.
