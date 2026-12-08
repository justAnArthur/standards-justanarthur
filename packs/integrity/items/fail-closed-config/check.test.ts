import { expect, test } from 'bun:test'
import { nextApp, runner } from '../../fixture.ts'
import check, { silentDefaults, springDefaults, storageFallbacks } from './check.ts'

const run = runner(check)

test('a zod schema that throws, defaults on settings that may default, and a storage switch that is on in every deployment pass', async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { zod: '^4.1.0', '@justanarthur/payload-storage-openinary': '0.1.1' } }),
    'lib/env.ts': [
      "import { z } from 'zod'",
      'const schema = z.object({',
      '  PAYLOAD_SECRET: z.string().min(32),',
      '  POSTGRES_URL: z.url(),',
      '  CACHE_TTL_SECONDS: z.coerce.number().default(300),',
      '})',
      'export const env = schema.parse(process.env)',
    ].join('\n'),
    'lib/url.ts':
      "export const port = process.env.PORT ?? '3000'\nexport const origin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : (process.env.VERCEL_URL ?? '')\n",
    'plugins/storage.ts': [
      "import { openinaryStorage } from '@justanarthur/payload-storage-openinary'",
      "import { env } from '@/lib/env'",
      'export const storagePlugins = [',
      '  openinaryStorage({',
      '    collections: { media: true },',
      '    enabled: Boolean(env().VERCEL || env().OPENINARY_URL),',
      '  }),',
      ']',
    ].join('\n'),
    'playwright.config.ts': "export default { use: { baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000' } }\n",
    'tests/unit/env.test.ts': "process.env.PAYLOAD_SECRET = process.env.PAYLOAD_SECRET ?? 'test-secret'\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no required setting defaults silently in 3 source files' })
})

test('secrets that default to empty, a database URL that defaults to localhost, and storage only when its bucket is set fail', async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { '@payloadcms/storage-s3': '3.92.0' } }),
    'payload.config.ts': [
      "import { buildConfig } from 'payload'",
      'export default buildConfig({',
      "  secret: process.env.PAYLOAD_SECRET ?? '',",
      "  db: postgresAdapter({ pool: { connectionString: process.env.DATABASE_URL || 'postgres://localhost:5432/www' } }),",
      '})',
    ].join('\n'),
    'plugins/index.ts': [
      "import { s3Storage } from '@payloadcms/storage-s3'",
      'export const plugins = [',
      '  ...(process.env.S3_BUCKET ? [',
      '    s3Storage({',
      '      collections: { media: { disableLocalStorage: true } },',
      '      bucket: process.env.S3_BUCKET!,',
      '    })',
      '  ] : [])',
      ']',
    ].join('\n'),
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      "4 settings defaulting silently instead of failing: payload.config.ts:3 PAYLOAD_SECRET ?? ''; payload.config.ts:4 DATABASE_URL || 'postgres://localhost:5432/www'; plugins/index.ts:6 S3_BUCKET ! (non-null assertion); plugins/index.ts:4 s3Storage(…) only when process.env.S3_BUCKET (uploads fall back to the server's disk)",
  })
})

test('junk: a placeholder secret, a template-literal default and env() reads through a schema that made them optional fail', () => {
  expect(
    silentDefaults(["const a = process.env.API_KEY ?? 'changeme'", 'const b = env.OPENINARY_API_KEY || ``', "const c = env().RESEND_TOKEN ?? ' '"].join('\n')),
  ).toEqual([":1 API_KEY ?? 'changeme'", ":2 OPENINARY_API_KEY || ''", ":3 RESEND_TOKEN ?? ' '"])
})

test('Spring credentials with an empty or fixed default fail; a URL with a local default does not', () => {
  const yml = [
    'spring:',
    '  datasource:',
    '    url: ${DB_URL:jdbc:postgresql://localhost:5432/app}',
    '    password: ${DB_PASSWORD:}',
    'app:',
    '  jwt:',
    '    secret: ${JWT_SECRET:dev-secret}',
  ].join('\n')
  expect(springDefaults(yml)).toEqual([
    ':4 spring.datasource.password: ${DB_PASSWORD:} defaults to empty',
    ':7 app.jwt.secret: ${JWT_SECRET:dev-secret} defaults to "dev-secret"',
  ])
})

