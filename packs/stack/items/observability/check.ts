import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const OTHER = [
  /^@sentry\//,
  /^@bugsnag\//,
  'rollbar',
  /^@datadog\//,
  'dd-trace',
  'newrelic',
  /^@newrelic\//,
  /^@honeybadger-io\//,
  'logrocket',
  /^@highlight-run\//,
  /^@appsignal\//,
  'raygun4js',
]

/** No second error tracker or APM: errors, logs and traces are read in Vercel Observability. */
export default function observability(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => has(app, ...OTHER).length > 0,
    app => `reports to ${has(app, ...OTHER).join(', ')}`,
    'third-party error tracker',
  )
}
