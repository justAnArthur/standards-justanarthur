import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('next-intl in Next.js passes', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { next: '16', 'next-intl': '4' } }) })).state).toBe('pass')
})

test('react-i18next in Next.js fails, and i18next in a Preact app fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { next: '16', 'react-i18next': '15', i18next: '24' } }) })).evidence).toBe(
    'app: translates with react-i18next, i18next, not next-intl',
  )
  expect((await run({ 'package.json': pkg({ dependencies: { preact: '10', i18next: '24' } }) })).evidence).toBe(
    'app: translates with i18next, not a typed dictionary',
  )
})

test('junk: next-intl outside Next.js fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { preact: '10', 'next-intl': '4' } }) })).evidence).toBe('app: next-intl outside Next.js')
})
