import { expect, test } from 'bun:test'
import { nextApp, pkg, runner } from '../../fixture.ts'
import check, { instanceLimits } from './check.ts'

const run = runner(check)

/** The limiter infinity-forwarding-www had before the firewall took over: hits per IP in a module-level Map. */
const rateLimit = [
  "import { env } from '@/lib/env'",
  '/** Lookups per IP per minute. */',
  'const hits = new Map<string, number[]>();',
  '',
  'export function clientIp(headers: Headers): string {',
  "  return headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip') || 'unknown'",
  '}',
  '',
  'export function allow(ip: string): boolean {',
  '  const now = Date.now()',
  '  const list = (hits.get(ip) ?? []).filter((t) => t > now - 60_000)',
  '  if (list.length >= Number(env().RATE_LIMIT_PER_MIN ?? 20)) return false',
  '  hits.set(ip, [...list, now])',
  '  return true',
  '}',
].join('\n')

test('a TTL cache of upstream answers, lookup tables and a limiter in a non-serverless package pass', async () => {
  const outcome = await run({
    'package.json': nextApp(),
    'modules/tracking/lib/cache.ts':
      'type Entry<T> = { value: T; expires: number }\nconst store = new Map<string, Entry<unknown>>()\nexport const cacheGet = (key: string) => store.get(key)\n',
    'lib/wordpress/html.ts': "const BLOCK = new Set(['P', 'H1', 'H2', 'UL', 'OL'])\nexport const isBlock = (tag: string) => BLOCK.has(tag)\n",
    'lib/proxy/notFound.ts': 'const tables = new Map<string, string>()\nexport const table = (host: string) => tables.get(host)\n',
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'no module-level rate limiter or attempt counter in 3 source files of www' })
  const worker = await run({
    'package.json': pkg({ name: 'worker', dependencies: { bullmq: '5' } }),
    'src/limiter.ts': 'const attempts = new Map<string, number>()\n',
  })
  expect(worker.state).toBe('na')
})

test('a per-IP limiter in a Map fails, with its file and line', async () => {
  const outcome = await run({ 'package.json': nextApp(), 'modules/tracking/lib/rateLimit.ts': rateLimit })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: "1 limit kept in one function instance's memory: modules/tracking/lib/rateLimit.ts:3 const hits = new Map<string, number[]>();",
  })
})

test('junk: the same Map renamed to store, or parked on globalThis, still fails', () => {
  const renamed = rateLimit.replace(/\bhits\b/g, 'store')
  expect(instanceLimits(`${renamed}\nexport const tooMany = () => new Response('Too many requests', { status: 429 })\n`)).toEqual([
    ':3 const store = new Map<string, number[]>();',
  ])
  expect(instanceLimits('globalThis.loginAttempts ??= new Map<string, number>()\n')).toEqual([':1 globalThis.loginAttempts ??= new Map<string, number>()'])
})

test('junk: an object, a class-static Map and a Map made later still fail', () => {
  expect(
    instanceLimits('const attempts: Record<string, number> = {}\nexport const fail = (email: string) => { attempts[email] = (attempts[email] ?? 0) + 1 }\n'),
  ).toEqual([':1 const attempts: Record<string, number> = {}'])
  expect(
    instanceLimits(
      'export class Guard {\n  static seen = new Map<string, number>()\n  hit(ip: string) { Guard.seen.set(ip, (Guard.seen.get(ip) ?? 0) + 1) }\n}\n',
    ),
  ).toEqual([':2 static seen = new Map<string, number>()'])
  expect(
    instanceLimits('let windows: Map<string, number[]>\nexport function allow(ip: string) {\n  windows ??= new Map()\n  windows.set(ip, [Date.now()])\n}\n'),
  ).toEqual([':1 let windows: Map<string, number[]>'])
})

test('lookup Sets and maps keyed by something other than a client pass', () => {
  expect(
    instanceLimits(
      "const BLOCK = new Set(['P', 'H1'])\nconst renamed = new Map([['a', 'b']])\nconst memo = new Map<string, string>()\nexport const get = (slug: string) => memo.get(slug)\n",
    ),
  ).toEqual([])
})
