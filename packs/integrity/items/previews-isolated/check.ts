import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'
import { configuresStorage, hostOfUrl, isLocalHost, lineAt, readsEnv, scrub, storageCalls } from '../../integrity.ts'

/** Where an adapter keeps the files: an account-wide bucket or container, or a folder inside a shared account. */
const LOCATION = /\b(bucket|bucketName|container|containerName|folder)\s*:\s*/g

/** Settings that pick the storage account or endpoint: when they come from each environment, so does the bucket's namespace. */
const ACCOUNT =
  /\b(endpoint|credentials|accessKeyId|secretAccessKey|connectionString|token|apiKey|account|accountName|url|serviceAccount|keyFilename)\s*:\s*([^,\n}]+)/g

/** A database URL written into the code: the same database for every environment that runs it. */
const DATABASE_URL = /['"`](postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss):\/\/[^'"`\s]+['"`]/g

/** A literal value: alone, as the fallback of a variable, or a template without a variable part. */
const LITERAL = /^\s*(['"])([^'"]+)\1\s*$|(?:\?\?|\|\|)\s*(['"`])([^'"`]+)\3|^\s*`([^`$]+)`\s*$/

/**
 * What a name stands for, when it is a literal: a constant of the file (`const FOLDER = 'uteg-www'`), one imported from
 * a file of the repo (`constants`), or what a helper of the file returns (`function folder() { return 'uteg-www' }`).
 */
function literalOf(name: string, uncommented: string, constants: Map<string, string>) {
  const escaped = name.replace(/\$/g, '\\$')
  const constant = uncommented.match(new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*(?::[^=\\n]*)?=\\s*([^;\\n]+)`))?.[1]
  const returned =
    uncommented.match(new RegExp(`\\bfunction\\s+${escaped}\\s*\\([^)]*\\)[^{]*\\{\\s*return\\s+([^;\\n}]+)`))?.[1] ??
    uncommented.match(new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*\\([^)]*\\)\\s*=>\\s*([^;\\n]+)`))?.[1]
  for (const value of [constants.get(name), returned, constant]) {
    const bare = value?.replace(/\s+as\s+const\s*$/, '').trim()
    if (bare && LITERAL.test(bare)) return bare
  }
  return undefined
}

/**
 * Each storage location an adapter is given as a literal, as `:line folder: 'name'`, following options passed in a
 * variable, returned by a helper or spread from another object, and values held in a constant (of the file, or
 * imported: `constants`) or returned by a helper. A literal bucket or container is fine when the account (endpoint or
 * credentials) comes from each environment: the same name then lives in different accounts. A folder is inside one
 * shared account.
 */
export function fixedLocations(text: string, constants = new Map<string, string>()): string[] {
  const scrubbed = scrub(text)
  const found: string[] = []
  for (const call of storageCalls(text, scrubbed)) {
    const all = call.parts.map(part => part.text).join('\n')
    const ownAccount = [...all.matchAll(ACCOUNT)].some(match => readsEnv(match[2] as string))
    for (const part of call.parts)
      for (const match of part.text.matchAll(LOCATION)) {
        const key = match[1] as string
        if (key !== 'folder' && ownAccount) continue
        const start = (match.index ?? 0) + match[0].length
        const value = (part.text.slice(start).match(/^[^,\n}]*/)?.[0] ?? '').trim()
        // the value, or the name it falls back to (`env.FOLDER ?? FOLDER`), or a helper's call (`folderName()`)
        const name = value.match(/^([A-Za-z_$][\w$]*)(?:\(\s*\))?$|(?:\?\?|\|\|)\s*([A-Za-z_$][\w$]*)(?:\(\s*\))?$/)
        const resolved = LITERAL.test(value) ? value : name ? literalOf((name[1] ?? name[2]) as string, scrubbed.uncommented, constants) : undefined
        if (!resolved) continue
        const shown = resolved === value ? value : `${value} = ${resolved}`
        found.push(`:${lineAt(text, part.open + (match.index ?? 0))} ${call.name}({ ${key}: ${shown.slice(0, 60)} })`)
      }
  }
  return found
}

/** Constants a file imports from files of the repo (`import { STORAGE_FOLDER } from './constants'`), by local name, with their values. */
async function importedConstants(co: Checkout, path: string, text: string) {
  const constants = new Map<string, string>()
  const known = new Set(co.files)
  for (const match of text.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"]((?:\.{1,2}|@)\/[^'"]+)['"]/g)) {
    const spec = match[2] as string
    const base = spec.startsWith('@/')
      ? spec.replace(/^@\//, co.files.some(file => file.startsWith('src/')) ? 'src/' : '')
      : posix.normalize(posix.join(posix.dirname(path), spec))
    const file = ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.js']
      .map(ext => base.replace(/\.(m|c)?js$/, '') + ext)
      .find(candidate => known.has(candidate))
    const source = file ? await co.read(file) : undefined
    if (!source) continue
    for (const part of (match[1] as string).split(',')) {
      const [imported, local] = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
      if (!imported) continue
      const value = source.match(new RegExp(`\\bexport\\s+const\\s+${imported.trim().replace(/\$/g, '\\$')}\\s*(?::[^=\\n]*)?=\\s*([^;\\n]+)`))?.[1]
      if (value) constants.set((local ?? imported).trim(), value.trim())
    }
  }
  return constants
}

/** Each database URL to a non-local host written as a literal, as `:line scheme://host` (credentials never shown). */
export function fixedDatabases(text: string): string[] {
  const { uncommented } = scrub(text)
  const found: string[] = []
  for (const match of uncommented.matchAll(DATABASE_URL)) {
    const url = match[0].slice(1, -1)
    const host = hostOfUrl(url)
    if (!host || isLocalHost(host) || /\$\{/.test(host)) continue
    const port = url.match(/@?[^/@]+?:(\d+)(?=[/?]|$)/)?.[1]
    found.push(`:${lineAt(uncommented, match.index ?? 0)} ${match[1]}://${host}${port ? `:${port}` : ''}`)
  }
  return found
}

/**
 * Previews, staging and production keep their own uploads and data: the storage bucket or folder and the database
 * come from each environment's variables, never from a literal in the code, which every environment shares. A
 * preview that writes to production's folder or database overwrites and deletes production's files and rows.
 */
export default function previewsIsolated(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const files = co.files.filter(isDeployed)
    if (files.length === 0) return { na: `no source code in ${co.where}` }
    const hits: string[] = []
    let adapters = 0
    for (const path of files) {
      const text = await co.read(path)
      if (!text) continue
      if (configuresStorage(text)) {
        adapters += storageCalls(text, scrub(text)).length
        hits.push(...fixedLocations(text, await importedConstants(co, path, text)).map(hit => `${path}${hit}: the same location in every environment`))
      }
      if (/:\/\//.test(text)) hits.push(...fixedDatabases(text).map(hit => `${path}${hit}: a database fixed in the code`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'resource')} shared by every environment: ${listed(hits)}` }
    const storage = adapters ? `${plural(adapters, 'storage adapter')} with no literal bucket, folder or container; ` : 'no storage adapter configured; '
    return { pass: `${storage}no database URL to a remote host in ${plural(files.length, 'source file')}` }
  })
}
