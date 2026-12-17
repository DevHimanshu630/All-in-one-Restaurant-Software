# Restaurant profile and outlets

How a restaurant's business details and its branches are stored. Jira: RMS-29 to RMS-40, RMS-348.

## The model

- A **restaurant** is the tenant. Its profile (brand name, legal name, contact, registered address, tax preference) lives on its row in `tenants`, so a tenant has exactly one profile.
- An **outlet** is a branch. Orders, bills and stock will belong to an outlet. The `outlets` table has `tenant_id` and row-level security like every tenant table.
- Sign-up creates the first outlet, named after the restaurant, with the code `MAIN`. An owner with one location never has to set one up.
- A restaurant always keeps at least one active outlet. The check runs under a row lock, so two requests at once cannot both close the last two.

## What lives where

| Detail | Restaurant | Outlet | Why |
| --- | --- | --- | --- |
| Brand name, legal name | Yes | Own name and short code | One business, many branches |
| Address | Registered office | Where the branch is | The outlet's state decides which GST applies |
| GST type and GSTIN | No | Yes | Branches in different states have different GSTINs |
| FSSAI licence | No | Yes | A food licence is issued per premises |
| Menu prices include GST or not | Yes | No | One pricing rule for the whole menu |

## GST rules

- GST type is `regular`, `composition` or `unregistered`. This only records the choice; tax is calculated in the billing module.
- A registered outlet must have a GSTIN, and an unregistered one must not. The database enforces this too.
- A GSTIN is checked for its 15-character shape and its check character, so a typing mistake is caught. This cannot tell whether the number is really registered; only the GST portal can.
- The first two digits of a GSTIN are a state code and must match the state of the outlet's address. The check runs again when only the address changes.

The state list, with GST state codes, is in `apps/api/src/common/india.ts` and `apps/web/src/lib/india.ts`. Change both together.

## Formats

| Field | Rule | Stored as |
| --- | --- | --- |
| Phone | Mobile, or landline with area code: 10 digits after removing +91 or a leading 0 | `+91XXXXXXXXXX` |
| PIN code | 6 digits, not starting with 0 | Text |
| FSSAI number | 14 digits | Text |
| FSSAI expiry | A calendar date | `YYYY-MM-DD`, never a timestamp |
| Outlet code | 2 to 10 letters or digits | Upper case |

Outlet names and codes are unique inside one restaurant, ignoring case, not across the platform.

## Changes and history

- Updates send only the fields being changed. The audit log records each changed field with its old and new value, and nothing when nothing changed.
- Deactivating an outlet keeps it and its records, with the reason. Reactivating restores it as it was.
- Bills will copy the details they print at the time they are issued, so later edits here never change a bill already issued.

## Permissions

Who may change what is described under "Owner and manager" below: the profile is the owner's, and a manager works with the outlets they are assigned to.

## Not built yet

- Restaurant logo and the FSSAI licence document: both need file storage (RMS-337).
- A reminder before the FSSAI licence expires: needs notifications.
- Operating hours and other outlet settings (RMS-33, RMS-36, RMS-349).
- Assigning staff to outlets, and the outlet switcher in the top bar (RMS-37, RMS-38).
- The setup wizard shown after sign-up (RMS-344).
- Blocking new orders and bills at an inactive outlet: the billing and order modules will check the outlet's status.

## Opening hours, business day and outlet settings (RMS-33, RMS-36, RMS-349)

### Time

- Every instant is stored in UTC. Each outlet has a `timezone` (default `Asia/Kolkata`) and a `currency` (only `INR` for now); screens and reports show times in the outlet's timezone.
- `business_day_start` (`HH:MM`, default `00:00`, at most `12:00`) is when a new day of sales starts. A restaurant that serves until 1 am sets it to, say, `04:00`, and a bill at 01:30 on the 5th is counted for the 4th.
- `src/common/business-time.ts` is the one helper for this: `localTime`, `businessDate` and `openStatus`. Billing must store the business date on each bill when the bill is made, so a later change of this setting never moves old bills.

### Opening hours

- Weekly hours are kept on the outlet (`opening_hours`, JSON by weekday). A day has up to four slots; a day with none is closed. A slot whose closing time is not after its opening time ends on the next day (18:00–01:00).
- Slots may not overlap, on the same day or into the next morning. The API rejects the whole week and names the day.
- `outlet_special_days` holds dates that replace the weekly hours: a closure (no slots) or different hours.
- Until hours are saved, an outlet counts as always open. Outside its hours billing is **not** blocked; `GET /outlets/:id/open-status` lets screens show a notice.
- A new outlet starts with the hours and business day of the restaurant's first outlet.

