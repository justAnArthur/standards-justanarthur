import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('Better Auth passes', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { 'better-auth': '1' } }) })).state).toBe('pass')
})

test('NextAuth and Clerk fail', async () => {
  expect(await run({ 'package.json': pkg({ dependencies: { 'next-auth': '5', '@clerk/nextjs': '6' } }) })).toEqual({
    state: 'fail',
    evidence: 'app: signs in with next-auth, @clerk/nextjs, not better-auth',
  })
})

test('junk: better-auth installed next to next-auth still fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { 'better-auth': '1', 'next-auth': '5' } }) })).state).toBe('fail')
})
