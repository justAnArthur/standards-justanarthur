import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import type { Checkout } from 'just-standards/sdk/checkout'
import { type App, perApp, readIn } from '../../stack.ts'

/** compilerOptions.strict, following `extends` through local files; a package named *strict* (e.g. @tsconfig/strictest) counts. A string says why it can't be read. */
async function strictOf(co: Checkout, path: string, seen = new Set<string>()): Promise<boolean | string | undefined> {
  if (seen.has(path)) return undefined
  seen.add(path)
  if (path.startsWith('..')) return `extends ${path}, outside the repo, so strict can't be read`
  const text = await co.read(path)
  if (text === undefined) return undefined
  let config: { extends?: string | string[]; compilerOptions?: { strict?: boolean } }
  try {
    // tsconfig is JSONC: comments and trailing commas, and `/*` inside strings such as `"@/*": ["./*"]` is not a comment
    config = Bun.JSONC.parse(text) as typeof config
  } catch {
    return `${path} can't be parsed`
  }
  if (config.compilerOptions?.strict !== undefined) return config.compilerOptions.strict
  for (const parent of [config.extends ?? []].flat()) {
    if (!parent.startsWith('.')) {
      if (/strict/.test(parent)) return true
      continue
    }
    const found = await strictOf(co, posix.normalize(posix.join(posix.dirname(path), parent.endsWith('.json') ? parent : `${parent}.json`)), seen)
    if (found !== undefined) return found
  }
  return undefined
}

const usesTs = (app: App) => app.files.some(path => /\.(m|c)?tsx?$/.test(path) && !/\.d\.ts$/.test(path))

/** Every app with TypeScript sources compiles with `strict: true`. */
export default function typescriptStrict(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    usesTs,
    async (app, co) => {
      const tsconfig = app.dir === '.' ? 'tsconfig.json' : `${app.dir}/tsconfig.json`
      if (!co.files.includes(tsconfig) && (await readIn(co, app, 'tsconfig.json')) === undefined) return 'no tsconfig.json'
      const strict = await strictOf(co, tsconfig)
      if (typeof strict === 'string') return strict
      if (strict !== true) return strict === false ? 'strict is false' : 'strict is not set'
    },
    'TypeScript app',
  )
}
