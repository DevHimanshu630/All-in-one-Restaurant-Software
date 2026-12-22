# Release checklist

Copy this list into the release's Jira issue and tick it as you go. Jira: RMS-335.

**Release:** version ______ · date ______ · released by ______ · approved by ______

## Before

- [ ] Every story in the release is Done in Jira; nothing is half-merged.
- [ ] CI is green on the commit being released: packages and secrets, lint, build, unit, integration and browser tests.
- [ ] The same build has been on staging for at least one working day, and the acceptance tests of the changed areas passed there.
- [ ] No critical or high finding is open in the [security review](../security/security-review.md).
- [ ] Every migration in the release follows the [migration rule](rollback.md#the-migration-rule): the version running now still works after it.
- [ ] New configuration is set in the production secret manager (names in the [operations guide](operations-guide.md)).
- [ ] Last night's backup succeeded (`last-success` is less than 26 hours old).
- [ ] The time is outside service hours. **Do not release between 11:30 and 15:30 or between 18:30 and 23:30 IST.** The best window is 03:00 to 06:00 or 16:00 to 17:30 IST.
- [ ] The person on call is at a computer for the next hour, and knows the previous version's number for a rollback.
- [ ] Release notes are written, with known problems.

## During

- [ ] Start the production deployment workflow for the version; a named approver approves it.
- [ ] The migration step finishes without error. If it fails, the deployment stops by itself: do not retry by hand, read the error.
- [ ] The health check after deployment passes.

## After

- [ ] The version shown in the application is the new one.
- [ ] A test restaurant can sign in, take an order, send it to the kitchen, bill it with GST and take payment.
- [ ] Stock went down for the dish that was sold.
- [ ] No new error in error tracking for 30 minutes; error rate and response time are normal.
- [ ] Pilot restaurants are told what changed, in plain words.
- [ ] The release is recorded: version, time, who released, who approved.

## If something is wrong

Follow [rollback.md](rollback.md). Decide within 15 minutes; do not debug in production during service hours.
