import { expect, test } from 'bun:test'
import { nextApp, pkg, runner } from '../../fixture.ts'
import check, { copyIn, FILE_LIMIT, problemsOf } from './check.ts'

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

/** A Payload config registering `bin` scripts, as `payload <key>` runs them. */
const withBin = (scripts: Record<string, string>, bin: Record<string, string>) => ({
  'package.json': nextApp({ dependencies: { payload: '3.94.1' }, scripts: { payload: 'cross-env NODE_OPTIONS=--no-deprecation payload', ...scripts } }),
  'tsconfig.json': '{\n  // aliases\n  "compilerOptions": { "paths": { "@payload-config": ["./src/payload.config.ts"], "@/*": ["./src/*"] } }\n}\n',
  'src/payload.config.ts': [
    "import path from 'node:path'",
    "import { fileURLToPath } from 'node:url'",
    'const dirname = path.dirname(fileURLToPath(import.meta.url))',
    'export default buildConfig({',
    '  bin: [',
    ...Object.entries(bin).map(([key, file]) => `    { scriptPath: path.resolve(dirname, '${file}'), key: '${key}' },`),
    '  ],',
    '})',
  ].join('\n'),
  'src/migrations/20260921_120000_legal_pages_v1.ts': guarded,
})

test('junk: a Payload bin script the build runs that migrates, itself or through what it imports, counts', async () => {
  const direct = await run({
    ...withBin({ 'vercel-build': 'pnpm payload build-db && pnpm build' }, { 'build-db': 'endpoints/build/run.ts' }),
    'src/endpoints/build/run.ts': [
      "import type { SanitizedConfig } from 'payload'",
      'export const script = async (config: SanitizedConfig) => {',
      "  const payload = await (await import('payload')).getPayload({ config })",
      '  await payload.db.migrate()',
      '  process.exit(0)',
      '}',
    ].join('\n'),
  })
  expect(direct.evidence).toContain(
    'runs in the deploy build (package.json "vercel-build" → payload build-db → src/endpoints/build/run.ts:4 payload.db.migrate())',
  )
  const imported = await run({
    ...withBin({ ci: 'payload deploy-db && next build' }, { 'deploy-db': './scripts/deploy-db.ts' }),
    'src/scripts/deploy-db.ts': "import { step } from '@/lib/deploy/step'\nexport const script = async () => step()\n",
    'src/lib/deploy/step.ts': "import { migrate } from './migrate'\nexport const step = () => migrate()\n",
    'src/lib/deploy/migrate.ts': "export async function migrate() {\n  const { payload } = await import('../payload')\n  await payload.db.migrate()\n}\n",
  })
  expect(imported.evidence).toContain('runs in the deploy build (package.json "ci" → payload deploy-db → src/lib/deploy/step.ts:2 migrate())')
  const ran = await run({
    ...withBin({ ci: 'payload run scripts/migrate.ts && next build' }, {}),
    'scripts/migrate.ts': "import config from '@payload-config'\nconst payload = await getPayload({ config })\nawait payload.db.migrate()\n",
  })
  expect(ran.evidence).toContain('runs in the deploy build (package.json "ci" → payload run scripts/migrate.ts → scripts/migrate.ts:3 payload.db.migrate())')
  const shelled = await run({
    ...withBin({ 'vercel-build': 'pnpm payload release && next build' }, { release: 'scripts/release.ts' }),
    'src/scripts/release.ts':
      "import { execSync } from 'node:child_process'\nexport const script = () => execSync('npx payload migrate', { stdio: 'inherit' })\n",
  })
  expect(shelled.evidence).toContain('→ payload release → src/scripts/release.ts:2 execSync() → npx payload migrate)')
})

