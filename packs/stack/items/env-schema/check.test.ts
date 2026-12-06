import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('a zod schema parsing process.env passes', async () => {
  const outcome = await run({
    'package.json': pkg({ dependencies: { zod: '4' } }),
    'src/env.ts': "import { z } from 'zod'\nexport const env = z.object({ DATABASE_URL: z.url() }).parse(process.env)\n",
    'src/db.ts': "import { env } from './env.ts'\nexport const url = env.DATABASE_URL\n",
  })
  expect(outcome.state).toBe('pass')
})

test('reading process.env with no schema fails', async () => {
  const outcome = await run({ 'package.json': pkg({}), 'src/db.ts': 'export const url = process.env.DATABASE_URL\n' })
  expect(outcome).toEqual({ state: 'fail', evidence: 'app: 1 files read the environment, and none parses it with a zod schema' })
})

test('junk: @t3-oss/env installed but never used fails', async () => {
  const outcome = await run({
    'package.json': pkg({ dependencies: { '@t3-oss/env-nextjs': '0.13' } }),
    'src/db.ts': 'export const url = process.env.DATABASE_URL\n',
  })
  expect(outcome.evidence).toBe('app: @t3-oss/env is installed but createEnv() is never called')
})

test('an app that reads no environment passes', async () => {
  expect((await run({ 'package.json': pkg({}), 'src/x.ts': 'export const x = 1\n' })).state).toBe('pass')
})

test('junk: a schema module next to files that still read process.env directly fails', async () => {
  const outcome = await run({
    'package.json': pkg({ dependencies: { zod: '4' } }),
    'src/env.ts': "import { z } from 'zod'\nexport const Env = z.object({ A: z.string() })\nexport const env = () => Env.parse(process.env)\n",
    'src/db.ts': 'export const url = process.env.DATABASE_URL\n',
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'app: 1 files read the environment around the schema in src/env.ts: src/db.ts' })
})

test('passing the whole environment to a child process is not a read', async () => {
  const outcome = await run({ 'package.json': pkg({}), 'src/run.ts': 'Bun.spawn(["x"], { env: { ...process.env, CI: "1" } })\n' })
  expect(outcome.state).toBe('pass')
})
