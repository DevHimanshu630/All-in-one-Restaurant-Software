# Purchasing

Purchasing is the paperwork before goods arrive: who the restaurant buys from, what the kitchen asks for, and the purchase orders sent to suppliers. **Nothing here changes stock.** Stock changes when goods are received (Inventory, Purchases).

## Tables

| Table | Holds |
|---|---|
| `suppliers` | Name, code, GSTIN, PAN, address, days allowed to pay, active or not. |
| `supplier_contacts` | People at a supplier. One is primary; one receives purchase orders. |
| `purchase_requisitions`, `purchase_requisition_lines` | Requests from staff for items to be bought. |
| `purchase_orders`, `purchase_order_lines` | Orders to suppliers, with a copy of the supplier's details as they were. |
| `purchase_order_events` | What happened to an order and who did it. |
| `purchase_order_sequences` | The running number per restaurant and financial year. |

All have `tenant_id` and row-level security. `purchases.supplier_id` links a recorded purchase to a supplier.

## Suppliers

- Suppliers belong to the **restaurant**: every outlet uses the same list.
- Only a name is needed. A code is given when left empty (`S001`). An empty GSTIN means an unregistered supplier. A GSTIN is checked for its format and check character; a second supplier with the same GSTIN or code is refused.
- Documents keep the supplier's details **as they were when the document was last saved**, so editing a supplier never rewrites an old order.
- A supplier with any purchase or purchase order cannot be deleted. It is switched off: it stays in history and reports but cannot be chosen for a new order.
- The first contact added becomes the primary one and the one who receives orders. Marking another moves the mark.
- Every change is written to the audit log with old and new values.

## Purchase requests

Optional. A restaurant can make purchase orders without them.

`draft` → `submitted` → `approved` or `rejected` → `converted`

- Anyone with `purchasing.request` may ask, for an outlet they work at. *Add items that are low* fills the lines from items at or below their minimum level.
- A draft is its maker's own. Once sent it cannot be changed. A rejected request can be changed by its maker and sent again.
- Someone with `purchasing.manage` approves or rejects (a reason is required to reject).
- An approved request becomes a **draft purchase order** with the same items and quantities, at the last price paid, **once**. The two documents are linked.

## Purchase orders

`draft` → `pending` → `approved` or `rejected` → `sent`; `cancelled` from any of them.

- Numbered `PO/<financial year>/<running number>` for the whole restaurant, for example `PO/2627/0001`. A number is taken when the order is created and is never used again, also not for an order that is cancelled.
- A line has item, quantity, unit, price before GST and GST rate. Line amount = quantity × price; the total is the sum of lines plus GST.
- Only a draft or a rejected order can be changed. An approved order is taken **back to a draft** to change it, and then needs approval again.
- **Approval** needs `purchasing.approve`. Each outlet has a limit (setting `purchaseApprovalLimitPaise`, ₹50,000 unless changed; 0 for none): above it only the owner can approve. Only the owner can change the limit. The person who made an order may approve it if they have the permission: many restaurants have one manager.
- An order that is not approved cannot be sent.

### Sending

- **Email**: the order goes as a PDF to the supplier's contact for purchase orders, or to an address typed in. If the email fails the order is **not** marked as sent, the failure is recorded on the order and the person is told.
- **Another way**: the screen offers a WhatsApp link with a short message, the PDF to download, and *Mark as given another way*.
- An order can be sent again. Every sending is recorded with who, when and where to.

## Permissions

| Permission | Allows |
|---|---|
| `purchasing.request` | Make purchase requests. |
| `purchasing.manage` | Suppliers, deciding requests, creating, changing, sending and cancelling orders. |
| `purchasing.approve` | Approve or reject purchase orders, up to the outlet limit unless owner. |

Managers have all three. A storekeeper has the first two. The kitchen has the first.

## Not built yet

Receiving goods against a purchase order, goods received notes, supplier invoices and payments are later stories (RMS-161 onward). Until then goods are recorded under Inventory, Purchases, where the supplier can be chosen from the list.
