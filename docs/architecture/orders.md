# Orders

An **order** is what guests asked for. The kitchen works from it, and the bill is made from it. A bill is the money document (see [billing.md](billing.md)); an order is never one. Waiters take orders (`orders.manage`) without being able to bill.

Counter sales that need no order still start as a bill on the POS screen.

## Tables

| Table | Holds |
|---|---|
| `orders` | One order: outlet, number of the day, type, status, priority, table, guests, waiter, customer, delivery details, the bill made from it, links to merged or split orders. |
| `order_items` | One line per item: a copy of the name, size, add-ons, price and GST when it was added, quantity, a note for the kitchen, whether it is cancelled, and the kitchen ticket that carried it. |
| `kots`, `kot_items` | Kitchen tickets and what was on each. `kind` is `new` (make this) or `cancel` (stop making this). See [kitchen.md](kitchen.md). |
| `order_events` | The timeline of an order: every change, with who and when. |
| `order_sequences` | The last order number given out, per outlet and business day. |
| `dining_tables` | The tables of an outlet: name, seats, area, in use or not. |
| `customers` | People the restaurant serves, shared by all its outlets, known by mobile number. |

All have `tenant_id` and row-level security. An order belongs to one outlet; only people assigned to it can see or change it.

## Number

Orders are numbered from 1 **each business day, per outlet** (`#27`). The number is taken under a row lock, so two waiters never get the same one. It is also the takeaway token.

## Kinds of order

| Kind | Needs | Notes |
|---|---|---|
| Dine-in | Nothing; a table, guests and a waiter are optional | Only a dine-in order has a table. |
| Takeaway | Nothing; customer name and mobile number are optional | |
| Delivery | Customer name, mobile number and address | They cannot be removed afterwards. |

A takeaway order carries the outlet's **packaging charge** and a delivery order its **delivery charge**, when the outlet has set one (see [billing.md](billing.md)). The order shows it in its total, and the bill made from it carries it as its own line. Payment is not required before the order goes to the kitchen; the outlet decides when to take it.

Only the order types the outlet offers can be taken. Items are checked against the outlet's menu **for that order type**, with the same rules as a bill (`billing/menu-line.ts`).

## Sending to the kitchen

Items wait on the order, marked "not sent", until **Send to kitchen** (`POST /orders/:id/send`). That makes one ticket with only the new items.

- A ticket is never edited or deleted.
- **More** of an item already sent becomes a new line, which goes on the next ticket.
- **Fewer**, or removing a sent item, needs a manager or owner (`orders.override`) and a reason. The item stays on the order (reduced, or marked cancelled) and the kitchen gets a **cancellation ticket**.
- An item not yet sent is changed or removed freely by anyone who takes orders.
- The same thing asked for again, before sending, adds to the quantity; a different note is a different line.

What the kitchen does with a ticket is in [kitchen.md](kitchen.md).

## Status

`open` → `confirmed` → `preparing` → `ready` → `served` → `completed`, or `cancelled`, or `merged`.

| Move | Rule |
|---|---|
| open → confirmed | By sending to the kitchen. |
| confirmed → preparing → ready | By the kitchen screen, or by hand. `confirmed` may go straight to `ready`. |
| ready → served | When the food has gone out. For takeaway and delivery the screens say "handed over" and "sent out". |
| ready → completed | Takeaway and delivery only, when already paid: handed over and done. |
| served → completed | |
| ready / served → confirmed or preparing | When more items are sent: the kitchen has work again. |
| → completed | Only when the bill is paid, or the order comes to nothing. |

The order's status follows its kitchen tickets, and its tickets follow when the order is moved by hand: see [kitchen.md](kitchen.md).

Any other move is refused (`409 STATUS_NOT_ALLOWED`). Every move is in `order_events`.

An order **completes itself** when both are true: its bill is paid, and the food has gone out (served for dine-in, ready for takeaway and delivery). Whichever happens second triggers it.

## Cancelling

