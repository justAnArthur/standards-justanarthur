import type { Context, Outcome } from 'just-standards/sdk'
import { isSource } from 'just-standards/sdk/modules'
import { perApp } from '../../stack.ts'

const READS = /\bprocess\.env\b|\bBun\.env\b|\bimport\.meta\.env\b/
const SCHEMA = /\bcreateEnv\s*\(|\bz\.object\([\s\S]{0,4000}?\)\s*\.(parse|safeParse)\s*\(\s*(process\.env|Bun\.env|import\.meta\.env)/

/** An app that reads its environment parses it once with zod (or @t3-oss/env-*) in one module, so a missing variable fails at startup with its name. */
export default function envSchema(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => app.files.some(isSource),
    async (app, co) => {
      const sources = app.files.filter(isSource)
      let reads = 0
      for (const path of sources) {
        const text = (await co.read(path)) ?? ''
        if (SCHEMA.test(text)) return undefined
        if (READS.test(text)) reads++
      }
      if (reads === 0) return undefined
      if (Object.keys(app.deps).some(dep => /^@t3-oss\/env-/.test(dep))) return '@t3-oss/env is installed but createEnv() is never called'
      return `${reads} files read the environment, and none parses it with a zod schema`
    },
    'app with source code',
  )
}
