import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('Next.js with React and a Preact app pass', async () => {
  const outcome = await run({
    'package.json': pkg({ workspaces: ['apps/*'] }),
    'apps/site/package.json': pkg({ name: 'site', dependencies: { next: '16', react: '19', 'react-dom': '19' } }),
    'apps/tiny/package.json': pkg({ name: 'tiny', dependencies: { preact: '10' } }),
  })
  expect(outcome.state).toBe('pass')
})

test('a Tauri shell may render React with a bundler', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { react: '19', '@tauri-apps/api': '2' } }), 'src-tauri/tauri.conf.json': '{}' })).state).toBe('pass')
})

test('Vue fails, and so does React without Next.js on the web', async () => {
  const outcome = await run({
    'package.json': pkg({ workspaces: ['apps/*'] }),
    'apps/a/package.json': pkg({ name: 'a', dependencies: { vue: '3' } }),
    'apps/b/package.json': pkg({ name: 'b', dependencies: { react: '19', vite: '6' } }),
  })
  expect(outcome).toEqual({ state: 'fail', evidence: 'apps/a (a): uses vue; apps/b (b): React without Next.js: use Next.js, or Preact for a simple app' })
})

test('junk: adding next to a Vite React app next to react-router still fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { next: '16', react: '19', 'react-router': '7' } }) })).evidence).toBe('app: uses react-router')
})
