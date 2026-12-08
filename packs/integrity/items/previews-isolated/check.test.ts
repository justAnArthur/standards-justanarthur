import { expect, test } from 'bun:test'
import { dbUrl, nextApp, runner } from '../../fixture.ts'

/** A password for the masking test, made at run time: the evidence must never show it. */
const SECRET = ['not', 'a', 'real', 'one'].join('-')
import check, { fixedDatabases, fixedLocations } from './check.ts'

const run = runner(check)

test('storage and database named by each environment pass; a local database in tests and compose files is not shared', async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { '@justanarthur/payload-storage-openinary': '0.1.1', '@payloadcms/storage-s3': '3.94.1' } }),
    'plugins/storage.ts': [
      "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'",
      "import { s3Storage } from '@payloadcms/storage-s3'",
      "import { env } from '@/lib/env'",
      'export const storagePlugins = [',
      '  openinaryStorage({ collections: { media: true }, folder: env.OPENINARY_FOLDER, url: env.OPENINARY_URL }),',
      '  s3Storage({ collections: { media: { prefix: "media" } }, bucket: env.S3_BUCKET, config: { region: env.S3_REGION } }),',
      ']',
    ].join('\n'),
    'payload.config.ts': 'export default buildConfig({ db: postgresAdapter({ pool: { connectionString: env.POSTGRES_URL } }) })\n',
    'tests/int/setup.ts': `export const url = '${dbUrl('postgres', 'db.example.net:5432', '/test')}'\n`,
    'docker-compose.yml': `services:\n  www:\n    environment:\n      DATABASE_URL: ${dbUrl('postgres', 'db:5432', '/www')}\n`,
    'scripts/local.ts': `export const local = '${dbUrl('postgres', 'localhost:5432', '/www')}'\n`,
  })
  expect(outcome).toEqual({
    state: 'pass',
    evidence: '2 storage adapters with no literal bucket, folder or container; no database URL to a remote host in 2 source files',
  })
})

test("a folder written into the storage adapter and a production database in the code fail, without printing the database's password", async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { '@justanarthur/payload-storage-openinary': '0.1.1' } }),
    'src/payload.config.ts': [
      "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'",
      'export default buildConfig({',
      '  plugins: [',
      '    openinaryStorage({',
      '      enabled: storeOnOpeninary,',
      '      collections: { media: true },',
      "      folder: 'uteg-www',",
      '    }),',
      '  ],',
      `  db: postgresAdapter({ pool: { connectionString: '${dbUrl('postgresql', 'db.example.net:6432', '/www', 'www', SECRET)}' } }),`,
      '})',
    ].join('\n'),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      "2 resources shared by every environment: src/payload.config.ts:7 openinaryStorage({ folder: 'uteg-www' }): the same location in every environment; src/payload.config.ts:10 postgresql://db.example.net:6432: a database fixed in the code",
  })
  expect(outcome.evidence).not.toContain(SECRET)
})

test('junk: the literal kept as the fallback of a variable, or as a template without variables, still fails', () => {
  const text = [
    "import { s3Storage } from '@payloadcms/storage-s3'",
    's3Storage({',
    "  bucket: process.env.S3_BUCKET ?? 'camasys-www',",
    '  collections: { media: true },',
    '})',
    'vercelBlobStorage({ folder: `www-media`, token: env.BLOB_READ_WRITE_TOKEN })',
  ].join('\n')
  expect(fixedLocations(text)).toEqual([":3 s3Storage({ bucket: process.env.S3_BUCKET ?? 'camasys-www' })", ':6 vercelBlobStorage({ folder: `www-media` })'])
  expect(fixedDatabases(`const url = process.env.DATABASE_URL ?? '${dbUrl('mongodb+srv', 'cluster0.abcde.example.net', '/prod')}'\n`)).toEqual([
    ':1 mongodb+srv://cluster0.abcde.example.net',
  ])
})

test('junk: a folder passed through a variable or spread from shared options still fails', () => {
  const text = [
    "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'",
    "const shared = { folder: 'uteg-www' }",
    'const options = { ...shared, collections: { media: true }, url: env.OPENINARY_URL }',
    'export const plugins = [openinaryStorage(options)]',
  ].join('\n')
  expect(fixedLocations(text)).toEqual([":2 openinaryStorage({ folder: 'uteg-www' })"])
})

test("a literal bucket in each environment's own account passes; a folder in a shared account does not", () => {
  const text = [
    "import { s3Storage } from '@payloadcms/storage-s3'",
    "s3Storage({ bucket: 'media', collections: { media: true }, config: { endpoint: env.S3_ENDPOINT, credentials: { accessKeyId: env.S3_KEY, secretAccessKey: env.S3_SECRET } } })",
    "vercelBlobStorage({ folder: 'www', token: env.BLOB_READ_WRITE_TOKEN, collections: { media: true } })",
  ].join('\n')
  expect(fixedLocations(text)).toEqual([":3 vercelBlobStorage({ folder: 'www' })"])
})

test("junk: a remote host whose database is named like a local one is still remote; it's the URL's host that counts", () => {
  expect(fixedDatabases("const url = 'postgres://admin@prod.example.net/db/'\nconst local = 'postgres://postgres@db:5432/www'\n")).toEqual([
    ':1 postgres://prod.example.net',
  ])
})

test('junk: a folder held in a constant, imported from another file, or returned by a helper still fails', async () => {
  expect(
    fixedLocations(
      "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'\nconst FOLDER = 'uteg-www' as const\nopeninaryStorage({ folder: FOLDER, collections: { media: true } })\n",
    ),
  ).toEqual([":3 openinaryStorage({ folder: FOLDER = 'uteg-www' })"])
  expect(
    fixedLocations(
      "import { s3Storage } from '@payloadcms/storage-s3'\nfunction options() {\n  return { folder: 'www', collections: { media: true } }\n}\ns3Storage(options())\n",
    ),
  ).toEqual([":3 s3Storage({ folder: 'www' })"])
  const outcome = await run({
    'package.json': nextApp({ dependencies: { '@justanarthur/payload-storage-openinary': '0.1.1' } }),
    'src/lib/constants.ts': "export const STORAGE_FOLDER = 'uteg-www'\n",
    'src/plugins/storage.ts':
      "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'\nimport { STORAGE_FOLDER } from '../lib/constants'\nexport const storage = openinaryStorage({ folder: env.OPENINARY_FOLDER ?? STORAGE_FOLDER, collections: { media: true } })\n",
  })
  expect(outcome.evidence).toContain("src/plugins/storage.ts:3 openinaryStorage({ folder: env.OPENINARY_FOLDER ?? STORAGE_FOLDER = 'uteg-www' })")
})
