import { expect, test } from 'bun:test'
import { dbUrl, nextApp, runner } from '../../fixture.ts'
import check, { unverified } from './check.ts'

const run = runner(check)

test('verified connections pass: rejectUnauthorized true, verify-full, and a test that talks to a self-signed server', async () => {
  const outcome = await run({
    'package.json': nextApp(),
    'payload.config.ts': [
      'export default buildConfig({',
      '  db: postgresAdapter({',
      '    pool: { connectionString: env.POSTGRES_URL, ssl: { rejectUnauthorized: true, ca: env.POSTGRES_CA } },',
      '  }),',
      '})',
    ].join('\n'),
    '.env.example': `# Supabase pooler, checked against its CA\nPOSTGRES_URL=${dbUrl('postgresql', 'pooler.example.com:6543', '/postgres?sslmode=verify-full')}\n`,
    'tests/tls.test.ts': "connect({ host: 'localhost', port: 8443, rejectUnauthorized: false })\n",
    'docs/database.md': 'Never set sslmode=require: it does not check the certificate.\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no code or config in 3 files turns certificate verification off' })
})

test('unverified connections fail: rejectUnauthorized false, sslmode=require in the env example, and a whole process with checks off', async () => {
  const outcome = await run({
    'package.json': nextApp(),
    'payload.config.ts':
      'export default buildConfig({\n  db: postgresAdapter({ pool: { connectionString, ...(needsSsl(url) && { ssl: { rejectUnauthorized: false } }) } }),\n})\n',
    '.env.example': `POSTGRES_URL=${dbUrl('postgres', 'db.example.net:5432', '/www?sslmode=require', 'user', ['pass', 'word'].join(''))}\n`,
    Dockerfile: 'FROM node:22-alpine\nENV NODE_TLS_REJECT_UNAUTHORIZED 0\nCMD ["node", "server.js"]\n',
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toStartWith('3 connections not verifying the certificate: ')
  for (const hit of [
    ".env.example:1 sslmode=require: libpq, psql and node-postgres 9 don't check the certificate (node-postgres 8 reads it as verify-full unless uselibpqcompat is on): write verify-full (POSTGRES_URL=postgres://…@db.example.net:5432/www?sslmode=require)",
    'Dockerfile:2 turns certificate checks off for the whole process (ENV NODE_TLS_REJECT_UNAUTHORIZED 0)',
    'payload.config.ts:2 accepts any certificate',
  ])
    expect(outcome.evidence).toContain(hit)
})

test('junk: switching checks off from a setting, a dev script, or libpq compatibility still fails', () => {
  expect(unverified('src/db.ts', "export const ssl = { rejectUnauthorized: process.env.NODE_ENV === 'production' }\n")).toEqual([
    ":1 lets a setting switch certificate checks off (export const ssl = { rejectUnauthorized: process.env.NODE_ENV === 'production' })",
  ])
  expect(unverified('package.json', '{ "scripts": { "dev": "NODE_TLS_REJECT_UNAUTHORIZED=0 next dev" } }')).toHaveLength(1)
  expect(unverified('src/utilities/databaseUrl.ts', "if (mode === 'require') url.searchParams.set('uselibpqcompat', 'true')\n")).toHaveLength(1)
  expect(unverified('src/db.ts', "export const sql = postgres(env.DATABASE_URL, { ssl: 'require' })\n")).toHaveLength(1)
})

test('a comment about a setting is not the setting, and a URL that names its root certificate is verified', () => {
  expect(unverified('src/db.ts', '// never use rejectUnauthorized: false here\nconst ok = true\n')).toEqual([])
  expect(
    unverified('standards/item.yml', 'why: >-\n  no `rejectUnauthorized: false` and no `sslmode=require`\n# NODE_TLS_REJECT_UNAUTHORIZED=0 was here\n'),
  ).toEqual([])
  expect(unverified('.env.example', 'DATABASE_URL=postgres://db.example.net/app?sslmode=require&sslrootcert=/etc/ssl/rds.pem\n')).toEqual([])
})

test('junk: a root certificate named elsewhere on the line, not in the URL, does not exempt require', () => {
  expect(unverified('src/db.ts', "const url = 'postgres://db.example.net/x?sslmode=require'; const hint = 'sslrootcert=/etc/ca.pem'\n")).toHaveLength(1)
  expect(unverified('src/db.ts', "const url = 'postgres://db.example.net/x?sslmode=require&sslrootcert=/etc/ca.pem'\n")).toEqual([])
})

test('junk: plain text to a remote database fails; to the local machine or a compose service it passes', () => {
  expect(unverified('.env.example', 'DATABASE_URL=postgres://app@db.example.net:5432/app?sslmode=disable\n')).toEqual([
    ':1 connects to db.example.net without TLS (sslmode=disable)',
  ])
  expect(unverified('src/db.ts', 'export const pool = new Pool({ connectionString: env.DATABASE_URL, ssl: false })\n')).toEqual([
    ':1 connects without TLS (export const pool = new Pool({ connectionString: env.DATABASE_URL, ssl: false }))',
  ])
  expect(
    unverified(
      '.env.example',
      'DATABASE_URL=postgres://postgres@localhost:5432/app?sslmode=disable\nDOCKER_URL=postgres://postgres@db:5432/app?sslmode=disable\n',
    ),
  ).toEqual([])
  expect(unverified('src/db.ts', "const local = { host: 'localhost', ssl: false }\n")).toEqual([])
})

test('reads code and config a deployment runs: not tests, stories, scripts, dependencies or lockfiles', async () => {
  const off = 'ssl:\n  rejectUnauthorized: false\n'
  const outcome = await run({
    'package.json': nextApp(),
    'config/app.yml': off,
    'pnpm-lock.yaml': "lockfileVersion: '9.0'\n# rejectUnauthorized: false\n",
    'scripts/seed.yml': off,
    'src/a.stories.ts': 'connect({ rejectUnauthorized: false })\n',
    'node_modules/x/package.json': '{ "config": { "strict-ssl": false } }\n',
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toStartWith('1 connection not verifying the certificate: config/app.yml:')
})
