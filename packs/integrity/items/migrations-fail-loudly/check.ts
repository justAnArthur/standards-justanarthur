import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { closingIn, lineAt, migrationsOf, nestedFunctions, readsEnv, scrub, upBody } from '../../integrity.ts'

/** A condition on the deployment rather than the data: an environment variable or the platform. */
const DEPLOYMENT = /\b(VERCEL|VERCEL_ENV|NODE_ENV|CI)\b/

/**
 * A missing setting: the Payload config's own settings (`!payload.config.upload?.adapter`), or a value named like a
 * credential or a storage target (`!s3Bucket`, `!apiToken`). A document's field (`!global.config`) is data.
 */
const MISSING_SETTING = /!\s*\(?\s*(?:req\.)?payload\.config\b|!\s*[\w$.?]*?\b\w*(Secret|Token|ApiKey|Bucket|Adapter|Credentials)\b/

/** What a guard stops on, or undefined when it is about the data. */
function reasonOf(condition: string) {
  if (readsEnv(condition) || DEPLOYMENT.test(condition)) return 'on the environment'
  if (MISSING_SETTING.test(condition)) return 'on a missing setting'
  return undefined
}

/** A previews-only skip in a Drizzle migrator: previews must not migrate the shared database. */
const PREVIEW_SKIP = /VERCEL_ENV\s*(===?\s*['"]preview['"]|!==?\s*['"]production['"])/

/** A branch that skips: logging aside, a bare `return` (nothing returned), or `process.exit(0)`. `return work()` does the work. */
const SKIPS =
  /^\s*\{?\s*(?:(?:console|payload\.logger|req\.payload\.logger|logger|log)\b[^;\n]*[;\n]\s*)*(return(?:\s+(?:void\s+[^;\n]*|undefined))?\s*(?:[;}\n]|$)|process\.exit\(\s*0?\s*\))/

/** Writes: the local API's, Drizzle's, or SQL that changes rows or the schema. */
const WRITES =
  /\bpayload\.(create|update|updateGlobal|delete|duplicate)\s*\(|\b(?:db|tx|trx)\.(insert|update|delete|execute)\s*\(|\b(UPDATE|INSERT|ALTER|CREATE|DROP|DELETE)\b/i

/** Work a migration does: awaits, the local API, SQL. */
const WORK = /\bawait\b|\bpayload\.\w+\(|\bdb\.\w+\(|\bsql`/

/**
 * Each place a migration stops or skips its work quietly, as `:line what`: in a Payload migration's `up` (or a Drizzle
 * migrator), outside callbacks: an early return on the environment or a missing setting; the work wrapped in
 * `if (<env>) { … }` with no `else` that throws; a `catch` that doesn't rethrow; an `up` that returns before doing
 * anything. A Drizzle migrator may skip previews (`VERCEL_ENV === 'preview'`).
 */
export function earlyExits(text: string, kind: 'payload' | 'drizzle'): string[] {
  const { code, uncommented } = scrub(text)
  const body = kind === 'payload' ? upBody(code) : [0, code.length - 1]
  if (!body) return []
  const [from, to] = body as [number, number]
  const found: string[] = []
  const prefix = kind === 'payload' ? 'up() ' : ''
  if (kind === 'payload' && /^\{\s*return\s*[;}\n]/.test(code.slice(from, to))) found.push(`:${lineAt(code, from)} up() returns before doing anything`)
  const nested = nestedFunctions(code, from, to)
  const outside = (at: number) => !nested.some(([start, end]) => at > start && at < end)
  for (const match of code.slice(from, to).matchAll(/\bif\s*\(/g)) {
    const at = from + (match.index ?? 0)
    if (!outside(at)) continue
    const open = at + match[0].length - 1
    const close = closingIn(code, open)
    if (close < 0) continue
    const condition = uncommented
      .slice(open + 1, close)
      .replace(/\s+/g, ' ')
      .trim()
    const reason = reasonOf(condition)
    if (!reason || (kind === 'drizzle' && PREVIEW_SKIP.test(condition))) continue
    const branch = code.slice(close + 1, close + 400)
    const skip = branch.match(SKIPS)
    if (skip) {
      found.push(`:${lineAt(code, at)} ${prefix}${skip[1]?.startsWith('return') ? 'returns' : 'exits'} early ${reason} (if (${condition.slice(0, 60)}))`)
      continue
    }
    // `if (process.env.S3_BUCKET) { …the work… }` with no else: without the variable the migration does nothing
    const brace = code.slice(close + 1).match(/^\s*\{/)
    if (!brace) continue
    const blockOpen = close + 1 + brace[0].length - 1
    const blockClose = closingIn(code, blockOpen)
    // a negated condition (`if (!process.env.S3_BUCKET) { …read from disk… }`) is a fallback, not the work skipped
    if (blockClose < 0 || /^!/.test(condition) || !WORK.test(code.slice(blockOpen, blockClose))) continue
    if (/^\s*else\b/.test(code.slice(blockClose + 1))) continue
    found.push(`:${lineAt(code, at)} ${prefix}does its work only ${reason.replace('on ', 'given ')} (if (${condition.slice(0, 60)}) with no else that throws)`)
  }
  // `process.env.X && (await work())`: the work runs only when the variable is set (a negated one is a fallback)
  // found from each `&& await` back to its statement's start: a linear scan, whatever the line length
  for (const match of code.slice(from, to).matchAll(/&&\s*\(?\s*await\b/g)) {
    const end = from + (match.index ?? 0)
    let start = end
    while (start > from && !';{}\n'.includes(code[start - 1] as string)) start--
    const at = start + (code.slice(start, end).length - code.slice(start, end).trimStart().length)
    const condition = uncommented.slice(at, end).trim()
    if (!outside(at) || /^(if|while|return|const|let|var)\b/.test(condition) || /^!/.test(condition) || !reasonOf(condition)) continue
    if (kind === 'drizzle' && PREVIEW_SKIP.test(condition)) continue
    found.push(`:${lineAt(code, at)} ${prefix}does its work only ${reasonOf(condition)!.replace('on ', 'given ')} (${condition.slice(0, 60)} && await …)`)
  }
  // `payload.update(…).catch(() => {})`: the write's failure is dropped, wherever it is
  for (const match of code.slice(from, to).matchAll(/\.catch\s*\(/g)) {
    const at = from + (match.index ?? 0)
    const open = at + match[0].length - 1
    const close = closingIn(code, open)
    // the call `.catch` hangs on: back from its `)` to the matching `(`, then the callee before it
    let depth = 0
    let paren = -1
    for (let i = at - 1; i > from; i--) {
      if (code[i] === ')') depth++
      else if (code[i] === '(' && --depth === 0) {
        paren = i
        break
      }
    }
    const callee = paren < 0 ? '' : uncommented.slice(uncommented.lastIndexOf('\n', paren) + 1, paren + 1)
    if (close < 0 || !WRITES.test(callee) || /\bthrow\b|Promise\.reject/.test(code.slice(open, close))) continue
    found.push(`:${lineAt(code, at)} ${prefix}drops a failed write with .catch() that doesn't rethrow`)
  }
  // `try { …a write… } catch { log }`: the write's error is swallowed and the migration recorded as applied (a read
  // that falls back, `try { doc = await payload.findGlobal(…) } catch { doc = null }`, is not a write)
  for (const match of code.slice(from, to).matchAll(/\btry\s*\{/g)) {
    const at = from + (match.index ?? 0)
    if (!outside(at)) continue
    const tryOpen = at + match[0].length - 1
    const tryClose = closingIn(code, tryOpen)
    const handler = tryClose < 0 ? null : code.slice(tryClose + 1).match(/^\s*catch\s*(\([^)]*\))?\s*\{/)
    if (!handler || !WRITES.test(uncommented.slice(tryOpen, tryClose))) continue
    const open = tryClose + 1 + handler[0].length - 1
    const close = closingIn(code, open)
    if (close < 0 || /\bthrow\b|process\.exit\(\s*[1-9]/.test(code.slice(open, close))) continue
    found.push(`:${lineAt(code, open)} ${prefix}catches a failed write without rethrowing it`)
  }
  return found
}

/**
 * A migration that can't run fails: it throws, so the deploy stops and says why. A Payload migration's `up` (or a
 * Drizzle migrator script) that returns early on the environment or a missing setting (`if (process.env.VERCEL)
 * return`, `if (!process.env.S3_BUCKET) return`) is recorded as applied, and the change it was for never happens on that
 * database.
 */
export default function migrationsFailLoudly(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const migrations = await migrationsOf(co)
    if (migrations.length === 0) return { na: `no Payload migrations or Drizzle migrator in ${co.where}` }
    const hits = migrations.flatMap(migration => earlyExits(migration.text, migration.kind).map(hit => `${migration.path}${hit}`))
    if (hits.length) return { fail: `${plural(hits.length, 'early exit')} in migrations instead of a throw: ${listed(hits)}` }
    return { pass: `${plural(migrations.length, 'migration')}, none skipping on the environment or a missing setting` }
  })
}
