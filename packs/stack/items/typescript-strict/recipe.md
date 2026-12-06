## Done when
The check passes: every app with TypeScript sources compiles with `strict: true`, set in its tsconfig or a local base it extends, and the typecheck still passes.

## Make what is missing
Turn `strict` on and fix the errors: add the null checks, give parameters types, and narrow `unknown` instead of casting. Do it per app if the repo is large.

## Hand off only when
The errors run into the hundreds in code nobody owns: turn it on for the apps that are close, and hand off a proposal with the error count per app for the rest.

## Don't
- Don't silence errors with `any`, `as unknown as`, `@ts-ignore` or `!`.
- Don't set `strict` and then switch its parts (`strictNullChecks: false`) back off.
