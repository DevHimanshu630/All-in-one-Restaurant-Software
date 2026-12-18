# Billing

Bills are made on the **POS & Billing** screen (`/pos`), at the outlet the person is working at. This document covers a bill from the first item to the printed receipt: drafts, issuing, payments, the cash register, refunds, cancelling, history and printing.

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
6. **Packaging or delivery charge**: a fixed amount per bill, set by the outlet (packaging for takeaway, delivery for delivery; none for dine-in). It is added as it is: no discount touches it and no service charge is worked out on it. GST is charged on it at the restaurant's default rate, because a charge that goes with the food is taxed like the food. An empty bill has no charge.
7. The bill total is the sum of the lines and the charge, **rounded to the nearest rupee** if the outlet's setting says so. The difference is shown as "Round off".

A voided line stays on the bill and counts for nothing.

### Rules that decide the inputs

| Rule | Where it comes from |
|---|---|
| Is GST charged at all? | Only when the outlet is a **regular** GST taxpayer. A composition or unregistered outlet charges none. |
| Do prices include GST? | The restaurant profile. |
| Service charge | The outlet's settings: the percentage, and the order types it is added to (dine-in unless the outlet chooses otherwise). A guest may ask for it to be taken off a bill: that needs a reason and is recorded. |
| Rounding | The outlet's settings: nearest rupee, or none. |
| Packaging and delivery charge | The outlet's settings, in rupees. 0 or empty means none. Stored on the bill (`charge_*` columns) and shown as its own line. |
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

## Issuing a bill (the invoice)

`POST /bills/:id/finalise`, or the first payment, **issues** the bill. In one transaction:

1. the amounts are worked out one last time with the outlet's current settings;
2. the bill gets its number;
3. the seller's details (restaurant and legal name, outlet address, GSTIN, FSSAI number, bill header and footer) are copied onto the bill as `seller`;
4. the business date is stored (an outlet whose day starts at 04:00 puts a 01:30 bill on the day before).

After that nothing on the bill changes: every change endpoint answers `409 BILL_NOT_EDITABLE`. Corrections are made by refund or cancellation.

**Number:** `PREFIX-FY-RUNNING`, for example `BAN-2627-000123`.

- `PREFIX` is the outlet's bill number prefix: 1 to 5 letters or digits (its outlet code by default).
- `FY` is the Indian financial year, April to March: `2627` for 2026-27.
- The running number starts at 1 each financial year for each outlet. It is taken from `invoice_sequences` with the row locked, so two tills never get the same number and none is skipped.
- GST allows 16 characters. With a prefix of up to 4 characters the running number has 6 digits; with 5 characters it has 5. The rules are in `invoice-number.ts`.
- Two outlets of one restaurant cannot issue the same number: a unique index refuses it and the cashier is told to change the prefix.

**Kind of document** (`documentType`): `tax_invoice` at a regular GST outlet, `bill_of_supply` at a composition outlet, `bill` at an unregistered outlet.

A bill that comes to ₹0 is marked paid when it is issued. A bill with no items cannot be issued.

## Payments

Table `payments`: one row per part, so a bill can be paid in several ways. `POST /bills/:id/payments`.

| Method | What is sent | Rules |
|---|---|---|
| Cash | `tenderedPaise`: what the guest handed over | The cash register must be open. What is over the amount due is `changePaise`. Less than the amount due is a part payment. |
| UPI | `amountPaise`, optional `reference` | At most what is due. A reference cannot be used twice at an outlet. |
| Card | `amountPaise`, optional `reference` (approval number) and `cardLast4` | At most what is due. A full card number is refused; card numbers, CVV and expiry are never stored. |

- Only the methods switched on in the outlet's settings are accepted.
- The bill is `partially_paid` until the parts add up to the total, then `paid`. A part-paid bill can stay open.
- **No double payments:** the till sends a new `idempotencyKey` (UUID) with each attempt and the same key again on a retry. The key is unique in the database, so a double click or a retry after a lost reply returns the bill as it is and records nothing more.
- Card and UPI are recorded by hand. Nothing here talks to a payment gateway or a card machine.

## Cash register

Tables `cash_sessions` and `cash_movements`. One drawer per outlet: a unique index allows one open session at a time.

- **Open** with the cash in the drawer. The count of the last close is offered as the next opening cash.
- **Cash in / cash out** for cash that is not a sale, always with a reason. Cash out cannot be more than the drawer holds.
- **Expected cash** = opening + cash sales − cash refunds + cash in − cash out. Change given back is already left out of cash sales.
- **Close** with the cash counted. Expected, counted and the difference are stored on the session, which never changes again. A difference needs a note. No approval step: managers and owners see every closed session, and a difference is marked "Check" in the activity log.
- Closing locks the session row, and a cash payment locks it too, so a payment cannot slip in while the drawer is being counted.
- Anyone who can bill may open, move cash and close. Closed sessions (`GET .../cash-register/sessions`) are for `billing.manage`.

## Refunds

Table `refunds`. `POST /bills/:id/refunds`, for managers and owners (`billing.manage`).

- A refund is a **new record**. The bill, its items and its payments are never edited. `bills.refunded_paise` keeps the running total.
- Send `amountPaise`, or `items` (lines and quantities): the amount is then the share of those lines, GST included.
- Money goes back **the way it came**: the method must be one the bill was paid with, and no more than was paid by it (less what was already refunded by it). The total of all refunds can never pass what was paid.
- A cash refund comes out of the open cash register and lowers its expected cash. It is refused when the register is closed or holds less than the refund.
- Card and UPI refunds are only recorded here; the money is returned from the card machine or the UPI app.
- A reason is required, and an `idempotencyKey`, as for payments.
- A bill with money given back shows as "Part refunded" or "Refunded". Its status stays `paid`.
- A GST credit note document is not produced yet (backlog).

