import { readdir } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { type Context, env, get, type Outcome } from 'just-standards/sdk'
import { above, type Checkout, inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { scopeRegistries } from 'just-standards/sdk/npm'
import { depthInRepo } from '../../integrity.ts'

/** One override: the package it forces, the version it forces, and the parent or version range it's limited to. */
export interface Override {
  /** where it's written: `package.json (pnpm.overrides)`, `pnpm-workspace.yaml` */
  source: string
  key: string
  name: string
  /** `pkg@<1.32.0`: only copies that would have resolved into this range */
  selector?: string
  /** `parent>pkg`, `parent/pkg`, npm's nested object: only under this parent */
  parent?: string
  forced: string
}

/** One declared dependency: who asks for the package, at which version of itself, and the range it asks for. */
export interface Edge {
  parent: string
  parentVersion?: string
  name: string
  /** the range the parent's package.json declares; undefined where the lockfile keeps only what it resolved to */
  range?: string
}

const LOCKFILES = ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'bun.lock', 'yarn.lock']

/** `@scope/name@range` → name and range, at the last `@` that isn't the scope's. */
function splitAt(spec: string) {
  const at = spec.lastIndexOf('@')
  return at > 0 ? { name: spec.slice(0, at), range: spec.slice(at + 1) } : { name: spec, range: undefined }
}

/** Values that aren't a version: removal (`-`), aliases, links, paths, git and tarball URLs. (`$pkg` and `catalog:` are resolved first.) */
const NOT_A_VERSION = /^(-|npm:|link:|file:|workspace:|portal:|patch:|git|github:|https?:|\.|\/)/

