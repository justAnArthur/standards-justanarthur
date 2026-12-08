import { expect, test } from 'bun:test'
import { nextApp, runner } from '../../fixture.ts'
import check, { copyIn, problemsOf } from './check.ts'

const run = runner(check)
/** Migrations run by hand (`payload migrate`), not by the build. */
const app = { 'package.json': nextApp({ dependencies: { payload: '3.94.1' }, scripts: { build: 'next build', migrate: 'payload migrate' } }) }

const legal = [
  '# Sub-processors',
  '',
  'When a rental company uses Camasys, it is the controller of its customers data and we process that data on its behalf.',
  'The companies below help us run the Camasys software and receive customer data only as far as that work needs.',
  'Each has a written agreement with us that protects the data as our own data processing agreement does.',
  'We update this page and email our customers at least 30 days before a new sub-processor starts receiving data.',
].join('\n')

/** The legal page updated through the local API, only while the page still holds the text seeded before. */
const guarded = [
  "import type { MigrateUpArgs } from '@payloadcms/db-postgres'",
  "const SEEDED = 'Sub-processors: to be published.'",
  `const text = \`${legal}\``,
  'export async function up({ payload, req }: MigrateUpArgs): Promise<void> {',
  "  await payload.update({ collection: 'pages', where: { content: { equals: SEEDED } }, data: { content: toLexical(text) }, req })",
  '}',
].join('\n')

test('schema migrations, a small data fix and a content migration that keeps edits pass', async () => {
  const outcome = await run({
    ...app,
    'migrations/20261208_074812_initial.ts': [
      "import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'",
      'export async function up({ db }: MigrateUpArgs): Promise<void> {',
      '  await db.execute(sql`',
      '   CREATE TABLE "pages" ("id" serial PRIMARY KEY NOT NULL, "title" varchar NOT NULL);',
      '   ALTER TABLE "pages_blocks_hero" ADD CONSTRAINT "pages_blocks_hero_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "public"."pages"("id") ON DELETE cascade;',
      '  `)',
      '}',
    ].join('\n'),
    'migrations/20261208_190000_team_roles_localized.ts': [
      "import { type MigrateUpArgs, sql } from '@payloadcms/db-postgres'",
      "const SEEDED = 'COO | Chief Operating Officer'",
      'export async function up({ db }: MigrateUpArgs): Promise<void> {',
      '  await db.execute(sql`UPDATE "team_locales" SET "role" = ${\'COO | Betriebsleiterin\'} WHERE "role" = ${SEEDED}`)',
      '}',
    ].join('\n'),
    'migrations/20260921_120000_legal_pages_v1.ts': guarded,
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '3 migrations, 1 writing content: each keeps edits, validates and runs outside the build' })
})

test("a content migration that overwrites editors' changes fails, naming the write, the copy and the reason", async () => {
  const outcome = await run({
    ...app,
    'migrations/20260921_120000_legal_pages_v1.ts': [
      "import type { MigrateUpArgs } from '@payloadcms/db-postgres'",
      `const subProcessors = \`${legal}\``,
      'export async function up({ payload, req }: MigrateUpArgs): Promise<void> {',
      "  await payload.update({ collection: 'pages', where: { slug: { in: ['sub-processors'] } }, data: { content: toLexical(subProcessors) }, req })",
      '}',
    ].join('\n'),
  })
  expect(outcome.evidence).toBe(
    `1 content migration not written the way an editor would: migrations/20260921_120000_legal_pages_v1.ts:9 payload.update() (${legal.length} characters of copy): overwrites editors' changes (no guard on the previous value at :9)`,
  )
})

test('a guarded migration that the deploy build runs fails for that', async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { payload: '3.94.1' }, scripts: { ci: 'payload migrate && next build' } }),
    'migrations/20260921_120000_legal_pages_v1.ts': guarded,
  })
  expect(outcome.evidence).toContain('runs in the deploy build (package.json "ci")')
})

