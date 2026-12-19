## Done when
The check passes: no `constants.ts`, `consts.ts` or `constants/` folder remains in product code, the constants they held live in the files that own them, and the typecheck and tests pass.

## Make what is missing
- For each constant in the file, find its owner: the module that defines what the value means (`PAGES_SLUG` → the pages collection, `RETRY_LIMIT` → the job that retries).
- Move it there and export it from there. Point every import at the owner.
- A constant used by one file becomes a local `const` in it, not an export.
- Delete the constants file once it is empty, and any re-export of it.

## Hand off only when
Two modules claim the same constant and choosing its owner is a design decision: propose the owner with the reasons.

## Owning layer
The repo's source: the constants file and the modules that own its values.

## Forbidden shortcuts
- Renaming the file (`config.ts`, `values.ts`, `settings.ts`, `shared.ts`) while it still gathers unrelated constants.
- Moving the dump into a folder of one-constant files.
- Re-exporting the moved constants from the old path so imports don't have to change.

## Don't
- Don't merge unrelated constants into whichever module happens to import most of them.
