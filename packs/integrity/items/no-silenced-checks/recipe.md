## Done when
The check passes on the PR's branch: every `eslint-disable…`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` and `biome-ignore…` left in the code says why in its own comment, and the ones that only hid a fixable error are gone with the error fixed; lint and typecheck still pass.

## Make what is missing
- For each finding, remove the directive and run the linter or `tsc` on the file to see the error it hid.
- Fix the error where you can: give the value its real type, add the missing dependency to the hook's array (or restructure the effect), use `next/image` instead of `<img>`.
- Where the exception is real (a library's wrong type, a deliberate pattern), put the directive back with its reason: `// eslint-disable-next-line react-hooks/exhaustive-deps -- runs once on mount; load is stable`, `// @ts-expect-error Payload's Config type misses the plugin's field (payloadcms/payload#9921)`, `// biome-ignore lint/suspicious/noExplicitAny: the SDK's callback is typed any`.
- Prefer `@ts-expect-error` to `@ts-ignore`: it fails once the error is gone.
- In JSX, the comment is `{/* @ts-expect-error reason */}` on the line before the element.

## Stacks
- **ESLint:** turn on `linterOptions.reportUnusedDisableDirectives` and `@eslint-community/eslint-comments/require-description` so new bare directives fail in the editor.
- **Biome:** the explanation after the rule's colon is the reason.

## Hand off only when
Never: the reasons and fixes are in the repo.

## Owning layer
The site's repo: the files that hold the directives. Don't edit dependencies or generated files (payload-types.ts, importMap) to make an error go away.

## Forbidden shortcuts
- A reason that says nothing: `-- todo`, `-- fix later`, `-- needed`, `<explanation>`, `-- eslint`.
- Moving the directive up to a file-wide `/* eslint-disable */` or `// @ts-nocheck`, or into a generated file.
- Turning the rule off in the ESLint or tsconfig instead of fixing or explaining the line.
- Replacing a `@ts-ignore` with `as any` or `as unknown as` (that is `integrity/no-unsafe-casts`).

## Don't
- Don't fix hook dependency warnings by adding dependencies that re-run the effect every render: restructure it.
- Don't touch directives in generated files.
