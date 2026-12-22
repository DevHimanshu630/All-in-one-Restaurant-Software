# Platform administrator guide

For the people who look after the platform itself, not one restaurant.

**The platform administrator area is not built yet.** There is no screen to list restaurants, suspend one, or manage subscriptions. Until it is, the tasks below are done by an engineer with access to production, and each one must be written down (who, when, why) in the team's log.

| Task | How, today |
|---|---|
| See how many restaurants there are | A count on the `tenants` table through the platform database account |
| Help a restaurant that is locked out | The owner uses "Forgot password". An owner who has lost the email address proves who they are to support first; then an engineer changes the email |
| Suspend a restaurant | Set its status in `tenants`. Record the reason |
| Read a restaurant's data to help them | Only with their request in writing, through the platform account, and recorded. Never copy it out of production |

Rules that already hold:

- The application's own database account can never see a restaurant's data without that restaurant being set, and can never switch this off.
- Access across restaurants exists only through the separate platform account. Its password is in the secret manager and only the people named in the operations guide can read it.
