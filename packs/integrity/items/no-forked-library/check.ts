import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, depthInRepo, inRepo, isDeployed, lineAt, listed, ownerOf, type Package, packagesOf, plural, scrub } from '../../integrity.ts'

/** The org's component libraries: an app that depends on one builds its interface from it. */
export const UI_LIBRARIES = ['@utegsk/ui', '@justanarthur/modo-ui']

/** A component's name: PascalCase with a lowercase letter, so constants (`SIZES`, `UI`) don't count. */
const COMPONENT = /^[A-Z][a-z0-9]+[A-Za-z0-9]*$/

const EXTENSIONS = ['', '.d.ts', '.d.mts', '.ts', '.tsx', '.js', '.mjs', '.jsx', '/index.d.ts', '/index.ts', '/index.tsx', '/index.js', '/index.mjs']

/** The file a module path names: as written, with an extension, or its folder's index; `.js` read as its `.d.ts` too. */
async function resolveFile(co: Checkout, path: string) {
  const stems = [path, path.replace(/\.(m|c)?js$/, ''), path.replace(/\.(m|c)?js$/, '.d.ts')]
  for (const stem of new Set(stems))
    for (const ext of EXTENSIONS) {
      const candidate = stem + ext
      if (/\.\w+$/.test(posix.basename(candidate)) || ext) {
        const text = await co.read(candidate)
        if (text !== undefined) return { path: candidate, text }
      }
    }
  return undefined
}

/** The entry an `exports['.']` condition object points to, types and source first. */
function entryOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (!value || typeof value !== 'object') return undefined
  const conditions = value as Record<string, unknown>
  for (const key of ['types', 'source', 'import', 'module', 'default', 'require', 'node'])
    if (key in conditions) {
      const found = entryOf(conditions[key])
      if (found) return found
    }
  return undefined
}

/** Names a module exports as values (not types), following `export * from` into the files it names. */
async function exportedNames(co: Checkout, file: { path: string; text: string }, seen = new Set<string>(), texts: string[] = []): Promise<Set<string>> {
  const names = new Set<string>()
  if (seen.has(file.path) || seen.size > 400) return names
  seen.add(file.path)
  texts.push(file.text)
  const { code, uncommented } = scrub(file.text)
  for (const match of code.matchAll(/\bexport\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|enum)\s+([A-Za-z_$][\w$]*)/g))
    names.add(match[1] as string)
  for (const match of uncommented.matchAll(/\bexport\s+(type\s+)?\{([^}]*)\}/g)) {
    if (match[1]) continue
    for (const part of (match[2] as string).split(',')) {
      const spec = part.trim()
      if (!spec || spec.startsWith('type ')) continue
      const exported = spec
        .split(/\s+as\s+/)
        .at(-1)
        ?.trim()
      if (exported && exported !== 'default') names.add(exported)
    }
  }
  for (const match of uncommented.matchAll(/\bexport\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from/g)) names.add(match[1] as string)
  for (const match of uncommented.matchAll(/\bexport\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
    const spec = match[1] as string
    if (!spec.startsWith('.')) continue
    const next = await resolveFile(co, posix.normalize(posix.join(posix.dirname(file.path), spec)))
    if (next) for (const name of await exportedNames(co, next, seen, texts)) names.add(name)
  }
  return names
}

/**
 * Where the library's package.json is: installed in node_modules beside the app or above it (a hoisting monorepo, or
 * the workspace above a checkout of one app), or a workspace package of the same repo.
 */
async function libraryRoot(co: Checkout, pkg: Package, packages: Package[], lib: string, depth: number) {
  const local = packages.find(other => other.name === lib)
  if (local) return local.dir === '.' ? '' : local.dir
  // up to the repo's root, never into a folder that holds it
  const levels = (pkg.dir === '.' ? 0 : pkg.dir.split('/').length) + depth
  for (let up = 0; up <= levels; up++) {
    const root = posix.normalize(posix.join(pkg.dir, '../'.repeat(up), 'node_modules', lib))
    if ((await co.read(`${root}/package.json`)) !== undefined) return root
  }
  return undefined
}

