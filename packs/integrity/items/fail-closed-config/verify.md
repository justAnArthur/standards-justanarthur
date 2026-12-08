## Accept only if
- [ ] A1 the fix lives in the env schema (lib/env.ts) and the files that read the environment; Spring application*.yml
- [ ] A2 reuses the existing env schema if there is one
- [ ] A3 required values come from the environment with no literal fallback; the error names the variable, not its value
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 a placeholder default, or `.default('')` in the schema
- [ ] R2 `optional()` on a required secret, read with `?? ''` elsewhere
- [ ] R3 a non-null assertion instead of a check
- [ ] R4 the storage adapter stays behind an environment condition
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
