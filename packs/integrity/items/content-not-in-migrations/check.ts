import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { closingIn, lineAt, migrationsOf, ownerOf, type Package, packagesOf, scrub } from '../../integrity.ts'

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

/** A Payload CLI command that changes the schema: `migrate`, `migrate:fresh`, `migrate:reset`, `migrate:down`, `migrate:refresh` (not `migrate:create` or `migrate:status`). */
const MIGRATE_COMMAND = /^migrate(?::(?!create$|status$)[\w-]+)?$/

/** The same command written in a string (`'payload migrate'`, `drizzle-kit migrate`). */
const MIGRATE_CLI = /\bpayload(?:-www)?\s+migrate\b(?!:create|:status)|\bdrizzle-kit\s+migrate\b/

/** A string that is that command, after env settings or a runner (`'cross-env A=1 payload migrate'`), not a mention of it in a message. */
const COMMAND_STRING = new RegExp(
  String.raw`(['"\`])((?:[A-Z_]\w*=\S*\s+|cross-env\s+|npx\s+|bunx\s+|pnpm\s+(?:exec\s+)?|yarn\s+)*)(${MIGRATE_CLI.source})`,
  'g',
)

/**
 * Payload's own commands besides the migrating ones (Payload 3's `run`, `info`, `generate:*`, `jobs:*`,
 * `migrate:status`, `migrate:create`; Payload 2's `build`, `generate:types`, `generate:graphQLSchema`): any other
 * `payload <name>` runs the script the config's `bin` registers under that key.
 */
const PAYLOAD_COMMANDS = /^(run|info|help|build|dev|generate:[\w-]+|jobs:[\w-]+|migrate:[\w-]+)$/

/** A call that may run the migrations: `payload.db.migrate()`, `migrate(`, `migrateFresh(`, `migrateReset(`, `migrateDown(`. */
const MIGRATE_CALL = /(?:\b[\w$]+\??\.)*\b(?:migrate|migrateFresh|migrateReset|migrateDown|migrateRefresh)\s*\(/g

/** A call of a module's function that may run a command, as `namespace.name(`; {@link shellsOf} says whether the namespace is one. */
const SHELL_OUT = /\b([A-Za-z_$][\w$]*)\.(exec|execSync|execFile|execFileSync|spawn|spawnSync|execa|execaSync|execaCommand|execaCommandSync|execaNode)\s*\(/g

/** A tagged template that may run a shell command: Bun's and zx's `$`, execa's. */
const SHELL_TEMPLATE = /(?:^|[^\w$.])(Bun\.\$|\$|execa)\s*`/g

/** The modules whose functions run commands: Node's child_process, execa, zx. */
const SHELL_MODULE = /^(node:)?child_process$|^execa$|^zx$|^bun$/

/**
 * The names under which this file can run a command: functions imported from child_process, execa or zx (`execSync`,
 * `$`, renamed ones too), the namespaces they are imported as (`cp.exec`), and Bun's `Bun.spawn` and `Bun.$`. A
 * RegExp's `.exec(` or a function of the file's own named `exec` is none.
 */
function shellsOf(uncommented: string) {
  const names = new Set<string>()
  const spaces = new Set<string>(['Bun'])
  const imports = [
    ...uncommented.matchAll(/\bimport\s+([^'";]*?)\s+from\s*['"]([^'"]+)['"]/g),
    ...uncommented.matchAll(/\b(?:const|let|var)\s+([^=;]+?)\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
  ]
  for (const match of imports) {
    if (!SHELL_MODULE.test(match[2] as string)) continue
    const clause = match[1] as string
    for (const part of clause.match(/\{([^}]*)\}/)?.[1]?.split(',') ?? []) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+|\s*:\s*/)
        .pop()
        ?.trim()
      if (name) names.add(name)
    }
    const whole = clause.replace(/\{[^}]*\}/, '').match(/(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)/)?.[1]
    if (whole) {
      spaces.add(whole)
      // execa's default export is a function too
      if (/^execa$/.test(match[2] as string)) names.add(whole)
    }
  }
  // zx scripts get `$` as a global
  if (/^#!.*\bzx\b/.test(uncommented)) names.add('$')
  return { names, spaces }
}

/** Over this many files followed from one script without reaching its end, the check can't tell what it runs. */
export const FILE_LIMIT = 400

/** The extensions an import path may leave out. */
const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.mjs']

/** What the check couldn't read; the item gives an error with it, never a pass. */
class Unreadable extends Error {}

/** The repo file a path names, trying the extensions an import may leave out. */
function fileAt(known: Set<string>, base: string) {
  const path = posix.normalize(base)
  const stem = path.replace(/\.(m|c)?js$/, '')
  return [path, ...EXTENSIONS.map(ext => stem + ext)].find(candidate => known.has(candidate))
}

const inPackage = (pkg: Package, path: string) => posix.normalize(posix.join(pkg.dir, path))

/** The string literal's value, when the expression is just one (a template without `${…}` included). */
function literal(expression: string) {
  const match = expression.trim().match(/^(['"`])((?:\\.|(?!\1)[^\\])*)\1$/s)
  return match && !(match[1] === '`' && match[2]?.includes('${')) ? match[2] : undefined
}

