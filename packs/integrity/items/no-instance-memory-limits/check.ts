import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'
import { isServerless, lineAt, ownerOf, packagesOf, scrub, snippet } from '../../integrity.ts'

/** Module-level stores, each with its name and kind: a Map or LRU, a Set, or a plain object used as a map. */
const STORES: [RegExp, 'map' | 'set' | 'object'][] = [
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]*)?=\s*new\s+(?:Map|LRUCache|LRU)\b/gm, 'map'],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]*)?=\s*new\s+Set\b/gm, 'set'],
  [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]*)?=\s*(?:\{\s*\}|Object\.create\(\s*null\s*\))/gm, 'object'],
  // `class Limiter { static hits = new Map() }`
  [
    /^\s*(?:private\s+|public\s+|protected\s+)?static\s+(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=\n]*)?=\s*(?:new\s+(?:Map|LRUCache|LRU)\b|\{\s*\})/gm,
    'map',
  ],
  // `globalThis.loginAttempts ??= new Map()`
  [/^\s*(?:\(\s*)?(?:globalThis|global)(?:\s+as\s+[^)]*\))?\.([A-Za-z_$][\w$]*)\s*(?:\?\?=|=)\s*(?:[^;\n]*\?\?\s*)?new\s+(?:Map|LRUCache|LRU)\b/gm, 'map'],
]

/** `let hits: Map<string, number>` at module level, made later (`hits ??= new Map()` inside a function). */
const LATE = /^(?:export\s+)?let\s+([A-Za-z_$][\w$]*)\s*(?::\s*(?:Map|Record|LRUCache)\b[^=;\n]*)?\s*;?\s*$/gm

/** Names that say what the store counts: requests, attempts, hits per client. */
const LIMIT_NAME = /rate|limit|throttl|attempt|hits|lockout|banned|blocked|requests?(per|by|count|log)|counter|quota/i

/** Keys that name a client: an IP address, a user or an account. */
const CLIENT_KEY = String.raw`(?:ip|clientIp|ipAddress|address|remoteAddress|user|userId|email|account|accountId|session|sessionId|identifier|clientId)\b`

/** A file that limits clients: it answers 429 or says it is rate limiting. */
const LIMITS = /\b429\b|rate.?limit|too many requests|throttl/i

/** Each module-level store in `text` that holds a per-instance limit or counter, as `:line code`. */
export function instanceLimits(text: string): string[] {
  const { code } = scrub(text)
  const found = new Map<number, string>()
  const judge = (name: string, kind: 'map' | 'set' | 'object', index: number) => {
    const named = LIMIT_NAME.test(name)
    const escaped = name.replace(/\$/g, '\\$')
    // used as a counter keyed by a client: `hits.set(ip, …)`, `attempts[email] = …`, `store.get(userId)`
    const keyed = new RegExp(`\\b${escaped}\\s*(?:\\.(?:get|set|has|delete)\\(\\s*|\\[\\s*)(?:[\\w$.]*\\.)?${CLIENT_KEY}`).test(code)
    const counts = LIMITS.test(text) || /Date\.now\(\)|\+\s*1\b|\+\+/.test(code)
    if (kind === 'set' ? !named : !(named || (keyed && counts))) return
    const line = lineAt(code, index)
    found.set(line, `:${line} ${snippet(text, line, 70)}`)
  }
  for (const [pattern, kind] of STORES) for (const match of code.matchAll(pattern)) judge(match[1] as string, kind, match.index ?? 0)
  for (const match of code.matchAll(LATE)) {
    const name = match[1] as string
    if (new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\s*(?:\\?\\?=|=)\\s*(?:new\\s+(?:Map|LRUCache|LRU)\\b|\\{\\s*\\})`).test(code))
      judge(name, 'map', match.index ?? 0)
  }
  return [...found.entries()].sort(([a], [b]) => a - b).map(([, hit]) => hit)
}

/**
 * A serverless app (Next.js, or anything deployed to Vercel, Netlify or Cloudflare) doesn't count requests in a
 * module-level `Map`: each function instance has its own, cold starts empty it, and a client spread over instances is
 * never limited. Rate limits go to the platform's firewall (a WAF rule) or a store every instance shares.
 */
export default function noInstanceMemoryLimits(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const packages = await packagesOf(co)
    const serverless = packages.filter(pkg => isServerless(pkg, co.files))
    if (serverless.length === 0) return { na: `no serverless app (Next.js, Vercel, Netlify, Cloudflare) in ${co.where}` }
    const files = co.files.filter(path => {
      const owner = ownerOf(path, packages)
      return isDeployed(path) && owner !== undefined && serverless.includes(owner)
    })
    const hits: string[] = []
    for (const path of files) {
      const text = await co.read(path)
      if (text && /new\s+(Map|Set|LRU)|=\s*\{\s*\}|Object\.create/.test(text)) hits.push(...instanceLimits(text).map(hit => `${path}${hit}`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'limit')} kept in one function instance's memory: ${listed(hits)}` }
    return {
      pass: `no module-level rate limiter or attempt counter in ${plural(files.length, 'source file')} of ${serverless.map(pkg => pkg.name).join(', ')}`,
    }
  })
}
