import { expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import { nextApp, pkg, runner } from '../../fixture.ts'
import check, { line, lowest, packageJsonOverrides, pnpmOverrides, satisfies } from './check.ts'

const run = runner(check)

/** A pnpm 9 lockfile: the importer's specifiers, and a plugin whose own zod range lives only in its package.json. */
const pnpmLock = (zod: string) =>
  [
    "lockfileVersion: '9.0'",
    '',
    'importers:',
    '',
    '  .:',
    '    dependencies:',
    "      '@payloadcms/plugin-mcp':",
    '        specifier: 3.94.1',
    `        version: 3.94.1(zod@${zod})`,
    '      zod:',
    `        specifier: ${zod}`,
    `        version: ${zod}`,
    '',
    'packages:',
    '',
    "  '@payloadcms/plugin-mcp@3.94.1':",
    '    resolution: {integrity: sha512-mcp}',
    '',
    `  zod@${zod}:`,
    '    resolution: {integrity: sha512-zod}',
    '',
    'snapshots:',
    '',
    `  '@payloadcms/plugin-mcp@3.94.1(zod@${zod})':`,
    '    dependencies:',
    `      zod: ${zod}`,
    '',
    `  zod@${zod}: {}`,
  ].join('\n')

/** The plugin as pnpm installs it: its package.json, under node_modules/.pnpm. */
const installedPlugin = {
  'node_modules/.pnpm/@payloadcms+plugin-mcp@3.94.1_zod@4.6.7/node_modules/@payloadcms/plugin-mcp/package.json': JSON.stringify({
    name: '@payloadcms/plugin-mcp',
    version: '3.94.1',
    dependencies: { zod: '^3.25.50', '@modelcontextprotocol/sdk': '^1.26.0' },
  }),
}

test('overrides within the major the parents ask for pass: security bumps with a version selector, and a nested downgrade', async () => {
  const outcome = await run({
    'package.json': pkg({ name: 'frontend', private: true }),
    'pnpm-workspace.yaml': [
      'packages:',
      '  - "apps/www"',
      'overrides:',
      '  "@radix-ui/react-tooltip": "~1.2.16"',
      '  "@modelcontextprotocol/sdk@<1.32.0": "^1.32.0"',
      '  "js-yaml@>=4 <4.3.2": "^4.3.2"',
      '  "@payloadcms/plugin-mcp>@modelcontextprotocol/sdk": "1.33.0"',
    ].join('\n'),
    'apps/www/package.json': nextApp({ dependencies: { '@radix-ui/react-tooltip': '^1.4.1', '@payloadcms/plugin-mcp': '3.94.1' } }),
    'pnpm-lock.yaml': [
      "lockfileVersion: '9.0'",
      'importers:',
      '  apps/www:',
      '    dependencies:',
      "      '@radix-ui/react-tooltip':",
      '        specifier: ^1.4.1',
      '        version: 1.2.16',
      "      '@payloadcms/plugin-mcp':",
      '        specifier: 3.94.1',
      '        version: 3.94.1',
      'packages:',
      "  '@payloadcms/plugin-mcp@3.94.1':",
      '    resolution: {integrity: sha512-mcp}',
      "  'js-yaml@3.14.1':",
      '    resolution: {integrity: sha512-old}',
      "  'eslint@9.0.0':",
      '    resolution: {integrity: sha512-eslint}',
      'snapshots:',
      "  '@payloadcms/plugin-mcp@3.94.1':",
      '    dependencies:',
      "      '@modelcontextprotocol/sdk': 1.33.0",
      "  'eslint@9.0.0':",
      '    dependencies:',
      '      js-yaml: 4.3.2',
    ].join('\n'),
    'node_modules/.pnpm/@payloadcms+plugin-mcp@3.94.1/node_modules/@payloadcms/plugin-mcp/package.json': JSON.stringify({
      dependencies: { '@modelcontextprotocol/sdk': '^1.26.0' },
    }),
    'node_modules/.pnpm/eslint@9.0.0/node_modules/eslint/package.json': JSON.stringify({ dependencies: { 'js-yaml': '^4.1.0' } }),
  })
  expect(outcome).toEqual({ state: 'pass', evidence: '4 overrides checked against 4 declared ranges: each stays in the major its parents ask for' })
})

test('forcing zod 4 under a plugin that asks for zod 3 fails, naming the override, the forced version and the parent', async () => {
  const outcome = await run({
    '.gitignore': 'node_modules/\n',
    'package.json': nextApp({
      dependencies: { '@payloadcms/plugin-mcp': '3.94.1', zod: '4.6.7' },
      pnpm: { overrides: { zod: '4.6.7' } },
    }),
    'pnpm-lock.yaml': pnpmLock('4.6.7'),
    ...installedPlugin,
  })
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      "1 override forcing a major the parent doesn't ask for: package.json (pnpm.overrides): zod forces zod 4.6.7, but @payloadcms/plugin-mcp@3.94.1 asks for ^3.25.50 (3.x, not 4.x)",
  })
})

