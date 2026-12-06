import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('bun.lock, packageManager bun and bun scripts pass', async () => {
  expect(
    (await run({ 'package.json': pkg({ packageManager: 'bun@1.4.5', scripts: { dev: 'bun run src/index.ts', test: 'bun test' } }), 'bun.lock': '{}' })).state,
  ).toBe('pass')
})

test('npm lockfile, no packageManager and an npm script fail with all three named', async () => {
  const outcome = await run({ 'package.json': pkg({ scripts: { build: 'npm run compile && next build' } }), 'package-lock.json': '{}' })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      'app: no bun.lock at the root, other lockfiles: package-lock.json, no packageManager field (bun@<version>), scripts call another package manager: build',
  })
})

test('junk: a bun.lock next to a pnpm lockfile still fails', async () => {
  const outcome = await run({ 'package.json': pkg({ packageManager: 'bun@1.4.5' }), 'bun.lock': '{}', 'apps/web/pnpm-lock.yaml': '' })
  expect(outcome.evidence).toContain('other lockfiles: apps/web/pnpm-lock.yaml')
})
