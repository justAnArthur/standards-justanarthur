import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'

/** An eve agent folder's entry file: `agents/<name>/agent/agent.ts`, or `agent/agent.ts` at the root. */
const AGENT_FILE = /(^|\/)agent\/agent\.[cm]?[tj]s$/
const PLUGIN = /(^|\/)agent-folder-is-wiring\.grit$/
const CONFIGS = ['biome.json', 'biome.jsonc'] as const

/** An agent's folder is wiring: a repo with one runs just-agents' lint for it, instead of a rule of its own. */
export default function mountFilesAreWiring(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const folders = co.files.filter(path => AGENT_FILE.test(path) && isDeployed(path))
    if (folders.length === 0) return { na: `no agent folder in ${co.where}` }

    const configs = co.files.filter(path => (CONFIGS as readonly string[]).includes(path))
    const plugins: string[] = []
    for (const path of configs) {
      const text = await co.read(path)
      if (text === undefined) return { error: `${path} could not be read` }
      let config: unknown
      try {
        config = Bun.JSONC.parse(text)
      } catch (error) {
        return { error: `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}` }
      }
      const list = typeof config === 'object' && config !== null ? (config as { plugins?: unknown }).plugins : undefined
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        if (typeof entry === 'string') plugins.push(entry)
        else if (typeof entry === 'object' && entry !== null && typeof (entry as { path?: unknown }).path === 'string')
          plugins.push((entry as { path: string }).path)
      }
    }

    const found = `${plural(folders.length, 'agent folder')} (${listed(folders)})`
    if (plugins.some(plugin => PLUGIN.test(plugin))) return { pass: `${found} linted by agent-folder-is-wiring.grit` }
    const missing = configs.length === 0 ? 'no biome.json or biome.jsonc' : `${configs.join(' and ')} lists no agent-folder-is-wiring.grit plugin`
    return { fail: `${found}: ${missing}` }
  })
}
