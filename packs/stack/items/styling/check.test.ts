import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('UnoCSS passes, and Tailwind is accepted', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { react: '19', next: '16' }, devDependencies: { unocss: '66' } }) })).state).toBe('pass')
  expect((await run({ 'package.json': pkg({ dependencies: { preact: '10' }, devDependencies: { tailwindcss: '4' } }) })).state).toBe('pass')
})

test('a UI app with no utility CSS fails', async () => {
  expect(await run({ 'package.json': pkg({ dependencies: { preact: '10' } }) })).toEqual({ state: 'fail', evidence: 'app: neither UnoCSS nor Tailwind CSS' })
})

test('junk: UnoCSS installed next to styled-components still fails', async () => {
  expect(
    (
      await run({
        'package.json': pkg({ dependencies: { react: '19', next: '16', 'styled-components': '6', '@emotion/react': '11' }, devDependencies: { unocss: '66' } }),
      })
    ).evidence,
  ).toBe('app: styles with styled-components, @emotion/react')
})
