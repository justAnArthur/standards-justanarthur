import type { Context, Outcome } from 'just-standards/sdk'
import { has, isUi, perApp } from '../../stack.ts'

const OTHER = [
  'styled-components',
  /^@emotion\//,
  'sass',
  'node-sass',
  'less',
  'stylus',
  'bootstrap',
  'bulma',
  /^@chakra-ui\//,
  /^@stitches\//,
  /^@vanilla-extract\//,
  '@pandacss/dev',
  'goober',
  'linaria',
  /^@linaria\//,
  'jss',
  'react-jss',
]

/** A UI app styles with UnoCSS (the default) or Tailwind CSS, and nothing else that generates CSS. */
export default function styling(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    isUi,
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `styles with ${other.join(', ')}`
      if (has(app, 'unocss', /^@unocss\//).length === 0 && has(app, 'tailwindcss', /^@tailwindcss\//).length === 0) return 'neither UnoCSS nor Tailwind CSS'
    },
    'UI app',
  )
}