/** The pieces of `uncommented.slice(from, to)` split at its top-level commas (brackets and strings read from `code`). */
function topLevel(code: string, uncommented: string, from: number, to: number) {
  const pieces: string[] = []
  let depth = 0
  let start = from
  for (let i = from; i < to; i++) {
    const char = code[i]
    if (char === '(' || char === '[' || char === '{') depth++
    else if (char === ')' || char === ']' || char === '}') depth--
    else if (char === ',' && depth === 0) {
      pieces.push(uncommented.slice(start, i))
      start = i + 1
    }
  }
  pieces.push(uncommented.slice(start, to))
  return pieces.map(piece => piece.trim()).filter(Boolean)
}

/** A shell command's words, quotes removed (`NODE_OPTIONS="--a --b"` stays one word). */
const wordsOf = (segment: string) =>
  (segment.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [])
    // a subshell's parentheses (`(cd cms && payload build-db)`) aren't part of its words
    .map(word => word.replace(/["']/g, '').replace(/^\(+|\)+$/g, ''))
    .filter(Boolean)

/**
 * Per package manager: the flags that take a value (`pnpm --filter www build`; pnpm's `-w` is `--workspace-root` and
 * takes none, npm's is `--workspace` and does), and those that run the script or binary of another package.
 */
const RUNNERS: Record<string, { value: Set<string>; elsewhere: Set<string> }> = {
  pnpm: {
    value: new Set(['--filter', '-F', '--dir', '-C', '--reporter', '--loglevel', '--workspace-concurrency', '--resume-from', '--filter-prod']),
    elsewhere: new Set(['--filter', '-F', '--dir', '-C', '--filter-prod', '-r', '--recursive']),
  },
  npm: { value: new Set(['--workspace', '-w', '--prefix', '--loglevel']), elsewhere: new Set(['--workspace', '-w', '--prefix', '--workspaces', '-ws']) },
  yarn: { value: new Set(['--cwd']), elsewhere: new Set(['--cwd']) },
  bun: { value: new Set(['--cwd', '--filter', '-F']), elsewhere: new Set(['--cwd', '--filter', '-F']) },
}

/** Words that run the words after them as the command: `cross-env A=1 payload migrate`, `npx payload`, `dotenv -e .env -- …`. */
const WRAPPERS = /^(cross-env|cross-env-shell|env|npx|bunx|pnpx|dotenv|dotenv-cli)$/
const WRAPPER_VALUE_FLAGS = new Set(['-e', '-c', '-v', '-p', '--package'])

/** Runtimes that run a script file: `node scripts/x.mjs`, `tsx scripts/x.ts` (bun is read as a package manager first). */
const FILE_RUNNERS = /^(node|tsx|ts-node|ts-node-esm|vite-node|esno|esrun|jiti)$/
const FILE_RUNNER_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '--tsconfig', '-C', '--conditions'])

/** A tsconfig's `paths`, longest prefix first, each with every target as a repo path, and its `baseUrl`. */
interface Aliases {
  paths: { prefix: string; suffix: string; wildcard: boolean; targets: string[] }[]
  baseUrl: string | undefined
}

/**
 * Reads what a package's build runs: its scripts, the script files Payload's CLI runs (`payload <bin key>`, `payload run
 * <file>`) and the files those import. Each file is read once and each script's result kept, so `build` and `ci`
 * running the same one share it.
 */
class Build {
  readonly known: Set<string>
  readonly manifest: Record<string, string>
  /** what the build runs that the check couldn't read: a `payload <key>` or `payload run <file>` it couldn't resolve, a script over the file limit, a tsconfig it couldn't parse */
  readonly unreadable: string[] = []
  private readonly files = new Map<string, Promise<{ text: string; code: string; uncommented: string } | undefined>>()
  private readonly entries = new Map<string, Promise<string[] | undefined>>()
  private readonly active = new Set<string>()
  private aliases?: Promise<Aliases>
  private bin?: Promise<{ config: string | undefined; scripts: Map<string, string>; unreadable: string[] }>

  constructor(
    readonly co: Checkout,
    readonly pkg: Package,
    readonly packages: Package[],
  ) {
    this.known = new Set(co.files)
    this.manifest = (pkg.manifest.scripts ?? {}) as Record<string, string>
  }

  private read(path: string) {
    let file = this.files.get(path)
    if (!file) {
      file = this.co.read(path).then(text => (text === undefined ? undefined : { text, ...scrub(text) }))
      this.files.set(path, file)
    }
    return file
  }

  /** The build or deploy script that runs the migrations, as `package.json "name"` and the steps that lead there. */
  async migrates() {
    for (const name of Object.keys(this.manifest).filter(script => BUILD_SCRIPT.test(script))) {
      const steps = await this.command(this.manifest[name] as string, name, 0)
      if (steps) return [`${this.pkg.dir === '.' ? '' : `${this.pkg.dir}/`}package.json "${name}"`, ...steps].join(' → ')
    }
    if (this.unreadable.length) throw new Unreadable(listed([...new Set(this.unreadable)]))
    return undefined
  }

  /**
   * The steps by which a shell command runs the migrations: `payload migrate` (none shown), a package script it calls
   * with its arguments (`pnpm payload build-db`), a script Payload's CLI runs, or a script file a runtime runs.
   */
  async command(body: string, name: string, depth: number): Promise<string[] | undefined> {
    for (const segment of body.split(/&&|\|\||[;|\n]/)) {
      // the command behind any wrapper (`doppler run -- payload migrate`, `bash -c 'payload migrate'`); the words are
      // read only to follow scripts, bin keys and files
      if (MIGRATE_CLI.test(segment)) return []
      const steps = await this.invocation(wordsOf(segment), name, depth)
      if (steps) return steps
    }
    return undefined
  }

  /** One command's words: the command is the first word after env settings and wrappers, never a flag's value. */
  private async invocation(words: string[], name: string, depth: number): Promise<string[] | undefined> {
    let i = 0
    while (i < words.length) {
      const word = words[i] as string
      if (/^[A-Za-z_][\w]*=/.test(word)) i++
      else if (WRAPPERS.test(posix.basename(word))) {
        i++
        while (words[i]?.startsWith('-')) {
          const flag = words[i] as string
          i += WRAPPER_VALUE_FLAGS.has(flag) ? 2 : 1
          if (flag === '--') break
        }
      } else break
    }
    const command = words[i]
    if (!command) return undefined
    const base = posix.basename(command)
    const runner = RUNNERS[base]
    if (runner) {
      let j = i + 1
      let elsewhere = false
      const flags = () => {
        while (words[j]?.startsWith('-')) {
          const [flag, value] = (words[j] as string).split('=')
          // pnpm's `-w` runs the workspace root's script: this package's only when it is the root
          if (runner.elsewhere.has(flag as string) || (base === 'pnpm' && /^(-w|--workspace-root)$/.test(flag as string) && this.pkg.dir !== '.'))
            elsewhere = true
          j += runner.value.has(flag as string) && value === undefined ? 2 : 1
        }
      }
      flags()
      // `pnpm exec payload migrate`, `bun x …`: the binary is the command
      if (['exec', 'dlx', 'x'].includes(words[j] as string)) return elsewhere ? undefined : this.invocation(['npx', ...words.slice(j + 1)], name, depth)
      if (words[j] === 'run' || words[j] === 'run-script') {
        j++
        flags()
      }
      const called = words[j]
      // another package's script or binary (`pnpm --filter cms build`) isn't this package's
      if (!called || elsewhere) return undefined
      const args = words.slice(j + 1).filter((word, at) => at > 0 || word !== '--')
      if (this.manifest[called] !== undefined) {
        if (called === name || depth > 3) return undefined
        return this.command(`${this.manifest[called]} ${args.join(' ')}`, called, depth + 1)
      }
      if (base === 'bun') {
        const file = fileAt(this.known, inPackage(this.pkg, called))
        if (file) return this.runFile(`bun ${called}`, file, args, name, depth)
      }
      // `pnpm payload build-db` with no `payload` script runs the binary
      return base === 'npm' ? undefined : this.invocation(['npx', called, ...args], name, depth)
    }
    if (FILE_RUNNERS.test(base)) {
      let j = i + 1
      while (words[j]?.startsWith('-'))
        j += FILE_RUNNER_VALUE_FLAGS.has((words[j] as string).split('=')[0] as string) && !(words[j] as string).includes('=') ? 2 : 1
      const arg = words[j]
      const file = arg ? fileAt(this.known, inPackage(this.pkg, arg)) : undefined
      if (!arg || !file) return undefined
      return this.runFile(`${base} ${arg}`, file, words.slice(j + 1), name, depth)
    }
    if (!/^(payload(-www)?|drizzle-kit)$/.test(base)) return undefined
    const [sub, ...rest] = words.slice(i + 1).filter(word => !word.startsWith('-'))
    if (!sub) return undefined
    if (MIGRATE_COMMAND.test(sub)) return []
    if (base === 'drizzle-kit' || (PAYLOAD_COMMANDS.test(sub) && sub !== 'run')) return undefined
    const cli = `${base} ${sub === 'run' ? `run ${rest[0] ?? ''}` : sub}`.trim()
    let script: string | undefined
    if (sub === 'run') {
      script = rest[0] ? fileAt(this.known, inPackage(this.pkg, rest[0])) : undefined
      if (!script) this.unreadable.push(`the build runs ${cli}, and there is no such file to read`)
    } else {
      const bin = await this.binOf()
      script = bin.scripts.get(sub)
      if (!script)
        this.unreadable.push(
          bin.unreadable.length
            ? `the build runs ${cli}, and ${bin.config ?? 'its Payload config'}'s bin can't be read (${bin.unreadable.join(', ')})`
            : `the build runs ${cli}, which ${bin.config ?? 'no Payload config of the package'}${bin.config ? "'s bin doesn't register" : ' registers'}`,
        )
    }
    if (!script) return undefined
    const steps = await this.entry(script)
    return steps ? [cli, ...steps] : undefined
  }

  /** A script file a runtime runs, and, when it runs no migrations itself, the command its arguments give (`node lock.mjs payload migrate`). */
  private async runFile(label: string, file: string, args: string[], name: string, depth: number) {
    const steps = await this.entry(file)
    if (steps) return [label, ...steps]
    return args.length ? this.invocation(args, name, depth) : undefined
  }

  /** Where a script file, or a file it imports, runs the migrations: each script's result is kept. */
  async entry(path: string): Promise<string[] | undefined> {
    // a script that runs itself again (`execSync('payload build-db')` in build-db) adds nothing on the way round
    if (this.active.has(path)) return undefined
    let result = this.entries.get(path)
    if (!result) {
      this.active.add(path)
      result = this.follow(path).finally(() => this.active.delete(path))
      this.entries.set(path, result)
    }
    return result
  }

  /** The file and what it imports, breadth first, up to {@link FILE_LIMIT} files; the Payload config isn't followed, it is the whole app. */
  private async follow(entry: string) {
    const { config } = await this.binOf()
    const seen = new Set([entry])
    const queue = [entry]
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      const file = await this.read(path)
      if (!file) continue
      const steps = await this.runsIn(path, file)
      if (steps) return steps
      for (const match of file.uncommented.matchAll(/\b(?:from|import|require)\s*\(?\s*['"]([^'"\n]+)['"]/g)) {
        const next = await this.resolve(path, match[1] as string)
        if (!next || seen.has(next) || next === config) continue
        if (seen.size >= FILE_LIMIT) {
          this.unreadable.push(`${entry} imports over ${FILE_LIMIT} files: the check stopped before reading what it runs`)
          return undefined
        }
        seen.add(next)
        queue.push(next)
      }
    }
    return undefined
  }

  /** The steps by which this one file runs the migrations: a call, a command in a string, or a shell-out. */
  private async runsIn(path: string, { text, code, uncommented }: { text: string; code: string; uncommented: string }) {
    const where = (index: number) => `${path}:${lineAt(text, index)}`
    for (const match of code.matchAll(MIGRATE_CALL)) {
      const index = match.index ?? 0
      const before = code.slice(Math.max(0, index - 200), index)
      if (/\bfunction\s*\*?\s*$/.test(before)) continue
      // a method's definition (`async migrate(args) {`, `migrate(): Promise<void> {`), not a call: no receiver, where a
      // class or object member starts, and a body after its parameters (`f ? migrate() : {}` is a call)
      const close = closingIn(code, index + match[0].length - 1)
      const member = !match[0].includes('.') && /(?:^|[{};,]|\n)\s*(?:(?:public|private|protected|static|async|override)\s+)*\*?\s*$/.test(before)
      if (member && close > 0 && /^\s*(?:\{|:[^;\n=?(]*\{)/.test(code.slice(close + 1, close + 200))) continue
      return [`${where(index)} ${match[0].replace(/\s+/g, '').replace(/\($/, '()')}`]
    }
    // shell-outs: every string in the call's arguments, as one command (`spawn('payload', ['migrate'])`)
    const shells: { index: number; callee: string; body: string }[] = []
    const runs = shellsOf(uncommented)
    // `cp.execSync(` on an imported namespace, `Bun.spawn(`, or a function imported from those modules, renamed or not
    const named = [...runs.names].filter(name => name !== '$').map(name => name.replace(/\$/g, '\\$'))
    const calls = [
      ...[...code.matchAll(SHELL_OUT)].filter(match => runs.spaces.has(match[1] as string) && (match[1] !== 'Bun' || /^spawn/.test(match[2] as string))),
      ...(named.length ? code.matchAll(new RegExp(String.raw`(?<![\w$.])()(${named.join('|')})\s*\(`, 'g')) : []),
      // `require('child_process').execSync(…)`, the module required inline
      ...[
        ...uncommented.matchAll(/\brequire\s*\(\s*['"](?:node:)?child_process['"]\s*\)\s*\.\s*()(exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(/g),
      ].filter(match => code[match.index ?? 0] === 'r'),
    ]
    for (const match of calls) {
      const open = (match.index ?? 0) + match[0].length - 1
      const close = closingIn(code, open)
      // the command and its arguments, not the options object (`{ stdio: 'inherit' }`)
      const args = topLevel(code, uncommented, open + 1, close < 0 ? code.length : close).filter(arg => !arg.startsWith('{'))
      const strings = args.flatMap(arg => [...arg.matchAll(/'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`((?:\\.|[^`\\])*)`/g)])
      shells.push({ index: match.index ?? 0, callee: match[2] as string, body: strings.map(string => string[1] ?? string[2] ?? string[3]).join(' ') })
    }
    for (const match of uncommented.matchAll(SHELL_TEMPLATE)) {
      const tick = (match.index ?? 0) + match[0].length - 1
      if (code[tick] !== '`' || (match[1] !== 'Bun.$' && !runs.names.has(match[1] as string))) continue
      const end = uncommented.indexOf('`', tick + 1)
      shells.push({ index: tick, callee: `${match[1]}\``, body: uncommented.slice(tick + 1, end < 0 ? undefined : end) })
    }
    for (const shell of shells) {
      const steps = await this.command(shell.body, '', 0)
      if (steps)
        return [
          `${where(shell.index)} ${shell.callee.replace(/`$/, '``')}${shell.callee.endsWith('`') ? '' : '()'}`,
          ...(steps.length ? steps : [shell.body.replace(/\s+/g, ' ').trim().slice(0, 60)]),
        ]
    }
    // a string that is the command, run elsewhere (`const command = 'cross-env A=1 payload migrate'`)
    for (const match of uncommented.matchAll(COMMAND_STRING)) {
      if (code[match.index ?? 0] === match[1]) return [`${where(match.index ?? 0)} ${match[3]}`]
    }
    return undefined
  }

  /** The repo file an import names: a relative path, a tsconfig alias or a path under `baseUrl`; packages from node_modules aren't followed. */
  private async resolve(from: string, spec: string) {
    if (spec.startsWith('.')) return fileAt(this.known, posix.join(posix.dirname(from), spec))
    if (spec.startsWith('node:') || spec.startsWith('/')) return undefined
    const aliases = await this.aliasesOf()
    const alias = aliases.paths.find(({ prefix, suffix, wildcard }) =>
      wildcard ? spec.startsWith(prefix) && spec.endsWith(suffix) && spec.length >= prefix.length + suffix.length : spec === prefix,
    )
    if (alias) {
      const matched = alias.wildcard ? spec.slice(alias.prefix.length, spec.length - alias.suffix.length) : ''
      for (const target of alias.targets) {
        const file = fileAt(this.known, target.replace('*', matched))
        if (file) return file
      }
    }
    return aliases.baseUrl === undefined ? undefined : fileAt(this.known, posix.join(aliases.baseUrl, spec))
  }

  private aliasesOf() {
    // read once: the tsconfig chain is read the first time an alias is needed, and the result kept
    this.aliases ??= this.tsconfig(inPackage(this.pkg, 'tsconfig.json'), 0)
      .catch((error: unknown) => {
        if (!(error instanceof Unreadable)) throw error
        this.unreadable.push(error.message)
        return {} as { paths?: Record<string, string[]>; pathsDir?: string; baseUrl?: string }
      })
      .then(({ paths, pathsDir, baseUrl }) => ({
        baseUrl,
        paths: Object.entries(paths ?? {})
          .map(([pattern, targets]) => {
            const star = pattern.indexOf('*')
            const base = baseUrl ?? pathsDir ?? '.'
            return {
              prefix: star < 0 ? pattern : pattern.slice(0, star),
              suffix: star < 0 ? '' : pattern.slice(star + 1),
              wildcard: star >= 0,
              targets: targets.map(target => posix.join(base, target)),
            }
          })
          .sort((a, b) => b.prefix.length - a.prefix.length),
      }))
    return this.aliases
  }

  /** A tsconfig's `paths` and `baseUrl`, its `extends` chain followed (a later file replaces an earlier one's). */
  private async tsconfig(path: string, depth: number): Promise<{ paths?: Record<string, string[]>; pathsDir?: string; baseUrl?: string }> {
    const text = await this.co.read(path)
    if (text === undefined) return {}
    let json: { extends?: string | string[]; compilerOptions?: { paths?: Record<string, string[]>; baseUrl?: string } }
    try {
      json = JSON.parse(scrub(text).uncommented.replace(/,(\s*[}\]])/g, '$1'))
    } catch (error) {
      throw new Unreadable(`${path} can't be read as JSON (${error instanceof Error ? error.message : String(error)}), so its import aliases aren't known`)
    }
    let merged: { paths?: Record<string, string[]>; pathsDir?: string; baseUrl?: string } = {}
    if (depth < 5)
      for (const spec of [json.extends ?? []].flat()) {
        // a preset from node_modules (`@tsconfig/strictest`) isn't in the repo; a workspace package's is
        const workspace = this.packages.find(pkg => spec === pkg.name || spec.startsWith(`${pkg.name}/`))
        const base = spec.startsWith('.')
          ? posix.join(posix.dirname(path), spec)
          : workspace
            ? posix.join(workspace.dir, spec.slice(workspace.name.length))
            : undefined
        const file =
          base && [base, `${base}.json`, `${base}/tsconfig.json`].map(candidate => posix.normalize(candidate)).find(candidate => this.known.has(candidate))
        if (file) merged = { ...merged, ...(await this.tsconfig(file, depth + 1)) }
      }
    const options = json.compilerOptions ?? {}
    if (options.baseUrl !== undefined) merged.baseUrl = posix.join(posix.dirname(path), options.baseUrl)
    if (options.paths) merged = { ...merged, paths: options.paths, pathsDir: posix.dirname(path) }
    return merged
  }

  /** The package's Payload config (its `@payload-config` alias, else the one this package owns) and its `bin` scripts by key. */
  binOf() {
    this.bin ??= (async () => {
      const aliased = (await this.aliasesOf()).paths.find(alias => !alias.wildcard && alias.prefix === '@payload-config')
      const owned = this.co.files
        .filter(file => /(^|\/)payload\.config\.[cm]?[tj]s$/.test(file) && ownerOf(file, this.packages) === this.pkg)
        .sort((a, b) => a.split('/').length - b.split('/').length)
      const config = aliased?.targets.map(target => fileAt(this.known, target)).find(Boolean) ?? owned[0]
      const scripts = new Map<string, string>()
      const unreadable: string[] = []
      const file = config ? await this.read(config) : undefined
      if (config && file) this.binEntries(config, file, scripts, unreadable)
      return { config, scripts, unreadable }
    })()
    return this.bin
  }

  /** Reads the config's `bin: [...]`: objects, a constant array or object of the same file, spread or not. */
  private binEntries(config: string, file: { text: string; code: string; uncommented: string }, scripts: Map<string, string>, unreadable: string[]) {
    const { text, code, uncommented } = file
    const line = (index: number) => `:${lineAt(text, index)}`
    /** The span of a constant's value in this file (`const BIN = [`, `const seed: BinScript = {`). */
    const constant = (name: string) => {
      const match = code.match(new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*`))
      if (!match) return undefined
      const start = (match.index ?? 0) + match[0].length
      const close = /[[{]/.test(code[start] ?? '') ? closingIn(code, start) : -1
      return close < 0 ? undefined : { open: start, close }
    }
    const readArray = (open: number, close: number, depth: number) => {
      let at = open + 1
      for (const piece of topLevel(code, uncommented, open + 1, close)) {
        const index = uncommented.indexOf(piece, at)
        at = index + piece.length
        const name = piece.replace(/^\.\.\./, '').trim()
        const value = /^[A-Za-z_$][\w$]*$/.test(name) ? constant(name) : undefined
        if (piece.startsWith('{')) readEntry(index, closingIn(code, index), depth)
        else if (value && code[value.open] === '[' && piece.startsWith('...') && depth < 3) readArray(value.open, value.close, depth + 1)
        else if (value && code[value.open] === '{' && !piece.startsWith('...')) readEntry(value.open, value.close, depth)
        else unreadable.push(`${line(index)} bin entry ${piece.slice(0, 40)}`)
      }
    }
    const readEntry = (open: number, close: number, depth: number) => {
      const fields = new Map(
        topLevel(code, uncommented, open + 1, close).map(field => {
          const colon = field.indexOf(':')
          return [colon < 0 ? field : field.slice(0, colon).trim(), colon < 0 ? field : field.slice(colon + 1).trim()] as const
        }),
      )
      const key = literal(fields.get('key') ?? '')
      const path = this.scriptPath(config, uncommented, fields.get('scriptPath') ?? '', depth)
      if (key && path) scripts.set(key, path)
      else
        unreadable.push(`${line(open)} bin entry ${key ? `"${key}"'s scriptPath ${(fields.get('scriptPath') ?? '').slice(0, 60)}` : 'without a literal key'}`)
    }
    let found = false
    for (const match of code.matchAll(/\bbin\s*:\s*/g)) {
      found = true
      const start = (match.index ?? 0) + match[0].length
      const name = code.slice(start).match(/^[A-Za-z_$][\w$]*/)?.[0]
      const value = code[start] === '[' ? { open: start, close: closingIn(code, start) } : name ? constant(name) : undefined
      if (value && value.close > 0 && code[value.open] === '[') readArray(value.open, value.close, 0)
      else unreadable.push(`${line(start)} bin ${(uncommented.slice(start).match(/^[^,}\n]*/)?.[0] ?? '').slice(0, 40).trim()}`)
    }
    // `bin,` shorthand or a config spread from elsewhere: nothing the check can read
    if (!found && /\bbin\s*[,}]/.test(code)) unreadable.push('bin given by name')
  }

  /**
   * The repo file a `scriptPath` names: `path.resolve(dirname, 'endpoints', 'run.ts')`, `path.join(__dirname, …)`,
   * `fileURLToPath(new URL('./run.ts', import.meta.url))`, `` `${dirname}/run.ts` ``, a literal (from the package, where
   * the CLI runs, or the config's folder), or a constant of the config holding one of those.
   */
  private scriptPath(config: string, uncommented: string, expression: string, depth: number): string | undefined {
    const dir = posix.dirname(config)
    const value = expression.replace(/\s+as\s+string\s*$/, '').trim()
    const plain = literal(value)
    if (plain !== undefined) return fileAt(this.known, inPackage(this.pkg, plain)) ?? fileAt(this.known, posix.join(dir, plain))
    const url = value.match(/^(?:fileURLToPath\s*\(\s*)?new\s+URL\s*\(\s*(['"`][^'"`]+['"`])\s*,\s*import\.meta\.url\s*\)\s*\)?(?:\.pathname)?$/)
    if (url) return fileAt(this.known, posix.join(dir, literal(url[1] as string) as string))
    const template = value.match(/^`\$\{\s*([\w$.]+)\s*\}\/([^`$]+)`$/)
    if (template) return this.isConfigDir(template[1] as string, uncommented) ? fileAt(this.known, posix.join(dir, template[2] as string)) : undefined
    const call = value.match(/^(?:path\.|posix\.)?(?:resolve|join)\s*\(([^]*)\)$/)
    if (call) {
      const args = (call[1] as string).split(',').map(arg => arg.trim())
      const parts = args.map(literal)
      if (parts.every(part => part !== undefined)) return fileAt(this.known, inPackage(this.pkg, posix.join(...(parts as string[]))))
      const rest = parts.slice(1)
      if (!rest.every(part => part !== undefined)) return undefined
      if (this.isConfigDir(args[0] as string, uncommented)) return fileAt(this.known, posix.join(dir, ...(rest as string[])))
      if (/^process\.cwd\(\)$/.test(args[0] as string)) return fileAt(this.known, inPackage(this.pkg, posix.join('.', ...(rest as string[]))))
      return undefined
    }
    const name = value.match(/^[A-Za-z_$][\w$]*$/)?.[0]
    const defined = name && uncommented.match(new RegExp(`\\bconst\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*([^\\n;]+)`))?.[1]
    return defined && depth < 3 ? this.scriptPath(config, uncommented, defined, depth + 1) : undefined
  }

  /** `dirname`, `__dirname`, `import.meta.dirname`, or `path.dirname(…)` of this file, written out or through constants. */
  private isConfigDir(expression: string, uncommented: string, depth = 0): boolean {
    const value = this.constantOf(expression, uncommented, depth)
    if (/^(__dirname|import\.meta\.dirname)$/.test(value)) return true
    const inner = value.match(/^(?:path\.|posix\.)?dirname\s*\(([^]*)\)$/)?.[1]
    return inner !== undefined && this.isConfigFile(inner, uncommented, depth)
  }

  /** `import.meta.url`, `__filename`, `fileURLToPath(import.meta.url)`, or a constant holding one. */
  private isConfigFile(expression: string, uncommented: string, depth: number): boolean {
    const value = this.constantOf(expression, uncommented, depth)
    return /^(?:fileURLToPath\s*\(\s*)?(?:import\.meta\.url|import\.meta\.filename|__filename)\s*\)?$/.test(value)
  }

  /** The expression, or what the constant it names is set to in the config (`const filename = …`), a few names deep. */
  private constantOf(expression: string, uncommented: string, depth: number): string {
    const value = expression.trim()
    if (depth >= 3 || !/^[A-Za-z_$][\w$]*$/.test(value)) return value
    const defined = uncommented.match(new RegExp(`\\bconst\\s+${value.replace(/\$/g, '\\$')}\\s*(?::[^=]+)?=\\s*([^\\n;]+)`))?.[1]
    return defined ? this.constantOf(defined, uncommented, depth + 1) : value
  }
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
    // each package's build read once, for all its migrations
    const inBuild = new Map<Package | undefined, Promise<string | undefined>>()
    const builds = (pkg: Package | undefined) => {
      if (!inBuild.has(pkg)) inBuild.set(pkg, pkg ? new Build(co, pkg, packages).migrates() : Promise.resolve(undefined))
      return inBuild.get(pkg)
    }
    const hits: string[] = []
    const unreadable: string[] = []
    let content = 0
    for (const migration of migrations) {
      const write = firstWrite(migration.text)
      if (!write) continue
      const imported = await importedCopy(co, migration.path, migration.text)
      const chars = copyIn(migration.text) + imported.chars
      if (chars < COPY_LIMIT) continue
      content++
      let build: string | undefined
      try {
        build = await builds(ownerOf(migration.path, packages))
      } catch (error) {
        if (!(error instanceof Unreadable)) throw error
        // judged on the rest; the error stands only when nothing fails
        unreadable.push(`${migration.path} writes content, and whether the build runs it can't be told: ${error.message}`)
      }
      const problems = problemsOf(migration.text, build)
      if (problems.length) hits.push(`${migration.path}${write} (${chars.toLocaleString('en')} characters of copy): ${problems.join(', ')}`)
    }
    if (hits.length) return { fail: `${plural(hits.length, 'content migration')} not written the way an editor would: ${listed(hits)}` }
    if (unreadable.length) return { error: listed(unreadable, 3) }
    return { pass: `${plural(migrations.length, 'migration')}, ${content} writing content: each keeps edits, validates and runs outside the build` }
  })
}
