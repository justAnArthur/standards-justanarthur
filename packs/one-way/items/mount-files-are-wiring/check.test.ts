import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': '{ "name": "app" }', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const agent = { 'agents/video/agent/agent.ts': "import { defineAgent } from 'just-agents'\nexport default defineAgent({})\n" }
const PLUGIN = './node_modules/just-agents/biome/agent-folder-is-wiring.grit'

test('an agent folder with the plugin listed passes, in biome.jsonc with comments and trailing commas', async () => {
  const outcome = await run({
    ...agent,
    'biome.jsonc': `{\n  // wiring only\n  "plugins": [\n    "./infra/plugins/log.grit", /* own */\n    "${PLUGIN}",\n  ],\n  "linter": { "enabled": true },\n}\n`,
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '1 agent folder (agents/video/agent/agent.ts) linted by agent-folder-is-wiring.grit' })
})

test('the plugin listed in biome.json passes', async () => {
  const outcome = await run({ ...agent, 'biome.json': JSON.stringify({ plugins: [PLUGIN] }) })
  expect(outcome.state).toBe('pass')
})

test('junk: an agent folder without a biome config fails', async () => {
  const outcome = await run(agent)
  expect(outcome).toEqual({ state: 'fail', evidence: '1 agent folder (agents/video/agent/agent.ts): no biome.json or biome.jsonc' })
})

test('junk: a biome config without the plugin fails, and a comment naming it does not count', async () => {
  const outcome = await run({ ...agent, 'biome.jsonc': `{ // ${PLUGIN}\n  "plugins": ["./infra/plugins/log.grit"] }` })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: '1 agent folder (agents/video/agent/agent.ts): biome.jsonc lists no agent-folder-is-wiring.grit plugin',
  })
})

test('a repo without an agent folder is not applicable; a folder in node_modules or a test fixture is no agent folder', async () => {
  expect((await run({ 'src/index.ts': 'export {}\n' })).state).toBe('na')
  expect((await run({ 'tests/agent/agent.ts': 'export {}\n', 'src/agent/agent.d.ts': '' })).state).toBe('na')
})

test('a malformed biome.json is an error', async () => {
  const outcome = await run({ ...agent, 'biome.json': '{ "plugins": [' })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith('biome.json is not valid JSON')
})
