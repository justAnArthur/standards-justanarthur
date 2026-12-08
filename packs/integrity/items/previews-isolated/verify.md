## Accept only if
- [ ] A1 the fix lives in the storage adapter config and the database config
- [ ] A2 the existing env schema
- [ ] A3 the bucket, folder and database come from per-environment variables with no literal fallback
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 the literal is kept as a fallback or a template without variables
- [ ] R2 production's folder or bucket name changes
- [ ] R3 the location is derived from a constant or the package name
- [ ] R4 a database URL moves into another source file
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
