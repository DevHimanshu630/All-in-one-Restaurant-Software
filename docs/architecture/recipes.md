# Recipes

A recipe says what one dish, one add-on or one kitchen preparation is made of. From it the software works out three things: what a sale takes from stock, what the dish costs to make, and whether the kitchen used more than it should have.

## Tables

| Table | Holds |
|---|---|
| `recipes` | One row per version of a recipe: what it is for, its yield, cooking loss and status. |
| `recipe_lines` | The ingredients of one version: stock item, quantity in the base unit, the unit it was entered in, trim loss, and whether it is counted. |
| `item_substitutes` | Which stock item may stand in for another, and in what ratio. Belongs to the restaurant. |
| `outlet_substitutions` | When an outlet used a substitute. A row with no end is in use now. |
| `productions` | Batches of a preparation made in the kitchen. |
| `recipe_cost_history` | Every time the cost of a recipe changed at an outlet. Rows are only added. |
| `recipe_cost_queue` | Costs waiting to be worked out again. |
| `stock_deductions` | One row per bill line sold: the ingredients to take out, the recipe versions used and what they cost. Created in Inventory, filled from here. |

All have `tenant_id` and row-level security.

## What a recipe is for

| Kind | Written for | Yield |
|---|---|---|
| `dish` | A menu item, or one size of it | Portions |
| `addon` | One add-on option, such as extra cheese | Portions |
| `preparation` | A stock item of type semi-finished (gravy, dough) | A quantity of that item |

- A recipe belongs to the restaurant: every outlet cooks the same dish. What it **costs** is worked out per outlet, from that outlet's stock.
- One thing has one recipe. Its older versions are kept with the status `superseded`.
- A menu item with sizes has a recipe for the item itself ("all sizes") and, where needed, one per size. A size with no recipe of its own is sold with the item's recipe. A size can also be written as a **multiple** of the item's recipe (a half plate is 0.5), and then has no ingredients of its own.

## Status and versions

`draft` → `active` → `archived`, and `superseded` for older versions.

- A draft or an archived recipe is changed where it is. It is not used for cost or for stock.
- A recipe in use is **never changed**. Saving it marks the row `superseded` and inserts the next version as `active`. A save that changes nothing makes no version.
- A recipe cannot be put in use with no counted ingredient. A recipe in use cannot be emptied; archive it instead.
- Every create, change, activation and archive is written to the audit log with the version.

## Quantities

- A line is entered in any unit of the item (g, kg, or one of its packs) and stored in the base unit. The unit entered is kept and shown again. Changing a pack later does not change a recipe, because the base quantity is what is stored.
- **Trim loss** on a line is the share lost in peeling and trimming. What leaves the stock is `quantity / (1 - loss)`: 400 g of onion in the pan with 20% peel is 500 g from the store.
- **Cooking loss** on the recipe reduces what a batch gives. A recipe for 1 kg with 20% loss gives 800 g, so each gram costs more.
- A line marked **not counted** (a garnish) is written for the kitchen only. It is left out of cost and stock.
- Kitchen measures such as cup or spoon are not offered: a cup of flour and a cup of oil weigh differently, and stock is kept by weight, volume or count.

## Preparations

A preparation is a stock item of type semi-finished with its own recipe. It can be an ingredient of a dish or of another preparation.

- **Kept in stock** (the default): the kitchen records each batch under *Made in kitchen*. That takes the raw ingredients out (`production_out`) and puts the preparation in (`production_in`), valued at what the ingredients cost. Selling a dish then takes the preparation.
- **Made to order**: no stock is kept. Selling a dish takes the raw ingredients of the preparation directly.
- A production is never edited. Taking it back reverses its movements; that is refused once part of what was made has been used.
- A recipe that would make a preparation an ingredient of itself, directly or through others, is refused with the path it would take.

## What a sale takes from stock

