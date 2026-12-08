## Accept only if
- [ ] A1 the fix lives in the migration files and the Drizzle migrator
- [ ] A2 throws an Error whose message names the missing setting
- [ ] A3 work that can't run in a deploy moves to a script or job, not behind a condition
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 a log followed by return, or process.exit(0)
- [ ] R2 an empty catch around the work
- [ ] R3 the environment check moved into a helper the migration returns from
- [ ] R4 an applied migration rewritten, or marked run by hand
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
