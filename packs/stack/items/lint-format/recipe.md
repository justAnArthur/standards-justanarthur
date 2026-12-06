## Done when
The check passes: the root has a `lint` script on `bun lint` (an existing ESLint config is read by it, and `eslint` itself is accepted where it is already used) and a `format` script on `bun fmt`, with no Prettier, Biome or dprint installed.

## Make what is missing
- `"lint": "bun lint"`, `"format": "bun fmt"`. bun fmt reads an existing Prettier config, so keep `.prettierrc` until the formatting is settled, then remove Prettier.
- Run `bun fmt` once in its own commit, so the formatting diff stays apart from code changes.
- CI: `bun lint` and `bun fmt --check`.

## Hand off only when
Never.

## Don't
- Don't mix the formatting run with other changes.
- Don't disable rules to make `bun lint` pass: fix the code, or record why a rule is off.
