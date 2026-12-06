import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)
const code = { 'src/index.ts': 'export const x = 1\n' }

test('strict through a local extends passes, comments and trailing commas included', async () => {
  const outcome = await run({
    ...code,
    'package.json': pkg({}),
    'tsconfig.base.json': '{ "compilerOptions": { "strict": true, } }',
    'tsconfig.json': '// the app\n{ "extends": "./tsconfig.base.json", "include": ["src"] }',
  })
  expect(outcome.state).toBe('pass')
})

test('no strict fails per app', async () => {
  const outcome = await run({ ...code, 'package.json': pkg({}), 'tsconfig.json': '{ "compilerOptions": {} }' })
  expect(outcome).toEqual({ state: 'fail', evidence: 'app: strict is not set' })
})

test('junk: strict in the base but turned off in the app fails', async () => {
  const outcome = await run({
    ...code,
    'package.json': pkg({}),
    'tsconfig.base.json': '{ "compilerOptions": { "strict": true } }',
    'tsconfig.json': '{ "extends": "./tsconfig.base.json", "compilerOptions": { "strict": false } }',
  })
  expect(outcome.evidence).toBe('app: strict is false')
})

test('a tsconfig extending a file outside the repo says so', async () => {
  const outcome = await run({ ...code, 'package.json': pkg({}), 'tsconfig.json': '{ "extends": "../../tsconfig.base.json" }' })
  expect(outcome).toEqual({ state: 'fail', evidence: "app: extends ../../tsconfig.base.json, outside the repo, so strict can't be read" })
})
