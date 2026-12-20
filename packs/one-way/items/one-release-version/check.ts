import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { NOT_DEPLOYED } from 'just-standards/sdk/modules'

const MANIFEST = /(^|\/)package\.json$/

interface Versioned {
  path: string
  name: string
  version: string
}

/** One product is released under one number: every deployed package.json with a version carries the same one. */
export default function oneReleaseVersion(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const manifests = co.files.filter(path => MANIFEST.test(path) && !NOT_DEPLOYED.test(path))
    const versioned: Versioned[] = []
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
      const { name, version } = json as { name?: unknown; version?: unknown }
      if (typeof version === 'string') versioned.push({ path, name: typeof name === 'string' ? name : path, version })
    }
    if (versioned.length === 0) return { na: `no package.json with a version in ${co.where}` }

    const byVersion = new Map<string, Versioned[]>()
    for (const pkg of versioned) byVersion.set(pkg.version, [...(byVersion.get(pkg.version) ?? []), pkg])
    const groups = [...byVersion.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    const [commonVersion] = groups[0] as [string, Versioned[]]
    if (groups.length === 1) return { pass: `${plural(versioned.length, 'package')} at ${commonVersion}` }

    const counts = groups.map(([version, pkgs]) => `${version} (${plural(pkgs.length, 'package')})`)
    const others = groups.slice(1).flatMap(([version, pkgs]) => pkgs.map(pkg => `${pkg.name}@${version}`))
    return {
      fail: `${plural(groups.length, 'version number')} for one release: ${listed(counts)}; not at ${commonVersion}: ${listed(others)}`,
    }
  })
}
