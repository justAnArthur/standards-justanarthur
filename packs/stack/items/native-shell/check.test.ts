import { expect, test } from 'bun:test'
import { pkg, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

test('Tauri 2 passes', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { '@tauri-apps/api': '^2.4.0' } }), 'src-tauri/tauri.conf.json': '{}' })).state).toBe('pass')
})

test('Electron fails, and Tauri 1 fails', async () => {
  expect(await run({ 'package.json': pkg({ devDependencies: { electron: '33' } }) })).toEqual({ state: 'fail', evidence: 'app: built with electron' })
  expect((await run({ 'package.json': pkg({ dependencies: { '@tauri-apps/api': '^1.5.0' } }) })).evidence).toBe('app: Tauri ^1.5.0, not 2')
})

test('junk: a Tauri config next to Capacitor still fails', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { '@tauri-apps/api': '2', '@capacitor/core': '6' } }) })).evidence).toBe(
    'app: built with @capacitor/core',
  )
})

test('a web app without a shell is not judged', async () => {
  expect((await run({ 'package.json': pkg({ dependencies: { next: '16', react: '19' } }) })).state).toBe('pass')
})
