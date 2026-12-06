import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('modo-ui with Base UI passes', async () => {
  expect(
    (await run({ 'package.json': pkg({ dependencies: { react: '19', next: '16', '@justanarthur/modo-ui': '2', '@base-ui-components/react': '1' } }) })).state,
  ).toBe('pass')
})

test('no component library fails', async () => {
  expect(await run({ 'package.json': pkg({ dependencies: { preact: '10' } }) })).toEqual({ state: 'fail', evidence: 'app: neither modo-ui nor Base UI' })
})

test('junk: modo-ui installed next to shadcn (Radix) and MUI still fails', async () => {
  const outcome = await run({
    'package.json': pkg({ dependencies: { react: '19', '@justanarthur/modo-ui': '2', '@radix-ui/react-dialog': '1', '@mui/material': '7' } }),
  })
  expect(outcome.evidence).toBe('app: uses @radix-ui/react-dialog, @mui/material')
})
