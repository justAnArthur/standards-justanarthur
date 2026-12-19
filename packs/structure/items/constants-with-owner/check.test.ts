import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, app?: string) => {
  const dir = await gitRepo({ 'package.json': '{ "name": "app" }', ...files })
  dirs.push(dir)
  return check(contextOf({ path: app ? `${dir}/${app}` : dir }))
}

test('constants beside their owners pass; tests, scripts, types, dependencies and routes are no dump', async () => {
  const outcome = await run({
    'src/collections/createPagesCollection.ts': "export const PAGES_SLUG = 'pages'\nexport const createPagesCollection = () => ({ slug: PAGES_SLUG })\n",
    'src/jobs/retry.ts': 'const RETRY_LIMIT = 3\nexport const retry = (n: number) => n < RETRY_LIMIT\n',
    'src/auth/auth.constants.ts': "export const SESSION_COOKIE = 'sid'\n",
    'app/docs/constants/page.tsx': 'export default function Page() { return null }\n',
    'tests/constants.ts': 'export const FIXTURE_ID = 1\n',
    'scripts/constants.ts': "export const SEED_USER = 'admin'\n",
    'src/migrations/constants.ts': 'export const V = 1\n',
    'src/constants.d.ts': 'declare const X: number\n',
    'node_modules/x/constants.js': 'module.exports = {}\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no constants dump among 4 source files' })
})

test('a constants file in product code fails, named by its path', async () => {
  const outcome = await run({
    'src/config/constants.ts': "export const PAGES_SLUG = 'pages'\nexport const POSTS_SLUG = 'posts'\n",
    'src/createWWWConfig.ts': "import { PAGES_SLUG } from './config/constants'\nexport const slug = PAGES_SLUG\n",
  })
  expect(outcome).toEqual({ state: 'fail', evidence: '1 constants file instead of constants beside their owners: src/config/constants.ts' })
})

test('junk: the dump renamed to consts or const, given a suffix or another case, or turned into a folder or package still fails', async () => {
  const outcome = await run({
    'src/consts.ts': 'export const A = 1\n',
    'src/const.ts': 'export const B = 2\n',
    'src/lib/Constants.tsx': 'export const C = 3\n',
    'src/constants.server.ts': 'export const D = 4\n',
    'src/constants/slugs.ts': "export const E = 'e'\n",
    'packages/constants/src/index.ts': 'export const F = 6\n',
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toStartWith('6 constants files')
})

test('each app of a monorepo gets its own result', async () => {
  const files = {
    'apps/web/package.json': '{ "name": "web" }',
    'apps/web/src/constants.ts': 'export const A = 1\n',
    'apps/admin/package.json': '{ "name": "admin" }',
    'apps/admin/src/pages.ts': "export const PAGES_SLUG = 'pages'\n",
  }
  expect((await run(files, 'apps/web')).state).toBe('fail')
  expect((await run(files, 'apps/admin')).state).toBe('pass')
})

test('evidence names the first five dumps and counts the rest', async () => {
  const files = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`src/m${i}/constants.ts`, 'export const A = 1\n']))
  expect((await run(files)).evidence).toEndWith('; and 5 more')
})

test('a repo without source code is not applicable', async () => {
  expect((await run({ 'README.md': '# app\n' })).state).toBe('na')
})

test('a scripts folder below the package root is product code: its constants dump fails', async () => {
  const outcome = await run({ 'src/components/scripts/constants.ts': 'export const GA_ID = 1\n', 'scripts/constants.ts': 'export const B = 1\n' })
  expect(outcome).toEqual({ state: 'fail', evidence: '1 constants file instead of constants beside their owners: src/components/scripts/constants.ts' })
})
