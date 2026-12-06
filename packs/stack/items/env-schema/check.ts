import type { Context, Outcome } from 'just-standards/sdk'
import { isSource } from 'just-standards/sdk/modules'
import { perApp } from '../../stack.ts'

/** A read of one variable: `process.env`, `Bun.env` or `import.meta.env` followed by `.NAME` or `['NAME']`. Passing the whole env on (`{ ...process.env }`) is not a read. */
const READS = /\b(?:process\.env|Bun\.env|import\.meta\.env)(?:\.[A-Za-z_]|\[\s*['"`])/
/** The schema module: zod parsing the whole env (`Env.parse(process.env)`, `z.object({...}).safeParse(Bun.env)`) or @t3-oss/env's `createEnv`. */
const SCHEMA = /\bcreateEnv\s*\(|\.(?:parse|safeParse)\s*\(\s*(?:process\.env|Bun\.env|import\.meta\.env)\s*\)/

/**
 * An app that reads its environment parses it in one module with zod (or @t3-oss/env-*), and every other file reads
 * through that module: a direct read anywhere else fails, naming the files.
 */
export default function envSchema(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => app.files.some(isSource),
    async (app, co) => {
      const schemas: string[] = []
      const direct: string[] = []
      for (const path of app.files.filter(isSource)) {
        const text = (await co.read(path)) ?? ''
        if (SCHEMA.test(text)) schemas.push(path)
        else if (READS.test(text)) direct.push(path)
      }
      if (schemas.length === 0 && direct.length === 0) return undefined
      if (schemas.length === 0) {
        if (Object.keys(app.deps).some(dep => /^@t3-oss\/env-/.test(dep))) return '@t3-oss/env is installed but createEnv() is never called'
        return `${direct.length} files read the environment, and none parses it with a zod schema`
      }
      if (direct.length)
        return `${direct.length} files read the environment around the schema in ${schemas[0]}: ${direct.slice(0, 4).join(', ')}${direct.length > 4 ? ', …' : ''}`
    },
    'app with source code',
  )
}
