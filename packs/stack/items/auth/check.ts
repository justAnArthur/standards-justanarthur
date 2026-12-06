import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const OTHER = [
  'next-auth',
  '@auth/core',
  /^@auth\//,
  /^@clerk\//,
  'lucia',
  'passport',
  /^@supabase\/auth-helpers/,
  '@kinde-oss/kinde-auth-nextjs',
  /^@auth0\//,
  'firebase-admin',
  '@workos-inc/authkit-nextjs',
]

/** An app with its own sign-in uses Better Auth; Payload's own admin auth is fine. */
export default function auth(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => has(app, ...OTHER).length > 0,
    app => `signs in with ${has(app, ...OTHER).join(', ')}, not better-auth`,
    'other auth library',
  )
}