/** The lowest version a range or version allows, or undefined when it has no lower bound (`<2`, `*`, `latest`). */
export function lowest(range: string): string | undefined {
  const first = range.split('||')[0]!.trim()
  if (!first || /^(<|\*|x$|latest$)/i.test(first)) return undefined
  const match = first.match(/(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?(-[\w.]+)?/)
  if (!match) return undefined
  const part = (value?: string) => (value === undefined || /[x*]/.test(value) ? '0' : value)
  return `${match[1]}.${part(match[2])}.${part(match[3])}${match[4] ?? ''}`
}

/** Versions that semver keeps compatible: the major from 1.0.0 on, the minor below it (`^0.5` doesn't take 0.6). */
export function line(version: string) {
  const [major = '0', minor = '0', patch = '0'] = version.replace(/-.*$/, '').split('.')
  if (major !== '0') return `${major}.x`
  if (minor !== '0') return `0.${minor}.x`
  return `0.0.${patch}`
}

const isRange = (range?: string): range is string => !!range && !NOT_A_VERSION.test(range) && /\d/.test(range) && /^[\s\dvx*^~<>=|.\-+\w]+$/.test(range)

/** Whether `version` is in `range`; a range semver can't read counts as not satisfied, so it is judged, not waved through. */
export const satisfies = (version: string, range: string) => {
  try {
    return Bun.semver.satisfies(version, range)
  } catch {
    return false
  }
}

// ---------- where overrides are written ----------

/** Overrides in a package.json: npm's `overrides` (nested objects too), `pnpm.overrides`, yarn's and bun's `resolutions`. */
export function packageJsonOverrides(path: string, manifest: Record<string, unknown>): Override[] {
  const found: Override[] = []
  const npm = (block: Record<string, unknown>, parent: string | undefined, source: string) => {
    for (const [key, value] of Object.entries(block)) {
      if (key === '.') continue
      const { name, range } = splitAt(key)
      if (typeof value === 'string') found.push({ source, key: parent ? `${parent} > ${key}` : key, name, selector: range, parent, forced: value })
      else if (value && typeof value === 'object') {
        const own = (value as Record<string, unknown>)['.']
        if (typeof own === 'string') found.push({ source, key, name, selector: range, parent, forced: own })
        npm(value as Record<string, unknown>, name, source)
      }
    }
  }
  if (manifest.overrides && typeof manifest.overrides === 'object') npm(manifest.overrides as Record<string, unknown>, undefined, `${path} (overrides)`)
  const pnpm = (manifest.pnpm as { overrides?: Record<string, string> } | undefined)?.overrides
  if (pnpm) found.push(...pnpmOverrides(`${path} (pnpm.overrides)`, pnpm))
  // npm's `$pkg`: the version this package.json itself declares for pkg
  const own = { ...(manifest.optionalDependencies as object), ...(manifest.devDependencies as object), ...(manifest.dependencies as object) } as Record<
    string,
    string
  >
  for (const override of found) if (override.forced.startsWith('$') && own[override.forced.slice(1)]) override.forced = own[override.forced.slice(1)] as string
  const resolutions = manifest.resolutions as Record<string, string> | undefined
  if (resolutions && typeof resolutions === 'object') {
    for (const [key, forced] of Object.entries(resolutions)) {
      if (typeof forced !== 'string') continue
      // `pkg`, `parent/pkg`, `**/pkg`, `parent/**/pkg`, `@s/parent/@s/pkg`
      const parts = key
        .split('/')
        .reduce<string[]>(
          (all, part) => (all.at(-1)?.startsWith('@') && !all.at(-1)?.includes('/') ? [...all.slice(0, -1), `${all.at(-1)}/${part}`] : [...all, part]),
          [],
        )
      const segments = parts.filter(part => part !== '**')
      const target = splitAt(segments.at(-1) ?? key)
      const parent = segments.length > 1 ? splitAt(segments.at(-2) as string).name : undefined
      found.push({ source: `${path} (resolutions)`, key, name: target.name, selector: target.range, parent, forced })
    }
  }
  return found
}

/** pnpm's flat form: `pkg`, `pkg@<range>`, `parent>pkg`, `parent@1>pkg@<2`. */
export function pnpmOverrides(source: string, block: Record<string, unknown>): Override[] {
  return Object.entries(block).flatMap(([key, forced]) => {
    if (typeof forced !== 'string') return []
    // `>` between packages, not the one in a version selector (`js-yaml@>=4 <4.3.2`)
    const chain = key.split(/(?<!@)>(?=[@a-z])/i)
    const target = splitAt(chain.at(-1)!.trim())
    const parent = chain.length > 1 ? splitAt(chain.at(-2)!.trim()).name : undefined
    return [{ source, key, name: target.name, selector: target.range, parent, forced }]
  })
}

// ---------- who asks for what: the lockfile ----------

/** Every dependency edge a lockfile records, with the declared range where the lockfile keeps it. */
export function edgesOf(file: string, text: string): Edge[] {
  const base = posix.basename(file)
  if (base === 'pnpm-lock.yaml') return pnpmEdges(text)
  if (base === 'bun.lock') return bunEdges(text)
  if (base === 'yarn.lock') return yarnEdges(text)
  return npmEdges(text)
}

const each = (parent: string, parentVersion: string | undefined, ...maps: unknown[]) =>
  maps.flatMap(map =>
    map && typeof map === 'object'
      ? Object.entries(map as Record<string, unknown>).map(([name, range]) => ({
          parent,
          parentVersion,
          name,
          range: typeof range === 'string' ? range : undefined,
        }))
      : [],
  )

function npmEdges(text: string): Edge[] {
  const lock = JSON.parse(text) as { packages?: Record<string, Record<string, unknown>> }
  return Object.entries(lock.packages ?? {}).flatMap(([path, entry]) => {
    const name = path.includes('node_modules/')
      ? ((entry.name as string) ?? path.slice(path.lastIndexOf('node_modules/') + 13))
      : ((entry.name as string) ?? (path || 'the root package.json'))
    return each(
      name,
      entry.version as string | undefined,
      entry.dependencies,
      entry.optionalDependencies,
      entry.peerDependencies,
      path.includes('node_modules/') ? undefined : entry.devDependencies,
    )
  })
}

function pnpmEdges(text: string): Edge[] {
  type Entry = Record<string, Record<string, unknown> | undefined>
  type Lock = { importers?: Record<string, Entry>; packages?: Record<string, Entry>; snapshots?: Record<string, Entry> }
  // pnpm 11+ writes two documents: pnpm's own, then the project's
  const parsed = Bun.YAML.parse(text) as Lock | Lock[]
  const lock = (Array.isArray(parsed) ? parsed.at(-1) : parsed) ?? {}
  const edges: Edge[] = []
  for (const [path, entry] of Object.entries(lock.importers ?? {}))
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies'])
      for (const [name, value] of Object.entries(entry[group] ?? {}))
        edges.push({ parent: path === '.' ? 'the root package.json' : `${path}/package.json`, name, range: (value as { specifier?: string })?.specifier })
  const declared = new Map<string, Record<string, unknown>>()
  for (const [key, entry] of Object.entries(lock.packages ?? {})) if (entry?.peerDependencies) declared.set(key.replace(/\(.*$/, ''), entry.peerDependencies)
  // a package's own dependencies are kept as resolved versions only: its declared ranges are read from its package.json later
  for (const [key, entry] of Object.entries({ ...lock.packages, ...lock.snapshots })) {
    const { name, range: version } = splitAt(key.replace(/^\//, '').replace(/\(.*$/, ''))
    for (const dep of [...Object.keys(entry?.dependencies ?? {}), ...Object.keys(entry?.optionalDependencies ?? {})])
      edges.push({ parent: name, parentVersion: version, name: dep })
    for (const [dep, range] of Object.entries(declared.get(`${name}@${version}`) ?? {}))
      edges.push({ parent: name, parentVersion: version, name: dep, range: range as string })
  }
  return edges
}

function bunEdges(text: string): Edge[] {
  const lock = JSON.parse(text.replace(/,(\s*[}\]])/g, '$1')) as { workspaces?: Record<string, Record<string, unknown>>; packages?: Record<string, unknown[]> }
  const edges: Edge[] = []
  for (const [path, entry] of Object.entries(lock.workspaces ?? {}))
    edges.push(
      ...each(
        path ? `${path}/package.json` : 'the root package.json',
        undefined,
        entry.dependencies,
        entry.devDependencies,
        entry.optionalDependencies,
        entry.peerDependencies,
      ),
    )
  for (const entry of Object.values(lock.packages ?? {})) {
    if (typeof entry?.[0] !== 'string') continue
    const { name, range: version } = splitAt(entry[0])
    const meta = entry.find((part, index) => index > 0 && part && typeof part === 'object') as Record<string, unknown> | undefined
    edges.push(...each(name, version, meta?.dependencies, meta?.optionalDependencies, meta?.peerDependencies))
  }
  return edges
}

function yarnEdges(text: string): Edge[] {
  const edges: Edge[] = []
  let parent: string | undefined
  let version: string | undefined
  let pending: { name: string; range: string }[] = []
  let inDeps = false
  const flush = () => {
    if (parent) for (const dep of pending) edges.push({ parent, parentVersion: version, ...dep })
    parent = version = undefined
    pending = []
    inDeps = false
  }
  for (const raw of text.split('\n')) {
    if (/^\S.*:\s*$/.test(raw) && !raw.startsWith('#')) {
      flush()
      const first = raw.replace(/:\s*$/, '').split(',')[0]!.trim().replace(/^"|"$/g, '')
      parent = splitAt(first.replace(/@npm:/, '@')).name
      continue
    }
    if (/^ {2}(dependencies|optionalDependencies|peerDependencies):?\s*$/.test(raw)) {
      inDeps = true
      continue
    }
    if (inDeps && /^ {4}\S/.test(raw)) {
      const match = raw.trim().match(/^"?((?:@[^/"\s]+\/)?[^@"\s:]+)"?:?\s+"?([^"]+)"?$/)
      if (match) pending.push({ name: match[1] as string, range: (match[2] as string).replace(/^npm:/, '') })
      continue
    }
    inDeps = false
    const field = raw.match(/^\s+version:?\s+"?([^"\s]+)"?\s*$/)
    if (field) version = field[1]
  }
  flush()
  return edges
}

