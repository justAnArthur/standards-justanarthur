import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': JSON.stringify({ name: 'app', dependencies: { '@justanarthur/just-agents': '1.0.0' } }), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const agent = { 'agents/video/agent/agent.ts': "import { defineAgent } from '@justanarthur/just-agents'\nexport default defineAgent({})\n" }
const FOUND = '1 agent folder (agents/video/agent/agent.ts)'
const PLUGIN = './node_modules/@justanarthur/just-agents/lib/biome/agent-folder-is-wiring.grit'
const ALIAS_PLUGIN = './node_modules/just-agents/lib/biome/agent-folder-is-wiring.grit'

test('the plugin from the installed package passes, in biome.jsonc with comments and trailing commas', async () => {
  const outcome = await run({
    ...agent,
    'biome.jsonc': `{\n  // wiring only\n  "plugins": [\n    "./infra/plugins/log.grit", /* own */\n    "${PLUGIN}",\n  ],\n  "linter": { "enabled": true },\n}\n`,
  })
  expect(outcome).toEqual({ state: 'pass', evidence: `${FOUND}: biome.jsonc lists the agent-folder-is-wiring.grit plugin` })
})

test('the plugin as a { path } entry passes, and so does one in an override', async () => {
  expect((await run({ ...agent, 'biome.json': JSON.stringify({ plugins: [{ path: PLUGIN }] }) })).state).toBe('pass')
  const outcome = await run({ ...agent, 'biome.json': JSON.stringify({ overrides: [{ includes: ['agents/**'], plugins: [PLUGIN] }] }) })
  expect(outcome.state).toBe('pass')
})

test('a nested biome config that lists the plugin passes', async () => {
  const outcome = await run({
    ...agent,
    'agents/biome.json': JSON.stringify({ plugins: ['../node_modules/@justanarthur/just-agents/lib/biome/agent-folder-is-wiring.grit'] }),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: `${FOUND}: agents/biome.json lists the agent-folder-is-wiring.grit plugin` })
})

test('just-agents installed under an npm: alias is found by the alias name', async () => {
  const files = {
    ...agent,
    'package.json': JSON.stringify({ name: 'app', dependencies: { 'just-agents': 'npm:@justanarthur/just-agents@1.0.0-rc.62' } }),
  }
  expect((await run({ ...files, 'biome.json': JSON.stringify({ plugins: [ALIAS_PLUGIN] }) })).state).toBe('pass')
  expect((await run({ ...files, 'biome.json': JSON.stringify({ plugins: [PLUGIN] }) })).state).toBe('fail')
})

test('in the just-agents repo itself, the plugin in the package folder passes', async () => {
  const files = {
    ...agent,
    'package.json': '{ "name": "workspace", "private": true }',
    'lib/package.json': JSON.stringify({ name: '@justanarthur/just-agents' }),
    'lib/biome/agent-folder-is-wiring.grit': '',
  }
  expect((await run({ ...files, 'biome.json': JSON.stringify({ plugins: ['./lib/biome/agent-folder-is-wiring.grit'] }) })).state).toBe('pass')
  expect((await run({ ...files, 'biome.json': JSON.stringify({ plugins: ['./tools/agent-folder-is-wiring.grit'] }) })).state).toBe('fail')
})

test('junk: a copy of the .grit elsewhere in the repo fails, named as a copy', async () => {
  const outcome = await run({
    ...agent,
    'biome.json': JSON.stringify({ plugins: ['./infra/plugins/agent-folder-is-wiring.grit'] }),
    'infra/plugins/agent-folder-is-wiring.grit': '',
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: `${FOUND}: biome.json lists ./infra/plugins/agent-folder-is-wiring.grit: a copy of the plugin, not the one in node_modules/@justanarthur/just-agents/`,
  })
})

test('junk: an agent folder without a biome config fails', async () => {
  expect(await run(agent)).toEqual({ state: 'fail', evidence: `${FOUND}: no biome.json or biome.jsonc` })
})

test('junk: a biome config without the plugin fails, a comment naming it does not count, and extends are said not to be followed', async () => {
  const outcome = await run({ ...agent, 'biome.jsonc': `{ // ${PLUGIN}\n  "extends": ["./base.json"], "plugins": ["./infra/plugins/log.grit"] }` })
  expect(outcome).toEqual({
    state: 'fail',
    evidence: `${FOUND}: biome.jsonc lists no agent-folder-is-wiring.grit plugin; extends in biome.jsonc were not followed`,
  })
})

test('several configs without the plugin: "list", not "lists"', async () => {
  const outcome = await run({ ...agent, 'biome.json': '{}', 'biome.jsonc': '{}' })
  expect(outcome.evidence).toBe(`${FOUND}: biome.json and biome.jsonc list no agent-folder-is-wiring.grit plugin`)
})

test('a repo that does not use just-agents is not applicable, even with an agent folder', async () => {
  const files = { 'package.json': '{ "name": "app", "dependencies": { "zod": "^4.0.0" } }', 'src/agent/agent.ts': 'export {}\n' }
  expect((await run(files)).state).toBe('na')
})

test('a repo without an agent folder is not applicable; an agent folder in tests or examples is not code a deployment runs', async () => {
  expect((await run({ 'src/index.ts': 'export {}\n' })).state).toBe('na')
  expect((await run({ 'tests/agent/agent.ts': 'export {}\n', 'examples/agent/agent.ts': 'export {}\n' })).state).toBe('na')
})

test('a malformed biome.json is an error', async () => {
  const outcome = await run({ ...agent, 'biome.json': '{ "plugins": [' })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toStartWith('biome.json is not valid JSON')
})
