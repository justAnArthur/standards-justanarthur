import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (deps: Record<string, string>, config: string) => {
  const dir = await gitRepo({
    'package.json': JSON.stringify({ name: 'site', dependencies: { next: '16', react: '19', payload: '3.60.0', ...deps } }),
    'src/payload.config.ts': config,
    'next.config.ts': 'export default {}\n',
    'src/app/page.tsx': 'export default function Page() { return null }\n',
  })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

test('the Vercel Blob adapter, registered, passes', async () => {
  const outcome = await run(
    { '@payloadcms/storage-vercel-blob': '3.60.0' },
    "import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'\nexport default { plugins: [vercelBlobStorage({ collections: { media: true }, token: process.env.BLOB_READ_WRITE_TOKEN })] }\n",
  )
  expect(outcome.state).toBe('pass')
})

test('the S3 adapter fails', async () => {
  const outcome = await run({ '@payloadcms/storage-s3': '3.60.0' }, 'export default {}\n')
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('@payloadcms/storage-s3, not @payloadcms/storage-vercel-blob')
})

test('junk: the adapter installed but never registered fails', async () => {
  const outcome = await run({ '@payloadcms/storage-vercel-blob': '3.60.0' }, 'export default { plugins: [] }\n')
  expect(outcome.evidence).toContain('vercelBlobStorage() is never called')
})

test('a repo without Payload is not judged', async () => {
  const dir = await gitRepo({ 'package.json': JSON.stringify({ name: 'cli', dependencies: { zod: '4' } }) })
  dirs.push(dir)
  expect(await check(contextOf({ path: dir }))).toEqual({ state: 'pass', evidence: `no Payload app in ${dir}` })
})
