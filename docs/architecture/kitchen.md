# Kitchen

The kitchen works from **kitchen tickets** (KOTs). A ticket is made each time an order is sent to the kitchen (see [orders.md](orders.md)), reaches the kitchen screen at once, and is moved on step by step until the food has gone out.

## Tables

| Table | Holds |
|---|---|
| `kots` | One ticket: outlet, order, number of the day, kind (`new` or `cancel`), status, the time and person of each step, how often it was printed. |
| `kot_items` | One line per item: a copy of the name, size, add-ons and note as sent, quantity, **station**, **status**, the time and person of each step, how many were cancelled and why. On a cancellation ticket: how far the item had got, who confirmed seeing it, and whether the food had been made. |
| `kot_sequences` | The last ticket number given out, per outlet and business day. |
| `kitchen_stations` | The stations of an outlet's kitchen: name, default or not, on or off, its own target time. |
| `kitchen_routes` | Which station cooks a menu category, or one item when it differs from its category. |

All have `tenant_id` and row-level security. A ticket belongs to one outlet; only people assigned to it can see or change it.

## Number

Tickets are numbered from 1 **each business day, per outlet** (`KOT #12`), so the number stays short enough to call out. It is taken under a row lock, so two people sending at the same moment never get the same one. Cancellation tickets take a number from the same run. `(outlet, business date, number)` is unique.

A ticket is made once: items already sent are marked on the order and never go on a second ticket, and sending with nothing new answers `NOTHING_TO_SEND`.

## Status

Status is kept **per item**, because stations work at their own pace. A ticket's status always follows from its items and is never set by itself.

`new` → `accepted` → `preparing` → `ready` → `served`, or `cancelled`.

| Step | Who | Rule |
|---|---|---|
| Accept | Kitchen (`kitchen.use`) | Only a new item. Optional: an outlet setting (`kitchenAcceptStep`, off by default). Without it a ticket goes straight to preparing. |
| Start preparing | Kitchen | From new or accepted. |
| Ready | Kitchen | From new, accepted or preparing. The whole ticket, one station's part, or single items. |
| Not ready yet | Kitchen | Takes back a "ready" given by mistake. Not possible once served. |
| Served | Waiter, cashier, manager (`orders.manage`) | Only ready food. Kitchen staff cannot. For takeaway and delivery the screens say "handed over" and "sent out". |

The ticket is locked while a step is taken. When two people tap the same button at the same moment, one succeeds and the other gets `KOT_STATUS`.

How a ticket's status is worked out from its items (cancelled items left out):

| Items | Ticket |
|---|---|
| All served | `served` |
| All ready or served | `ready` |
| Any preparing, ready or served | `preparing` |
| Any accepted | `accepted` |
| Otherwise | `new` |
| None left | `cancelled` |

### The order follows the kitchen

After every step the order's status is brought in line with its tickets. Food already served does not hold back a later round.

| What is still on its way | Order |
|---|---|
| Nothing: all served | `served` |
| All of it ready | `ready` |
| Some preparing, or some ready and some not | `preparing` |
| Nothing started | `confirmed` |

It also works the other way: when someone at the counter moves an order on by hand (an outlet with no kitchen screen), its tickets follow, so none is left open behind the order.

## Stations

Every outlet has one **default station** ("Main kitchen" until renamed), made the first time it is needed. More can be added: Tandoor, Bar, Sweets.

- Names are unique within an outlet.
- The default station cannot be turned off. Another station can be made the default instead.
- A station that still has food to cook cannot be turned off (`STATION_BUSY`).
- A station can have its own target time.

**Routing.** When a ticket is made each item goes to one station: the item's own rule, else its category's rule, else the default station. A station that was turned off hands its food to the default one. The station's name is copied onto the ticket line, so an old ticket still says where it was cooked.

Changing the rules does not move tickets already in the kitchen. Only tickets sent afterwards follow the new rules.

On the kitchen screen a station sees only its own items. A ticket leaves a station's list when that station has finished its part, and stays open for the others. The order becomes ready only when every station is done.

## Cancellations

Nothing sent to the kitchen is deleted.

- **One item cancelled, or its quantity reduced:** the line on its ticket is struck off (or shows how many were cancelled) with the reason, and a **cancellation ticket** is made.
- **Order cancelled:** every open ticket of it becomes `cancelled`, and one cancellation ticket lists everything that was sent.
- A cancelled item or ticket cannot be moved to preparing or ready (`KOT_CANCELLED`).

