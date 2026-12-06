import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

/**
 * The root has a `lint` script on `bun lint` and a `format` script on `bun fmt`. An existing ESLint setup is accepted
 * (bun lint reads its config); Prettier and Biome are not: bun fmt replaces them.
 */
export default function lintFormat(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => app.dir === '.',
    root => {
      const problems: string[] = []
      const lint = root.scripts.lint
      if (!lint) problems.push('no lint script')
      else if (!/\bbun\s+lint\b|\beslint\b/.test(lint)) problems.push(`the lint script runs \`${lint}\`, not bun lint`)
      const format = root.scripts.format ?? root.scripts.fmt
      if (!format) problems.push('no format script')
      else if (!/\bbun\s+fmt\b/.test(format)) problems.push(`the format script runs \`${format}\`, not bun fmt`)
      const replaced = has(root, 'prettier', '@biomejs/biome', 'dprint', 'rome')
      if (replaced.length) problems.push(`${replaced.join(', ')} installed: bun fmt replaces it`)
      return problems.join(', ') || undefined
    },
    'package.json at the root',
  )
}
