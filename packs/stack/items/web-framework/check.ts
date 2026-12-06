import type { Context, Outcome } from 'just-standards/sdk'
import { has, isNativeShell, isUi, perApp } from '../../stack.ts'

const OTHER = [
  'vue',
  'nuxt',
  'svelte',
  '@sveltejs/kit',
  /^@angular\/core$/,
  'solid-js',
  'astro',
  'lit',
  'gatsby',
  /^@remix-run\//,
  '@tanstack/react-start',
  'react-router',
  'ember-source',
]

/**
 * A web app is Next.js with React, or, for simple ones, Preact served by Bun. A Tauri shell may render React or
 * Preact with a bundler. Other frameworks, and React without Next.js in a web app, fail.
 */
export default function webFramework(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    isUi,
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `uses ${other.join(', ')}`
      const react = has(app, 'react').length > 0
      const next = has(app, 'next').length > 0
      if (next && !react) return 'Next.js without React'
      if (react && has(app, 'preact').length) return 'React and Preact together'
      if (react && !next && !isNativeShell(app)) return 'React without Next.js: use Next.js, or Preact for a simple app'
    },
    'web app',
  )
}
