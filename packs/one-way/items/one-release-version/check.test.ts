import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, independent?: string[]) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check({ ...contextOf({ path: dir }), settings: independent && { independent } })
}
const pkg = (name: string, version?: string, extra: object = {}) => JSON.stringify({ name, ...(version && { version }), ...extra })

test('packages at one version pass; a fixture at another version is ignored', async () => {
  const outcome = await run({
    'package.json': pkg('root', '1.0.0-rc.5'),
    'packages/a/package.json': pkg('a', '1.0.0-rc.5'),
    'packages/b/package.json': pkg('b', '1.0.0-rc.5'),
    'packages/b/test/fixtures/app/package.json': pkg('fixture', '9.9.9'),
    'packages/c/package.json': pkg('c'),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '3 packages at 1.0.0-rc.5' })
})

test('junk: a spread of versions fails, naming the highest as the release and the packages below it', async () => {
  const outcome = await run({
    'package.json': pkg('root', '1.0.2'),
    'lib/package.json': pkg('lib', '1.0.0-rc.67'),
    'lib/core/package.json': pkg('lib-core', '1.0.0-rc.67'),
    'canvas/package.json': pkg('canvas', '1.0.0-rc.131'),
    'tools/package.json': pkg('tools', '0.2.1'),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: '4 version numbers for one release (highest 1.0.2): below it canvas@1.0.0-rc.131, lib-core@1.0.0-rc.67, lib@1.0.0-rc.67, tools@0.2.1',
  })
})

test('the release is the highest by semver: rc.131 beats rc.67, a release beats its own prerelease', async () => {
  const canvas = await run({ 'canvas/package.json': pkg('canvas', '1.0.0-rc.131'), 'lib/package.json': pkg('lib', '1.0.0-rc.67') })
  expect(canvas.evidence).toBe('2 version numbers for one release (highest 1.0.0-rc.131): below it lib@1.0.0-rc.67')
  const final = await run({ 'a/package.json': pkg('a', '1.0.0-rc.9'), 'b/package.json': pkg('b', '1.0.0') })
  expect(final.evidence).toBe('2 version numbers for one release (highest 1.0.0): below it a@1.0.0-rc.9')
})

test('a private workspace root is never released, so its number is skipped; a private package below it counts', async () => {
  const root = await run({
    'package.json': pkg('workspace', '0.0.0', { private: true }),
    'packages/a/package.json': pkg('a', '2.0.0'),
  })
  expect(root).toEqual({ state: 'pass', evidence: '1 package at 2.0.0' })
  const nested = await run({
    'package.json': pkg('workspace', '2.0.0', { private: true }),
    'apps/web/package.json': pkg('web', '1.0.0', { private: true }),
    'apps/api/package.json': pkg('api', '2.0.0', { private: true }),
  })
  expect(nested.state).toBe('fail')
})

test('a template or example package is skipped at any depth', async () => {
  const outcome = await run({
    'package.json': pkg('root', '2.0.0'),
    'lib/examples/x/package.json': pkg('x', '0.0.1'),
    'create-x/templates/y/package.json': pkg('y', '0.0.2'),
    'tools/vendor/z/package.json': pkg('z', '0.0.3'),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '1 package at 2.0.0' })
})

test('an independent folder is left out, and the evidence says how many and which', async () => {
  const files = {
    'package.json': pkg('root', '1.0.0'),
    'packages/a/package.json': pkg('a', '1.0.0'),
    'apps/runner/package.json': pkg('runner', '3.4.0'),
    'apps/runner/sub/package.json': pkg('runner-sub', '3.5.0'),
    'professions/x/package.json': pkg('x', '0.1.0'),
  }
  expect(await run(files, ['apps/runner', 'professions'])).toEqual({
    state: 'pass',
    evidence: '2 packages at 1.0.0 (3 packages left out as independent: apps/runner, professions)',
  })
  expect((await run(files)).state).toBe('fail')
  expect((await run(files, ['apps/run'])).state).toBe('fail')
})

test('a repo without any version is not applicable', async () => {
  expect((await run({ 'package.json': pkg('app'), 'packages/a/package.json': pkg('a') })).state).toBe('na')
})

test('a package.json that is not JSON is an error, not skipped', async () => {
  const outcome = await run({ 'package.json': pkg('app', '1.0.0'), 'packages/a/package.json': '{ "name": ' })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith('packages/a/package.json is not valid JSON')
})
