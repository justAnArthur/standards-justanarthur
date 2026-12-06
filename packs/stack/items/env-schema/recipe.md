## Done when
The check passes: each app that reads its environment parses it once, in one module (`env.ts`), with a zod schema (`z.object({...}).parse(process.env)`) or `@t3-oss/env-*`'s `createEnv`, and the rest of the code imports that module.

## Make what is missing
- Collect every variable the app reads (`.env.example` lists them; `repo/env-example` keeps it complete).
- Write the schema with real types (`z.url()`, `z.coerce.number()`, enums), optional only where the code has a default.
- Replace `process.env.X` reads with `env.X`. In Next.js, keep `NEXT_PUBLIC_` variables in a client part of the schema.

## Hand off only when
Never.

## Don't
- Don't make everything `optional()` to get a green check.
- Don't parse inside request handlers: once, at startup.