test("junk: raw SQL in any case, Drizzle's builder and skipped validation fail even with a guard", () => {
  const copy = `const text = \`${legal}\``
  expect(problemsOf(`${copy}\nawait db.execute(sql\`update pages_locales set content = \${text} where content = \${SEEDED}\`)\n`, undefined)).toEqual([
    "writes the tables directly, past Payload's validation and hooks",
  ])
  expect(
    problemsOf(
      `${copy}\nawait db.insert(pages).values({ title: 'Sub-processors', content: text })\nconst found = await payload.find({ collection: 'pages' })\n`,
      undefined,
    ),
  ).toEqual(["writes the tables directly, past Payload's validation and hooks"])
  expect(
    problemsOf(
      `${copy}\nconst existing = await payload.find({ collection: 'users' })\nawait payload.create({ collection: 'users', data: { bio: text }, disableVerificationEmail: true })\n`,
      undefined,
    ),
  ).toEqual(['skips validation (disableVerificationEmail, or overrideAccess on a draft)'])
})

test('junk: copy moved to a module next to the migration still counts', async () => {
  const outcome = await run({
    ...app,
    'migrations/copy/legal.ts': `export const subProcessors = \`${legal}\`\n`,
    'migrations/20260921_120000_legal_pages_v1.ts': [
      "import { subProcessors } from './copy/legal'",
      'export async function up({ payload, req }) {',
      "  await payload.update({ collection: 'pages', where: { slug: { in: ['sub-processors'] } }, data: { content: subProcessors }, req })",
      '}',
    ].join('\n'),
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('payload.update() (461 characters of copy)')
})

test('copy is sentences: SQL, identifiers and short labels are not', () => {
  expect(
    copyIn(
      "const a = 'blocks_feature_grid_items_locales'\nconst b = `UPDATE \"pages\" SET \"title\" = 'x' WHERE id = 1 AND locale = 'en'`\nconst c = 'Toto všetko robí jedna firma v Bratislave.'\n",
    ),
  ).toBe(42)
})

test("junk: a lookup by slug or id is not a guard on the editor's text", () => {
  const copy = `const text = \`${legal}\``
  expect(
    problemsOf(`${copy}\nawait payload.update({ collection: 'pages', where: { slug: { equals: 'sub-processors' } }, data: { content: text } })\n`, undefined),
  ).toEqual(["overwrites editors' changes (no guard on the previous value at :7)"])
})

test("junk: a guard elsewhere in the file doesn't protect a write it isn't on", () => {
  const copy = `const text = \`${legal}\``
  const text = [
    copy,
    "const SEEDED = 'Sub-processors: to be published.'",
    "const intro = await payload.find({ collection: 'pages', where: { content: { equals: SEEDED } } })",
    "await payload.update({ collection: 'pages', where: { slug: { equals: 'sub-processors' } }, data: { content: text } })",
  ].join('\n')
  expect(problemsOf(text, undefined)[0]).toStartWith("overwrites editors' changes")
  const skip = [
    copy,
    'for (const doc of docs) {',
    '  if (doc.content !== SEEDED) continue',
    "  await payload.update({ collection: 'pages', id: doc.id, data: { content: text } })",
    '}',
  ].join('\n')
  expect(problemsOf(skip, undefined)).toEqual([])
})

test('junk: the word Select in copy is no check of what exists; a real query is', () => {
  const copy = `const text = \`Select a plan that fits your fleet and we will set it up for you. ${legal}\``
  expect(problemsOf(`${copy}\nawait payload.create({ collection: 'pages', data: { content: text } })\n`, undefined)).toEqual([
    'creates without checking what exists',
  ])
  expect(
    problemsOf(
      `${copy}\nconst found = await payload.count({ collection: 'pages' })\nawait payload.create({ collection: 'pages', data: { content: text } })\n`,
      undefined,
    ),
  ).toEqual([])
})

test('junk: migrations run from the build through another script still count', async () => {
  const outcome = await run({
    'package.json': nextApp({
      dependencies: { payload: '3.94.1' },
      scripts: { 'vercel-build': 'pnpm migrate:deploy && next build', 'migrate:deploy': 'payload migrate' },
    }),
    'migrations/20260921_120000_legal_pages_v1.ts': guarded,
  })
  expect(outcome.evidence).toContain('runs in the deploy build (package.json "vercel-build")')
})
