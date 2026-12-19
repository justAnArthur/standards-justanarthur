import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'

/** A file named only for holding constants (`constants.ts`, `consts.server.ts`, `const.ts`), or a `constants/` folder. */
const DUMP_FILE = /(^|\/)(consts?|constants?)(\.[\w-]+)*\.[cm]?[tj]sx?$/i
const DUMP_FOLDER = /(^|\/)(consts?|constants?)\//i
/** A Next.js route file: a `constants/` folder above one is a URL segment, not a kind of code. */
const ROUTE_FILE = /(^|\/)app\/.*\/(page|layout|route|default|loading|error|not-found|template)\.[cm]?[tj]sx?$/

const isDump = (path: string) => DUMP_FILE.test(path) || (DUMP_FOLDER.test(path) && !ROUTE_FILE.test(path))

/** Constants live in the file that owns them (`PAGES_SLUG` beside the pages collection), not in a constants dump. */
export default function constantsWithOwner(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const files = co.files.filter(isDeployed)
    if (files.length === 0) return { na: `no source code in ${co.where}` }
    const dumps = files.filter(isDump)
    if (dumps.length === 0) return { pass: `no constants dump among ${plural(files.length, 'source file')}` }
    return { fail: `${plural(dumps.length, 'constants file')} instead of constants beside their owners: ${listed(dumps)}` }
  })
}
