import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'
import { around, lineAt, scrub } from '../../integrity.ts'

/** `as any`, and the double cast through `unknown` that forces any type onto any value. */
const CAST = /\bas\s+any\b|\bas\s+unknown\s+as\b/g

/** Inside JSX text (`<p>Use it as any other tool</p>`): the last `>` before it on the line closes a tag, and no `{` opens code after it. */
function inJsxText(code: string, index: number) {
  const start = code.lastIndexOf('\n', index) + 1
  const before = code.slice(start, index)
  const tag = before.search(/>[^>{}]*$/)
  if (tag < 0 || before[tag - 1] === '=') return false
  return /^[^{}<]*</.test(code.slice(index, code.indexOf('\n', index) < 0 ? undefined : code.indexOf('\n', index)))
}

/** Each cast in `text` that switches the type checker off, as `:line code`. Comments, strings and JSX text don't count; template interpolations do. */
export function casts(text: string): string[] {
  const { code } = scrub(text)
  return [...code.matchAll(CAST)]
    .filter(match => !inJsxText(code, match.index ?? 0))
    .map(match => {
      const line = lineAt(code, match.index ?? 0)
      return `:${line} ${/unknown/.test(match[0]) ? 'as unknown as' : 'as any'} (${around(text, match.index ?? 0)})`
    })
}

/**
 * Source code (not tests, fixtures or generated files) doesn't cast to `any` or through `unknown`: each such cast
 * tells the type checker to stop looking at a value, and hides the mismatch it would have reported.
 */
export default function noUnsafeCasts(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const files = co.files.filter(path => isDeployed(path) && /\.[cm]?tsx?$/.test(path))
    if (files.length === 0) return { na: `no TypeScript source in ${co.where}` }
    const hits: string[] = []
    for (const path of files) {
      const text = await co.read(path)
      if (text && /\bas\s+(any|unknown)\b/.test(text)) hits.push(...casts(text).map(hit => `${path}${hit}`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'cast')} switching the type checker off: ${listed(hits)}` }
    return { pass: `no \`as any\` or \`as unknown as\` in ${plural(files.length, 'TypeScript source file')}` }
  })
}