// ---------- a parent's declared range, where the lockfile doesn't keep it ----------

/** The folders `node_modules/.pnpm` may be in: the checkout's, or a workspace's above it, never above the repo's root. */
async function pnpmStores(co: Checkout) {
  if (!co.local) return []
  const depth = await depthInRepo(co)
  for (let up = 0; up <= depth; up++) {
    const dir = join(co.where, '../'.repeat(up), 'node_modules', '.pnpm')
    try {
      return (await readdir(dir)).map(entry => join(dir, entry))
    } catch {
      // not installed here: look further up
    }
  }
  return []
}

type Manifest = Record<string, unknown>
type Lookup = { manifest: Manifest } | { unknown: string }

/** The package.json of `name@version` as installed, else from the registry; why not, when neither has it. */
async function manifestOf(stores: string[], name: string, version: string, privateScopes: Set<string>): Promise<Lookup> {
  const folder = `${name.replace('/', '+')}@${version}`
  const dir = stores.find(store => {
    const base = posix.basename(store)
    return base === folder || base.startsWith(`${folder}_`) || base.startsWith(`${folder}(`)
  })
  const installed = dir ? Bun.file(join(dir, 'node_modules', name, 'package.json')) : undefined
  if (installed && (await installed.exists())) {
    try {
      return { manifest: (await installed.json()) as Manifest }
    } catch {
      return { unknown: `${name}@${version}: its installed package.json doesn't parse` }
    }
  }
  const scope = name.startsWith('@') ? name.split('/')[0]!.toLowerCase() : undefined
  if (scope && privateScopes.has(scope)) return { unknown: `${name}@${version}: not installed, and ${scope} is a private registry's scope` }
  try {
    const response = await get(`${env().STANDARDS_NPM_REGISTRY}/${name.replace('/', '%2F')}/${version}`)
    if (!response.ok) return { unknown: `${name}@${version}: the registry answered ${response.status}` }
    return { manifest: (await response.json()) as Manifest }
  } catch (error) {
    return { unknown: `${name}@${version}: the registry couldn't be asked (${(error as Error).message})` }
  }
}

