## Accept only if
- [ ] A1 the fix lives in the app's own source: the files the check named, and the pages that used them
- [ ] A2 imports the library's component by its package name; a wrapper keeps a name of its own
- [ ] A3 variants and props come from the library, not from local class overrides
- [ ] A4 the check passes and the build, lint and tests still pass
## Reject if
- [ ] R1 the copy is renamed and kept
- [ ] R2 an unused import from the library is added to the copy's file
- [ ] R3 the copy moves to a folder or file the check skips
- [ ] R4 the library inside node_modules is edited
- [ ] R5 changes outside the item's scope (unrelated refactors, formatting churn)
