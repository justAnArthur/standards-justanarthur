import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const OTHER = [
  'next-i18next',
  'react-i18next',
  'i18next',
  'next-translate',
  /^@lingui\//,
  'react-intl',
  'typesafe-i18n',
  'rosetta',
  'vue-i18n',
  '@formatjs/intl',
]

/** A Next.js app translates with next-intl; a Preact or Bun app with a typed dictionary of its own, not an i18n library. */
export default function i18n(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => has(app, ...OTHER).length > 0 || (!!app.deps['next-intl'] && !app.deps.next),
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `translates with ${other.join(', ')}${app.deps.next ? ', not next-intl' : ', not a typed dictionary'}`
      return 'next-intl outside Next.js'
    },
    'i18n library',
  )
}