test("a Payload bin script the build runs that doesn't migrate passes", async () => {
  const outcome = await run({
    ...withBin({ 'vercel-build': 'pnpm payload build-db && pnpm payload generate:importmap && next build' }, { 'build-db': 'endpoints/build/run.ts' }),
    'src/endpoints/build/run.ts': [
      "import { pendingMigrations } from './plan'",
      '// a preview never runs migrate(): it only checks that none is pending',
      'export const script = async (config) => {',
      "  const ran = await payload.find({ collection: 'payload-migrations' })",
      "  if (pendingMigrations(ran).length) throw new Error('run `payload migrate` from the release job first')",
      '}',
    ].join('\n'),
    'src/endpoints/build/plan.ts': 'export function migrate(names) {\n  return names\n}\nexport const pendingMigrations = (ran) => ran.docs\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '1 migration, 1 writing content: each keeps edits, validates and runs outside the build' })
})

/** A site whose Payload config (`src/payload.config.ts`) is given whole, with the guarded content migration. */
const site = (scripts: Record<string, string>, config: string[], files: Record<string, string> = {}) => ({
  'package.json': nextApp({ dependencies: { payload: '3.94.1' }, scripts }),
  'tsconfig.json': '{ "compilerOptions": { "paths": { "@payload-config": ["./src/payload.config.ts"], "@/*": ["./src/*"] } } }\n',
  'src/payload.config.ts': [
    "import path from 'node:path'",
    "import { fileURLToPath } from 'node:url'",
    // as Payload's templates write it
    'const filename = fileURLToPath(import.meta.url)',
    'const dirname = path.dirname(filename)',
    ...config,
  ].join('\n'),
  'src/migrations/20260921_120000_legal_pages_v1.ts': guarded,
  ...files,
})
const migrates = 'export const script = async (config) => {\n  const payload = await getPayload({ config })\n  await payload.db.migrate()\n}\n'

test('junk: bin entries in the forms configs write them, and flags before the key, still resolve', async () => {
  const cases: [Record<string, string>, string[], string][] = [
    [
      { ci: 'payload build-db' },
      ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, '..', 'scripts', 'build-db.ts') }] })"],
      'scripts/build-db.ts',
    ],
    [
      { ci: 'payload build-db' },
      ["export default buildConfig({ bin: [{ scriptPath: fileURLToPath(new URL('./scripts/build-db.ts', import.meta.url)), key: 'build-db' }] })"],
      'src/scripts/build-db.ts',
    ],
    [
      { ci: 'payload build-db' },
      [
        "const shared = [{ key: 'build-db', scriptPath: `${dirname}/scripts/build-db.ts` }]",
        'const BIN = [...shared]',
        'export default buildConfig({ bin: BIN })',
      ],
      'src/scripts/build-db.ts',
    ],
    [
      { ci: 'payload --disable-transpile build-db' },
      ["const buildDb = { key: 'build-db', scriptPath: path.join(__dirname, 'scripts/build-db.ts') }", 'export default buildConfig({ bin: [buildDb] })'],
      'src/scripts/build-db.ts',
    ],
    [
      { ci: 'payload-www build-db' },
      ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: './src/scripts/build-db.ts' }] })"],
      'src/scripts/build-db.ts',
    ],
  ]
  for (const [scripts, config, file] of cases) {
    const outcome = await run(site(scripts, config, { [file]: migrates }))
    expect(outcome.evidence).toContain(`→ ${file}:3 payload.db.migrate())`)
  }
})

test("a bin key or run file the build calls that can't be resolved is an error, not a pass", async () => {
  const imported = await run(
    site({ 'vercel-build': 'pnpm payload build-db && next build', payload: 'payload' }, [
      "import { bin } from './bin'",
      'export default buildConfig({ bin: bin })',
    ]),
  )
  expect(imported.state).toBe('error')
  expect(imported.evidence).toContain("the build runs payload build-db, and src/payload.config.ts's bin can't be read (:6 bin bin)")
  const missing = await run(site({ ci: 'payload run scripts/missing.ts && next build' }, ['export default buildConfig({})']))
  expect(missing).toEqual({
    state: 'error',
    evidence:
      "src/migrations/20260921_120000_legal_pages_v1.ts writes content, and whether the build runs it can't be told: the build runs payload run scripts/missing.ts, and there is no such file to read",
  })
  const unknown = await run(
    site({ ci: 'payload build-db' }, ["export default buildConfig({ bin: [{ key: 'seed', scriptPath: path.resolve(dirname, 'seed.ts') }] })"], {
      'src/seed.ts': 'export const script = () => {}\n',
    }),
  )
  expect(unknown.evidence).toContain("the build runs payload build-db, which src/payload.config.ts's bin doesn't register")
})

