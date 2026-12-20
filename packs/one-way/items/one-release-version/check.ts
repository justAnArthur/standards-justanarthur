import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { NOT_DEPLOYED } from 'just-standards/sdk/modules'

const MANIFEST = /(^|\/)package\.json$/
/** Folders whose packages are never the product: scaffolds, samples, vendored code, test fixtures. */
const NOT_RELEASED = /(^|\/)(templates?|examples?|vendor|fixtures?|__fixtures__|tests?)\//

interface Versioned {
  path: string
  name: string
  version: string
}

/** One product is released under one number: every package.json with a version carries the same one, bar `independent` folders. */
export default function oneReleaseVersion(ctx: Context<{ independent?: string[] }>): Promise<Outcome> {
  const independent = (ctx.settings?.independent ?? []).map(folder => folder.replace(/^\.\//, '').replace(/\/+$/, ''))
  return inRepo(ctx, async co => {
    const manifests = co.files.filter(path => MANIFEST.test(path) && !NOT_DEPLOYED.test(path) && !NOT_RELEASED.test(path))
    const versioned: Versioned[] = []
    const leftOut: Versioned[] = []
    const leftOutFolders = new Set<string>()
    for (const path of manifests) {
      const text = await co.read(path)
      if (text === undefined) return { error: `${path} could not be read` }
      let json: unknown
      try {
        json = JSON.parse(text)
      } catch (error) {
        return { error: `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
      }
      if (typeof json !== 'object' || json === null) continue
      const { name, version, private: isPrivate } = json as { name?: unknown; version?: unknown; private?: unknown }
      if (path === 'package.json' && isPrivate === true) continue
      if (typeof version !== 'string') continue
      const pkg = { path, name: typeof name === 'string' ? name : path, version }
      const folder = independent.find(dir => path.startsWith(`${dir}/`))
      if (folder === undefined) versioned.push(pkg)
      else {
        leftOut.push(pkg)
        leftOutFolders.add(folder)
      }
    }
    const skipped = leftOut.length === 0 ? '' : ` (${plural(leftOut.length, 'package')} left out as independent: ${[...leftOutFolders].join(', ')})`
    if (versioned.length === 0) return { na: `no package.json with a version to hold to one release in ${co.where}${skipped}` }

    const versions = [...new Set(versioned.map(pkg => pkg.version))].sort((a, b) => Bun.semver.order(b, a))
    const [highest] = versions as [string]
    if (versions.length === 1) return { pass: `${plural(versioned.length, 'package')} at ${highest}${skipped}` }

    const below = versioned.filter(pkg => pkg.version !== highest).map(pkg => `${pkg.name}@${pkg.version}`)
    return {
      fail: `${plural(versions.length, 'version number')} for one release (highest ${highest}): below it ${listed(below, 5, ', ')}${skipped}`,
    }
  })
}
