import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'
import { closingIn, depthInRepo, lineAt, nestedFunctions, ownerOf, type Package, packagesOf, scrub } from '../../integrity.ts'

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
async function exportedNames(co: Checkout, file: { path: string; text: string }, seen = new Set<string>()): Promise<Set<string>> {
  const names = new Set<string>()
  if (seen.has(file.path) || seen.size > 400) return names
  seen.add(file.path)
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
    if (next) for (const name of await exportedNames(co, next, seen)) names.add(name)
  }
  return names
}

/**
 * The declaration files a module's types come from: the module and every relative file it re-exports from
 * (`export * from`, `export { Badge } from`, `export type { BadgeProps } from`), where a component's props are declared.
 */
async function declarationTexts(co: Checkout, file: { path: string; text: string }, seen = new Set<string>()): Promise<string[]> {
  if (seen.has(file.path) || seen.size > 400) return []
  seen.add(file.path)
  const texts = [file.text]
  for (const match of scrub(file.text).uncommented.matchAll(/\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s+['"](\.[^'"]*)['"]/g)) {
    const next = await resolveFile(co, posix.normalize(posix.join(posix.dirname(file.path), match[1] as string)))
    if (next) texts.push(...(await declarationTexts(co, next, seen)))
  }
  return texts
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
    const names = [...(await exportedNames(co, file))].filter(name => COMPONENT.test(name))
    if (!names.length) continue
    // the org libraries this one is built on: a component built on it is built on them too
    const deps = { ...(manifest.peerDependencies as object), ...(manifest.dependencies as object) }
    const covers = UI_LIBRARIES.filter(lib => lib in deps && lib !== manifest.name)
    return { entry: file.path, names: new Set(names), texts: await declarationTexts(co, file), covers }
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
  const found = new Map<string, { line: number; at: number }>()
  for (const match of code.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(?:(function\s*\*?\s*|class\s+)|(?:const|let|var)\s+)([A-Z][\w$]*)/g)) {
    const end = (match.index ?? 0) + match[0].length
    if (!match[1] && !COMPONENT_VALUE.test(code.slice(end, end + 200))) continue
    found.set(match[2] as string, { line: lineAt(code, match.index ?? 0), at: match.index ?? 0 })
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
      found.set(name, { line: lineAt(code, declared.index ?? 0), at: declared.index ?? 0 })
    }
  return found
}

/** Names an app gives its own parts: a library's Header or Link is no reason to call the site's own a fork. */
const APP_SPECIFIC =
  /^(Header|Footer|Logo|Link|Nav|Navbar|Navigation|Layout|Hero|Page|Section|Container|Image|Icon|Title|Heading|Text|Main|Sidebar|Menu|Breadcrumbs?)$/

/** Props every component takes: sharing them copies nothing. */
const TRIVIAL = /^(children|className|style|id|ref|key|asChild)$/

/**
 * The props the library declares for a component (`interface ButtonProps { variant?: …; size?: … }`), from its d.ts
 * files. A union alias (`type ModalProps = A | B;`) has no members of its own: the match stops at its `;`.
 */
function libraryProps(texts: string[], name: string) {
  const props = new Set<string>()
  for (const text of texts)
    for (const match of text.matchAll(new RegExp(`\\b(?:interface|type)\\s+${escapeRegExp(name)}Props\\b[^{=;]*=?[^{;]*\\{([^}]*)\\}`, 'g')))
      for (const member of (match[1] as string).split(/[;\n]/)) {
        const prop = member.match(/^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\??\s*:/)?.[1]
        if (prop) props.add(prop)
      }
  return props
}

/** The keys of the object pattern or type whose `{` is at `open` in scrubbed code: `{ a, b = 1, c: d, ...rest }`, `{ a?: T; readonly b: U }`. */
function keysOf(code: string, open: number) {
  const keys = new Set<string>()
  const close = closingIn(code, open)
  if (close < 0) return keys
  let depth = 0
  let start = open + 1
  const take = (end: number) => {
    const key = code.slice(start, end).match(/^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)/)?.[1]
    if (key) keys.add(key)
  }
  for (let i = open + 1; i < close; i++) {
    const char = code[i] as string
    if ('({[<'.includes(char)) depth++
    // `=>` in a member's function type closes nothing
    else if (')}]'.includes(char) || (char === '>' && code[i - 1] !== '=')) depth--
    else if (depth === 0 && /[,;\n]/.test(char)) {
      take(i)
      start = i + 1
    }
  }
  take(close)
  return keys
}

