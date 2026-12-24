# Connections to outside services

How RMS talks to the outside world: a restaurant's payment gateway, SMS and WhatsApp providers, and delivery apps. Jira: RMS-269 to RMS-282.

Code: `apps/api/src/integrations` (keys, the message log and queue), `apps/api/src/online-payments`, `apps/api/src/notifications`, `apps/api/src/delivery`; in the web app `components/integrations`, the POS payment and refund dialogs, the `/pay` page, and the delivery panel on orders.

## What is real and what is a stand-in

No outside company is connected yet. Everything below is built and tested against **stand-ins** that behave like the real thing where it matters (signed messages, repeats, late answers, being down) and move no money and send no SMS.

| Service | State | To go live |
|---|---|---|
| Email | Real (SMTP) | Set `SMTP_URL` |
| Payment gateway | Stand-in | Choose the gateway (RMS-268), write its adapter (`CustomerGateway`), set `PAYMENT_PROVIDER` |
| SMS | Stand-in | Choose a provider, finish DLT registration, write its adapter (`SmsProvider`) |
| WhatsApp Business | Stand-in | Choose a provider, get templates approved, write its adapter (`WhatsAppProvider`) |
| Delivery apps | Demo app only | Partner API access from Swiggy and Zomato (RMS-277, RMS-278), then one adapter each (`DeliveryPlatform`) |

A stand-in can never run in production: the server refuses to start with `PAYMENT_PROVIDER=test` there, and the demo delivery app is not registered there.

## Keys (RMS-280)

Each restaurant enters its own keys under **Settings → Connections**; the money and the messages are the restaurant's, not ours.

- The secret fields are encrypted with AES-256-GCM before they reach the database (`SecretBox`, stored as `v1:iv:tag:data`). The key is `CREDENTIALS_KEY`, kept in the server's environment, never in the database: a copy of the database alone gives nothing away.
- A secret goes in once and never comes out to a person again. The screen shows only its last four characters.
- Only the owner can enter, replace, switch off or remove keys (`integrations.credentials`). Managers can see what is connected and the message log (`integrations.view`).
- Keys can be for the whole restaurant or, for delivery apps, for one outlet.
- Every change is in the activity log, without the secret.

## The message log and queue (RMS-281, RMS-282)

One table, `integration_messages`, is both the record of everything that went out or came in and the queue for what goes out.

- Nothing is sent inside a person's request. It is written down and sent a moment later, so a slow provider never slows an order or a payment, and a failure never fails them.
- A message is written once however often it is asked for (a key per message), and each try carries the same key so the other side can recognise a repeat.
- A failed try is repeated after 1 minute, 5 minutes, 15 minutes, 1 hour and 6 hours, then given up. A person can send it again from the Connections screen.
- Five failed tries for one service within 15 minutes open an alert, shown to the restaurant and on the platform's Health screen. It closes by itself on the next success.
- Messages are kept 30 days. They never hold a secret, a card number or a UPI id.

## Customers paying online (RMS-269 to RMS-273)

A cashier chooses **Online** on a bill. The server makes a payment at the gateway for exactly what the bill still owes and gives back a link (also shown as a QR code). The customer pays on their own phone at `/pay?token=…`.

Rules that keep the money right:

- **The amount is the bill's, read from the database.** Nothing the browser sends is used.
- **One open payment per bill** (a database rule). Asking again returns the same payment; nothing new is made at the gateway.
- **Only the gateway can say "paid".** A payment is marked paid by a message signed with the restaurant's webhook secret, or by the gateway's answer when the server asks. The browser cannot do it.
- **Every change happens with the bill and the payment locked**, bill first, so a message and a check arriving together cannot both apply. A paid payment never goes back to unpaid; a late "failed" is ignored and logged.
- **Each gateway message is stored once** (`online_payment_events`, unique on the gateway's message id). The same message again changes nothing.
- **One online payment becomes at most one payment on the bill** (the bill payment's key is the online payment's id).

Statuses: pending → succeeded, failed, cancelled or expired.

- A link is good for **15 minutes**.
- A failed, cancelled or expired payment leaves the bill unpaid. **The order is kept**: the customer can try again on the same bill, or pay at the counter.
- Every minute the server asks the gateway about payments open for more than two minutes. This is how a payment whose message was lost is still found. When the gateway is down the payment waits; it is not guessed at.
- Money that arrives after a link was closed is still honoured if the bill still owes it.
- Two cases are **flagged for a person** and shown on the bill: an amount that does not match (the bill is not marked paid), and money that arrives for a bill already paid another way (it is not added to the bill; refund it).

Refunds: a manager or owner refunds all or part of an online payment, with a reason. The total of refunds can never pass what was paid; a refund on its way counts. It is asked for at the gateway once (our refund id is the key) and shows as refunded only when the gateway confirms, by message or by the regular check. Then it appears on the bill as a refund by "Online". No second approval is needed. A refund does not issue a credit note yet; it is recorded against the invoice the same way counter refunds are.

## Messages to customers (RMS-274 to RMS-276)

Three messages: order confirmed, order ready, payment receipt. Each can go by email, SMS and WhatsApp, switched on per restaurant under **Settings → Customer messages**. Everything starts switched off.

- Email goes from the restaurant's name with its reply-to address.
- SMS needs the DLT template id and the registered text for each message; the server checks that the text has the right number of `{#var#}` places.
- WhatsApp needs the approved template name. Delivery and read reports come back by a signed webhook.
- A customer is messaged only on the number or email they gave for that order or bill.

## Orders from delivery apps (RMS-279)

Whatever the app, an order arrives as one internal shape (`ExternalOrder`) and becomes a normal delivery order.

- **Accepted at once** and sent to the kitchen, because apps penalise slow acceptance. The order list and the kitchen ticket show which app it came from.
- **Received once.** The app's order number is unique per restaurant and app, and each message id is stored once. The same order again, or a retried sync, makes nothing new.
- **Checked before it is believed**, with the keys of the outlet the message names. It can only land in that restaurant and outlet.
- **Items are matched to the menu** by a saved match, else by the same name. An item that cannot be matched does not stop the order: it is written in the order's note, and the order is flagged. A person matches it once under Connections; from then on it is added by itself.
- **The app's prices and totals are stored as they came** and never worked out again. The customer pays the app and the app accounts for the GST on it, so **no bill is made here** and the order can be completed without a payment.
- **A cancellation by the app** cancels the order here, tells the kitchen to stop, and alerts staff. **A change by the app** is stored and flagged; the kitchen's items are not changed by a machine.
- **Our status changes go back to the app** (accepted, ready, cancelled) through the queue above, so a failed call is logged and tried again.
- The raw message of every event is kept for support.

Not decided yet, and waiting for the real apps: how each app's commission, discounts and payouts are shown in reports. They report these differently, so this comes with each adapter.

## Settings on the server

| Variable | Meaning |
|---|---|
| `CREDENTIALS_KEY` | Encrypts restaurants' keys. 32 random bytes as base64 (`openssl rand -base64 32`). Required in production. Losing it means every restaurant must enter its keys again. |
| `PAYMENT_PROVIDER` | `test` (stand-in, the default outside production) or `none`. Used for subscriptions and for customers paying bills. |
| `MESSAGING_PROVIDER` | `test` (SMS and WhatsApp stay in memory, the default outside production) or `none`. |

Webhook addresses to give a provider: `/api/v1/online-payments/webhook`, `/api/v1/whatsapp/webhook`, `/api/v1/delivery/<app>/webhook`.
