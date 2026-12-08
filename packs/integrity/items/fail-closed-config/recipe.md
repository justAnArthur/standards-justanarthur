## Done when
The check passes on the PR's branch: every secret and required setting is read through one env schema that throws at startup naming what is missing, no deployed code falls back to a literal for a key, secret, token, password, URL, bucket or folder, Spring credentials have no default, and storage adapters are on in every deployment.

## Make what is missing
- Write (or extend) the app's env schema, `lib/env.ts`: `z.object({ PAYLOAD_SECRET: z.string().min(32), POSTGRES_URL: z.url(), OPENINARY_API_KEY: z.string().min(1), … }).parse(process.env)`. Required in production; optional only where the code has a real behaviour without it, and then branch on its absence explicitly.
- Replace each `process.env.X ?? ''` with `env.X`. Where a value is needed only by some processes (build, seed, migrate), give each process its own parse (`readEnv()` with the fields it needs) so it throws there and not elsewhere.
- Storage: turn the adapter on in every deployment (`enabled: Boolean(env.VERCEL || env.OPENINARY_URL)`, or unconditionally) and let the adapter or the schema throw without its credentials; local disk only for local development.
- Spring: `password: ${DB_PASSWORD}` with no default, so startup fails without it.
- List every variable in `.env.example` with a comment.

## Stacks
- **Next.js:** the schema in `lib/env.ts` (or `@t3-oss/env-nextjs`), imported by `next.config.ts` so a build without a required variable fails.
- **Payload:** `secret: env.PAYLOAD_SECRET`, `connectionString: env.POSTGRES_URL` in payload.config.ts.
- **Spring Boot:** placeholders without defaults, or `@ConfigurationProperties` with `@Validated` and `@NotBlank`.

## Hand off only when
The real values must be set in the hosting provider's environments (Vercel, the server): hand off the list of variables per environment. The code change itself is not a hand-off.

## Owning layer
The site's code (its env schema and the files that read the environment); the values belong to the hosting environment. Don't add real secrets to the repo or to `.env.example`.

## Forbidden shortcuts
- A placeholder default (`'changeme'`, `' '`, `'dev-secret'`) or a default moved into the schema (`z.string().default('')`).
- `z.string().optional()` on a required secret, read as `env.X ?? ''` again.
- A non-null assertion (`process.env.S3_BUCKET!`), `as string`, `String(process.env.X)`, a destructuring default or a ternary instead of a check: each compiles and still runs without the value.
- Moving the switch into a variable (`const useS3 = Boolean(process.env.S3_BUCKET)`) or negating it (`enabled: !process.env.VERCEL`).
- Wrapping the storage adapter in another condition on the environment, or catching its error and continuing on disk.

## Don't
- Don't make the schema throw for variables only some processes need, in processes that don't need them.
- Don't print secret values in the error: name the variable.
