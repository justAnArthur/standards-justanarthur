// For the stack items' tests: a repo in a temp dir, checked by one item, removed after the test file.
import { afterAll } from 'bun:test'
import { rm } from 'node:fs/promises'
import type { Context, Outcome } from 'just-standards/sdk'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'

export const pkg = (manifest: Record<string, unknown>) => JSON.stringify({ name: 'app', ...manifest })

export function runner(check: (ctx: Context) => Promise<Outcome>) {
  const dirs: string[] = []
  afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
  return async (files: Record<string, string>) => {
    const dir = await gitRepo(files)
    dirs.push(dir)
    return check(contextOf({ path: dir }))
  }
}