test('junk: scoping the override to the one parent it breaks still fails', async () => {
  const outcome = await run({
    'package.json': nextApp({
      dependencies: { '@payloadcms/plugin-mcp': '3.94.1', zod: '4.6.7' },
      pnpm: { overrides: { '@payloadcms/plugin-mcp>zod': '4.6.7' } },
    }),
    'pnpm-lock.yaml': pnpmLock('4.6.7'),
    ...installedPlugin,
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('@payloadcms/plugin-mcp>zod forces zod 4.6.7, but @payloadcms/plugin-mcp@3.94.1 asks for ^3.25.50')
})

test('npm overrides read the declared ranges from package-lock.json, nested overrides included', async () => {
  const outcome = await run({
    'package.json': pkg({ dependencies: { openai: '4.104.0', sharp: '0.35.5' }, overrides: { openai: { zod: '^4.6.6' }, sharp: '0.35.5' } }),
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', dependencies: { openai: '4.104.0', sharp: '0.35.5' } },
        'node_modules/openai': { version: '4.104.0', peerDependencies: { zod: '^3.23.8' } },
        'node_modules/lqip-modern': { version: '2.2.1', peerDependencies: { sharp: '^0.33.5' } },
        'node_modules/sharp': { version: '0.35.5' },
        'node_modules/zod': { version: '4.6.7' },
      },
    }),
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('package.json (overrides): openai > zod forces zod ^4.6.6, but openai@4.104.0 asks for ^3.23.8 (3.x, not 4.x)')
  expect(outcome.evidence).toContain('sharp forces sharp 0.35.5, but lqip-modern@2.2.1 asks for ^0.33.5 (0.33.x, not 0.35.x)')
})

test('an app checked from its folder reads the overrides and lockfile of the workspace above it', async () => {
  const outcome = await run(
    {
      'frontend/package.json': pkg({ name: 'frontend', private: true }),
      'frontend/pnpm-workspace.yaml': 'packages:\n  - "apps/www"\noverrides:\n  zod: "4.6.7"\n',
      'frontend/apps/www/package.json': nextApp({ dependencies: { '@payloadcms/plugin-mcp': '3.94.1' } }),
      'frontend/pnpm-lock.yaml': pnpmLock('4.6.7'),
      ...Object.fromEntries(Object.entries(installedPlugin).map(([path, text]) => [`frontend/${path}`, text])),
    },
    'frontend/apps/www',
  )
  expect(outcome.evidence).toContain('../../pnpm-workspace.yaml: zod forces zod 4.6.7, but @payloadcms/plugin-mcp@3.94.1 asks for ^3.25.50')
})

test('a repo without overrides is not applicable', async () => {
  expect((await run({ 'package.json': nextApp() })).state).toBe('na')
})

test('override keys and versions, each package manager', () => {
  expect(pnpmOverrides('w', { 'a@1>b@<2': '^2.1.0', 'js-yaml@>=4 <4.3.2': '^4.3.2', c: '-' })).toEqual([
    { source: 'w', key: 'a@1>b@<2', name: 'b', selector: '<2', parent: 'a', forced: '^2.1.0' },
    { source: 'w', key: 'js-yaml@>=4 <4.3.2', name: 'js-yaml', selector: '>=4 <4.3.2', parent: undefined, forced: '^4.3.2' },
    { source: 'w', key: 'c', name: 'c', selector: undefined, parent: undefined, forced: '-' },
  ])
  expect(packageJsonOverrides('package.json', { resolutions: { '@s/a/**/@s/b': '2.0.0' } })).toEqual([
    { source: 'package.json (resolutions)', key: '@s/a/**/@s/b', name: '@s/b', selector: undefined, parent: '@s/a', forced: '2.0.0' },
  ])
  expect([lowest('^1.32.0'), lowest('>=4 <4.3.2'), lowest('~1.2'), lowest('<2'), lowest('1.x || 2.x')]).toEqual([
    '1.32.0',
    '4.0.0',
    '1.2.0',
    undefined,
    '1.0.0',
  ])
  expect([line('4.6.7'), line('0.35.5'), line('0.0.3')]).toEqual(['4.x', '0.35.x', '0.0.3'])
})

test("junk: forcing through npm's $pkg reference or a pnpm catalog still fails", async () => {
  const reference = await run({
    'package.json': nextApp({ dependencies: { '@payloadcms/plugin-mcp': '3.94.1', zod: '4.6.7' }, overrides: { zod: '$zod' } }),
    'pnpm-lock.yaml': pnpmLock('4.6.7'),
    ...installedPlugin,
  })
  expect(reference.evidence).toContain('package.json (overrides): zod forces zod 4.6.7, but @payloadcms/plugin-mcp@3.94.1 asks for ^3.25.50')
  const catalog = await run({
    'package.json': nextApp({ dependencies: { '@payloadcms/plugin-mcp': '3.94.1', zod: 'catalog:' } }),
    'pnpm-workspace.yaml': 'packages:\n  - "."\ncatalog:\n  zod: 4.6.7\noverrides:\n  zod: "catalog:"\n',
    'pnpm-lock.yaml': pnpmLock('4.6.7'),
    ...installedPlugin,
  })
  expect(catalog.evidence).toContain('pnpm-workspace.yaml: zod forces zod 4.6.7, but @payloadcms/plugin-mcp@3.94.1 asks for ^3.25.50')
})

test('junk: a parent whose range cannot be read is an error, never a pass', async () => {
  const outcome = await run({
    '.npmrc': '@acme:registry=https://npm.pkg.github.com/\n',
    'package.json': nextApp({ dependencies: { '@acme/forms': '2.0.0' }, pnpm: { overrides: { zod: '4.6.7' } } }),
    'pnpm-lock.yaml': [
      "lockfileVersion: '9.0'",
      'importers:',
      '  .:',
      '    dependencies:',
      "      '@acme/forms':",
      '        specifier: 2.0.0',
      '        version: 2.0.0',
      'snapshots:',
      "  '@acme/forms@2.0.0':",
      '    dependencies:',
      '      zod: 4.6.7',
    ].join('\n'),
  })
  expect(outcome).toEqual({
    state: 'error',
    evidence:
      "1 range or override that couldn't be read, so the overrides aren't judged: @acme/forms@2.0.0: not installed, and @acme is a private registry's scope",
  })
})

test('an unparseable package.json, an unknown catalog and a range that is no range are errors', async () => {
  const outcome = await run({
    'package.json': nextApp({ dependencies: { zod: '4.6.7' }, pnpm: { overrides: { zod: 'catalog:forms' } } }),
    'packages/broken/package.json': '{ "name": "broken", ',
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'www' } } }),
  })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain('packages/broken/package.json could not be parsed')
  expect(outcome.evidence).toContain('zod forces catalog:forms, which no pnpm-workspace.yaml catalog defines for zod')
  const range = await run({
    'package.json': pkg({ dependencies: { openai: '4.104.0' }, overrides: { zod: '^4.6.6' } }),
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: { 'node_modules/openai': { version: '4.104.0', peerDependencies: { zod: 'three-ish' } } },
    }),
  })
  expect(range.evidence).toContain('openai@4.104.0: "three-ish" for zod isn\'t a range')
})

