## Done when
The check passes: a migration that can't do its work throws an error that names what is missing, so `payload migrate` (or the Drizzle migrator) fails and the deploy stops; one that has nothing to do because of the data logs it and returns.

## Make what is missing
- For each finding, replace the early `return` with a throw that says what is missing and how to fix it: `if (!process.env.S3_BUCKET) throw new Error('S3_BUCKET is not set: the media move needs the bucket')`.
- If the migration must not run in some environment (a build that can't reach the old disk), it is the wrong tool: move the work to a script or job that runs where it can, and keep the migration for what every database needs.
- For an emptied `up` (a bare `return`), delete the migration if it was never applied anywhere, or restore what it did; never ship one that is recorded as applied while doing nothing.
- For work wrapped in `if (process.env.X) { … }`, invert it: throw when X is missing, then do the work.
- For a `catch` that only logs, rethrow (`throw error`, or a new Error with the cause), or let the error through.
- For the Drizzle migrator, exit non-zero (`throw`) when `DATABASE_URL` is missing. Skipping previews (`if (process.env.VERCEL_ENV === 'preview') process.exit(0)`) is fine: previews must not migrate the shared database.

## Stacks
- **Payload:** `migrations/*.ts` (`up`/`down`), run by `payload migrate` in the build (`ci` or `vercel-build` script).
- **Drizzle:** the migrator script (`migrate(db, { migrationsFolder })`) run before the app starts.

## Hand off only when
Never: a throw and a clear message are in the repo.

## Owning layer
The site's migrations and migrator scripts. Don't edit migrations that are already applied in production to change what they did: add a new one.

## Forbidden shortcuts
- `console.warn(...)` followed by `return`, or `process.exit(0)`, instead of a throw.
- Wrapping the work in `try { … } catch {}` so a missing setting fails silently.
- Moving the environment check into a helper the migration calls and returns from.
- Marking the migration as run by hand in the `payload_migrations` table.

## Don't
- Don't make a migration depend on the deploy platform (`VERCEL`) at all.
