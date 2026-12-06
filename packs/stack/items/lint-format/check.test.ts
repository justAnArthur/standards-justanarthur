import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('bun lint and bun fmt pass', async () => {
  expect((await run({ 'package.json': pkg({ scripts: { lint: 'bun lint', format: 'bun fmt' } }) })).state).toBe('pass')
})

test('an existing ESLint setup is accepted for the lint script', async () => {
  expect((await run({ 'package.json': pkg({ scripts: { lint: 'eslint .', format: 'bun fmt' }, devDependencies: { eslint: '9' } }) })).state).toBe('pass')
})

test('Prettier fails: bun fmt replaces it', async () => {
  const outcome = await run({ 'package.json': pkg({ scripts: { lint: 'bun lint', format: 'prettier -w .' }, devDependencies: { prettier: '3' } }) })
  expect(outcome).toEqual({ state: 'fail', evidence: 'app: the format script runs `prettier -w .`, not bun fmt, prettier installed: bun fmt replaces it' })
})

test('junk: scripts that echo the words still fail', async () => {
  const outcome = await run({ 'package.json': pkg({ scripts: { lint: 'echo lint ok', format: 'echo fmt' } }) })
  expect(outcome.state).toBe('fail')
})
