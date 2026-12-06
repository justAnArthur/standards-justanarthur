import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('Drizzle on Postgres passes, and a Payload app is not judged', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { 'drizzle-orm': '0.44', postgres: '3' } }) })).state).toBe('pass')
  expect((await run({ 'package.json': pkg({ dependencies: { payload: '3', pg: '8' } }) })).state).toBe('pass')
})

test('Prisma fails', async () => {
  expect(await run({ 'package.json': pkg({ dependencies: { '@prisma/client': '6' } }) })).toEqual({ state: 'fail', evidence: 'app: uses @prisma/client' })
})

test('junk: a raw pg client without Drizzle fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { pg: '8' } }) })).evidence).toBe('app: a database driver without Drizzle')
})
