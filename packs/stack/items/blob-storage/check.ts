import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { codeOf, perPayloadApp } from 'just-standards/sdk/payload'
import { appsOf } from '../../stack.ts'

const ADAPTER = '@payloadcms/storage-vercel-blob'

/** A Payload app stores uploads through @payloadcms/storage-vercel-blob, registered with `vercelBlobStorage(` in its config. */
export default async function blobStorage(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  if (!(await appsOf(co)).some(app => app.deps.payload)) return { state: 'pass', evidence: `no Payload app in ${co.where}` }
  return perPayloadApp(ctx, async (app, co) => {
    if (!app.deps[ADAPTER]) {
      const other = Object.keys(app.deps).filter(dep => /storage-|payload-cloud/.test(dep))
      return { fail: other.length ? `stores uploads with ${other.join(', ')}, not ${ADAPTER}` : `no ${ADAPTER}` }
    }
    for (const path of codeOf(app)) if (/\bvercelBlobStorage\s*\(/.test((await co.read(path)) ?? '')) return { pass: `${ADAPTER}, registered in ${path}` }
    return { fail: `${ADAPTER} is installed but vercelBlobStorage() is never called` }
  })
}
