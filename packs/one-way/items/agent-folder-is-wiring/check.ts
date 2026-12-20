import { posix } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed, NOT_DEPLOYED } from 'just-standards/sdk/modules'

const JUST_AGENTS = '@justanarthur/just-agents'
/** An agent folder's entry file: `agents/<name>/agent/agent.ts`, or `agent/agent.ts` at the root. */
const AGENT_FILE = /(^|\/)agent\/agent\.[cm]?[tj]s$/
const PLUGIN = /(^|\/)agent-folder-is-wiring\.grit$/
const MANIFEST = /(^|\/)package\.json$/
const BIOME_CONFIG = /(^|\/)\.?biome\.jsonc?$/
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})

/** Plugin paths a Biome config lists: top-level `plugins` and each override's, as a string or a `{ path }` entry. */
function pluginPaths(config: Record<string, unknown>): string[] {
  const lists = [config.plugins, ...(Array.isArray(config.overrides) ? config.overrides.map(override => asRecord(override).plugins) : [])]
  return lists.filter(Array.isArray).flatMap(list =>
    list.flatMap(entry => {
      const path = typeof entry === 'string' ? entry : asRecord(entry).path
      return typeof path === 'string' ? [path] : []
    }),
  )
}

/** An agent's folder is wiring: a repo using just-agents with one lists just-agents' lint plugin for it, not a copy or a rule of its own. */
export default function agentFolderIsWiring(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    // the names just-agents is installed under (itself, aliases) and the folders of the package itself
    const names = new Set<string>()
    const ownFolders: string[] = []
    for (const path of co.files.filter(path => MANIFEST.test(path) && !NOT_DEPLOYED.test(path))) {
      const text = await co.read(path)
      if (text === undefined) return { error: `${path} could not be read` }
      let json: Record<string, unknown>
      try {
        json = asRecord(JSON.parse(text))
      } catch (error) {
        return { error: `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
      }
      if (json.name === JUST_AGENTS) ownFolders.push(posix.dirname(path))
      for (const field of DEP_FIELDS)
        for (const [name, spec] of Object.entries(asRecord(json[field]))) {
          if (name === JUST_AGENTS) names.add(name)
          else if (typeof spec === 'string' && spec.startsWith(`npm:${JUST_AGENTS}`)) names.add(name)
        }
    }
    if (names.size === 0 && ownFolders.length === 0) return { na: `${co.where} does not use ${JUST_AGENTS}` }

    const folders = co.files.filter(path => AGENT_FILE.test(path) && isDeployed(path))
    if (folders.length === 0) return { na: `no agent folder in ${co.where}` }

    const configs = co.files.filter(path => BIOME_CONFIG.test(path))
    const copies: string[] = []
    const withExtends: string[] = []
    let listing: string | undefined
    for (const path of configs) {
      const text = await co.read(path)
      if (text === undefined) return { error: `${path} could not be read` }
      let config: Record<string, unknown>
      try {
        config = asRecord(Bun.JSONC.parse(text))
      } catch (error) {
        return { error: `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
      }
      if (config.extends !== undefined) withExtends.push(path)
      for (const plugin of pluginPaths(config).filter(plugin => PLUGIN.test(plugin))) {
        const normal = posix.normalize(plugin)
        const resolved = posix.join(posix.dirname(path), plugin)
        const fromPackage = [...names].some(name => `/${normal}`.includes(`/node_modules/${name}/`))
        const inOwnPackage = ownFolders.some(dir => dir === '.' || resolved.startsWith(`${dir}/`))
        if (fromPackage || inOwnPackage) listing ??= path
        else copies.push(`${path} lists ${plugin}`)
      }
    }

    const found = `${plural(folders.length, 'agent folder')} (${listed(folders)})`
    if (listing) return { pass: `${found}: ${listing} lists the agent-folder-is-wiring.grit plugin` }
    const problems: string[] = []
    if (configs.length === 0) problems.push('no biome.json or biome.jsonc')
    else if (copies.length === 0)
      problems.push(
        `${configs.length === 2 ? configs.join(' and ') : listed(configs, 5, ', ')} ${configs.length === 1 ? 'lists' : 'list'} no agent-folder-is-wiring.grit plugin`,
      )
    if (copies.length > 0) problems.push(`${listed(copies)}: a copy of the plugin, not the one in node_modules/${[...names][0] ?? JUST_AGENTS}/`)
    if (withExtends.length > 0) problems.push(`extends in ${listed(withExtends, 5, ', ')} were not followed`)
    return { fail: `${found}: ${problems.join('; ')}` }
  })
}
