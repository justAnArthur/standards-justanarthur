## Done when
The check passes: each app's `test` script runs `bun test`, and no Jest, Vitest, Mocha or AVA is installed. End-to-end tests may stay on Playwright under another script (`e2e`).

## Make what is missing
Port the tests: `bun:test` has `describe`, `test`, `expect`, `mock` and Jest-compatible matchers, so most files only change their import. Replace `vi.fn`/`jest.fn` with `mock`, timers with `setSystemTime`, and module mocks with `mock.module`. Delete the old runner's config.

## Hand off only when
The suite relies on a runner feature `bun:test` lacks (a browser environment through jsdom plugins, snapshot formats a tool reads): list the files and the feature, and hand off a proposal instead of a half-ported suite.

## Don't
- Don't skip or delete tests that are hard to port.
- Don't keep both runners.
