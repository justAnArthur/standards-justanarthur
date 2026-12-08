## Accept only if
- [ ] A1 the fix lives in the files that held the bare directives
- [ ] A2 fixes the hidden error where it can; keeps `@ts-expect-error` over `@ts-ignore`
- [ ] A3 each remaining reason names the actual cause (a library type, an issue link), in its own comment
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 a placeholder reason (todo, fix later, needed, <explanation>)
- [ ] R2 a file-wide disable or @ts-nocheck replaces line directives
- [ ] R3 the rule is turned off in the lint or TypeScript config
- [ ] R4 an `as any` cast replaces a silenced type error
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
