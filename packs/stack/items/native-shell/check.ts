import type { Context, Outcome } from 'just-standards/sdk'
import { has, hasFile, isNativeShell, perApp } from '../../stack.ts'

const OTHER = ['electron', /^@capacitor\//, 'react-native', 'expo', 'cordova', /^@neutralinojs\//, 'nw']
const major = (range: string | undefined) => Number(range?.match(/(\d+)/)?.[1] ?? 0)

/** A desktop or mobile app is a Tauri 2 shell around the same web stack: no Electron, Capacitor or React Native. */
export default function nativeShell(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    isNativeShell,
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `built with ${other.join(', ')}`
      const tauri = app.deps['@tauri-apps/api'] ?? app.deps['@tauri-apps/cli']
      if (!tauri && !hasFile(app, /^src-tauri\/tauri\.conf\.json$/)) return 'no Tauri'
      if (tauri && major(tauri) < 2) return `Tauri ${tauri}, not 2`
    },
    'desktop or mobile app',
  )
}