test('node_modules above the repository root is not read', async () => {
  // a repository inside a folder that has its own node_modules: what is installed there is someone else's
  const outer = await gitRepo({
    'node_modules/.pnpm/@acme+forms@2.0.0/node_modules/@acme/forms/package.json': JSON.stringify({ dependencies: { zod: '^3.0.0' } }),
    'inner/.npmrc': '@acme:registry=https://npm.pkg.github.com/\n',
    'inner/package.json': nextApp({ dependencies: { '@acme/forms': '2.0.0' }, pnpm: { overrides: { zod: '4.6.7' } } }),
    'inner/pnpm-lock.yaml': "lockfileVersion: '9.0'\nsnapshots:\n  '@acme/forms@2.0.0':\n    dependencies:\n      zod: 4.6.7\n",
  })
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ])
    Bun.spawnSync(['git', ...args], { cwd: `${outer}/inner` })
  const outcome = await check(contextOf({ path: `${outer}/inner` }))
  await rm(outer, { recursive: true, force: true })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain("@acme/forms@2.0.0: not installed, and @acme is a private registry's scope")
})

test('junk: a range semver cannot read is not taken as satisfied', async () => {
  expect(satisfies('4.6.7', '^3.x.x.x')).toBe(false)
  const outcome = await run({
    'package.json': pkg({ dependencies: { openai: '4.104.0' }, overrides: { zod: '^4.6.6' } }),
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: { 'node_modules/openai': { version: '4.104.0', peerDependencies: { zod: '^3.x.x.x' } } },
    }),
  })
  expect(outcome.evidence).toContain('zod forces zod ^4.6.6, but openai@4.104.0 asks for ^3.x.x.x (3.x, not 4.x)')
})
