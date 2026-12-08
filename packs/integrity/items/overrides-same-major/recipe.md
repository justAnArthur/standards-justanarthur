## Done when
The check passes: each override forces a version inside the major its parents declare, or is gone because the parents themselves now ask for a fixed version, and the install, build and tests pass with the new lockfile.

## Make what is missing
- For each finding, find why the override exists (the comment above it, `git log -S '<name>'` on the file): a security advisory, a duplicate-copy bug, a peer conflict.
- Upgrade the parent to a release that declares the forced major (`npm view <parent> versions`, its changelog), then drop the override; or pin the override to the newest version of the parent's own major (`sharp: ^0.33.5` while lqip-modern asks for ^0.33).
- If a security fix exists only in the new major and the parent has no release that takes it, the override may stay: scope it with a version selector (`"js-yaml@>=4 <4.3.2": "^4.3.2"`), put a comment above it naming the advisory and the upstream issue or PR, and add a waiver for this item with the same reason. That is why the item is a should.
- Reinstall (`pnpm install` / `npm install`) so the lockfile follows, and run the app's tests and build.

## Stacks
- **pnpm workspace:** overrides live in `pnpm-workspace.yaml` (pnpm 10+) or the root package.json's `pnpm.overrides`; the lockfile is the workspace's.
- **npm:** `overrides`, nested under the parent for a scoped one; `npm ls <name>` shows who pulls it.
- **yarn / bun:** `resolutions`.

## Hand off only when
The only version without a known vulnerability is a major the parent doesn't support and the parent has no release that does: hand off the proposal (advisory, parent, versions, upstream issue).

## Owning layer
The repo's package manager config and lockfile (the workspace root's in a monorepo). Upstream packages own their own ranges: an upgrade there is a proposal or an upstream PR, not an edit in `node_modules`.

## Forbidden shortcuts
- Scoping the same cross-major override to the one parent it breaks (`parent>pkg`), or moving it from package.json to pnpm-workspace.yaml.
- `pnpm.packageExtensions` or `peerDependencyRules.allowedVersions` rewriting the parent's declared range so the forced major looks accepted.
- Patching the parent's package.json with `patchedDependencies` to widen its range.
- Deleting the lockfile so the parents can't be read.

## Don't
- Don't drop a security override without the upgrade that makes it unnecessary.
- Don't bump unrelated dependencies in the same change.