/** Parent lookups one override may make, run together: a check offline or on a huge tree stays bounded. */
const LOOKUPS_PER_OVERRIDE = 25

/** Specifiers that aren't registry ranges: a workspace package, a link, a path, git or a tarball. Their parents get no override. */
const NOT_REGISTRY = /^(workspace:|link:|file:|portal:|git|github:|https?:|\.|\/|npm:)/

/**
 * An override (npm `overrides`, `pnpm.overrides` or pnpm-workspace.yaml `overrides`, yarn/bun `resolutions`) forces a
 * version its parents accept: within the major (for 0.x, the minor) each parent's declared range asks for. Forcing
 * another major puts code under a package that was never built or tested against it, and breaks where the API
 * changed. The parents are read from the lockfile; ranges the lockfile doesn't keep (pnpm), from each parent's
 * installed package.json or the registry (STANDARDS_NPM_REGISTRY; never for a scope an .npmrc maps to a private
 * registry). A range that can't be read is an error, never a pass.
 */
export default function overridesSameMajor(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const overrides: Override[] = []
    const problems: string[] = []
    const manifests = co.files.filter(path => posix.basename(path) === 'package.json' && !/(^|\/)(node_modules|fixtures?|examples?|vendor)\//.test(path))
    const workspaces = co.files.filter(path => posix.basename(path) === 'pnpm-workspace.yaml')
    const up = await above(co, ['package.json', 'pnpm-workspace.yaml', '.npmrc'])
    const catalogs = new Map<string, Record<string, string>>()
    const extensions: Record<string, Manifest> = {}
    for (const path of [...workspaces, ...up.filter(path => path.endsWith('pnpm-workspace.yaml'))]) {
      let yaml: {
        overrides?: Record<string, unknown>
        catalog?: Record<string, string>
        catalogs?: Record<string, Record<string, string>>
        packageExtensions?: Record<string, Manifest>
      } | null
      try {
        yaml = Bun.YAML.parse((await co.read(path)) ?? '') as typeof yaml
      } catch (error) {
        return { error: `${path} could not be parsed: ${(error as Error).message}` }
      }
      if (yaml?.catalog) catalogs.set('default', { ...catalogs.get('default'), ...yaml.catalog })
      for (const [name, entries] of Object.entries(yaml?.catalogs ?? {})) catalogs.set(name, { ...catalogs.get(name), ...entries })
      Object.assign(extensions, yaml?.packageExtensions)
      if (yaml?.overrides) overrides.push(...pnpmOverrides(path, yaml.overrides))
    }
    for (const path of [...manifests, ...up.filter(path => path.endsWith('package.json'))]) {
      try {
        overrides.push(...packageJsonOverrides(path, JSON.parse((await co.read(path)) ?? '{}')))
      } catch (error) {
        problems.push(`${path} could not be parsed: ${(error as Error).message}`)
      }
    }
    const npmrcs = [...co.files.filter(path => posix.basename(path) === '.npmrc'), ...up.filter(path => path.endsWith('.npmrc'))]
    const privateScopes = new Set<string>()
    for (const path of npmrcs) for (const scope of scopeRegistries((await co.read(path)) ?? '').keys()) privateScopes.add(scope)

    /** `catalog:` and `catalog:<name>`, as pnpm-workspace.yaml defines them; undefined when it doesn't. */
    const fromCatalog = (name: string, spec: string) => catalogs.get(spec.slice('catalog:'.length) || 'default')?.[name]

    const pinned: (Override & { version: string })[] = []
    for (const override of overrides) {
      let forced = override.forced
      if (forced.startsWith('catalog:')) {
        const resolved = fromCatalog(override.name, forced)
        if (!resolved) {
          problems.push(`${override.source}: ${override.key} forces ${forced}, which no pnpm-workspace.yaml catalog defines for ${override.name}`)
          continue
        }
        forced = resolved
      }
      if (forced.startsWith('$')) {
        problems.push(`${override.source}: ${override.key} forces ${forced}, which names no dependency of that package.json`)
        continue
      }
      if (NOT_A_VERSION.test(forced)) continue
      const version = lowest(forced)
      if (!version) {
        problems.push(`${override.source}: ${override.key} forces ${forced}, which isn't a version or range`)
        continue
      }
      pinned.push({ ...override, forced, version })
    }
    if (pinned.length === 0 && problems.length === 0)
      return { na: overrides.length ? `${plural(overrides.length, 'override')}, none forcing a version` : `no overrides or resolutions in ${co.where}` }

    const own = co.files.filter(path => LOCKFILES.includes(posix.basename(path)) && !/(^|\/)(node_modules|fixtures?|examples?)\//.test(path))
    const lockfiles = own.length ? own : (await above(co, LOCKFILES)).slice(0, 1)
    if (pinned.length && lockfiles.length === 0)
      return { error: `${plural(pinned.length, 'override')} but no lockfile to find the packages that depend on them: commit the lockfile` }
    const edges: Edge[] = []
    for (const file of lockfiles) {
      const whole = co.local ? Bun.file(join(co.where, file)) : undefined
      const text = whole && (await whole.exists()) ? await whole.text() : await co.read(file)
      try {
        if (text) edges.push(...edgesOf(file, text))
      } catch (error) {
        return { error: `${file} could not be parsed: ${(error as Error).message}` }
      }
    }

    const stores = await pnpmStores(co)
    const lookups = new Map<string, Promise<Lookup>>()
    const lookup = (name: string, version: string) => {
      const key = `${name}@${version}`
      if (!lookups.has(key)) lookups.set(key, manifestOf(stores, name, version, privateScopes))
      return lookups.get(key) as Promise<Lookup>
    }
    const hits: string[] = []
    const unknown = new Set<string>()
    let compared = 0
    for (const override of pinned) {
      const parents = edges.filter(edge => edge.name === override.name && (!override.parent || edge.parent === override.parent))
      // the parents whose range the lockfile doesn't keep, looked up together, at most LOOKUPS_PER_OVERRIDE of them
      const missing = [...new Set(parents.filter(edge => edge.range === undefined && edge.parentVersion).map(edge => `${edge.parent}@${edge.parentVersion}`))]
      const asked = new Set(missing.slice(0, LOOKUPS_PER_OVERRIDE))
      if (missing.length > asked.size) unknown.add(`${override.key}: ${missing.length - asked.size} more parents than the ${LOOKUPS_PER_OVERRIDE} looked up`)
      const found = new Map<string, Lookup>(
        await Promise.all(
          parents
            .filter(edge => edge.range === undefined && edge.parentVersion && asked.has(`${edge.parent}@${edge.parentVersion}`))
            .map(async edge => [`${edge.parent}@${edge.parentVersion}`, await lookup(edge.parent, edge.parentVersion as string)] as const),
        ),
      )
      const seen = new Set<string>()
      for (const edge of parents) {
        const parent = `${edge.parent}${edge.parentVersion ? `@${edge.parentVersion}` : ''}`
        let range = edge.range
        if (range === undefined) {
          if (!edge.parentVersion) {
            unknown.add(`${parent}: the lockfile names no version or range`)
            continue
          }
          const result = found.get(parent)
          if (!result) continue
          if ('unknown' in result) {
            unknown.add(result.unknown)
            continue
          }
          const extension = extensions[edge.parent] ?? {}
          const declared = {
            ...(extension.peerDependencies as object),
            ...(extension.dependencies as object),
            ...(result.manifest.peerDependencies as object),
            ...(result.manifest.optionalDependencies as object),
            ...(result.manifest.dependencies as object),
          } as Record<string, string>
          range = declared[override.name]
          if (range === undefined) {
            unknown.add(`${parent}: its package.json doesn't declare ${override.name}`)
            continue
          }
        }
        if (range.startsWith('catalog:')) {
          const resolved = fromCatalog(override.name, range)
          if (!resolved) {
            unknown.add(`${parent}: ${range} for ${override.name} is in no catalog`)
            continue
          }
          range = resolved
        }
        if (NOT_REGISTRY.test(range)) continue
        const any = /^(\*|x|latest)$/i.test(range.trim())
        if (!any && !isRange(range)) {
          unknown.add(`${parent}: "${range}" for ${override.name} isn't a range`)
          continue
        }
        const from = lowest(range)
        // `pkg@<1.32.0`: a parent whose range lies outside the selector isn't touched by this override
        if (override.selector && from && !satisfies(from, override.selector)) continue
        compared++
        if (satisfies(override.version, range) || (from && line(override.version) === line(from))) continue
        if (seen.has(parent)) continue
        seen.add(parent)
        hits.push(
          `${override.source}: ${override.key} forces ${override.name} ${override.forced}, but ${parent} asks for ${range}${from ? ` (${line(from)}, not ${line(override.version)})` : ''}`,
        )
      }
    }
    const gaps = [...problems, ...unknown]
    if (hits.length)
      return {
        fail: `${plural(hits.length, 'override')} forcing a major the parent doesn't ask for: ${listed(hits)}${gaps.length ? `; also unread: ${listed(gaps, 4)}` : ''}`,
      }
    if (gaps.length) return { error: `${plural(gaps.length, 'range')} or override that couldn't be read, so the overrides aren't judged: ${listed(gaps)}` }
    return {
      pass: `${plural(pinned.length, 'override')} checked against ${plural(compared, 'declared range')}: each stays in the major its parents ask for`,
    }
  })
}
