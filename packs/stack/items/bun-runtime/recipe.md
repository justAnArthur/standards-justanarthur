## Done when
The check passes: the repo has one `bun.lock`, the root package.json says `"packageManager": "bun@<version>"` (1.4.4 or later, for `bun lint` and `bun fmt`), and no script calls npm, npx, yarn or pnpm.

## Make what is missing
- Delete the other lockfiles, run `bun install` to write `bun.lock`, and commit it.
- Set `packageManager` to the Bun version `bun --version` prints.
- In scripts, `npm run x` → `bun run x`, `npx y` → `bunx y`; in CI, `oven-sh/setup-bun` and `bun install --frozen-lockfile`.
- Keep the deploy target's install command in step (Vercel detects `bun.lock`).

## Hand off only when
Never: the migration is all in the repo.

## Don't
- Don't keep the old lockfile "just in case": two lockfiles resolve differently.
- Don't change dependency versions in the same PR beyond what `bun install` resolves.
