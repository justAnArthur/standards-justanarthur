import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const pkg = (name: string, version?: string) => JSON.stringify({ name, ...(version && { version }) })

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

test('junk: a spread of versions fails, most common first, naming the packages at the others', async () => {
  const outcome = await run({
    'package.json': pkg('root', '1.0.2'),
    'lib/package.json': pkg('lib', '1.0.0-rc.67'),
    'lib/core/package.json': pkg('lib-core', '1.0.0-rc.67'),
    'canvas/package.json': pkg('canvas', '1.0.0-rc.131'),
    'tools/package.json': pkg('tools', '0.2.1'),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      '4 version numbers for one release: 1.0.0-rc.67 (2 packages); 0.2.1 (1 package); 1.0.0-rc.131 (1 package); 1.0.2 (1 package); not at 1.0.0-rc.67: tools@0.2.1; canvas@1.0.0-rc.131; root@1.0.2',
  })
})

test('a repo without any version is not applicable', async () => {
  expect((await run({ 'package.json': pkg('app'), 'packages/a/package.json': pkg('a') })).state).toBe('na')
})

test('a package.json that is not JSON is an error, not skipped', async () => {
  const outcome = await run({ 'package.json': pkg('app', '1.0.0'), 'packages/a/package.json': '{ "name": ' })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith('packages/a/package.json is not valid JSON')
})
