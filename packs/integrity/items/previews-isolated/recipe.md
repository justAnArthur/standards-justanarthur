## Done when
The check passes: each storage adapter takes its bucket, folder or container from an environment variable with no literal fallback, no database URL is written in the code, and previews, staging and production each have their own values set.

## Make what is missing
- Add the variable to the env schema as required (`OPENINARY_FOLDER: z.string().min(1)`, `S3_BUCKET`), use it in the adapter (`folder: env.OPENINARY_FOLDER`), and list it in `.env.example` with the naming rule: `<site>` for production, `<site>-preview` for previews, `<site>-dev` locally.
- Replace a database URL in the code with `env.POSTGRES_URL`, and give previews their own database (a branch database, or a separate preview database) through the Preview environment's variables.
- Write in the PR which value each environment needs.

## Stacks
- **Vercel:** set the variable per environment (Production, Preview, Development) in the project's settings; Supabase and Neon integrations can create a database per preview branch.
- **Payload:** the storage adapter's `bucket`/`folder`/`prefix` and the postgres adapter's `connectionString`.

## Hand off only when
The per-environment values must be set in the hosting provider's settings, or a preview database must be created in a paid account: hand off the variables and values per environment.

## Owning layer
The site's code owns reading the location from the environment; the hosting environment owns the values. Don't change production's folder or bucket name in the same change: production keeps its value.

## Forbidden shortcuts
- Keeping the literal as a fallback (`env.OPENINARY_FOLDER ?? 'uteg-www'`) or a template literal without a variable.
- Deriving the folder from a constant in another file, or from the package name, or moving it into an options object passed to the adapter (`openinaryStorage(options)`, `...shared`).
- Prefixing paths in the preview at runtime while the adapter still writes to production's folder.

## Don't
- Don't point production at a new empty folder: its existing files must stay reachable.