Always with a reason; the order is kept with its items and history.

- Nothing sent yet: anyone who takes orders.
- Something sent: a manager or owner. The kitchen gets one cancellation ticket for everything it was sent.
- A draft bill of the order is cancelled with it.
- A bill that was issued must be cancelled first; a bill that holds money must be refunded first.

## Tables

- A table is **occupied** while it has an order being served, and free otherwise. Nothing is stored for this; it is read from the orders.
- A table can have more than one order (two parties, or a split).
- **Transfer** (`POST /orders/:id/transfer`) moves an order to a free table. A table with an order is refused: merge instead.
- A table with an order being served cannot be taken out of use.
- Tables are added and changed by owners and managers (`restaurant.manage`).

Floor plans and reservations belong to the table management epic (RMS-234) and build on this table.

## Customers

One list per restaurant, for all outlets. Saving a mobile number that is already known updates that customer. Linking a customer copies their name and number onto the order, so the order still reads right later. Customer profiles and history belong to epic RMS-220.

## Billing an order

`POST /orders/:id/bill` (needs `billing.use`) makes a **draft bill** from the order's items. The same thing asked for several times is one bill line.

- Everything on the order must have been sent to the kitchen first.
- While the bill is a draft it **follows the order**: adding or cancelling items updates it, and discounts given on its lines are kept.
- Items of such a bill are not changed on the billing screen (`409 BILL_FROM_ORDER`); discounts, service charge, payment and printing work as for any bill.
- Once the bill is **issued** (first payment or print), the order's items are fixed (`409 ORDER_BILLED`). Anything more is a new order.

## Merging and splitting

Both are for people who bill (`billing.use`), and both leave the kitchen alone: items keep the tickets they went out on, and nothing is sent again.

**Merge** (`POST /orders/:id/merge`): the items of other orders move into this one.

- The other orders are kept with status `merged` and point to this one (`merged_into`). Their kitchen tickets move to this order, so the kitchen keeps cooking for the merged table.
- All must be the same kind of order, at this outlet, still being served, with no issued bill.
- Draft bills of the merged orders are cancelled; this order's draft bill is brought up to date. Discounts on a dropped draft are not carried over: they are given again on the merged bill.
- The merged order's status follows its tickets (one table's food ready and the other's not started gives "being prepared"). Guests are added up.

**Split** (`POST /orders/:id/split`): chosen items, or part of a quantity, move to a **new** order.

- The new order has its own number, the same table, waiter and customer, and `split_from`.
- At least one item must stay. The totals of the two orders add up to the total before.
- Each order is then billed on its own. A split by number of guests ("divide equally") is not built; paying one bill in several parts covers that case.

## Past orders

`GET /outlets/:outletId/orders/history` lists every order of an outlet, newest first, with paging: completed, cancelled and merged ones too. Filters combine: business days `from` / `to`, `status`, `orderType`, `staffId` (who took it, or its waiter), and `q` (an order number, or part of a customer name, mobile number or table; `#27` matches only the number). Everyone who takes orders at the outlet sees all its orders. Nothing can be edited or deleted there.

## Who can do what

| Action | Waiter | Cashier | Manager, owner |
|---|---|---|---|
| Take and change orders, send to kitchen, move status, mark urgent | yes | yes | yes |
| Cancel an order nothing was sent from | yes | yes | yes |
| Take back or reduce a sent item; cancel an order in the kitchen | no | no | yes |
| Make the bill, take payment, merge, split | no | yes | yes |
| Add or change tables | no | no | yes |

## Keeping screens up to date

The Orders board, the Tables screen and an open order get live updates (see [kitchen.md](kitchen.md)), with a refresh every 30 seconds as a safety net.

## Screens

`apps/web/src/components/orders/`: `orders-board.tsx` (`/orders`), `order-screen.tsx` (`/orders/order?id=`), `new-order.tsx`, `merge-split.tsx`, `order-history.tsx` (`/orders/history`), `tables-page.tsx` (`/tables`).
