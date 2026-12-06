## Done when
The check passes on the PR's branch: an app with its own sign-in uses Better Auth in its own database; Payload's admin auth is fine.

## Make what is missing
Switching a framework, library or provider is a decision, not a fix: write a proposal, don't change the code.
- Read the app's package.json files and its code to see what is in use and where.
- Write the proposal as a draft PR description (or an `improve-codebase-architecture`-style report): the current provider, the sign-in methods and user count, and how sessions and accounts would move.
- Where the change is mechanical and small (one dependency, a few call sites), say so: the owner may approve it as a normal fix run.

## Hand off only when
Always, until the owner approves the proposal; then the switch is ordinary work for a fix run.

## Don't
- Don't start the migration before the proposal is approved.
- Don't install the expected package next to the old one to turn the check green: the check fails on both.
