## Done when
The check passes on the PR's branch: a Payload app stores uploads with `@payloadcms/storage-vercel-blob`, registered with `vercelBlobStorage({ collections: { media: true }, token: process.env.BLOB_READ_WRITE_TOKEN })`, and `BLOB_READ_WRITE_TOKEN` in `.env.example`.

## Make what is missing
Switching a framework, library or provider is a decision, not a fix: write a proposal, don't change the code.
- Read the app's package.json files and its code to see what is in use and where.
- Write the proposal as a draft PR description (or an `improve-codebase-architecture`-style report): where uploads live now, how many files would move, and how existing URLs keep working.
- Where the change is mechanical and small (one dependency, a few call sites), say so: the owner may approve it as a normal fix run.

## Hand off only when
Always, until the owner approves the proposal; then the switch is ordinary work for a fix run.

## Don't
- Don't start the migration before the proposal is approved.
- Don't install the expected package next to the old one to turn the check green: the check fails on both.
