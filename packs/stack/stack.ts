// What a repo is built with: every package.json in it (the root and its workspace members), with the dependencies,
// scripts and files around each. Items judge each app against one choice of justAnArthur's stack.
import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { type Checkout, checkout, isOutcome } from 'just-standards/sdk/checkout'

export interface App {
  /** the folder of its package.json: `.` for the root */
  dir: string
  name: string
  deps: Record<string, string>
  scripts: Record<string, string>
  manifest: Record<string, unknown>
  /** tracked files under the app's folder, as repo paths */
  files: string[]
}

const SKIP = /(^|\/)(node_modules|dist|build|\.next|\.turbo|\.worktrees|examples|fixtures?)\//

export async function appsOf(co: Checkout): Promise<App[]> {
  const manifests = co.files.filter(path => posix.basename(path) === 'package.json' && !SKIP.test(path))
  const apps: App[] = []
  for (const path of manifests) {
    let manifest: Record<string, unknown>
    try {
      manifest = JSON.parse((await co.read(path)) ?? '{}')
    } catch {
      continue
    }
    const dir = posix.dirname(path)
    const deps = { ...(manifest.devDependencies as object), ...(manifest.peerDependencies as object), ...(manifest.dependencies as object) } as Record<
      string,
      string
    >
    const files = dir === '.' ? co.files : co.files.filter(file => file.startsWith(`${dir}/`))
    apps.push({ dir, name: (manifest.name as string) ?? dir, deps, scripts: (manifest.scripts as Record<string, string>) ?? {}, manifest, files })
  }
  return apps
}

/** The app's dependencies that match any of `names` (a package name or a pattern), as they're named in package.json. */
export const has = (app: App, ...names: (string | RegExp)[]) =>
  Object.keys(app.deps).filter(dep => names.some(name => (typeof name === 'string' ? dep === name : name.test(dep))))

export const hasFile = (app: App, pattern: RegExp) => app.files.some(path => pattern.test(app.dir === '.' ? path : path.slice(app.dir.length + 1)))

/** An app with a user interface: it renders React, Preact or another component framework. */
export const isUi = (app: App) => has(app, 'react', 'preact', 'vue', 'svelte', /^@angular\/core$/, 'solid-js', 'astro', 'lit').length > 0

/** A Tauri, Electron, Capacitor or React Native shell. */
export const isNativeShell = (app: App) =>
  hasFile(app, /^src-tauri\/tauri\.conf\.json$/) || has(app, /^@tauri-apps\//, 'electron', /^@capacitor\//, 'react-native', 'expo', 'cordova').length > 0

export const label = (app: App) => (app.dir === '.' ? app.name : `${app.dir} (${app.name})`)

/**
 * Judges every app the item applies to: `judge` returns what is wrong with it, or nothing. Passes when no app is wrong,
 * and says so when none applies.
 */
export async function perApp(
  ctx: Context,
  applies: (app: App) => boolean,
  judge: (app: App, co: Checkout) => Promise<string | undefined> | string | undefined,
  what: string,
): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const apps = (await appsOf(co)).filter(applies)
  if (apps.length === 0) return { state: 'pass', evidence: `no ${what} in ${co.where}` }
  const problems: string[] = []
  for (const app of apps) {
    const problem = await judge(app, co)
    if (problem) problems.push(`${label(app)}: ${problem}`)
  }
  if (problems.length) return { state: 'fail', evidence: problems.join('; ') }
  return { state: 'pass', evidence: `${apps.map(label).join(', ')}: ${apps.length === 1 ? 'follows' : 'follow'} the stack` }
}

/** Reads a file of the app, by its path inside the app. */
export const readIn = (co: Checkout, app: App, path: string) => co.read(app.dir === '.' ? path : `${app.dir}/${path}`)