/** Where a component's parameter list opens: `function Name(`, `= (…) =>`, `= async function (`, through `forwardRef(`, `memo(` and other wrappers. */
function paramsAt(code: string, at: number): number | undefined {
  const header = /^[^(=]*?(?:\bfunction\b\s*\*?\s*[\w$]*\s*(?:<[^()]*>)?\s*(?=\()|=(?!=))/.exec(code.slice(at))
  if (!header) return undefined
  let i = at + header[0].length
  for (let hops = 0; hops < 4; hops++) {
    const rest = code.slice(i)
    const lead = rest.match(/^\s*(?:async\s+)?/)?.[0] ?? ''
    i += lead.length
    if (code[i] === '(') return i
    const fn = /^function\b\s*\*?\s*[\w$]*\s*(?:<[^()]*>)?\s*\(/.exec(code.slice(i))
    if (fn) return i + fn[0].length - 1
    // a wrapper: `React.forwardRef<…>(`, `memo(`
    const call = /^[A-Za-z_$][\w$.]*\s*(?:<[^()]*>)?\s*\(/.exec(code.slice(i))
    if (!call) return undefined
    i += call[0].length
  }
  return undefined
}

/**
 * Where a component's definition ends in scrubbed code: a function's closing brace, or the end of a `const`'s
 * initializer (a `;`, or a line break that no operator, bracket or `.then` carries on).
 */
function extentOf(code: string, at: number) {
  if (/^[^(=]*?\bfunction\b/.test(code.slice(at))) {
    const open = paramsAt(code, at)
    const close = open === undefined ? -1 : closingIn(code, open)
    const brace = close < 0 ? -1 : code.indexOf('{', close)
    const end = brace < 0 ? -1 : closingIn(code, brace)
    return end < 0 ? code.length : end + 1
  }
  const equals = code.indexOf('=', at)
  if (equals < 0) return code.length
  let depth = 0
  for (let i = equals + 1; i < code.length; i++) {
    const char = code[i] as string
    if ('({['.includes(char)) depth++
    else if (')}]'.includes(char) && --depth < 0) return i
    else if (depth === 0 && char === ';') return i
    else if (depth === 0 && char === '\n') {
      const before = code.slice(equals + 1, i).trimEnd()
      const after = code.slice(i).trimStart()
      if (before && !/(=>|[=(,?:&|+\-*/.])$/.test(before) && !/^[.?:&|+\-*/)\]}]/.test(after)) return i
    }
  }
  return code.length
}

/** Names bound by spreading the rest of an object pattern (`{ href, ...rest }`). */
const restsOf = (pattern: string) => [...pattern.matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/g)].map(match => match[1] as string)

/**
 * The props a component takes, and whether that list is complete: what it destructures from its first parameter or
 * from that parameter in its body (`const { variant } = props`), what it reads off the parameter or a rest binding
 * (`props.size`, `rest.variant`), and the members of the parameter's type when it is inline or a type of the file. A
 * type from elsewhere (`React.ComponentProps<'a'> & {…}`, an imported `Props`) leaves the list incomplete.
 */
function declaredProps(code: string, at: number, end: number) {
  const props = new Set<string>()
  const open = paramsAt(code, at)
  const close = open === undefined ? -1 : closingIn(code, open)
  const first = close < 0 ? null : code.slice(open! + 1, close).match(/^\s*(\{|[A-Za-z_$][\w$]*)/)
  if (!first) return { props, complete: false }
  const bindings: string[] = []
  let typeFrom: number
  let destructured = false
  if (first[1] === '{') {
    const brace = open! + first[0].length
    const shut = closingIn(code, brace)
    for (const key of keysOf(code, brace)) props.add(key)
    bindings.push(...restsOf(code.slice(brace, shut)))
    destructured = bindings.length === 0
    typeFrom = shut + 1
  } else {
    bindings.push(first[1] as string)
    typeFrom = open! + 1 + first[0].length
  }
  // reads off the parameter or a rest binding, and patterns destructured from them, in the component's own code
  for (let i = 0; i < bindings.length && i < 8; i++) {
    const binding = escapeRegExp(bindings[i] as string)
    for (const read of code.slice(at, end).matchAll(new RegExp(`(?<![\\w$.])${binding}\\??\\.([A-Za-z_$][\\w$]*)`, 'g'))) props.add(read[1] as string)
    const pattern = /\b(?:const|let|var)\s+\{/g
    pattern.lastIndex = at
    for (let match = pattern.exec(code); match && match.index < end; match = pattern.exec(code)) {
      const brace = match.index + match[0].length - 1
      const shut = closingIn(code, brace)
      if (shut < 0 || !new RegExp(`^\\s*(?::[^=]*)?=\\s*${binding}(?![\\w$])`).test(code.slice(shut + 1))) continue
      for (const key of keysOf(code, brace)) props.add(key)
      bindings.push(...restsOf(code.slice(brace, shut)))
    }
  }
  const type = code.slice(typeFrom, close).match(/^\s*\??\s*:\s*(?:(\{)|([A-Za-z_$][\w$]*)\s*(?=[,)=]|$))/)
  if (type?.[1]) {
    for (const key of keysOf(code, typeFrom + type[0].length - 1)) props.add(key)
    return { props, complete: true }
  }
  if (type?.[2]) {
    const local = escapeRegExp(type[2])
    const declared = new RegExp(`\\binterface\\s+${local}\\b[^{]*\\{|\\btype\\s+${local}\\s*(?:<[^=]*>)?\\s*=\\s*\\{`).exec(code)
    if (declared) {
      for (const key of keysOf(code, declared.index + declared[0].length - 1)) props.add(key)
      return { props, complete: true }
    }
    return { props, complete: false }
  }
  // no type: complete only when the parameter is destructured whole, without a rest
  return { props, complete: destructured && !/^\s*\??\s*:/.test(code.slice(typeFrom, close)) }
}

/** One org library as the app has it installed. */
interface Library {
  lib: string
  names: Set<string>
  texts: string[]
  /** the org libraries it is built on (its dependencies): building on it builds on them */
  covers: string[]
}

/**
 * Whether the component defined at `at` copies the library's of its name: it takes two of the props the library
 * declares for it, calls its variants function (`badgeVariants`), with `element` draws the element it stands for
 * (a `Table` drawing a `<table>`), or, with `mentions`, the file names the library.
 */
function copies(text: string, code: string, name: string, at: number, library: Library, { element = false, mentions = true } = {}) {
  if (mentions && text.includes(library.lib)) return true
  if (new RegExp(`\\b${escapeRegExp(name[0]!.toLowerCase() + name.slice(1))}Variants\\b`).test(code)) return true
  if (element && new RegExp(`<${escapeRegExp(name.toLowerCase())}[\\s>/]`).test(code)) return true
  const theirs = libraryProps(library.texts, name)
  const end = extentOf(code, at)
  const { props, complete } = declaredProps(code, at, end)
  // props whose type can't be read: the library's props the component's own code names
  if (!complete) for (const prop of theirs) if (new RegExp(`(?<![\\w$])${escapeRegExp(prop)}(?![\\w$])`).test(code.slice(at, end))) props.add(prop)
  return [...props].filter(prop => theirs.has(prop) && !TRIVIAL.test(prop)).length >= 2
}

/**
 * A CMS block's variant named after its file (`<block>/variants/card.tsx` exporting `Card`) or a block named after its
 * own (`banner.block.tsx` exporting `Banner`): the editor's choice of layout, not the library's component. Only in a
 * block's folder, one with a config that declares the block (`config.ts` with a `Block` and its `slug`): a `variants/`
 * folder anywhere else is no block's.
 */
async function variantName(co: Checkout, path: string, name: string) {
  const match = path.match(/^(?:(.*)\/)?variants\/([^/]+?)\.[cm]?[jt]sx?$/) ?? path.match(/^(?:(.*)\/)?([^/]+?)\.block\.[cm]?[jt]sx?$/)
  if (!match || (match[2] as string).replace(/(^|[-_.])(\w)/g, (_, __, char: string) => char.toUpperCase()) !== name) return false
  const folder = match[1] ?? '.'
  for (const file of co.files.filter(file => posix.dirname(file) === folder && /(^|\.)config\.[cm]?[jt]s$/.test(posix.basename(file)))) {
    const text = await co.read(file)
    if (text && declaresBlock(text)) return true
  }
  return false
}

/**
 * Whether a config declares a Payload block in its code (comments and strings aside): an object with a `slug` typed
 * as one (`const Hero: Block = { slug: … }`) or checked against it (`{ slug: … } satisfies Block`).
 */
function declaresBlock(text: string) {
  const { code } = scrub(text)
  const hasSlug = (open: number, close: number) => open >= 0 && close > open && /\bslug\s*:/.test(code.slice(open, close))
  for (const match of code.matchAll(/:\s*Block\s*=\s*\{/g)) {
    const open = (match.index ?? 0) + match[0].length - 1
    if (hasSlug(open, closingIn(code, open))) return true
  }
  for (const match of code.matchAll(/\}\s*(?:as\s+const\s+)?satisfies\s+Block\b/g)) {
    const close = match.index ?? 0
    let depth = 0
    let open = -1
    for (let i = close; i >= 0; i--) {
      if (code[i] === '}') depth++
      else if (code[i] === '{' && --depth === 0) {
        open = i
        break
      }
    }
    if (hasSlug(open, close)) return true
  }
  return false
}

/** Whether the file uses two or more parts of one library component (`Dialog`, `DialogContent`; `FormItem`, `FormLabel` of `Form`). */
const usesParts = (used: string[], names: Set<string>) =>
  [...names].some(base => used.filter(part => part.startsWith(base) && (part === base || /^[A-Z]/.test(part.slice(base.length)))).length >= 2)

/**
 * The relative module the component defined at `at` is a loader of, when its own value is the loader: a `const` whose
 * initializer is `dynamic(() => import('./X')…)`, `lazy(() => import('./X'))` or `import('./X').then(…)`, or a function
 * whose own body (not a callback in it) does `const { X } = await import('./X')` and every return of its own is `<X …>`. An import anywhere else (an effect,
 * another export) loads nothing for it.
 */
function loadsFrom(text: string, code: string, name: string, at: number) {
  const { uncommented } = scrub(text)
  const specAt = (index: number) => uncommented.slice(index).match(/^import\s*\(\s*['"](\.{1,2}\/[^'"]*)['"]\s*\)/)?.[1]
  const definition = code.slice(at)
  const initializer = /^[^(=]*?\bfunction\b/.test(definition) ? null : /^[^(=]*?=(?!=)\s*/.exec(definition)
  if (initializer) {
    const from = at + initializer[0].length
    const wrapper = /^(?:[A-Za-z_$][\w$]*\.)?(?:dynamic|lazy)\s*(?:<[^()]*>)?\s*\(\s*(?:async\s*)?\(\s*\)\s*=>\s*/.exec(code.slice(from))
    const call = from + (wrapper?.[0].length ?? 0)
    const spec = specAt(call)
    return spec && (wrapper || /^import\s*\([^)]*\)\s*\.then\b/.test(code.slice(call))) ? [spec] : []
  }
  const open = paramsAt(code, at)
  const params = open === undefined ? -1 : closingIn(code, open)
  const body = params < 0 ? -1 : code.indexOf('{', params)
  if (body < 0) return []
  const end = extentOf(code, at)
  const specs: string[] = []
  /** Whether `index` is at the body's own level: no bracket between its `{` and there is still open. */
  const topLevel = (index: number) => {
    let depth = 0
    for (const char of code.slice(body + 1, index)) depth += '({['.includes(char) ? 1 : ')}]'.includes(char) ? -1 : 0
    return depth === 0
  }
  const pattern = /\b(?:const|let|var)\s*\{([^}]*)\}\s*=\s*await\s+(?=import\s*\()/g
  pattern.lastIndex = body
  for (let match = pattern.exec(code); match && match.index < end; match = pattern.exec(code)) {
    // the name it binds the component to: `X`, or `Y` in `X: Y`
    const local = (match[1] as string).match(new RegExp(`(?:^|,)\\s*${escapeRegExp(name)}\\s*(?::\\s*([A-Za-z_$][\\w$]*))?\\s*(?=,|$)`))
    if (!local || !topLevel(match.index)) continue
    // and renders it: every return of its own (not a callback's) returns it as JSX (`return <Render {...props} />`), so no
    // early or dead branch can hand back markup of its own
    const callbacks = nestedFunctions(code, body, end)
    const own = [...code.slice(body, end).matchAll(/\breturn\b/g)]
      .map(found => body + (found.index ?? 0))
      .filter(index => !callbacks.some(([from, to]) => index > from && index < to))
    const renders = new RegExp(`^return\\s*\\(?\\s*<${escapeRegExp(local[1] ?? name)}[\\s/>]`)
    const returns = own.length > 0 && own.every(index => renders.test(code.slice(index)))
    const spec = returns ? specAt(match.index + match[0].length) : undefined
    if (spec) specs.push(spec)
  }
  return specs
}

/** Folders of primitives (`components/ui/`, `primitives/`): a component there under a library name is a copy of the library's, unless it is made of the parts of one library component. */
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
    const libraries = new Map<string, Library[]>()
    for (const { pkg, lib } of users) {
      const root = await libraryRoot(co, pkg, packages, lib, depth)
      const library = root === undefined ? undefined : await libraryComponents(co, root)
      if (!library) {
        unread.push(`${lib} (${pkg.dir === '.' ? pkg.name : pkg.dir})`)
        continue
      }
      read.push(`${lib}: ${plural(library.names.size, 'component')} from ${library.entry}`)
      libraries.set(pkg.dir, [...(libraries.get(pkg.dir) ?? []), { lib, names: library.names, texts: library.texts, covers: library.covers }])
    }
    for (const pkg of new Set(users.map(user => user.pkg))) {
      const own = libraries.get(pkg.dir) ?? []
      if (own.length === 0) continue
      const libraryDirs = own.flatMap(({ lib }) => packages.find(other => other.name === lib)?.dir ?? []).filter(dir => dir !== '.')
      const files = co.files.filter(
        path => isDeployed(path) && /\.[cm]?[tj]sx?$/.test(path) && ownerOf(path, packages) === pkg && !libraryDirs.some(dir => path.startsWith(`${dir}/`)),
      )

      /** The forks a file defines, by name: its line and why. With `follow`, a lazy loader is judged by the component it loads. */
      const judge = async (path: string, text: string, follow: boolean) => {
        const found = new Map<string, { line: number; why: string }>()
        const defined = definedComponents(text)
        if (defined.size === 0) return found
        const taken = new Map(own.map(library => [library.lib, importedFrom(text, library.lib)]))
        // code only: `Ui.Button` in a string or a comment is no use of the namespace
        const { code } = scrub(text)
        const primitive = PRIMITIVES.test(path)
        /** The library's components the file imports and uses. */
        const used = (library: Library) => [...taken.get(library.lib)!.names].filter(imported => library.names.has(imported))
        // building on a library: one of its components or its namespace is imported and used (`cn` alone is no component)
        const buildsOnItself = (library: Library) => taken.get(library.lib)!.namespaces.length > 0 || used(library).length > 0
        /** The library and the org libraries built on it (@utegsk/ui on modo-ui): a primitive of their parts is made of its own. */
        const covering = (library: Library) => [library, ...own.filter(other => other !== library && other.covers.includes(library.lib))]
        /** Why `name` is a fork of `library`, or nothing when it wraps, re-exports or composes it. */
        const forks = (name: string, at: number, variant: boolean, library: Library) => {
          const mine = taken.get(library.lib)!
          if (mine.names.has(name)) return
          if (APP_SPECIFIC.test(name) && !copies(text, code, name, at, library)) return
          if (mine.namespaces.some(namespace => new RegExp(`\\b${escapeRegExp(namespace)}\\.${escapeRegExp(name)}\\b`).test(code))) return
          // a CMS variant or block named after the editor's choice is the site's own, unless it copies the library's
          if (!primitive && variant && !copies(text, code, name, at, library, { element: true })) return
          // A section built from the same library composes it (a `Table` block made of its PageSection). Built only from
          // another org library (a Table block of @utegsk/ui's PageSection, though modo-ui exports Table), it composes
          // that one unless it copies this library's own (its props or its variants).
          // (Covering counts only for a primitive's parts below: here it would excuse a copy of modo-ui's own.)
          const composes = buildsOnItself(library) || (own.some(other => other !== library && buildsOnItself(other)) && !copies(text, code, name, at, library))
          if (composes && !primitive) return
          // A primitive made of one library component's parts (a Modal of Dialog, DialogContent and DialogTitle) composes
          // it, unless it copies this library's of its name. One library component inside its own markup is a copy.
          const parts = covering(library).some(other => usesParts(used(other), other.names))
          if (composes && parts && !copies(text, code, name, at, library, { element: true, mentions: false })) return
          if (composes) return ` in a primitives folder, though ${library.lib} exports ${name}`
          const others = own.filter(other => other !== library && buildsOnItself(other)).map(other => other.lib)
          if (others.length) return ` with ${others.join(' and ')}'s components but a copy of ${library.lib}'s, though ${library.lib} exports ${name}`
          const helpers = [...mine.names].filter(imported => !library.names.has(imported))
          const uses = helpers.length ? ` using only ${library.lib}'s ${helpers.join(', ')}, none of its components` : " without using the library's components"
          return `${uses}, though ${library.lib} exports ${name}`
        }
        /** The component wraps or re-exports one library's own of that name: no fork of any library's. */
        const supplied = (name: string) =>
          [...taken.values()].some(
            ({ names, namespaces }) =>
              names.has(name) || namespaces.some(namespace => new RegExp(`\\b${escapeRegExp(namespace)}\\.${escapeRegExp(name)}\\b`).test(code)),
          )
        /** The file a lazy loader loads `name` from, when it defines that component. */
        const loaded = async (name: string, at: number) => {
          for (const spec of loadsFrom(text, code, name, at)) {
            const target = await resolveFile(co, posix.normalize(posix.join(posix.dirname(path), spec)))
            if (target && definedComponents(target.text).has(name)) return target
          }
          return undefined
        }
        for (const [name, { line, at }] of defined) {
          if (supplied(name)) continue
          const variant = await variantName(co, path, name)
          // every library that exports the name judges it, so building on one never excuses a copy of the other's;
          // one hit per component, from the first library it forks
          const why = own
            .filter(library => library.names.has(name))
            .map(library => forks(name, at, variant, library))
            .find(Boolean)
          if (!why) continue
          // a lazy loader (`dynamic(() => import('./Carousel').then(m => m.Carousel))`) is what it loads: one step
          const target = follow ? await loaded(name, at) : undefined
          if (target) {
            const theirs = (await judge(target.path, target.text, false)).get(name)
            if (theirs) found.set(name, { line, why: ` by loading ${target.path}:${theirs.line}, which defines it${theirs.why}` })
            continue
          }
          found.set(name, { line, why })
        }
        return found
      }

      for (const path of files) {
        const text = await co.read(path)
        if (!text) continue
        for (const [name, { line, why }] of await judge(path, text, true)) hits.push(`${path}:${line} defines ${name}${why}`)
      }
    }
    if (hits.length) return { fail: `${plural(hits.length, 'component')} forked from the library instead of imported: ${listed(hits)}` }
    if (unread.length) return { error: `can't read the exports of ${unread.join(', ')}: install the dependencies in ${co.where}` }
    return { pass: `no local component shadows the library's (${read.join('; ')})` }
  })
}