test('junk: migrateFresh(), spawn arguments, a command behind cross-env and a package script run from code count', async () => {
  const bin = ["export default buildConfig({ bin: [{ key: 'release', scriptPath: path.resolve(dirname, 'release.ts') }] })"]
  const bodies: [string, string, Record<string, string>?][] = [
    [
      'export const script = async (payload) => {\n  await payload.db.migrateFresh({ forceAcceptWarning: true })\n}\n',
      'src/release.ts:2 payload.db.migrateFresh()',
    ],
    [
      "import { spawnSync } from 'node:child_process'\nexport const script = () => spawnSync('payload', ['migrate'], { stdio: 'inherit' })\n",
      'src/release.ts:2 spawnSync() → payload migrate',
    ],
    [
      "import { execSync as sh } from 'node:child_process'\nexport const script = () => sh(`cross-env NODE_OPTIONS=--no-deprecation payload migrate`)\n",
      'src/release.ts:2 sh() → cross-env NODE_OPTIONS=--no-deprecation payload migrate',
    ],
    [
      "import * as cp from 'child_process'\nexport const script = () => cp.execSync('pnpm db:deploy', { stdio: 'inherit' })\n",
      'src/release.ts:2 execSync() → pnpm db:deploy',
      { 'db:deploy': 'payload migrate' },
    ],
  ]
  for (const [body, step, more] of bodies) {
    const outcome = await run(site({ ci: 'payload release', ...more }, bin, { 'src/release.ts': body }))
    expect(outcome.evidence).toContain(`→ payload release → ${step})`)
  }
})

test("methods named migrate, the Payload config and import cycles don't count as the build migrating", async () => {
  const outcome = await run(
    site(
      { ci: 'payload build-db && next build' },
      [
        "export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, 'build/run.ts') }],",
        '  onInit: async (payload) => { if (process.env.MIGRATE) await payload.db.migrate() },',
        '})',
      ],
      {
        'src/build/run.ts': "import config from '@payload-config'\nimport { Steps } from './steps'\nexport const script = () => new Steps().plan(config)\n",
        'src/build/steps.ts': [
          "import { script } from './run'",
          'export class Steps {',
          '  async migrate(names: string[]): Promise<void> {',
          '    return void names',
          '  }',
          '  plan = (config) => ({ migrate(): void {}, config })',
          '}',
        ].join('\n'),
      },
    ),
  )
  expect(outcome).toEqual({ state: 'pass', evidence: '1 migration, 1 writing content: each keeps edits, validates and runs outside the build' })
})

test('junk: imports resolve through tsconfig extends, baseUrl and the longest matching alias, trying each target', async () => {
  const outcome = await run({
    ...site({ ci: 'payload build-db' }, ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, 'run.ts') }] })"], {
      'tsconfig.base.json':
        '{\n  // shared\n  "compilerOptions": { "baseUrl": "src", "paths": { "@lib/*": ["missing/*", "lib/*"], "@lib/deploy/*": ["deploy/*"], "@payload-config": ["payload.config.ts"] }, },\n}\n',
      'tsconfig.json': '{ "extends": "./tsconfig.base.json" }\n',
      'src/run.ts':
        "import { step } from '@lib/deploy/step'\nimport { log } from '@lib/log'\nimport { other } from 'util/other'\nexport const script = () => step()\n",
      'src/lib/deploy/step.ts': 'export const step = () => {}\n',
      'src/lib/log.ts': 'export const log = () => {}\n',
      'src/util/other.ts': 'export const other = () => {}\n',
      'src/deploy/step.ts': 'export const step = (payload) => payload.db.migrate()\n',
    }),
  })
  expect(outcome.evidence).toContain('→ payload build-db → src/deploy/step.ts:1 payload.db.migrate())')
})

