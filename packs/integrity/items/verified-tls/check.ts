import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isCode, isTest, NOT_DEPLOYED } from 'just-standards/sdk/modules'
import { hostOfUrl, isConfig, isLocalHost, lineAt, scrub, snippet, tokenAround } from '../../integrity.ts'

/** Each way a TLS connection is told to accept any certificate, with what it does. */
const UNVERIFIED: [RegExp, string][] = [
  [/\brejectUnauthorized['"]?\s*[:=]\s*(false|0)\b/g, 'accepts any certificate'],
  [/\brejectUnauthorized['"]?\s*:\s*(?!true\b|false\b|0\b)[^,}\n]*(process\.env|\benv\b|NODE_ENV|!)/g, 'lets a setting switch certificate checks off'],
  [/\bNODE_TLS_REJECT_UNAUTHORIZED['"]?(?:\s*[:=]\s*|[ \t]+)['"]?0\b/g, 'turns certificate checks off for the whole process'],
  [/\bsslmode['"]?\s*[=:]\s*['"]?no-verify\b/g, 'sslmode=no-verify: encrypts without checking the certificate'],
  [
    /\bsslmode['"]?\s*[=:]\s*['"]?require\b/g,
    "sslmode=require: libpq, psql and node-postgres 9 don't check the certificate (node-postgres 8 reads it as verify-full unless uselibpqcompat is on): write verify-full",
  ],
  [/\bsslmode['"]?\s*[=:]\s*['"]?(prefer|allow)\b/g, "sslmode=prefer/allow: may fall back to plain text, and doesn't check the certificate"],
  [
    /\buselibpqcompat['"]?\s*[=:,]\s*['"]?true\b|\bset\(\s*['"]uselibpqcompat['"]/g,
    'switches libpq compatibility on: node-postgres then reads require as libpq does, without checking the certificate',
  ],
  [/\bssl['"]?\s*:\s*['"](require|prefer|allow)['"]/g, "postgres.js: encrypts without checking the server's certificate"],
  [/\bcheckServerIdentity\s*:\s*\(\s*\)\s*=>\s*(undefined|null|\{\s*\})/g, "skips the certificate's host name check"],
  [/^\s*strict-ssl\s*=\s*false\b/gm, 'lets npm install from a registry whose certificate is not checked'],
]

/** Plain-text connections: fine to the machine itself or its compose network, a leak to any other host. */
const PLAIN = /\bsslmode['"]?\s*[=:]\s*['"]?disable\b|\bssl['"]?\s*:\s*false\b/g

/** Each line of `text` that turns certificate checks off, as `:line what (code)`. Comments don't count. */
export function unverified(path: string, text: string): string[] {
  // in config, `#` comments and `code spans` in prose (a YAML description quoting a setting) are not settings
  const readable = isCode(path)
    ? scrub(text).uncommented
    : text.replace(/^\s*#.*$/gm, line => ' '.repeat(line.length)).replace(/`[^`\n]*`/g, span => ' '.repeat(span.length))
  const found: string[] = []
  for (const [pattern, what] of UNVERIFIED) {
    for (const match of readable.matchAll(pattern)) {
      const at = match.index ?? 0
      // libpq checks the certificate under require when the URL names its root certificate
      if (/require/.test(match[0]) && /sslrootcert=/.test(tokenAround(readable, at))) continue
      const line = lineAt(readable, at)
      found.push(`:${line} ${what} (${snippet(text, line, 80)})`)
    }
  }
  for (const match of readable.matchAll(PLAIN)) {
    const at = match.index ?? 0
    const line = lineAt(readable, at)
    if (match[0].startsWith('sslmode')) {
      const host = hostOfUrl(tokenAround(readable, at))
      if (!host || isLocalHost(host)) continue
      found.push(`:${line} connects to ${host} without TLS (sslmode=disable)`)
      continue
    }
    // `ssl: false` next to a local host is a local database; anywhere else the host comes from settings that may be remote
    const near = readable
      .split('\n')
      .slice(Math.max(0, line - 6), line + 5)
      .join('\n')
    if (/\b(localhost|127\.0\.0\.1|::1)\b/.test(near)) continue
    found.push(`:${line} connects without TLS (${snippet(text, line, 80)})`)
  }
  return found
}

/**
 * Every TLS connection the code and its config make checks the server's certificate: no `rejectUnauthorized: false`,
 * no `NODE_TLS_REJECT_UNAUTHORIZED=0`, no Postgres `sslmode` (or postgres.js `ssl`) of no-verify, require, prefer or
 * allow, no libpq compatibility that turns require into "don't check", no `strict-ssl=false`. Tests and docs aside.
 */
export default function verifiedTls(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const files = co.files.filter(path => (isCode(path) || isConfig(path)) && !isTest(path) && !NOT_DEPLOYED.test(path) && !path.endsWith('.d.ts'))
    const hits: string[] = []
    for (const path of files) {
      const text = await co.read(path)
      if (text && /rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|sslmode|uselibpqcompat|\bssl\b|checkServerIdentity|strict-ssl/.test(text))
        hits.push(...unverified(path, text).map(hit => `${path}${hit}`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'connection')} not verifying the certificate: ${listed(hits)}` }
    return { pass: `no code or config in ${plural(files.length, 'file')} turns certificate verification off` }
  })
}