test('a storage adapter switched off by its token falls back to disk', () => {
  const text =
    "import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'\nvercelBlobStorage({\n  enabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN),\n  collections: { media: true },\n})\n"
  expect(storageFallbacks(text)).toEqual([':3 vercelBlobStorage({ enabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN) })'])
})

test('the Spring config of a backend is read too', async () => {
  const outcome = await run({ 'src/main/resources/application-prod.yml': 'spring:\n  mail:\n    password: ${MAIL_PASSWORD:}\n' })
  expect(outcome.evidence).toBe(
    '1 setting defaulting silently instead of failing: src/main/resources/application-prod.yml:3 spring.mail.password: ${MAIL_PASSWORD:} defaults to empty',
  )
})

test('junk: destructuring defaults, a constant fallback, as string, String(), a non-null assertion and a ternary fail', () => {
  const text = [
    "const { PAYLOAD_SECRET = '', PORT = '3000' } = process.env",
    "const DEFAULT_KEY = 'dev'",
    'const a = process.env.RESEND_API_KEY ?? DEFAULT_KEY',
    'const b = process.env.OPENINARY_API_KEY as string',
    'const c = String(process.env.CRON_SECRET)',
    'const d = process.env.S3_BUCKET!',
    "const e = process.env.BLOB_READ_WRITE_TOKEN ? process.env.BLOB_READ_WRITE_TOKEN : ''",
    "const f = `${process.env.SMTP_PASSWORD ?? ''}`",
  ].join('\n')
  expect(silentDefaults(text)).toEqual([
    ":1 PAYLOAD_SECRET = '' (destructuring default)",
    ':3 RESEND_API_KEY ?? DEFAULT_KEY',
    ':4 OPENINARY_API_KEY as string',
    ':5 CRON_SECRET String(…)',
    ':6 S3_BUCKET ! (non-null assertion)',
    ":7 BLOB_READ_WRITE_TOKEN ? … : ''",
    ":8 SMTP_PASSWORD ?? ''",
  ])
})

test('public values, platform variables, a chain to another variable and text in strings are not judged', () => {
  const text = [
    "const url = process.env.NEXT_PUBLIC_SERVER_URL ?? 'http://localhost:3000'",
    "const site = process.env.SITE_URL || ''",
    "const key = process.env.OPENAI_API_KEY ?? process.env.OPENAI_KEY ?? requireEnv('OPENAI_KEY')",
    "const doc = 'write process.env.PAYLOAD_SECRET ?? \\'\\' and it fails'",
    "const host = process.env.VERCEL_URL ?? ''",
  ].join('\n')
  expect(silentDefaults(text)).toEqual([])
})

test('junk: a storage switch negated or hoisted into a variable still fails; one on in every deployment passes', () => {
  const negated =
    "import { vercelBlobStorage } from '@payloadcms/storage-vercel-blob'\nvercelBlobStorage({\n  enabled: !process.env.VERCEL,\n  collections: { media: true },\n})\n"
  expect(storageFallbacks(negated)).toEqual([':3 vercelBlobStorage({ enabled: !process.env.VERCEL })'])
  const hoistedSwitch = [
    "import { s3Storage } from '@payloadcms/storage-s3'",
    'const useS3 = Boolean(process.env.S3_BUCKET)',
    'const options = { collections: { media: true }, enabled: useS3 }',
    'export const plugins = [s3Storage(options)]',
    'export const guarded = [...(useS3 ? [s3Storage({ collections: { media: true } })] : [])]',
  ].join('\n')
  expect(storageFallbacks(hoistedSwitch)).toEqual([':3 s3Storage({ enabled: useS3 })', ':5 s3Storage(…) only when useS3'])
  const deployed =
    "import { s3Storage } from '@payloadcms/storage-s3'\nconst onDeploy = Boolean(env.VERCEL || env.S3_BUCKET)\ns3Storage({ enabled: onDeploy, collections: { media: true } })\n"
  expect(storageFallbacks(deployed)).toEqual([])
})
