import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('Resend passes', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { resend: '4', '@react-email/components': '0' } }) })).state).toBe('pass')
})

test('junk: Resend next to nodemailer still fails', async () => {
  expect(await run({ 'package.json': pkg({ dependencies: { resend: '4', nodemailer: '6' } }) })).toEqual({
    state: 'fail',
    evidence: 'app: sends mail with nodemailer, not resend',
  })
})
