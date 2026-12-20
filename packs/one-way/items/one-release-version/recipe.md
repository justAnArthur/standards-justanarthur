## Done when
The check passes: every package.json in the repo that carries a `version` carries the same one, one release workflow sets it, and the build and tests pass.

## Make what is missing
- Pick the product's number (the highest one in use is usually right) and make one release step bump every package to it.
- Compatible external versions (a library the packages share, a platform release) are pinned in that same release, not left to float.
- Packages that never ship on their own can drop out of versioning: mark them `private` and remove their numbers only when nothing reads them.

## Hand off only when
The packages really are released independently and on purpose: propose a waiver for the item with that reason.

## Owning layer
The repo's release workflow and its package.json files.

## Forbidden shortcuts
- Editing the numbers by hand to match while the packages still ship from separate releases.
- Dropping the `version` field from a package to dodge the check.

## Don't
- Don't bump a package that is published to a registry without the release that publishes it.
