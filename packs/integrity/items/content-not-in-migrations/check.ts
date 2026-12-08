import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, closingIn, inRepo, lineAt, listed, migrationsOf, ownerOf, type Package, packagesOf, plural, scrub } from '../../integrity.ts'

/** Writes of documents: Payload's local API, Drizzle's query builder (`db.insert(`, `tx.update(t).set(`), or SQL that changes rows, any case. */
const WRITE =
  /\b(?:req\.)?payload\.(create|update|updateGlobal|duplicate|delete)\s*\(|\b(?:db|tx|trx)\.(insert|update)\s*\(|\b(UPDATE\s+\S+\s+SET|INSERT\s+INTO)\b/gi

/** Writes that skip Payload's validation and hooks: raw SQL or Drizzle on the tables. */
const RAW_WRITE = /\b(UPDATE\s+\S+\s+SET|INSERT\s+INTO)\b|\b(?:db|tx|trx)\.(insert|update)\s*\(/i

/** Local API calls told to skip checks: no verification email, or access overridden on a draft, which skips required fields. */
const SKIPS_VALIDATION =
  /\bdisableVerificationEmail\s*:\s*true\b|\b(skipValidation|disableValidation)\s*:\s*true\b|\bvalidate\s*:\s*false\b|\boverrideAccess\s*:\s*true\b[^)]{0,400}\bdraft\s*:\s*true\b|\bdraft\s*:\s*true\b[^)]{0,400}\boverrideAccess\s*:\s*true\b/

/** Updates: the writes that can overwrite what an editor changed. */
const UPDATE = /\bpayload\.(update|updateGlobal)\s*\(|\bUPDATE\s+\S+\s+SET\b|\b(?:db|tx|trx)\.update\s*\(/gi

/**
 * A guard that keeps editors' changes: the write applies only while the current value is still the one seeded before
 * (`WHERE "role" = ${SEEDED}`, `where: { title: { equals: OLD } }`, `if (doc.title !== PREVIOUS) continue`).
 */
const KEEPS_EDITS = new RegExp(
  [
    // SQL: `WHERE "role" = ${SEEDED}`, `WHERE ${col} = ${from}`
    String.raw`=\s*\$\{\s*(?:[A-Z][A-Z0-9_]{2,}|[\w$.]*\b(?:[sS]eeded|[pP]revious|[bB]efore|[oO]ld|[oO]riginal|[fF]rom)\w*)\s*\}`,
    // local API: `where: { title: { equals: OLD_TITLE } }`
    String.raw`\bequals\s*:\s*(?:[A-Z][A-Z0-9_]{2,}|[\w$.]*\b(?:[sS]eeded|[pP]revious|[bB]efore|[oO]ld|[oO]riginal)\w*)`,
    // code: `if (doc.title !== SEEDED) continue`
    String.raw`[!=]==\s*(?:[A-Z][A-Z0-9_]{2,}\b|[\w$.]*\b(?:[sS]eeded|[pP]revious|[bB]efore|[oO]ld|[oO]riginal)\w*)`,
    String.raw`(?:\b[A-Z][A-Z0-9_]{2,}|\b\w*(?:[sS]eeded|[pP]revious|[bB]efore|[oO]ld|[oO]riginal)\w*)\s*[!=]==`,
  ].join('|'),
)

/** A check of what exists before creating: a create that runs twice, or on a database an editor filled, doesn't duplicate. */
const CHECKS_EXISTING = /\bpayload\.(find|findByID|findGlobal|count)\s*\(|\b(?:db|tx|trx)\.(select|query)\b/

/** A query in SQL: a `select` at the start of a sql template or an execute call's string, not the word in copy. */
const SQL_SELECT = /\bsql(?:\.raw\()?\s*`\s*select\b|\.(?:execute|query)\(\s*['"`]\s*select\b/i

/** String literals, as written: quotes, double quotes and templates. */
const LITERAL = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g

/** SQL and code inside a string are not copy. */
const NOT_COPY =
  /^\W*(SELECT|UPDATE|INSERT|DELETE|CREATE|ALTER|DROP|WITH|DO|BEGIN)\b|\b(CREATE TABLE|ALTER TABLE|ADD COLUMN|REFERENCES|CONSTRAINT|ON DELETE)\b|^[\w./@-]*$/i

/** Over this many characters of copy in a migration is content, not a data fix. */
export const COPY_LIMIT = 400

/** Characters of copy (sentences a visitor reads) in the migration's string literals. */
export function copyIn(text: string) {
  const { uncommented } = scrub(text)
  let chars = 0
  for (const match of uncommented.matchAll(LITERAL)) {
    const value = match[0]
      .slice(1, -1)
      .replace(/\$\{[^}]*\}/g, ' ')
      .trim()
    if (value.length < 25 || NOT_COPY.test(value)) continue
    const words = value.match(/\p{L}{2,}/gu) ?? []
    if (words.length < 4 || words.join('').length < value.length * 0.5) continue
    chars += value.length
  }
  return chars
}

/** The first write of documents in the migration, as `:line what`. */
export function firstWrite(text: string) {
  const { uncommented } = scrub(text)
  WRITE.lastIndex = 0
  const match = WRITE.exec(uncommented)
  WRITE.lastIndex = 0
  if (!match) return undefined
  return `:${lineAt(uncommented, match.index)} ${match[0].replace(/\s+/g, ' ').replace(/\($/, '()').trim()}`
}

/** The repo's own files a migration imports by relative path (copy kept in `./copy/legal.ts` or `./pages.json`). */
async function importedCopy(co: Checkout, path: string, text: string) {
  const known = new Set(co.files)
  let chars = 0
  const files: string[] = []
  for (const match of scrub(text).uncommented.matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]|\bimport\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    const base = posix.normalize(posix.join(posix.dirname(path), (match[1] ?? match[2]) as string)).replace(/\.(m|c)?js$/, '')
    const file = [base, ...['.ts', '.tsx', '.js', '.mjs', '.json', '.md', '/index.ts', '/index.js'].map(ext => base + ext)].find(candidate =>
      known.has(candidate),
    )
    if (!file || files.includes(file)) continue
    const imported = await co.read(file)
    if (!imported) continue
    const copy = file.endsWith('.md') ? imported.replace(/\s+/g, ' ').trim().length : copyIn(imported)
    if (copy) files.push(file)
    chars += copy
  }
  return { chars, files }
}

/** Why a migration that writes content is a problem, or nothing when it guards edits, validates, and runs outside the build. */
export function problemsOf(text: string, inBuild: string | undefined) {
  const { code, uncommented } = scrub(text)
  const problems: string[] = []
  // a call in code, or an UPDATE statement in a sql template (copy that mentions `payload.update(` is neither)
  const updates = [...uncommented.matchAll(UPDATE)].filter(match => code[match.index ?? 0] === uncommented[match.index ?? 0] || /^UPDATE/i.test(match[0]))
  if (updates.length) {
    const unguarded = updates.filter(match => !guarded(code, uncommented, match.index ?? 0))
    if (unguarded.length)
      problems.push(
        `overwrites editors' changes (no guard on the previous value at :${unguarded.map(match => lineAt(uncommented, match.index ?? 0)).join(', :')})`,
      )
  } else if (!CHECKS_EXISTING.test(code) && !SQL_SELECT.test(uncommented)) problems.push('creates without checking what exists')
  if (RAW_WRITE.test(uncommented)) problems.push("writes the tables directly, past Payload's validation and hooks")
  else if (SKIPS_VALIDATION.test(uncommented)) problems.push('skips validation (disableVerificationEmail, or overrideAccess on a draft)')
  if (inBuild) problems.push(`runs in the deploy build (${inBuild})`)
  return problems
}

/**
 * Whether the write at `at` keeps editors' changes: its own arguments (a local API call's `where`, the SQL statement it
 * sits in) compare against the previous value, or an `if` just before it in the same block skips (`continue`,
 * `return`) or encloses it on that comparison. A guard elsewhere in the file protects nothing here.
 */
function guarded(code: string, uncommented: string, at: number) {
  // the statement itself: a sql template's text, or the call's parentheses
  const tick = uncommented.lastIndexOf('`', at)
  const inTemplate = code[at] !== uncommented[at]
  if (inTemplate && tick >= 0) {
    const end = uncommented.indexOf('`', at)
    if (KEEPS_EDITS.test(uncommented.slice(tick, end < 0 ? undefined : end))) return true
  } else {
    const open = code.indexOf('(', at)
    const close = open < 0 ? -1 : closingIn(code, open)
    if (close > 0 && KEEPS_EDITS.test(uncommented.slice(open, close))) return true
  }
  // an `if` on the comparison in the 600 characters before it, that skips or encloses the write
  const before = code.slice(Math.max(0, at - 600), at)
  for (const match of before.matchAll(/\bif\s*\(/g)) {
    const start = Math.max(0, at - 600) + (match.index ?? 0)
    const open = start + match[0].length - 1
    const close = closingIn(code, open)
    if (close < 0 || close > at || !KEEPS_EDITS.test(uncommented.slice(open, close + 1))) continue
    const after = code.slice(close + 1, at)
    const skips = /^\s*\{?\s*(continue|return)\b/.test(after)
    const encloses = /^\s*\{/.test(after) && closingIn(code, close + 1 + (after.match(/^\s*/)?.[0].length ?? 0)) > at
    if (skips || encloses) return true
  }
  return false
}

/** Script names that run when the app is built or deployed. */
const BUILD_SCRIPT = /^(pre|post)?(build|ci|vercel-build|deploy|postinstall)$|^(deploy|release)[:-]|[:-](deploy|release)$/

/**
 * The build or deploy script that runs Payload's migrations, if one does, following the scripts it calls (`pnpm
 * migrate:deploy` → `payload migrate`): content written there lands on whatever database the build reaches.
 */
function migratesInBuild(path: string, packages: Package[]) {
  const owner = ownerOf(path, packages)
  const scripts = (owner?.manifest.scripts ?? {}) as Record<string, string>
  const runs = (name: string, depth = 0): boolean => {
    const body = scripts[name] ?? ''
    if (/\bpayload(?:-www)?\s+migrate\b(?!:create|:status|:fresh|:down|:reset)|\bdrizzle-kit\s+migrate\b/.test(body)) return true
    if (depth > 3) return false
    return [...body.matchAll(/\b(?:pnpm(?:\s+run)?|npm\s+run|yarn(?:\s+run)?|bun\s+run)\s+([\w:.-]+)/g)].some(
      call => call[1] !== name && runs(call[1] as string, depth + 1),
    )
  }
  const name = Object.keys(scripts).find(script => BUILD_SCRIPT.test(script) && runs(script))
  return name ? `${owner?.dir === '.' ? '' : `${owner?.dir}/`}package.json "${name}"` : undefined
}

/**
 * Content in a migration is fine when it is written the way an editor would be: through the local API with
 * validation, only where the current value is still the one seeded before (so editors' changes survive), and not
 * inside the deploy build. A migration that writes copy (over 400 characters of sentences, its imported files
 * included) and overwrites without that guard, writes the tables directly, skips validation, or runs in the build
 * fails, naming each reason.
 */
export default function contentNotInMigrations(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const migrations = (await migrationsOf(co)).filter(migration => migration.kind === 'payload')
    if (migrations.length === 0) return { na: `no Payload migrations in ${co.where}` }
    const packages = await packagesOf(co)
    const hits: string[] = []
    let content = 0
    for (const migration of migrations) {
      const write = firstWrite(migration.text)
      if (!write) continue
      const imported = await importedCopy(co, migration.path, migration.text)
      const chars = copyIn(migration.text) + imported.chars
      if (chars < COPY_LIMIT) continue
      content++
      const problems = problemsOf(migration.text, migratesInBuild(migration.path, packages))
      if (problems.length) hits.push(`${migration.path}${write} (${chars.toLocaleString('en')} characters of copy): ${problems.join(', ')}`)
    }
    if (hits.length) return { fail: `${plural(hits.length, 'content migration')} not written the way an editor would: ${listed(hits)}` }
    return { pass: `${plural(migrations.length, 'migration')}, ${content} writing content: each keeps edits, validates and runs outside the build` }
  })
}
