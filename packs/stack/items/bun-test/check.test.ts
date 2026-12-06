import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('bun test passes, with Playwright for end-to-end tests under another script', async () => {
  expect(
    (await run({ 'package.json': pkg({ scripts: { test: 'bun test ./src', e2e: 'playwright test' }, devDependencies: { '@playwright/test': '1' } }) })).state,
  ).toBe('pass')
})

test('vitest fails', async () => {
  expect(await run({ 'package.json': pkg({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '3' } }) })).toEqual({
    state: 'fail',
    evidence: 'app: uses vitest',
  })
})

test('junk: a test script that says bun test while jest stays installed still fails', async () => {
  expect((await run({ 'package.json': pkg({ scripts: { test: 'bun test' }, devDependencies: { jest: '29', '@jest/globals': '29' } }) })).evidence).toBe(
    'app: uses jest, @jest/globals',
  )
})

test('a repo without tests is not judged', async () => {
  expect((await run({ 'package.json': pkg({}) })).state).toBe('pass')
})
