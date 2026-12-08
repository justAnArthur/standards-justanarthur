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

/** Payload's CLI or drizzle-kit running the migrations (`payload migrate`, not `migrate:create` or `migrate:status`). */
const MIGRATE_CLI = /\bpayload(?:-www)?\s+migrate\b(?!:create|:status|:fresh|:down|:reset)|\bdrizzle-kit\s+migrate\b/

/** A call in code that runs the migrations: Payload's `payload.db.migrate()`, or a `migrate(` helper. */
const MIGRATE_CALL = /\bpayload\.db\.migrate\s*\(|\bmigrate\s*\((?<!\bfunction\s*\*?\s*migrate\s*\()/

/** A string that is that command (`execSync('payload migrate')`, `'npx payload migrate'`), not a mention of it in a message. */
const MIGRATE_COMMAND = new RegExp(String.raw`(['"\`])\s*(?:(?:npx|bunx|pnpm(?:\s+exec)?|yarn)\s+)?(?:${MIGRATE_CLI.source})`, 'g')

/** Payload's own commands; any other `payload <name>` runs the script the config's `bin` registers under that key. */
const PAYLOAD_COMMANDS = /^(migrate(:[\w-]+)?|generate:[\w-]+|run|info|jobs:[\w-]+|help|--?[\w-]+)$/

/** The extensions an import path may leave out. */
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js']

/** The files a script runs and how the package's imports resolve: its tsconfig paths and its Payload config's `bin`. */
interface Scripts {
  co: Checkout
  /** the repo's files */
  known: Set<string>
  pkg: Package
  /** tsconfig `paths`: `@/*` → `src/*`, `@payload-config` → `src/payload.config.ts`, as repo paths */
  aliases: [string, string][]
  config: string | undefined
  /** the config's `bin` scripts by key, as repo paths */
  bin: Map<string, string>
}

const inPackage = (pkg: Package, path: string) => posix.normalize(pkg.dir === '.' ? path : `${pkg.dir}/${path}`)

/** The repo file an import or a script path names, trying the extensions it may leave out. */
function fileAt(known: Set<string>, base: string) {
  const stem = base.replace(/\.(m|c)?js$/, '')
  return [base, ...EXTENSIONS.map(ext => stem + ext)].find(candidate => known.has(candidate))
}

/** The tsconfig `paths` of the package, as `[pattern, target]` repo paths (a `*` kept in both). */
async function aliasesOf(co: Checkout, pkg: Package): Promise<[string, string][]> {
  const text = await co.read(inPackage(pkg, 'tsconfig.json'))
  if (!text) return []
  const { code, uncommented } = scrub(text)
  const at = uncommented.search(/"paths"\s*:\s*\{/)
  if (at < 0) return []
  const open = code.indexOf('{', at)
  const close = closingIn(code, open)
  const paths = uncommented.slice(open, close < 0 ? undefined : close)
  return [...paths.matchAll(/"([^"]+)"\s*:\s*\[\s*"([^"]+)"/g)].map(match => [match[1] as string, inPackage(pkg, match[2] as string)])
}

/** The config's `bin` entries (`{ scriptPath: path.resolve(dirname, 'scripts/seed.ts'), key: 'seed' }`), by key. */
async function binOf(co: Checkout, known: Set<string>, pkg: Package, config: string | undefined) {
  const bin = new Map<string, string>()
  const text = config ? await co.read(config) : undefined
  if (!config || !text) return bin
  const { code, uncommented } = scrub(text)
  for (const match of code.matchAll(/\bbin\s*:\s*\[/g)) {
    const open = (match.index ?? 0) + match[0].length - 1
    const close = closingIn(code, open)
    for (const entry of uncommented.slice(open, close < 0 ? undefined : close).matchAll(/\{[^{}]*\}/g)) {
      const key = entry[0].match(/\bkey\s*:\s*['"`]([^'"`]+)['"`]/)?.[1]
      const scriptPath = entry[0].match(/\bscriptPath\s*:\s*((?:[^,}()]|\([^()]*\))*)/)?.[1]
      const target = scriptPath?.match(/['"`]([^'"`]+)['"`]\s*\)?\s*$/)?.[1]
      if (!key || !target) continue
      // relative to the config's folder (`path.resolve(dirname, …)`), else to the package, where the CLI runs
      const file = fileAt(known, posix.normalize(posix.join(posix.dirname(config), target))) ?? fileAt(known, inPackage(pkg, target))
      if (file) bin.set(key, file)
    }
  }
  return bin
}

async function scriptsOf(co: Checkout, pkg: Package): Promise<Scripts> {
  const known = new Set(co.files)
  const aliases = await aliasesOf(co, pkg)
  const configs = co.files.filter(file => /(^|\/)payload\.config\.[cm]?[tj]s$/.test(file))
  const aliased = aliases.find(([pattern]) => pattern === '@payload-config')?.[1]
  // the `@payload-config` alias, else the config nearest the package's folder
  const config =
    (aliased && fileAt(known, aliased)) ??
    configs.filter(file => pkg.dir === '.' || file.startsWith(`${pkg.dir}/`)).sort((a, b) => a.split('/').length - b.split('/').length)[0]
  return { co, known, pkg, aliases, config, bin: await binOf(co, known, pkg, config) }
}

/** The repo file an import names: a relative path or a tsconfig alias; packages from node_modules are not followed. */
function resolved(scripts: Scripts, from: string, spec: string) {
  if (spec.startsWith('.')) return fileAt(scripts.known, posix.normalize(posix.join(posix.dirname(from), spec)))
  for (const [pattern, target] of scripts.aliases) {
    const star = pattern.indexOf('*')
    if (star < 0 ? spec !== pattern : !spec.startsWith(pattern.slice(0, star)) || !spec.endsWith(pattern.slice(star + 1))) continue
    const file = fileAt(scripts.known, star < 0 ? target : target.replace('*', spec.slice(star, spec.length - (pattern.length - star - 1))))
    if (file) return file
  }
  return undefined
}

/**
 * Where a script file, or a file it imports (statically or with `import()`), runs the migrations, as `path:line
 * call`. The Payload config itself isn't followed: it is the whole app, not the script's work.
 */
async function migrateIn(scripts: Scripts, entry: string) {
  const seen = new Set([entry])
  const queue = [entry]
  for (let path = queue.shift(); path; path = queue.shift()) {
    const text = await scripts.co.read(path)
    if (!text) continue
    const { code, uncommented } = scrub(text)
    const call = code.match(MIGRATE_CALL) ?? [...uncommented.matchAll(MIGRATE_COMMAND)].find(match => code[match.index ?? 0] === match[1]) ?? undefined
    if (call)
      return `${path}:${lineAt(text, call.index ?? 0)} ${call[0]
        .replace(/^['"`]\s*/, '')
        .replace(/\s+/g, ' ')
        .replace(/\($/, '()')}`
    for (const match of uncommented.matchAll(/\b(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const file = resolved(scripts, path, match[1] as string)
      if (!file || seen.has(file) || file === scripts.config) continue
      seen.add(file)
      queue.push(file)
    }
  }
  return undefined
}

/**
 * The build or deploy script that runs Payload's migrations, if one does, following the scripts it calls with their
 * arguments (`pnpm migrate:deploy` → `payload migrate`), and the script files Payload's CLI runs: `payload run
 * <file>`, or `payload <name>` for a script the config's `bin` registers, with the files they import. Content written
 * there lands on whatever database the build reaches.
 */
async function migratesInBuild(scripts: Scripts) {
  const manifest = (scripts.pkg.manifest.scripts ?? {}) as Record<string, string>
  const runs = async (body: string, name: string, depth: number): Promise<string | undefined> => {
    if (MIGRATE_CLI.test(body)) return ''
    for (const match of body.matchAll(/\bpayload\s+(?:run\s+(\S+)|([\w:.-]+))/g)) {
      const file = match[1] ? fileAt(scripts.known, inPackage(scripts.pkg, match[1])) : undefined
      const key = match[2] && !PAYLOAD_COMMANDS.test(match[2]) ? match[2] : undefined
      const script = file ?? (key ? scripts.bin.get(key) : undefined)
      const migrates = script ? await migrateIn(scripts, script) : undefined
      if (migrates) return ` → payload ${match[1] ? `run ${match[1]}` : key} → ${migrates}`
    }
    if (depth > 3) return undefined
    for (const call of body.matchAll(/\b(?:pnpm(?:\s+run)?|npm\s+run|yarn(?:\s+run)?|bun\s+run)\s+([\w:.-]+)([^&|;]*)/g)) {
      const called = call[1] as string
      if (called === name || manifest[called] === undefined) continue
      const found = await runs(`${manifest[called]} ${(call[2] ?? '').replace(/^\s*--\s/, ' ')}`, called, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  for (const name of Object.keys(manifest).filter(script => BUILD_SCRIPT.test(script))) {
    const found = await runs(manifest[name] as string, name, 0)
    if (found !== undefined) return `${scripts.pkg.dir === '.' ? '' : `${scripts.pkg.dir}/`}package.json "${name}"${found}`
  }
  return undefined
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
    const inBuild = new Map<Package | undefined, Promise<string | undefined>>()
    const builds = (pkg: Package | undefined) => {
      if (!inBuild.has(pkg)) inBuild.set(pkg, pkg ? scriptsOf(co, pkg).then(migratesInBuild) : Promise.resolve(undefined))
      return inBuild.get(pkg)
    }
    const hits: string[] = []
    let content = 0
    for (const migration of migrations) {
      const write = firstWrite(migration.text)
      if (!write) continue
      const imported = await importedCopy(co, migration.path, migration.text)
      const chars = copyIn(migration.text) + imported.chars
      if (chars < COPY_LIMIT) continue
      content++
      const problems = problemsOf(migration.text, await builds(ownerOf(migration.path, packages)))
      if (problems.length) hits.push(`${migration.path}${write} (${chars.toLocaleString('en')} characters of copy): ${problems.join(', ')}`)
    }
    if (hits.length) return { fail: `${plural(hits.length, 'content migration')} not written the way an editor would: ${listed(hits)}` }
    return { pass: `${plural(migrations.length, 'migration')}, ${content} writing content: each keeps edits, validates and runs outside the build` }
  })
}
