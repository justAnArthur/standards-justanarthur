import { expect, test } from 'bun:test'
import { nextApp, runner } from '../../fixture.ts'
import check, { casts } from './check.ts'

const run = runner(check)

test('typed code passes: as const, a narrowing cast, casts in tests, comments and strings', async () => {
  const outcome = await run({
    'package.json': nextApp(),
    'src/i18n/routing.ts': "export const locales = ['en', 'sk'] as const\nexport type Locale = (typeof locales)[number]\n",
    'src/blocks/Hero.tsx':
      "import type { Messages } from '@/i18n'\nexport const pick = (m: unknown) => (m as Messages).ui\n// never write `as any` here\nexport const help = 'avoid as unknown as X'\n",
    'tests/unit/env.test.ts': 'const env = process.env as any\nconst x = {} as unknown as Window\n',
    'src/payload-types.ts': 'export type Any = { a: any }\nconst y = 1 as any\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no `as any` or `as unknown as` in 2 TypeScript source files' })
})

test('casts to any fail, with the line they are on', async () => {
  const outcome = await run({
    'package.json': nextApp(),
    'components/blocks/archive/ArchivePage.client.tsx': 'export const A = () => <CollectionArchive className="default" posts={posts as any} />\n',
    'next.config.ts': 'export default {\n  turbopack: { resolveAlias: { ...((nextConfig.turbopack as any)?.resolveAlias ?? {}) } },\n}\n',
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      '2 casts switching the type checker off: components/blocks/archive/ArchivePage.client.tsx:1 as any (…= () => <CollectionArchive className="default" posts={posts as any} />); next.config.ts:2 as any (…veAlias: { ...((nextConfig.turbopack as any)?.resolveAlias ?? {}) } },)',
  })
})

test('junk: the double cast through unknown that replaces an any fails too', () => {
  expect(casts('const u = ((await getMessages({ locale })) as unknown as Messages).ui\nconst rows = r as any[]\n')).toEqual([
    ':1 as unknown as (const u = ((await getMessages({ locale })) as unknown as Messages).ui)',
    ':2 as any (const rows = r as any[])',
  ])
})

test('a repo without TypeScript is not applicable', async () => {
  expect((await run({ 'package.json': nextApp(), 'src/a.js': 'module.exports = 1\n' })).state).toBe('na')
})

test('JSX prose is not a cast; a cast inside a template interpolation is', () => {
  expect(casts('export const Help = () => <p>Treat it as any other invoice, or as unknown as before.</p>\n')).toEqual([])
  expect(casts('const label = `${(row as any).title} (${count})`\n')).toEqual([':1 as any (const label = `${(row as any).title} (${count})`)'])
})

test('junk: a cast moved into a template literal or a JSX expression still fails', () => {
  expect(casts('export const Row = () => <td>{(row as unknown as Row).title}</td>\n')).toHaveLength(1)
  expect(casts('const sql = `UPDATE x SET y = ${(value as any).id}`\n')).toHaveLength(1)
})
