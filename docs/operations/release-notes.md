# Release notes

## 0.1.0, first version for pilot restaurants

Not released yet. This is what the version contains as of 22 December 2026.

### What the platform team can do

- **Platform administrator area** at `/platform`: all restaurants with search, activate and suspend, usage counts, announcements to restaurants, editable automatic emails, platform settings with a maintenance mode, a team with three roles, an audit log that cannot be changed, and a health screen. Sign-in is by password and an emailed code. 

- **Subscriptions:** plans with prices and limits, a 14-day free trial, GST tax invoices, upgrades, changes at renewal, cancelling, renewals with reminders, a grace period and a read-only mode. The platform team sees subscription numbers and revenue with a GST summary, and can record payments made by transfer. **No payment gateway is connected yet:** online payment uses a test stand-in that takes no money.

### What a restaurant can do

- **Set up:** sign up, restaurant and GST details, outlets with their own hours and settings, staff with six roles and adjustable permissions, an activity log.
- **Menu:** categories, items with sizes and add-ons, photos, GST rates, prices per outlet and order type, items switched off or marked as run out.
- **Orders:** dine-in, takeaway and delivery; tables; kitchen tickets; move, merge and split.
- **Kitchen screen:** live tickets by station, with a target time.
- **Billing:** GST bills numbered per outlet and financial year, discounts, service and packaging charges, cash, UPI and card with split payment, refunds and cancellation, printing, a cash register with a daily count.
- **Inventory:** items and packs, opening stock, purchases, batches and expiry, wastage, adjustments, counts with approval, transfers between outlets, low-stock alerts, valuation and reports.
- **Recipes:** recipes for dishes, sizes, add-ons and preparations with versions; automatic stock deduction on every bill; cost and food cost %; substitutes; profit by dish; expected against actual consumption.
- **Purchasing:** suppliers, purchase requests, purchase orders with approval, sent as a PDF.

- **Connections:** the owner enters the restaurant's own keys for a payment gateway, SMS, WhatsApp and delivery apps; they are stored encrypted. Every message to and from an outside service is logged, retried when it fails, and can be sent again by hand.
- **Customers pay online:** a payment link and QR code for a bill, paid on the customer's phone; failed payments can be retried; managers refund online payments. **Test mode only: no gateway is connected yet.**
- **Messages to customers:** order confirmed, order ready and payment receipt by email; SMS and WhatsApp are ready but in test mode until providers are chosen.
- **Delivery apps:** orders from an app arrive in the order list and kitchen with the app's name. Tried with a demo app; **Swiggy and Zomato need partner access first.**

### Known problems and limits

- Reports and the dashboard figures are not built yet.
- Goods cannot yet be received against a purchase order; they are recorded as a purchase.
- No real payment gateway, SMS, WhatsApp or delivery app is connected yet; these work in test mode only. UPI and card payments are recorded by the cashier.
- The POS needs an internet connection.
- Composition-scheme GST is handled on bills but not in stock valuation.
- The web app does not yet send a full Content-Security-Policy (see the security review, finding 6).
