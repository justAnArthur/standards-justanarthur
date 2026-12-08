## Done when
The check passes: no `as any` or `as unknown as` remains in source a deployment runs, each value has its real type, and `tsc` passes.

## Make what is missing
- For each finding, look at what the value really is and where its type is lost: a library's untyped return, a JSON payload, a generic left unfilled.
- Use the type the library exports (`Messages` from next-intl's `getMessages`, `Config['collections']` from Payload), fill the generic (`payload.find<'pages'>`), or validate untrusted data with zod and use the parsed type.
- For a value that really is unknown, type it `unknown` and narrow with a guard (`if ('ui' in messages)`), or a zod `parse`.
- For a third-party type that is wrong, augment it in a `.d.ts` (module augmentation) once, with a comment linking the upstream issue, instead of casting at each use.

## Stacks
- **next-intl:** declare `AppConfig.Messages` once and `getMessages()` returns typed messages.
- **Payload:** `payload-types.ts` (generated) gives each collection's document type; use them in `find`, `update` and the local API.

## Hand off only when
Never.

## Owning layer
The site's code, plus a `.d.ts` augmentation in the repo for a wrong third-party type. Don't edit files under `node_modules` or the generated payload-types.ts.

## Forbidden shortcuts
- `as any` replaced by `as unknown as T`, `as never`, or a `// @ts-expect-error` with an empty reason.
- A `type Any = any` alias, or `Record<string, any>` / `any[]` annotations instead of casts.
- Moving the casts into a test, fixture or generated file the check skips.

## Don't
- Don't widen the receiving type to `any` to avoid the cast.
- Don't loosen `strict` in the tsconfig.