test("junk: in a monorepo, an app's build runs the bin of its own Payload config, not the repo's shallowest", async () => {
  const outcome = await run({
    'package.json': pkg({ private: true, scripts: { build: 'payload build-db' } }),
    'payload.config.ts': "export default buildConfig({ bin: [{ key: 'build-db', scriptPath: './noop.ts' }] })\n",
    'noop.ts': 'export const script = () => {}\n',
    'apps/www/package.json': nextApp({ dependencies: { payload: '3.94.1' }, scripts: { ci: 'payload build-db && next build' } }),
    'apps/www/payload.config.ts': "export default buildConfig({ bin: [{ key: 'build-db', scriptPath: './scripts/build-db.ts' }] })\n",
    'apps/www/scripts/build-db.ts': migrates,
    'apps/www/migrations/20260921_120000_legal_pages_v1.ts': guarded,
  })
  expect(outcome.evidence).toContain(
    'runs in the deploy build (apps/www/package.json "ci" → payload build-db → apps/www/scripts/build-db.ts:3 payload.db.migrate())',
  )
})

test('a bin script importing more files than the limit is an error, not a pass', async () => {
  const many = Object.fromEntries(Array.from({ length: FILE_LIMIT + 1 }, (_, i) => [`src/steps/step${i}.ts`, `export const step${i} = () => ${i}\n`]))
  const entry = Array.from({ length: FILE_LIMIT + 1 }, (_, i) => `import { step${i} } from './steps/step${i}'`).join('\n')
  const outcome = await run(
    site({ ci: 'payload build-db' }, ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, 'run.ts') }] })"], {
      'src/run.ts': entry,
      ...many,
    }),
  )
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain(`src/run.ts imports over ${FILE_LIMIT} files`)
})

const passes = { state: 'pass', evidence: '1 migration, 1 writing content: each keeps edits, validates and runs outside the build' } as const

test("Payload's own commands that don't migrate, and a filter's value, aren't a bin key or the CLI", async () => {
  const config = ['export default buildConfig({})']
  // Payload 3's migrate:status and migrate:create, Payload 2's build
  expect(await run(site({ ci: 'payload migrate:status && payload migrate:create x && next build' }, config))).toEqual(passes)
  expect(await run(site({ build: 'payload build && next build' }, config))).toEqual(passes)
  // `payload` here is the package --filter picks, and `build` its script; pnpm's `-w` (the workspace root, here this package) takes no value
  expect(await run(site({ ci: 'pnpm --filter payload build && pnpm -F @x/payload build', build: 'next build' }, config))).toEqual(passes)
  expect((await run(site({ ci: 'pnpm -w db:up && next build', 'db:up': 'payload migrate' }, config))).evidence).toContain(
    'runs in the deploy build (package.json "ci")',
  )
  expect((await run(site({ ci: 'pnpm --reporter silent db:up', 'db:up': 'payload migrate' }, config))).evidence).toContain(
    'runs in the deploy build (package.json "ci")',
  )
})

test('junk: an unreadable build script still lets a later one that migrates fail the item', async () => {
  const outcome = await run(site({ prebuild: 'payload build-db', ci: 'payload migrate && next build' }, ['export default buildConfig({})']))
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('runs in the deploy build (package.json "ci")')
  const broken = await run({
    ...site(
      { ci: 'payload build-db', deploy: 'payload migrate' },
      ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, 'run.ts') }] })"],
      {
        'src/run.ts': "import { step } from '@/step'\n",
      },
    ),
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } ',
  })
  expect(broken.state).toBe('fail')
  expect(broken.evidence).toContain('runs in the deploy build (package.json "deploy")')
})

