import { expect, test } from 'bun:test'
import { nextApp, runner } from '../../fixture.ts'
import check, { earlyExits } from './check.ts'

const run = runner(check)
const app = { 'package.json': nextApp({ dependencies: { payload: '3.94.1', '@payloadcms/db-postgres': '3.94.1' } }) }

test('migrations that throw on a missing setting, skip on the data, or return from callbacks pass', async () => {
  const outcome = await run({
    ...app,
    'migrations/index.ts': "import * as m1 from './20260705_232000'\nexport const migrations = [{ up: m1.up, down: m1.down, name: '20260705_232000' }]\n",
    'migrations/20260705_232000.ts': [
      "import type { MigrateUpArgs, MigrateDownArgs } from '@payloadcms/db-postgres'",
      'export async function up({ payload }: MigrateUpArgs): Promise<void> {',
      "  if (!process.env.S3_BUCKET) throw new Error('S3_BUCKET is not set: the media hashes would be computed from nothing')",
      "  const { docs } = await payload.find({ collection: 'media', limit: 0 })",
      '  for (const doc of docs) {',
      "    if (doc['lqip-modernHash']) continue",
      '    await payload.update({ collection: "media", id: doc.id, data: { alt: doc.alt ?? "" } })',
      '  }',
      '}',
      'export async function down(_: MigrateDownArgs): Promise<void> {}',
    ].join('\n'),
    'src/migrations/20261208_200000_faq_buying_questions.ts': [
      "import type { MigrateUpArgs } from '@payloadcms/db-postgres'",
      'export async function up({ payload, req }: MigrateUpArgs): Promise<void> {',
      "  const home = await payload.find({ collection: 'pages', where: { slug: { equals: 'home' } }, req })",
      '  const faq = home.docs[0]?.layout?.find((b) => b.blockType === "faq")',
      "  if (!faq?.items) return void console.info('[faq] no home FAQ: nothing to do')",
      '  const items = faq.items.map((item) => {',
      '    if (!process.env.NEXT_PUBLIC_SERVER_URL) return item',
      '    return { ...item, url: process.env.NEXT_PUBLIC_SERVER_URL + item.path }',
      '  })',
      "  await payload.update({ collection: 'pages', id: home.docs[0]!.id, data: { layout: items }, req })",
      '}',
    ].join('\n'),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '2 migrations, none skipping on the environment or a missing setting' })
})

test('a migration that returns on Vercel or without its bucket fails, with the line and the condition', async () => {
  const outcome = await run({
    ...app,
    'migrations/20261121_100000_media_to_openinary.ts': [
      "import type { MigrateUpArgs } from '@payloadcms/db-postgres'",
      'export async function up({ payload }: MigrateUpArgs): Promise<void> {',
      '  // the build can not reach the old disk',
      '  if (process.env.VERCEL) return',
      '  if (!process.env.OPENINARY_URL) {',
      "    payload.logger.warn('OPENINARY_URL is not set: skipping the media move')",
      '    return',
      '  }',
      "  await payload.update({ collection: 'media', where: {}, data: { prefix: 'uteg-www' } })",
      '}',
    ].join('\n'),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      '2 early exits in migrations instead of a throw: migrations/20261121_100000_media_to_openinary.ts:4 up() returns early on the environment (if (process.env.VERCEL)); migrations/20261121_100000_media_to_openinary.ts:5 up() returns early on the environment (if (!process.env.OPENINARY_URL))',
  })
})

test('junk: an up() emptied to a bare return, and a guard on a missing storage adapter, fail', () => {
  expect(earlyExits('export async function up(): Promise<void> {\n  return\n  await sql`ALTER TABLE media ADD COLUMN hash text`\n}\n', 'payload')).toEqual([
    ':1 up() returns before doing anything',
  ])
  expect(
    earlyExits('export const up = async ({ payload }) => {\n  if (!payload.config.upload?.adapter) return\n  await move(payload)\n}\n', 'payload'),
  ).toEqual([':2 up() returns early on a missing setting (if (!payload.config.upload?.adapter))'])
})

test('a Drizzle migrator that exits quietly without its database fails', async () => {
  const outcome = await run({
    'package.json': JSON.stringify({ name: 'api', dependencies: { 'drizzle-orm': '0.45.0', postgres: '3.4.0' } }),
    'src/db/migrate.ts': [
      "import { drizzle } from 'drizzle-orm/postgres-js'",
      "import { migrate } from 'drizzle-orm/postgres-js/migrator'",
      'if (!process.env.DATABASE_URL) process.exit(0)',
      "await migrate(drizzle(process.env.DATABASE_URL), { migrationsFolder: 'drizzle' })",
    ].join('\n'),
  })
  expect(outcome.evidence).toBe(
    '1 early exit in migrations instead of a throw: src/db/migrate.ts:3 exits early on the environment (if (!process.env.DATABASE_URL))',
  )
})

