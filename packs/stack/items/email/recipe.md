## Done when
The check passes on the PR's branch: transactional mail goes through Resend, with templates in React Email, behind one module.

## Make what is missing
Switching a framework, library or provider is a decision, not a fix: write a proposal, don't change the code.
- Read the app's package.json files and its code to see what is in use and where.
- Write the proposal as a draft PR description (or an `improve-codebase-architecture`-style report): the current provider, the mails the app sends, and the domain setup Resend needs (SPF, DKIM).
- Where the change is mechanical and small (one dependency, a few call sites), say so: the owner may approve it as a normal fix run.

## Hand off only when
Always, until the owner approves the proposal; then the switch is ordinary work for a fix run.

## Don't
- Don't start the migration before the proposal is approved.
- Don't install the expected package next to the old one to turn the check green: the check fails on both.