A cancellation stays on the kitchen screen, in red, until someone taps **Seen**. If cooking had already started the screen asks whether the food was made; a "yes" is written to the activity log (`kitchen.cancelled_food_wasted`) with the items and the reason. Stock is not adjusted yet: that comes with inventory.

Every cancellation is in the activity log with the person, time and reason (`order.item_cancelled`, `order.item_reduced`, `order.cancelled`).

## Timers and targets

Each card shows the time since the ticket was sent, counted from the server's time, so it is right after a refresh and on a device whose clock is wrong.

- The outlet has a **target time** in minutes (`kitchenTargetMinutes`, 15 by default; 0 for none). A station's own target wins over it.
- A card turns amber in the last fifth before the target and red after it.
- The timer stops when the ticket is ready or cancelled.
- With no target the timer still runs and nothing changes colour.

## Live updates

Screens do not ask the server every few seconds. Each open page holds **one** connection to `GET /outlets/:outletId/stream`, a server-sent event stream.

- It needs a signed-in person who is assigned to the outlet: 401 without a sign-in, 403 for another outlet, 404 for another restaurant's outlet.
- The channel is named by tenant and outlet, so an event reaches only that outlet's screens.
- Events go through **Redis**, so they reach screens connected to any API server. If Redis is down they still reach the screens of the server that made them.
- An event is sent only after the request that caused it has succeeded. A failed request announces nothing.
- An event says what changed (`topic`, `action`, ids). The screen then loads the data again, so the same ticket can never show twice.
- The first event after connecting is `hello`. The screen loads everything on it, which also covers whatever it missed while offline. The browser reconnects by itself.
- As a safety net each screen still refreshes every 30 seconds.

Server-sent events were chosen over WebSockets because updates only flow from server to screen: they use the normal sign-in cookie, pass through proxies as plain HTTP, and reconnect without extra code.

A browser allows about six connections to one server over HTTP/1.1. Serve the API over HTTP/2 in production (most hosts do), so many open tabs cannot use them up.

## Telling the front of house

When the kitchen marks food ready, everyone working at that outlet who serves or bills sees a message at once, on whatever screen they are, and hears a sound if they have it switched on (a choice kept per device). The message is marked "yours" for the order's own waiter.

The chef's-hat button in the top bar counts the tickets with food waiting, and lists them with a **Served** button. Food leaves the list when it is marked served.

## Paper tickets

Printing goes through the browser, as for bills (see [billing.md](billing.md)). It is on when the outlet's `kotPrinting` setting is on.

- The device that sends an order prints its ticket, and the ticket for a cancellation it makes.
- A kitchen screen can also print each new ticket by itself ("Print new tickets", a choice kept per device). A screen set to one station prints only that station's tickets, so each station can have its own printer.
- A cancellation prints as **CANCELLED · DO NOT PREPARE**. A reprint says **DUPLICATE** (the server counts copies).
- If printing fails the ticket is still on the kitchen screen.

## History and timing

**History** (`GET /outlets/:outletId/kitchen/history`, `kitchen.use`): tickets that are ready, served or cancelled, and tickets with a cancelled item. Filter by date, station and status; search by ticket or order number. The detail shows the time and person of each step. Read-only.

**Preparation time** (`GET /outlets/:outletId/kitchen/performance`, `reports.view`):

- Waiting time: sent until cooking started.
- Preparation time: cooking started until ready. Without a "start" tap, the time since the ticket arrived.
- Total: sent until ready, which is what the guest waits for and what "late" is judged by.

Averages are given for the period, by day, by hour of the day and by station, with the tickets that took longer than their target. Cancelled tickets and items are not counted. The period is at most 92 days.

## Who may do what

| | Kitchen | Waiter | Cashier | Manager, owner |
|---|---|---|---|---|
| See the kitchen screen and history; accept, start, ready, seen | yes | no | no | yes |
| Mark food served | no | yes | yes | yes |
| See food waiting to be served | no | yes | yes | yes |
| Stations, routing, target time, printing | no | no | no | yes |
| Preparation time report | no | no | no | yes |

These are the built-in sets. An owner can change what a role may do (see [authentication.md](authentication.md)).
