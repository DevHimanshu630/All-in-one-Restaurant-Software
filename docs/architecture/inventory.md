# Inventory

Inventory answers three questions for each outlet: what is in stock, why did it change, and what is it worth. The rule everything else follows from: **stock is never typed in**. Every change is a row in the stock ledger, and the quantity on screen is the sum of those rows.

## Tables

| Table | Holds |
|---|---|
| `inventory_categories` | Groups for stock (vegetables, dairy). Shared by all outlets. One level of nesting. |
| `inventory_items` | What the restaurant keeps: name, code, category, kind, base unit, usual purchase unit, batch and expiry tracking. Shared by all outlets. Has no quantity column. |
| `inventory_pack_units` | Packs of one item: 1 Bag = 25,000 g, 1 Tray = 30 pieces. |
| `stock_movements` | **The ledger.** One row per change: outlet, item, batch, type, signed quantity, cost, the stock and average cost it left behind, the document it came from, who and when. |
| `stock_balances` | The running total of the ledger per outlet and item, plus the average cost, minimum level and reorder quantity. |
| `inventory_batches` | Batches of batch-tracked items at an outlet: number, received, expiry, what is left. |
| `stock_alerts` | Low-stock alerts, open or resolved. At most one open per outlet and item. |
| `stock_openings`, `stock_opening_lines` | Opening stock of an outlet and whether it is finalised. |
| `purchases`, `purchase_lines`, `inventory_price_history` | Goods bought without a purchase order, and every price paid. |
| `stock_entries` | Wastage and adjustments: one item, one quantity, one reason. |
| `wastage_reasons` | The reasons staff choose from. Two are used by the software itself (`expired`, `transfer_shortage`). |
| `stock_counts`, `stock_count_lines` | Physical counts: what was counted and what the system held at submission. |
| `stock_transfers`, `stock_transfer_lines` | Stock sent from one outlet to another. |
| `stock_deductions` | Ingredients waiting to be taken out for something that was sold. |
| `inventory_sequences` | Document numbers, one run per outlet and kind (`Purchase 12`, `Count 3`). |

All have `tenant_id` and row-level security. Items and categories belong to the restaurant; everything with a quantity belongs to one outlet, and only people assigned to that outlet can see or change it.

## Units and numbers

- A quantity is stored in the item's **base unit**: gram, millilitre or piece. 2.5 kg is stored as 2500 g.
- Quantities keep **three decimals** (`numeric(18,3)`). Costs are **paise per base unit with six decimals**, because a gram of most things costs less than one paisa. Nothing is calculated with floating point: `inventory/quantity.ts` works on whole thousandths and millionths.
- A quantity can be entered in a standard unit of the same kind (kg for an item kept in grams) or in one of the item's packs. Entering kg for an item kept in millilitres is refused.
- What a pack holds cannot change once the pack was used in a movement. Switch it off and add a new pack.
- On screen, costs are quoted per kg, litre or piece. Litre is written `L`.

## The ledger

`LedgerService.post` is the only code that writes `stock_movements` and `stock_balances`. Every module calls it inside its own transaction.

- Movement types: `opening`, `purchase`, `sale`, `wastage`, `adjustment`, `transfer_out`, `transfer_in`, `count`, and `production_in` and `production_out` for preparations made in the kitchen (see [recipes](recipes.md)).
- Every movement names its source (`source_type`, `source_id`, and the line where there is one). The database refuses a movement without one.
- **Movements are never updated or deleted.** A database trigger refuses both. A mistake is corrected by a reversing movement that points at the one it undoes (`reverses_id`).
- The balance row is locked while a movement is posted, so two movements at the same moment both apply.
- After each movement the minimum level is checked (see Alerts).

**Negative stock.** A sale is never stopped by what the stock screen says: sale deductions may take stock below zero. Everything a person enters by hand (wastage, an adjustment that removes, a transfer) is refused when it would go below zero (`INSUFFICIENT_STOCK`). A stock count then settles the difference.

## Cost and value

Stock is valued at **weighted average cost, without GST** (the GST paid on purchases is claimed back as input credit, so it is not part of what the stock cost).

- Stock that comes in with a known cost (opening stock, a purchase, a transfer in) moves the average.
- Stock that goes out leaves at the current average, so it does not change it.
- Cancelling a purchase takes its stock out at the price it came in at.
- Each movement stores the quantity and average cost it left behind. The value on any past day is read from the last movement of that day; nothing is recalculated.

## Documents

| Document | Rule |
|---|---|
| Opening stock | One entry per item and outlet. Entered in a grid or imported from CSV; bad rows are reported and the rest saved. An entry can be removed until opening stock is **finalised**; after that a wrong quantity is corrected with an adjustment. |
| Purchase | Adds stock and records the price. Never edited: cancelling posts reversing movements, and is refused if part of the stock was already used (`PURCHASE_USED`). |
| Wastage | A reason is required. Taken back with a reversal; both stay on record. |
| Adjustment | A reason and a note are required. Needs its own permission. Never edited or reversed: a wrong one is corrected by a new one. The audit log keeps the quantity before and after. |
| Stock count | See below. |
| Transfer | See below. |

Wastage needs no approval and has no value limit: it is recorded with the person's name and reported by reason and cost, which is how a manager sees unusual waste.

## Stock counts