test('a repo without migrations is not applicable', async () => {
  expect((await run(app)).state).toBe('na')
})

test('returning the work, and guards on a document, are not skips', () => {
  const text = [
    'export async function up({ payload }) {',
    "  const global = await payload.findGlobal({ slug: 'consent' })",
    '  if (!global.config) return',
    '  if (process.env.MIGRATE_IN_BATCHES) return migrateInBatches(payload)',
    '  await payload.updateGlobal({ slug: "consent", data: { config: global.config } })',
    '}',
  ].join('\n')
  expect(earlyExits(text, 'payload')).toEqual([])
})

test('junk: the work wrapped in an env check with no else, or in a catch that swallows the error, fails', () => {
  const inverted = [
    'export async function up({ payload }) {',
    '  if (process.env.S3_BUCKET) {',
    "    await payload.update({ collection: 'media', where: {}, data: { prefix: 'media' } })",
    '  }',
    '}',
  ].join('\n')
  expect(earlyExits(inverted, 'payload')).toEqual([':2 up() does its work only given the environment (if (process.env.S3_BUCKET) with no else that throws)'])
  const swallowed = [
    'export async function up({ payload }) {',
    '  try {',
    "    await payload.update({ collection: 'media', where: {}, data: { prefix: 'media' } })",
    '  } catch (error) {',
    "    payload.logger.warn({ err: error }, 'media prefix not set')",
    '  }',
    '}',
  ].join('\n')
  expect(earlyExits(swallowed, 'payload')).toEqual([':4 up() catches a failed write without rethrowing it'])
})

test('a Drizzle migrator that skips previews passes', () => {
  const text = [
    "import { migrate } from 'drizzle-orm/postgres-js/migrator'",
    "if (process.env.VERCEL_ENV === 'preview') process.exit(0)",
    "if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')",
    "await migrate(db, { migrationsFolder: 'drizzle' })",
  ].join('\n')
  expect(earlyExits(text, 'drizzle')).toEqual([])
})

test('a read that falls back in a catch, and a fallback when a variable is missing, are not skips', () => {
  const text = [
    'export async function up({ payload, req }) {',
    '  let current = null',
    '  try {',
    "    current = await payload.findGlobal({ slug: 'messages', req })",
    '  } catch {',
    '    current = null',
    '  }',
    '  if (!process.env.S3_BUCKET) {',
    "    const fs = await import('node:fs')",
    '    buffer = fs.readFileSync(path)',
    '  }',
    "  if (!process.env.S3_BUCKET && !buffer) throw new Error('no source bytes: set S3_BUCKET')",
    "  await payload.updateGlobal({ slug: 'messages', data: { messages: current }, req })",
    '}',
  ].join('\n')
  expect(earlyExits(text, 'payload')).toEqual([])
})

test("junk: a write's error dropped with .catch(), and the work behind `process.env.X &&`, fail", () => {
  const text = [
    'export async function up({ payload }) {',
    "  await payload.update({ collection: 'media', where: {}, data: { prefix: 'media' } }).catch(() => {})",
    "  process.env.S3_BUCKET && (await payload.update({ collection: 'media', where: {}, data: { bucket: 'media' } }))",
    "  const docs = await payload.find({ collection: 'media' }).catch(() => ({ docs: [] }))",
    '  !process.env.S3_BUCKET && (await readFromDisk())',
    '}',
  ].join('\n')
  expect(earlyExits(text, 'payload')).toEqual([
    ':3 up() does its work only given the environment (process.env.S3_BUCKET && await …)',
    ":2 up() drops a failed write with .catch() that doesn't rethrow",
  ])
})

test('a migration with one very long line of data is read in linear time', () => {
  const rows = Array.from({ length: 4000 }, (_, i) => `{ id: ${i}, title: 'Row ${i}', live: true && false }`).join(', ')
  const text = `export async function up({ payload }) {\n  const rows = [${rows}]\n  for (const row of rows) await payload.create({ collection: 'rows', data: row })\n}\n`
  const started = performance.now()
  expect(earlyExits(text, 'payload')).toEqual([])
  expect(performance.now() - started).toBeLessThan(1000)
})