### Settings

Order types, payment methods, bill header and footer, rounding and service charge (0 means none) are resolved in three layers:

1. built-in values (`BUILT_IN_SETTINGS`),
2. the restaurant's defaults (`tenants.outlet_defaults`),
3. the outlet's own values (`outlets.settings`).

Only changed values are stored, so changing a restaurant default reaches every outlet that has not set its own. Sending `null` for a setting removes the outlet's value ("use restaurant default"). The bill number prefix exists only per outlet and defaults to the outlet's code.

`GET /outlets/:id/settings` is the single place billing and order screens read these from. Any signed-in user of the restaurant may read; changing needs `restaurant.manage`. Every change is in the audit log with old and new values.

| Endpoint | Purpose |
|---|---|
| `GET/PATCH /restaurant/outlet-defaults` | Defaults for all outlets |
| `GET/PATCH /outlets/:id/settings` | One outlet's settings |
| `GET/PUT /outlets/:id/hours` | Weekly hours |
| `PUT/DELETE /outlets/:id/special-days/:date` | A special day |
| `GET /outlets/:id/open-status` | Open now, and the current business date |

## Staff and outlets (RMS-37, RMS-38)

- `user_outlets` (tenant, user, outlet) says which outlets a staff member works at. **Owners are not listed**: an owner has every outlet of the restaurant.
- A person has **one role**, the same at every outlet they are assigned to. What they may do comes from the role (`permissions.ts`); where they may do it comes from the assignment. A different role per outlet is not built (decision of 16 Dec 2026).
- `OutletAccessService.assert(auth, outletId)` is the outlet guard. Every endpoint that reads or changes one outlet calls it: 404 if the restaurant has no such outlet, **403 `OUTLET_FORBIDDEN`** if the person is not assigned to it. Every future outlet-level module (orders, bills, stock) must call it too.
- The check runs on every request, so removing an assignment takes effect at once, not at the next sign-in.
- `GET /auth/me` returns `outlets`: the **active** outlets the person may work at. The web app shows them in the top-bar switcher and remembers the last choice on the device. A person with none sees a notice on every screen.
- Staff API: `POST /staff` takes `outletIds` (not needed when the restaurant has one active outlet, and ignored for an owner); `PUT /staff/:id/outlets` replaces the list. A manager can only assign people to outlets the manager works at. Changes are in the audit log as `staff.outlets_changed`.
- `GET /outlets` returns only the caller's outlets. A non-owner who adds an outlet is assigned to it.

## Setup wizard (RMS-344)

- Sign-up creates the restaurant, its owner and its first outlet in one transaction, then opens `/setup`.
- Three steps, each saved through the normal endpoints: restaurant details (`PATCH /restaurant`), first outlet with GST and FSSAI (`PATCH /outlets/:id`), then menu prices and business day.
- `tenants.onboarding_step` (0 to 3) records the last finished step and never goes backwards; `onboarding_completed_at` is set by `POST /restaurant/onboarding/complete`, which needs a complete profile.
- `GET /auth/me` returns `onboardingComplete`. Until it is true, an owner who signs in lands on the wizard at the next unfinished step. The wizard can be left ("Finish later"); the dashboard then shows a reminder.
- Restaurants that existed before the wizard are marked complete by the migration.
- Not part of the wizard yet: choosing a plan or trial. That step comes with the subscription stories.

## Owner and manager (who may change what)

Two permissions, both in `permissions.ts`:

| | Owner | Manager |
|---|---|---|
| `business.manage`: the shape of the business | yes | **no** |
| `restaurant.manage`: running an assigned outlet | yes | yes, at assigned outlets |

`business.manage` covers: the restaurant profile, the defaults for all outlets, the setup wizard, adding an outlet, deactivating and reactivating an outlet, and an outlet's **code** and **GST type / GSTIN**.

`restaurant.manage` covers, for an outlet the person is assigned to: its other details (name, phone, address, FSSAI, business day), its opening hours and special days, and its settings.

Reasons: opening or closing a branch and the legal and tax identity are the owner's responsibility (and will count towards the subscription plan); the code is printed on every bill number. A manager can read the profile and defaults, to see what applies. A manager's request that tries to change an owner-only field is refused as a whole (403), so nothing is half-saved.

### Which staff a manager sees

An owner sees and manages everyone. A manager sees only the people who share at least one outlet with them, plus the owners (read-only) and themselves. Staff of other outlets do not appear in the list, in search results or in the total, and every action on them (role, password, sign-out, deactivate, outlets) answers 404, exactly as if they did not exist. This follows the assignments at once: assign a person to the manager's outlet and they appear; remove them and they are gone.
