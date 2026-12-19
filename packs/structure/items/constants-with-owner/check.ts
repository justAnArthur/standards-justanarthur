import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { isSource } from 'just-standards/sdk/modules'

/** A file named only for holding constants (`constants.ts`, `consts.server.ts`, `const.ts`), or a `constants/` folder. */
const DUMP_FILE = /(^|\/)(consts?|constants?)(\.[\w-]+)*\.[cm]?[tj]sx?$/i
const DUMP_FOLDER = /(^|\/)(consts?|constants?)\//i
/** A Next.js route file: a `constants/` folder above one is a URL segment, not a kind of code. */
const ROUTE_FILE = /(^|\/)app\/.*\/(page|layout|route|default|loading|error|not-found|template)\.[cm]?[tj]sx?$/
/** Folders of code the product doesn't run (the integrity pack's `isDeployed` draws the same line). */
const NOT_PRODUCT = /(^|\/)(__tests__|__mocks__|tests?|e2e|fixtures?|__fixtures__|mocks?|examples?|scripts?)\//

const isDump = (path: string) => DUMP_FILE.test(path) || (DUMP_FOLDER.test(path) && !ROUTE_FILE.test(path))

/** Constants live in the file that owns them (`PAGES_SLUG` beside the pages collection), not in a constants dump. */
export default async function constantsWithOwner(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  const files = co.files.filter(path => isSource(path) && !NOT_PRODUCT.test(path))
  if (files.length === 0) return { state: 'na', evidence: `no source code in ${co.where}` }
  const dumps = files.filter(isDump)
  if (dumps.length === 0) return { state: 'pass', evidence: `no constants dump among ${files.length} source files` }
  const shown = dumps.slice(0, 8).join('; ') + (dumps.length > 8 ? `; and ${dumps.length - 8} more` : '')
  return { state: 'fail', evidence: `${dumps.length} constants ${dumps.length === 1 ? 'file' : 'files'} instead of constants beside their owners: ${shown}` }
}
