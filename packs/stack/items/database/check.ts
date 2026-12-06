import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const DATA = [
  'pg',
  'postgres',
  '@neondatabase/serverless',
  '@vercel/postgres',
  'mysql2',
  'better-sqlite3',
  'drizzle-orm',
  'prisma',
  '@prisma/client',
  'typeorm',
  'sequelize',
  'mongoose',
  'mongodb',
  'knex',
  'kysely',
  '@mikro-orm/core',
]
const OTHER = ['prisma', '@prisma/client', 'typeorm', 'sequelize', 'mongoose', 'mongodb', 'knex', 'kysely', '@mikro-orm/core', 'mysql2', 'better-sqlite3']

/** An app that talks to a database without Payload uses Drizzle on Postgres; Payload apps go through Payload. */
export default function database(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => has(app, ...DATA).length > 0 && !app.deps.payload,
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `uses ${other.join(', ')}`
      if (!app.deps['drizzle-orm']) return 'a database driver without Drizzle'
    },
    'app with a database outside Payload',
  )
}