test("a RegExp's exec and a ternary's call: one is no shell-out, the other is a call", async () => {
  const bin = ["export default buildConfig({ bin: [{ key: 'release', scriptPath: path.resolve(dirname, 'release.ts') }] })"]
  const regex = await run(
    site({ ci: 'payload release' }, bin, {
      'src/release.ts': "const exec = /x/\nexport const script = () => /y/.exec('cross-env A=1 && payload migrate') ?? exec.exec(`echo payload migrate`)\n",
    }),
  )
  expect(regex.evidence).not.toContain('runs in the deploy build')
  const ternary = await run(
    site({ ci: 'payload release' }, bin, { 'src/release.ts': 'export const script = async (payload, f) => {\n  await (f ? payload.db.migrate() : {})\n}\n' }),
  )
  expect(ternary.evidence).toContain('→ payload release → src/release.ts:2 payload.db.migrate())')
})

test('junk: a script file that node, tsx or bun runs in the build is followed, and a wrapper given the command', async () => {
  const config = ['export default buildConfig({})']
  const cases: [string, string][] = [
    ['tsx --tsconfig tsconfig.json scripts/deploy.ts && next build', 'tsx scripts/deploy.ts → scripts/deploy.ts:3 payload.db.migrate()'],
    ['node --import tsx scripts/deploy.ts', 'node scripts/deploy.ts → scripts/deploy.ts:3 payload.db.migrate()'],
    ['bun run scripts/deploy.ts', 'bun scripts/deploy.ts → scripts/deploy.ts:3 payload.db.migrate()'],
  ]
  for (const [ci, steps] of cases) {
    const outcome = await run(site({ ci }, config, { 'scripts/deploy.ts': migrates }))
    expect(outcome.evidence).toContain(`runs in the deploy build (package.json "ci" → ${steps})`)
  }
  const wrapper = await run(
    site({ ci: 'node scripts/locked.mjs payload migrate' }, config, { 'scripts/locked.mjs': 'spawn(process.argv[2], process.argv.slice(3))\n' }),
  )
  expect(wrapper.evidence).toContain('runs in the deploy build (package.json "ci")')
})

test('junk: payload migrate behind any wrapper, a secrets runner, a shell or a subshell still counts', async () => {
  const config = ['export default buildConfig({})']
  const commands = [
    'doppler run -- payload migrate && next build',
    'op run --env-file=.env -- payload migrate',
    'infisical run --env=prod -- payload migrate',
    'dotenvx run -f .env -- payload migrate',
    'env-cmd -f .env payload migrate',
    'with-env payload migrate',
    "sh -c 'payload migrate' && next build",
    "bash -c 'payload migrate'",
    "concurrently 'payload migrate' 'next build'",
  ]
  for (const ci of commands) expect((await run(site({ ci }, config))).evidence).toContain('runs in the deploy build (package.json "ci")')
  // a subshell's words are still read for bin keys
  const subshell = await run(
    site({ ci: '(cd . && payload build-db)' }, ["export default buildConfig({ bin: [{ key: 'build-db', scriptPath: path.resolve(dirname, 'run.ts') }] })"], {
      'src/run.ts': migrates,
    }),
  )
  expect(subshell.evidence).toContain('→ payload build-db → src/run.ts:3 payload.db.migrate())')
})

test("junk: Bun's $ imported from 'bun' and child_process required inline are shell-outs", async () => {
  const bin = ["export default buildConfig({ bin: [{ key: 'release', scriptPath: path.resolve(dirname, 'release.ts') }] })"]
  const bodies: [string, string][] = [
    ["import { $ } from 'bun'\nexport const script = async () => {\n  await $`pnpm exec payload migrate`\n}\n", 'src/release.ts:3 $``'],
    ["export const script = () => require('node:child_process').execSync('pnpm exec payload migrate', { stdio: 'inherit' })\n", 'src/release.ts:1 execSync()'],
  ]
  for (const [body, step] of bodies) {
    const outcome = await run(site({ ci: 'payload release' }, bin, { 'src/release.ts': body }))
    expect(outcome.evidence).toContain(`→ payload release → ${step} → pnpm exec payload migrate)`)
  }
})