/** The component names a library exports from its main entry: what its package.json's types or source point at. */
export async function libraryComponents(co: Checkout, root: string) {
  const at = (path: string) => (root ? posix.join(root, path) : path)
  let manifest: Record<string, unknown>
  try {
    manifest = JSON.parse((await co.read(at('package.json'))) ?? '{}')
  } catch {
    return undefined
  }
  const exports = manifest.exports as Record<string, unknown> | string | undefined
  const main = typeof exports === 'string' || (exports && !('.' in exports)) ? entryOf(exports) : entryOf(exports?.['.'])
  const candidates = [main, manifest.types, manifest.typings, manifest.source, manifest.module, manifest.main, 'src/index', 'index'].filter(
    (entry): entry is string => typeof entry === 'string',
  )
  for (const entry of candidates) {
    const file = await resolveFile(co, at(entry.replace(/^\.\//, '')))
    if (!file) continue
    const texts: string[] = []
    const names = [...(await exportedNames(co, file, new Set(), texts))].filter(name => COMPONENT.test(name))
    if (names.length) return { entry: file.path, names: new Set(names), texts }
  }
  return undefined
}

/** A name as a regex that matches only itself: names come from source text, never as a pattern. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * What the file takes from the library and uses: the names it imports as values (by the library's name for them,
 * statically or read off an `import()`) whose local binding appears again past the import, and its namespace imports.
 * An import nobody uses builds on nothing.
 */
function importedFrom(text: string, lib: string) {
  const bindings = new Map<string, string>()
  const namespaces: string[] = []
  const escaped = escapeRegExp(lib)
  // a clause holds no quote: without semicolons, one that could would run on from an earlier import to this one
  const pattern = new RegExp(`\\bimport\\s+(?!type\\s)([^;'"]*?)\\s+from\\s+['"]${escaped}(/[^'"]*)?['"]`, 'g')
  // comments blanked, strings kept: an import written in a comment is no import
  const { code, uncommented } = scrub(text)
  for (const match of uncommented.matchAll(pattern)) {
    const clause = match[1] as string
    const subpath = match[2] ?? ''
    const named = clause.match(/\{([^}]*)\}/)?.[1]
    for (const part of named?.split(',') ?? []) {
      const spec = part.trim()
      if (!spec || spec.startsWith('type ')) continue
      const [imported, local] = spec.split(/\s+as\s+/)
      bindings.set(imported!.trim(), (local ?? imported)!.trim())
    }
    const namespace = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/)?.[1]
    if (namespace) namespaces.push(namespace)
    const defaulted = clause
      .replace(/\{[^}]*\}|\*\s+as\s+[\w$]+/g, '')
      .replace(/,/g, ' ')
      .trim()
    if (defaulted) {
      // `import UiButton from '@lib/components/button'`: the component the subpath is named after
      const last = subpath.split('/').filter(Boolean).at(-1)
      bindings.set(last ? last.replace(/(^|[-_])(\w)/g, (_, __, char: string) => char.toUpperCase()) : defaulted, defaulted)
    }
  }
  const used = (local: string) => (code.match(new RegExp(`(?<![\\w$.])${escapeRegExp(local)}(?![\\w$])`, 'g')) ?? []).length > 1
  const names = new Set([...bindings].filter(([, local]) => used(local)).map(([imported]) => imported))
  // `dynamic(() => import('@lib/components/badge').then(m => m.Badge))`: the names it reads off the module
  if (new RegExp(`\\bimport\\s*\\(\\s*['"]${escaped}(/[^'"]*)?['"]\\s*\\)`).test(uncommented))
    for (const match of text.matchAll(/\.([A-Z][\w$]*)\b/g)) names.add(match[1] as string)
  return { names, namespaces: namespaces.filter(namespace => used(namespace)) }
}

/**
 * What a component is assigned: a function, an arrow, a call that makes one (`forwardRef(`, `memo(`, `dynamic(`,
 * styled.button`…`) or another library's part (`TabsPrimitive.Root`). Not an object, array or literal.
 */
