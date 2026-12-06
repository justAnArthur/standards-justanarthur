import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const RUNNERS = ['jest', 'vitest', 'mocha', 'ava', 'jasmine', 'tap', 'uvu', /^@jest\//, /^@vitest\//]

/** Unit tests run on Bun's test runner: the `test` script calls `bun test`, and no other unit test runner is installed. End-to-end tests may use Playwright under another script. */
export default function bunTest(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => !!app.scripts.test || has(app, ...RUNNERS).length > 0,
    app => {
      const others = has(app, ...RUNNERS)
      if (others.length) return `uses ${others.join(', ')}`
      if (app.scripts.test && !/\bbun\s+test\b/.test(app.scripts.test)) return `the test script runs \`${app.scripts.test}\`, not bun test`
    },
    'tests',
  )
}
