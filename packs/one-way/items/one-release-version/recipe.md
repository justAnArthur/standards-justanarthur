## Done when
The check passes: every package.json in the repo that carries a `version` (outside the `independent` folders) carries the same one, one release workflow sets it, and the build and tests pass.

## Make what is missing
- Pick the product's number (the highest one in use is usually right) and make one release step bump every package to it.
- Compatible external versions (a library the packages share, a platform release) are pinned in that same release, not left to float.
- A folder that really is released on its own (its own tags, its own workflow) goes in the item's `independent` setting, by folder, so the rest of the repo is still held to one number.

## Hand off only when
It is unclear whether a folder is released with the rest or on its own: propose which, with the reason. Don't waive the whole item for it.

## Owning layer
The repo's release workflow and its package.json files.

## Forbidden shortcuts
- Editing the numbers by hand to match while the packages still ship from separate releases.
- Dropping the `version` field from a package to dodge the check.
- Declaring a folder independent that is released with the rest.

## Don't
- Don't bump a package that is published to a registry without the release that publishes it.