1. A count is started for all items or one category. One count can be open at an outlet at a time.
2. People enter quantities over as many sittings as they need. Each one is saved as they go. Nothing changes in the stock.
3. On **submit**, the system quantity and cost of every item are stored on the count, and the count is locked.
4. A manager sees counted against system and **approves** or **rejects**.

- **Blind count.** The person counting is never shown the system quantity. It is shown after submission to people who may approve counts, and to everyone once the count is approved.
- **Approval** posts one `count` movement per item whose count differs, for the difference between the count and the system quantity **at submission**. Stock that moved between submission and approval (a sale, a delivery) therefore stays counted on top of it. Items that were not counted are left alone.
- A count is approved once. A rejected count changes nothing and can be opened again.

## Transfers

Draft → dispatched → received, or cancelled.

- **Dispatch** takes the stock out of the sending outlet. Needs access to that outlet.
- **Receive** adds it to the receiving outlet at the cost it had at the sender. Needs access to that outlet.
- **Shortage.** If less arrives than was sent, the full quantity is received and the missing part is written off at the receiving outlet as wastage with the reason "Short received in transfer". The loss therefore appears in the wastage figures with its cost.
- A draft changes no stock. A transfer that was dispatched and not yet received can be cancelled, which puts the stock back at the sender. A received transfer cannot change.
- Only between outlets of the same restaurant.

## Batches and expiry

Switched on per item. Expiry tracking includes batch tracking.

- Stock of a batch-tracked item cannot come in without a batch number, nor without an expiry date when expiry is tracked.
- A movement cannot take more from a batch than it holds.
- When no batch is chosen for stock going out, the batch that **expires first** is used, then the oldest delivery (FEFO).
- Expired batches are not used for sales and not sent in transfers. They stay in stock until someone writes them off, which is one step from the expiry list.
- "Expiring soon" starts a number of days before the expiry date: outlet setting `expiryWarningDays`, 7 by default.
- Expired and expiring lists are worked out when they are read, from the outlet's own date. There is no nightly job that could be late or fail.

## Alerts

- After every movement, and whenever a minimum level changes, the new quantity is compared with the minimum. At or below it, one alert is opened; above it, the open alert is resolved. More movements while an alert is open make no second alert.
- An item without a minimum level is never low.
- The check runs in the same transaction as the movement (it reads the row that is already locked), so an alert is never lost and billing does not wait on a queue.
- Alerts are in-app: a count in the top bar, a message the moment an item runs low (over the outlet's live channel), and the low-stock list. Email, SMS and WhatsApp are not sent.

## Deducting ingredients for sales

`DeductionsService` is the inventory half of "stock goes down when a dish is sold". The other half, knowing which ingredients a dish uses, is [recipes](recipes.md).

- `request` is called in the transaction that issues a bill. It only writes down what to deduct, so billing is not slowed and cannot fail for a stock reason. A dish with no recipe is written down too, with the status `no_recipe`.
- `process` runs every few seconds, posts one `sale` movement per ingredient traced to the bill and the bill line, records what they cost, and marks the request done. Several servers can run it at once.
- Each bill line is deducted once, however often it is requested.
- `cancel` puts back what a bill took, once, when the bill is cancelled.
- A deduction that fails is tried again; after five attempts it is marked `failed` and waits for a person. `retry` gives it, or a `no_recipe` one, new ingredients to try with.

## Permissions

| Permission | Allows | Owner | Manager | Storekeeper | Kitchen |
|---|---|---|---|---|---|
| `inventory.view` | Stock, movements, lists, reports | ✓ | ✓ | ✓ | |
| `inventory.manage` | Items, opening stock, purchases, minimum levels, counting, transfers | ✓ | ✓ | ✓ | |
| `inventory.wastage` | Record wastage, write off an expired batch | ✓ | ✓ | ✓ | ✓ |
| `inventory.adjust` | Adjustments, cancel a purchase, take back wastage | ✓ | ✓ | | |
| `inventory.reconcile` | Approve or reject a stock count | ✓ | ✓ | | |
| `inventory.costs` | Cost prices and values, the valuation screen | ✓ | ✓ | | |

The **storekeeper** role was added with this module. An owner can change what each role may do under Staff → Roles and permissions. Without `inventory.costs`, every cost and value in a response is `null`.

## Reports

Stock summary (opening + in − out = closing), movements by type, wastage by reason, count differences, low stock and expiry. Each can be filtered by outlet, period, category and item, exported as CSV, and printed (which is also how it is saved as a PDF). An owner can combine all outlets; everyone else gets the outlets they work at.

## API

Shared by the restaurant: `/inventory/categories`, `/inventory/items`, `/inventory/items/:id/packs`, `/inventory/packs/:id`, `/inventory/units`, `/inventory/wastage-reasons`, `/inventory/outlets`.

Per outlet, under `/outlets/:outletId/inventory`: `stock`, `stock/:itemId`, `movements`, `levels`, `alerts`, `batches`, `opening`, `purchases`, `wastage`, `adjustments`, `counts`.

By document: `/inventory/purchases/:id` (`/cancel`), `/inventory/wastage/:id/reverse`, `/inventory/batches/:id/write-off`, `/inventory/counts/:id` (`/lines`, `/submit`, `/approve`, `/reject`, `/recount`), `/inventory/transfers` and `/inventory/transfers/:id` (`/dispatch`, `/receive`, `/cancel`).

Figures: `/inventory/valuation`, `/inventory/reports/stock-summary`, `/reports/movements`, `/reports/wastage`, `/reports/variance`.