## Cancelling

`POST /bills/:id/cancel`, always with a reason. The bill is kept, with who cancelled it, when and why.

| Bill | Who | Rule |
|---|---|---|
| Draft | Anyone who bills | Cancelled at once. |
| Issued, nothing paid | Manager or owner | Cancelled. It keeps its number, and the number is never used again. |
| Issued, money held | Manager or owner | Refused (`BILL_HAS_PAYMENTS`) until every payment is refunded. |

A cancelled bill cannot be changed, paid or cancelled again.

## Billing history

`GET /outlets/:outletId/bills/history` lists every bill of an outlet, newest first, with paging: drafts, unpaid, paid, refunded and cancelled. Filters: business days `from` / `to`, `status`, payment `method`, `cashierId`, and `q` (part of a bill number, table, customer name or mobile number).

- Everyone who bills at an outlet sees all its bills, so any cashier can help a guest with an old bill.
- It is read only. There is no endpoint that deletes a bill; records stay for as long as tax law needs them.
- `GET /bills/:id` carries `events`: the bill's story in order (started, issued, each payment, each refund, each print, cancelled) with who and when.

## Printing

Bills are printed **through the browser**. The app lays the bill out for the paper, opens the browser's print window, and the person picks the printer there, or "Save as PDF". There is no print server, no driver of our own and no agent to install; any printer the computer can print to works, thermal or office.

- **Layouts** (`apps/web/src/components/pos/bill-print.tsx`): a receipt for 58 mm and 80 mm rolls, and a full-page invoice for A4 with the HSN/SAC column and the tax table by rate. Both show the seller as stored on the bill, the bill number, items, discounts, service charge, CGST and SGST, round off, total, how it was paid, and the outlet's header and footer text.
- **What is printed is the bill as issued.** Nothing is read from the menu or the settings at print time, so a reprint years later is the same.
- A composition outlet's bill of supply carries the line the law asks for; an unregistered outlet prints a plain bill with no GST.
- **Printers** (table `printers`, Outlet → Printers): a name, what it is for (receipts or kitchen tickets), its paper (58 mm, 80 mm, A4), one default per purpose, on or off. Receipts use the paper of the default receipt printer, or 80 mm when none is set up. "Test print" prints a page that shows whether the width is right.
- **Print after payment** is an outlet setting (Settings → Printing).
- **Originals and duplicates** (table `bill_prints`, `POST /bills/:id/prints`): a bill is an original once for each state it has been in (issued, after each payment or refund, cancelled). Printing it again in the same state is marked "DUPLICATE". A cancelled bill prints with "CANCELLED". Every print is kept with who and when, and shows in the bill's timeline and the activity log.
- A draft cannot be printed. "Print bill" on a draft asks first, then issues it.
- **If printing fails** (printer off, out of paper), the browser or the printer says so. The bill and its payment are already saved and are not affected; the person prints again from the bill or from Billing history.
- **PDF:** "Save as PDF" in the print window gives the same page as the print.

How the browser hides the rest of the page while a bill prints: the bill is rendered into `.print-area` under `<body>`, and `body.printing-bill` (set only during a print) hides everything else in `@media print`. Printing any other page with the browser's own Print is unchanged.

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
| `POST /bills/:id/cancel` | Cancel a bill, with a reason. The bill is kept. |
| `POST /bills/:id/refunds` | Give money back, by amount or by items. |
| `POST /bills/:id/prints` | Record a print; says whether it is a duplicate. |
| `GET` / `POST /outlets/:outletId/printers` · `PATCH /printers/:id` | The printers of an outlet. |
| `GET /outlets/:outletId/bills/history` · `/cashiers` | Every bill of the outlet, with filters; the people who billed there. |
| `POST /bills/:id/finalise` | Issue the bill: number, seller details, locked. |
| `POST /bills/:id/payments` | Record one part of the payment. |
| `GET /outlets/:outletId/cash-register` | The open session and what the drawer should hold. |
| `POST .../cash-register/open` · `/movements` · `/close` | Open, cash in or out, close with a count. |
| `GET .../cash-register/sessions` | Closed sessions, for managers and owners. |

Every response is the whole bill with its amounts, so a screen never calculates money itself.

## The screen

`apps/web/src/components/pos/`: `pos-page.tsx` (menu, open bills, state), `bill-panel.tsx` (the bill), `item-chooser.tsx` (sizes and add-ons), `bill-dialogs.tsx` (discount, reason, customer), `payment-dialog.tsx` (cash, UPI, card, split), `cash-register.tsx` (the drawer, at `/pos/cash-register`), `bill-history.tsx` (`/pos/history`), `bill-detail.tsx` (`/pos/bill?id=`), `refund-dialog.tsx`, `bill-print.tsx` (receipt and invoice layouts, the print flow). Printers are at Outlet → Printers (`components/outlets/outlet-printers.tsx`).

- Changes are sent **one after another** in the order they were tapped, so fast taps never overtake each other.
- `/` jumps to search; ↑ and ↓ move through the matches; Enter adds the marked one. A short code matches before a name.
- A quantity can be changed with plus and minus or typed. Fewer of an item already sent to the kitchen needs a manager or owner and a reason.
- On a desktop or tablet the bill is beside the menu. On a phone it is behind a "View bill" bar that shows the total.
- The bill in hand is remembered for the browser tab, so a reload comes back to it.