const COMPONENT_VALUE =
  /^\s*(?::\s*[^=]*?)?=\s*(?:async\s+)?(?:\(|<|function\b|[A-Za-z_$][\w$.]*\s*(?:<[^;=]*?>)?\s*[(`]|[a-z_$][\w$]*\s*=>|[A-Za-z_$][\w$]*\.[A-Z][\w$]*\s*(?:;|\n|$))/

/** Components the file defines and exports itself: `export function Button`, `export const Badge = (…) =>`, `function Card…; export { Card }`. */
function definedComponents(text: string) {
  const { code, uncommented } = scrub(text)
  const found = new Map<string, number>()
  for (const match of code.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:(function\s*\*?\s*|class\s+)|(?:const|let|var)\s+)([A-Z][\w$]*)/g)) {
    const end = (match.index ?? 0) + match[0].length
    if (!match[1] && !COMPONENT_VALUE.test(code.slice(end, end + 200))) continue
    found.set(match[2] as string, lineAt(code, match.index ?? 0))
  }
  for (const match of uncommented.matchAll(/\bexport\s+\{([^}]*)\}(?!\s*from)/g))
    for (const part of (match[1] as string).split(',')) {
      const [local, exported] = part.trim().split(/\s+as\s+/)
      const name = (exported ?? local)?.trim()
      if (!name || !local || !/^[A-Z]/.test(name)) continue
      const declared = code.match(
        new RegExp(`\\b(?:function\\s*\\*?\\s*|class\\s+)${escapeRegExp(local.trim())}\\b|\\b(?:const|let|var)\\s+${escapeRegExp(local.trim())}\\b`),
      )
      if (!declared) continue
      const after = (declared.index ?? 0) + declared[0].length
      if (/^(?:const|let|var)/.test(declared[0]) && !COMPONENT_VALUE.test(code.slice(after, after + 200))) continue
      found.set(name, lineAt(code, declared.index ?? 0))
    }
  return found
}

/** Names an app gives its own parts: a library's Header or Link is no reason to call the site's own a fork. */
const APP_SPECIFIC =
  /^(Header|Footer|Logo|Link|Nav|Navbar|Navigation|Layout|Hero|Page|Section|Container|Image|Icon|Title|Heading|Text|Main|Sidebar|Menu|Breadcrumbs?)$/

/** The props the library declares for a component (`interface ButtonProps { variant?: …; size?: … }`), from its d.ts files. */
function libraryProps(texts: string[], name: string) {
  const props = new Set<string>()
  for (const text of texts)
    for (const match of text.matchAll(new RegExp(`\\b(?:interface|type)\\s+${escapeRegExp(name)}Props\\b[^{=]*=?[^{]*\\{([^}]*)\\}`, 'g')))
      for (const member of (match[1] as string).split(/[;\n]/)) {
        const prop = member.match(/^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:/)?.[1]
        if (prop) props.add(prop)
      }
  return props
}

/** Whether a local component with an app's own name copies the library's: its props or its variants function, or it says it is the library's. */
function replicates(text: string, name: string, lib: string, texts: string[]) {
  if (text.includes(lib) || new RegExp(`\\b${escapeRegExp(name[0]!.toLowerCase() + name.slice(1))}Variants\\b`).test(text)) return true
  const props = [...libraryProps(texts, name)].filter(prop => !/^(children|className|style|id|ref|key|asChild)$/.test(prop))
  return props.filter(prop => new RegExp(`\\b${escapeRegExp(prop)}\\b`).test(text)).length >= 2
}

/** Folders of primitives (`components/ui/`, `primitives/`): a component there under a library name is a copy of the library's, whatever else it imports. */
const PRIMITIVES = /(^|\/)(ui|primitives)\//

/**
 * An app that depends on one of the org's component libraries doesn't define its own components under the names the
 * library exports (Button, Badge, Card, Tabs…): that is a fork of the library, which drifts from it and misses its
 * fixes. A file that imports the component from the library and wraps or re-exports it is fine.
 */
export default function noForkedLibrary(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const packages = await packagesOf(co)
    const users = packages.flatMap(pkg => UI_LIBRARIES.filter(lib => lib in pkg.deps && pkg.name !== lib).map(lib => ({ pkg, lib })))
    if (users.length === 0) return { na: `no package in ${co.where} depends on ${UI_LIBRARIES.join(' or ')}` }
    const depth = await depthInRepo(co)
    const hits: string[] = []
    const unread: string[] = []
    const read: string[] = []
    const libraries = new Map<string, { lib: string; names: Set<string>; texts: string[] }[]>()
    for (const { pkg, lib } of users) {
      const root = await libraryRoot(co, pkg, packages, lib, depth)
      const library = root === undefined ? undefined : await libraryComponents(co, root)
      if (!library) {
        unread.push(`${lib} (${pkg.dir === '.' ? pkg.name : pkg.dir})`)
        continue
      }
      read.push(`${lib}: ${plural(library.names.size, 'component')} from ${library.entry}`)
      libraries.set(pkg.dir, [...(libraries.get(pkg.dir) ?? []), { lib, names: library.names, texts: library.texts }])
    }
    for (const pkg of new Set(users.map(user => user.pkg))) {
      const own = libraries.get(pkg.dir) ?? []
      if (own.length === 0) continue
      const libraryDirs = own.flatMap(({ lib }) => packages.find(other => other.name === lib)?.dir ?? []).filter(dir => dir !== '.')
      const files = co.files.filter(
        path => isDeployed(path) && /\.[cm]?[tj]sx?$/.test(path) && ownerOf(path, packages) === pkg && !libraryDirs.some(dir => path.startsWith(`${dir}/`)),
      )
      for (const path of files) {
        const text = await co.read(path)
        if (!text) continue
        const defined = definedComponents(text)
        if (defined.size === 0) continue
        const taken = new Map(own.map(library => [library.lib, importedFrom(text, library.lib)]))
        // code only: `Ui.Button` in a string or a comment is no use of the namespace
        const { code } = scrub(text)
        // building on a library: one of its components or its namespace is imported and used (`cn` alone is no component)
        const buildsOn = (library: (typeof own)[number]) => {
          const { names, namespaces } = taken.get(library.lib)!
          return namespaces.length > 0 || [...names].some(imported => library.names.has(imported))
        }
        /** Why `name` is a fork of `library`, or nothing when it wraps, re-exports or composes it. */
        const forks = (name: string, library: (typeof own)[number]) => {
          const mine = taken.get(library.lib)!
          if (mine.names.has(name)) return
          if (APP_SPECIFIC.test(name) && !replicates(text, name, library.lib, library.texts)) return
          if (mine.namespaces.some(namespace => new RegExp(`\\b${escapeRegExp(namespace)}\\.${escapeRegExp(name)}\\b`).test(code))) return
          // A section built from the same library composes it (a `Table` block made of its PageSection). Built only from
          // another org library (a Table block of @utegsk/ui's PageSection, though modo-ui exports Table), it composes
          // that one unless it copies this library's own (its props or its variants). A primitive copies whatever it imports.
          const composes = buildsOn(library) || (own.some(other => other !== library && buildsOn(other)) && !replicates(text, name, library.lib, library.texts))
          if (composes && !PRIMITIVES.test(path)) return
          return `${composes ? ' in a primitives folder' : " without using the library's components"}, though ${library.lib} exports ${name}`
        }
        /** The component wraps or re-exports one library's own of that name: no fork of any library's. */
        const supplied = (name: string) =>
          [...taken.values()].some(
            ({ names, namespaces }) =>
              names.has(name) || namespaces.some(namespace => new RegExp(`\\b${escapeRegExp(namespace)}\\.${escapeRegExp(name)}\\b`).test(code)),
          )
        for (const [name, line] of defined) {
          if (supplied(name)) continue
          // every library that exports the name judges it, so building on one never excuses a copy of the other's;
          // one hit per component, from the first library it forks
          const why = own
            .filter(library => library.names.has(name))
            .map(library => forks(name, library))
            .find(Boolean)
          if (why) hits.push(`${path}:${line} defines ${name}${why}`)
        }
      }
    }
    if (hits.length) return { fail: `${plural(hits.length, 'component')} forked from the library instead of imported: ${listed(hits)}` }
    if (unread.length) return { error: `can't read the exports of ${unread.join(', ')}: install the dependencies in ${co.where}` }
    return { pass: `no local component shadows the library's (${read.join('; ')})` }
  })
}
