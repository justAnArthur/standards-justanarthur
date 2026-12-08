## Done when
The check passes: each migration that writes site copy does it the way an editor would: through Payload's local API with validation, only where the current value is still the one seeded before (so editors' changes survive), creating only what doesn't exist yet, and outside the deploy build.

## Make what is missing
- **Overwrites edits:** guard each write on the previous seeded value. Local API: `where: { title: { equals: SEEDED_TITLE } }`, or read the document and `if (doc.title !== SEEDED_TITLE) continue`. Keep the old value as a named constant (`SEEDED`, `PREVIOUS`) in the migration.
- **Creates blindly:** look first (`payload.find` / `count`) and create only what is missing.
- **Writes the tables directly:** replace raw SQL (`UPDATE … SET`, `INSERT INTO`, any case) and Drizzle's `db.insert`/`db.update` on content tables with `payload.update` / `payload.create` / `payload.updateGlobal`, so validation, hooks, versions and localization run.
- **Skips validation:** drop `disableVerificationEmail`, and don't combine `overrideAccess` with `draft: true` to get past required fields: fill the fields.
- **Runs in the deploy build:** take `payload migrate` out of the build script (`build`, `ci`, `vercel-build`), and `payload.db.migrate()` out of any `bin` or `payload run` script it calls, and run migrations as their own step against the database they are for (a deploy hook, a release job, or by hand); or move the copy into a seed script run on purpose.

## Stacks
- **Payload:** `payload migrate` runs `migrations/*.ts`; `payload run scripts/<name>.ts` runs a one-off script with the local API.

## Hand off only when
Moving `payload migrate` out of the build needs a person with access to the hosting project's deploy settings: hand off the step to add (command, environment, when it runs).

## Owning layer
The site's repo: the migrations, the build scripts and any seed script. The copy itself stays content (CMS); don't edit migrations already applied in production to change what they did: add a new one.

## Forbidden shortcuts
- A guard on the slug or id (`where: { slug: { equals: 'home' } }`) presented as one on the editor's text.
- Moving the copy into a file next to the migration (`./copy/legal.ts`, `./pages.json`) and importing it.
- Lowercasing the SQL, or switching from `db.execute(sql…)` to Drizzle's builder, to hide a direct write.
- Renaming the build script that runs `payload migrate` while the deploy still calls it.
- Moving `payload migrate` into a `bin` script (`payload build-db`) or a `payload run` script that calls `payload.db.migrate()`.

## Don't
- Don't make the migration overwrite content editors changed, even "just once".
