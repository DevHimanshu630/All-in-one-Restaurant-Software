# Menu

The menu has two layers.

1. **The shared menu** (this document): GST rates, categories and items. One per restaurant, the same for every outlet.
2. **Per outlet**: prices, which items are sold, what is available today, and the menu per order channel.

## Tables

| Table | Holds |
|---|---|
| `tax_rates` | GST rates of the restaurant. `rate_bps` is hundredths of a percent (5% is 500). Exactly one is the default. |
| `menu_categories` | Name, description, `position` (menu order), optional GST rate for its items, active/paused, `archived_at`. |
| `menu_items` | Name, category, short code, food type, `price_paise`, optional own GST rate, HSN/SAC code, `position`, active/switched off, `archived_at`. |

All three have `tenant_id` and row-level security, like every other table.

## Rules

- **Money** is whole paise everywhere (₹249 is 24900). A price of 0 is allowed, for something given free. The web app turns typed rupees into paise as text, never through decimal arithmetic.
- **GST for an item** is resolved in this order: the item's own rate, else its category's rate, else the restaurant default. The API returns the result as `tax` with a `source`, so screens and billing never repeat the rule.
- **A rate** is shown on a bill as CGST and SGST in equal halves. IGST does not apply to food served by a restaurant. A rate is never deleted, only switched off; the default cannot be switched off.
- **Names**: a category name is unique in the restaurant (archived ones included); an item name is unique in its category; a short code is unique in the restaurant.
- **Three ways to take something off sale**, from lightest to heaviest:
  - *Switch off / pause*: an item or a whole category stays in the list but cannot be ordered (`status = inactive`).
  - *Archive*: hidden from the menu, kept for old orders and reports, can be restored. Archiving a category hides its items with it; they are not archived themselves and come back when the category is restored.
  - *Delete*: only a category that has never held an item.
- `sellable` on an item is true only when the item and its category are both active and not archived. Billing must check it.
- **Orders and bills copy** the name, price and tax of each line when they are made. Changing the menu or a GST rate later never changes them.
- New categories and items go to the end; `POST /menu/categories/reorder` saves a new order and must list every current category once.

## Who may change it

- **Read**: any signed-in user of the restaurant (billing screens need it).
- **Change categories and items**: needs `menu.manage` **and** being a *shared-menu editor*: an owner, or a manager who works at every active outlet. A manager of one branch in a chain can read the menu but not change it, because it is shared by all branches. `GET /auth/me` returns `sharedMenuEditor` so the screens can show or hide the controls; the API enforces the same rule (`maySharedMenu`).
- **Change GST rates**: owners only (`business.manage`).

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET/POST /menu/tax-rates`, `PATCH /menu/tax-rates/:id` | GST rates |
| `GET/POST /menu/categories`, `PATCH/DELETE /menu/categories/:id` | Categories |
| `POST /menu/categories/reorder`, `POST /menu/categories/:id/archive|restore` | Order, archive, restore |
| `GET/POST /menu/items`, `GET/PATCH /menu/items/:id` | Items; the list searches name and short code and filters by category, food type and status |
| `POST /menu/items/:id/archive|restore` | Archive, restore |

There is no menu cache yet, so there is nothing to refresh after a change; every read is live.

## Sizes, add-ons and outlet prices

### Sizes (variants)

- `menu_item_variants`: a name, a price in paise, an order, on sale or not, and one **default** (the size chosen first when ordering).
- An item with at least one size on sale is **priced by size**; the guest must pick one. The item's own `price_paise` then repeats the default size's price, so anything that shows one price shows a real one. Lists show "From ₹149".
- `PUT /menu/items/:id/variants` replaces the whole list in order: a size with an id is changed, one without is added, one left out is removed. Removing every size brings the single price back.

### Add-ons (modifier groups)

- `modifier_groups` holds a group such as "Extra toppings" or "Choice of bread" with `min_select` and `max_select`. A minimum of 1 or more makes the group **required**: the billing screen must not add the item until a choice is made, and must not allow more than the maximum.
- `modifier_options` are the choices, each with an extra price (0 for a free choice) and an optional food type, set only when the option changes the dish ("Add chicken").
- `menu_item_modifier_groups` offers a group with an item, in order. One group is reused on many items, so a price change is made once.
- An option's price is added to the item's price and is taxed at the **item's** GST rate.
- A group in use cannot be deleted; switch it off instead.

### Prices

`menu_prices` holds an outlet's own price for an item or one of its sizes, optionally for one order channel. `resolvePrice` (`src/menu/pricing.ts`) is the single rule, most specific first:

1. the outlet's price for that channel,
2. the outlet's price,
3. the menu price.

- Only an outlet that differs has a row; removing the row puts the outlet back on the menu price.
- Price history is the audit log: `menu.item_updated` for the menu price and `menu.outlet_price_changed` for an outlet, each with old and new values and who changed it.
- A price change applies to new orders only, because orders copy their prices.

### Who may change what

| | Owner | Manager of every outlet | Manager of some outlets |
|---|---|---|---|
| Categories, items, sizes, add-on groups | yes | yes | read only |
| GST rates | yes | no | no |
| An outlet's own prices | any outlet | any outlet | their outlets only |

## What each outlet sells

This is the second layer. It never copies the shared menu; it only records where an outlet differs.

### On and off

- Everything on the shared menu is sold at every outlet until a row in `outlet_menu_off` says otherwise. A new item or a new outlet therefore needs no rows.
- A row names a category or an item. Without a channel it switches it off for the whole outlet; with a channel (`dine_in`, `takeaway`, `delivery`) for that order type only.
- Switching a category off hides all its items there. An item that the whole outlet does not sell is off for every order type and cannot be switched on for just one.
- "Copy from another outlet" replaces the outlet's switches with the other's (prices are not copied). "Copy from another order type" replaces one order type's switches **and prices** with another's; copying from "all order types" clears them.
- When adding an item, "Sold at: only some outlets" simply writes the off rows for the others.

### Run out today

- `outlet_item_unavailable` holds items an outlet has run out of. `until` is when the item comes back by itself (the end of the outlet's business day, from `businessDayEnd`), or empty for "until someone switches it back". A row whose time has passed is ignored.
- An item may also have **serving hours** (`available_from`, `available_to` on the item, outlet time): outside them it is "not served now".
- Needs `menu.availability`: owner, manager, cashier and kitchen, at their own outlets.

### The menu to bill from

`GET /outlets/:outletId/menu?channel=…` is what a billing screen, a QR menu or an order check must use. It returns only what that outlet sells on that channel, with:

- the price it charges there (`resolvePrice`),
- the GST that applies to each item,
- its sizes and the add-on groups offered (only those on sale),
- `available`, `unavailableReason` (`sold_out` or `not_served_now`) and `availableAgainAt`.

Items that are not available are included, so a screen can show them greyed out; items the outlet does not sell are left out. **An order for an item that is not in this menu, or is not available, must be refused** when orders are built.

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /outlets/:id/menu` | any staff of the outlet | The menu to bill from |
| `GET/PUT /outlets/:id/menu-setup` | owner, manager of the outlet | Switches (and, per channel, prices) |
| `POST /outlets/:id/menu-setup/copy` | owner, manager of both outlets | Copy another outlet's switches |
| `POST /outlets/:id/menu-setup/copy-channel` | owner, manager of the outlet | Copy one order type to another |
| `PUT /outlets/:id/availability/:itemId` | owner, manager, cashier, kitchen of the outlet | Sold out / back in stock |
