import type { Context, Outcome } from 'just-standards/sdk'
import { perApp } from '../../stack.ts'

const OTHER_LOCKS = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/
const OTHER_PM = /(^|[\s;&|(])(npm|npx|yarn|pnpm|pnpx)\s/

/** The repo installs and runs with Bun: one bun.lock, `packageManager: bun@…`, and no script that calls npm, npx, yarn or pnpm. */
export default function bunRuntime(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => app.dir === '.',
    (root, co) => {
      const problems: string[] = []
      if (!co.files.some(path => /^bun\.lockb?$/.test(path))) problems.push('no bun.lock at the root')
      const others = co.files.filter(path => OTHER_LOCKS.test(path) && !/(^|\/)node_modules\//.test(path))
      if (others.length) problems.push(`other lockfiles: ${others.join(', ')}`)
      const pm = root.manifest.packageManager as string | undefined
      if (!pm?.startsWith('bun@')) problems.push(pm ? `packageManager is ${pm}` : 'no packageManager field (bun@<version>)')
      const scripts = Object.entries(root.scripts).filter(([, body]) => OTHER_PM.test(` ${body}`))
      if (scripts.length) problems.push(`scripts call another package manager: ${scripts.map(([name]) => name).join(', ')}`)
      return problems.join(', ') || undefined
    },
    'package.json at the root',
  )
}
