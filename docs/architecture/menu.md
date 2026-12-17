# Menu

The menu has two layers. This document covers the first; the second is added later in Sprint 4.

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
