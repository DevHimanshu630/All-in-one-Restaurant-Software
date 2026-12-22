# Acceptance test plan

The owner and business users test the platform themselves before release and confirm it does what a restaurant needs. Jira: RMS-333.

- **Where:** staging only, with made-up restaurants. Never real customer data.
- **Who and when:** to be named by the owner (see the end).
- **Results:** one line per scenario in the table below: Pass, Fail, or Not tested with the reason. Every problem becomes a Jira issue with a severity.
- **Sign-off:** written, by the owner, with the list of known problems accepted for release. No critical or high problem may be open.

## Before the session

Staging has two test restaurants, each with one person of every role, a menu with sizes and add-ons, stock, recipes and a supplier. The testers get the sign-in details by a private message.

## Scenarios

| # | Role | Scenario | Expected | Result |
|---|---|---|---|---|
| 1 | Owner | Sign up a new restaurant and finish the setup wizard | Lands on the dashboard; the outlet has its GST details | |
| 2 | Owner | Add a manager, a cashier, a waiter, a cook and a storekeeper | Each can sign in with the temporary password and must change it | |
| 3 | Owner | Change what a role may do, then check as that role | The menu and the screens follow the change | |
| 4 | Manager | Build a menu: category, item, an item with Half and Full, an add-on group | All show on the billing screen with the right prices | |
| 5 | Manager | Switch an item off for one outlet; mark one as run out | It cannot be ordered there | |
| 6 | Waiter | Take a table order with a note, send it to the kitchen, add more items | The kitchen sees one ticket per send | |
| 7 | Cook | Accept the ticket, mark it preparing, then ready | The waiter's screen shows it ready without a refresh | |
| 8 | Waiter | Move the order to another table; split it; merge two orders | Items and totals stay right | |
| 9 | Cashier | Bill the table order with GST; check CGST and SGST against a hand calculation | The figures match | |
| 10 | Cashier | Take a payment split between cash and UPI; print the bill | Bill number in order; change shown; print reads well | |
| 11 | Cashier | Counter sale with a discount and a service charge | Totals right; large discount needs a manager | |
| 12 | Cashier | Open the cash register, sell, cash in and out, close with a count | The difference is what was really miscounted | |
| 13 | Manager | Refund part of a bill; cancel an issued bill | Recorded with a reason; numbers are never reused | |
| 14 | Storekeeper | Add stock items, record a purchase with a batch and expiry | Stock goes up; cost is the price paid | |
| 15 | Storekeeper | Record wastage; do a stock count; manager approves it | Stock becomes what was counted | |
| 16 | Manager | Transfer stock to another outlet and receive it short | The shortage is recorded at the receiver | |
| 17 | Manager | Write a recipe; sell the dish | Ingredients leave the stock within seconds | |
| 18 | Manager | Buy an ingredient at a higher price | The dish's cost and food cost % rise; it is listed under Cost changes | |
| 19 | Cook | Ask for items to be bought, using "Add items that are low" | The manager sees the request | |
| 20 | Manager | Approve the request, make a purchase order, approve and email it | The supplier's address receives the PDF | |
| 21 | Manager | Read Profit by dish and Consumption for the test period | The figures agree with what was sold and counted | |
| 22 | Any | Use the main screens on a phone and on a tablet | Nothing is cut off or needs sideways scrolling | |
| 23 | Owner of restaurant B | Try to open a bill, a stock item and an outlet of restaurant A by its address | "Not found" every time | |
| 24 | Owner | Read the activity log | It shows who did the things above | |

Not in this round because they are not built yet: reports and dashboard (Sprint 20), customers and loyalty, table reservations, online payments, subscription and the platform administrator area.

## To be named by the owner

| | |
|---|---|
| Testers and their roles | |
| Days available | Proposed: 3 working days, then 2 for fixes and re-tests |
| Who signs off | The owner |

## Sign-off

Date ______ · Signed ______ · Known problems accepted: ______