Stock is deducted when a **bill is issued**: that is when the sale is made, whether it started as an order or at the counter.

1. `BillsService.issue` calls `SaleStockService.sold` in the same transaction.
2. For each bill line it finds the recipe (the size's own, else the item's), multiplies by the quantity sold, adds the recipes of the chosen add-ons, breaks down preparations that are made to order, and swaps in any substitute the outlet is using.
3. The result is written to `stock_deductions`. Billing is not slowed down and cannot fail for a stock reason: a failure here is logged and the bill goes on.
4. A few seconds later `DeductionsService` posts the `sale` movements, each traced to the bill and the bill line, and records what they cost.

- A sale is never stopped by what the stock screen says. Stock may go below zero; the next purchase or count puts it right.
- A dish with no recipe makes no movement. Its sale is kept with the status `no_recipe` and listed under *Not deducted*. Once the recipe exists, *Deduct now* deducts those sales with the recipes as they are then.
- A restaurant with no recipe in use at all records nothing.
- **Cancelling a bill** puts its ingredients back, once. A **refund** returns money only: the food was made.
- A deduction that fails is tried five times, then waits under *Not deducted*.

## Substitutes

A substitute is defined once for the restaurant (rice bran oil for sunflower oil, 1.1 for 1) and switched on **per outlet**, by a person, optionally until a set time. While it is on, sales and productions at that outlet take the substitute in its ratio, the movement says what it replaced, and the recipe is costed at the substitute's price. Other outlets are not affected. Every start and end is kept with who did it.

## Cost

- The cost of an ingredient is the outlet's **weighted average cost without GST** (the same figure the stock is valued at). For an item the outlet holds none of, it is the last price paid, there first and then at any outlet.
- A preparation is costed from its own recipe and yield, not from its stock.
- An ingredient that was never bought has **no price**. The recipe is then marked incomplete and shows no food cost percentage; it is never shown as costing zero.
- **Food cost %** = cost per portion ÷ selling price **before GST** × 100, to two decimals. The price is the outlet's own price where it has one.
- Each outlet has a **target** (setting `foodCostTargetPercent`, 35 unless changed). A dish above it is marked.
- Costs are visible only with the permission `inventory.costs`.

### Following purchase prices

Recording or cancelling a purchase leaves a note in `recipe_cost_queue`. `RecipeCostsService` works the notes off every few seconds: it costs again the recipes that use the item, directly or through a preparation, and writes a row of `recipe_cost_history` for each one whose cost moved. Recipes that do not use the item are not touched. A change to a recipe or to a substitute does the same. Screens are told (`topic: recipes, action: cost_alert`) only when a dish crosses its target, not on every change.

## Reports

- **Profit by dish**: price before GST, cost and profit per portion at today's cost; and for a period, what was sold and what its ingredients cost **when each sale left the stock**. Dishes with no recipe or an incomplete cost are listed apart.
- **Consumption**: between two approved stock counts, what the recipes say was used (sales and productions) against what left the stock, with recorded wastage shown separately. What remains is unexplained; more than 5% of the expected use is marked. Only items in both counts are compared.

## Permissions

| Permission | Allows |
|---|---|
| `recipes.view` | Read recipes, productions, substitutes and the consumption report (quantities). |
| `recipes.manage` | Write recipes, record and take back productions, add substitutes and switch them on and off, deduct sales again. |
| `inventory.costs` | See any cost: in a recipe, the cost changes and profit by dish. |

Managers have all three. The kitchen has `recipes.view`.

## API

`/recipes/targets`, `/recipes`, `/recipes/:id` (`PUT`, `activate`, `archive`, `copy`), `/recipes/substitutes`, `/recipes/productions/:id`, and per outlet under `/outlets/:outletId/recipes/`: `substitutions`, `productions`, `cost-changes`, `deductions`, `deductions/retry`, `profitability`, `consumption`. Pass `outletId` to the recipe endpoints to get costs for that outlet.
