// For the integrity items' tests: a repo in a temp dir, checked by one item, removed after the test file.
import { afterAll } from 'bun:test'
import { rm } from 'node:fs/promises'
import type { Context, Outcome } from 'just-standards/sdk'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'

export const pkg = (manifest: Record<string, unknown>) => JSON.stringify({ name: 'app', ...manifest }, null, 2)

/** A Next.js app on Vercel: the shape every site these items check has. */
export const nextApp = (more: Record<string, unknown> = {}) =>
  pkg({ name: 'www', dependencies: { next: '16.4.3', react: '19.3.1', 'react-dom': '19.3.1', ...((more.dependencies as object) ?? {}) }, ...more })

export function runner(check: (ctx: Context) => Promise<Outcome>) {
  const dirs: string[] = []
  afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
  return async (files: Record<string, string>, subdir?: string) => {
    const dir = await gitRepo(files)
    dirs.push(dir)
    return check(contextOf({ path: subdir ? `${dir}/${subdir}` : dir }))
  }
}

/**
 * A database URL put together at run time, so no file in this repo holds a credential-shaped literal a secret scanner
 * would flag. Without `password` it has no secret at all.
 */
export const dbUrl = (scheme: string, host: string, path = '/app', user = 'app', password?: string) =>
  [scheme, '://', user, password === undefined ? '' : `:${password}`, '@', host, path].join('')

/** Builds a comment directive at run time, so this repo's own sources hold none a scanner would read as real. */
export const directive = (...parts: string[]) => parts.join('-')
