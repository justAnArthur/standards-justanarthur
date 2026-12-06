import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('no error tracker passes', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { next: '16' } }) })).state).toBe('pass')
})

test('Sentry fails, wherever it hides in a workspace', async () => {
  const outcome = await run({
    'package.json': pkg({ workspaces: ['apps/*'] }),
    'apps/web/package.json': pkg({ name: 'web', dependencies: { '@sentry/nextjs': '9' } }),
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'apps/web (web): reports to @sentry/nextjs' })
})
