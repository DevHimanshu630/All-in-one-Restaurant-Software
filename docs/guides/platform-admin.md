# Platform administrator guide

For the people who look after RMS itself, not one restaurant. How it is built: [architecture/platform-admin.md](../architecture/platform-admin.md).

## Getting in

Open `/platform/login` on the RMS address. It is a different sign-in from the restaurants' one.

1. Enter your email and password.
2. Enter the 6-digit code we email you. It works for 10 minutes.

You get your account by invitation from a platform owner: the email has a link to choose your password. If you forget it, ask an owner to send you a new link (Team → the person → Send password link). The very first owner is created by an engineer with a command on the server.

Everything you do here is recorded with your name.

## What each role can do

| Role | For | Can |
|---|---|---|
| Owner | The people responsible for the platform | Everything, including the team, the settings and the audit log |
| Support | Day-to-day help for restaurants | See restaurants, suspend and activate, announcements, usage, health |
| Finance | Accounts | See restaurants, usage and plans; record payments; extend a trial or a grace period; subscription numbers and revenue |

## Everyday tasks

| Task | Where |
|---|---|
| Find a restaurant | Restaurants → search by name, owner email or owner mobile |
| See how a restaurant is doing | Open it: account, outlets, usage counts and what the team did to it |
| Suspend a restaurant | Open it → Suspend. Give the reason: the owner receives it by email. Its people are signed out at once. Nothing is deleted |
| Let it work again | Open it → Activate |
| Tell restaurants something | Notifications → New. Choose every restaurant or some, and when it starts and ends |
| Change what an automatic email says | Notifications → Automatic messages |
| Find restaurants that stopped using RMS | Usage → Only inactive |
| Change a plan, its price or what it includes | Plans (owners only) |
| A restaurant paid by bank transfer | Open the restaurant → Record payment (or Activate), with the reference and a reason |
| Give a restaurant more trial days, or more time to pay | Open the restaurant → Extend trial / Give more time |
| See who has not paid a renewal | Subscriptions → Renewals |
| Revenue and GST for the accountant | Revenue → Download CSV |
| Check that RMS is working | Health |
| Add a colleague | Team → Invite (owners only) |
| See who did what | Audit log (owners only). Download CSV for a copy |
| Close RMS for a planned update | Settings → Maintenance mode (owners only). Write when it will be back, announce it first, and switch it off afterwards |

## What you will not find here

- A restaurant's orders, customers, sales or staff. This area shows account details and counts only.
- A way to sign in as a restaurant.

## Rules

- Suspend only with a reason you would be content for the owner to read: they do read it.
- Maintenance mode stops billing at every restaurant. Use it for short, announced windows.
- Do not share your account. Each person has their own, so the audit log is true.
