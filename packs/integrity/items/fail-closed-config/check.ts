import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isDeployed } from 'just-standards/sdk/modules'
import { configuresStorage, ENV_READ, lineAt, PLATFORM_SET, readsEnv, REQUIRED_NAME, scrub, storageCalls } from '../../integrity.ts'

/** Configs of test runners and audits: their defaults point at a local server on purpose. */
const TEST_TOOLING = /(^|\/)(playwright|vitest|jest|cypress|lighthouserc|lhci)[\w.-]*\.[cm]?[tj]s$|(^|\/)\.lighthouse\//

/** The variable an env read names: `process.env.X`, `process.env['X']`, `env.X`, `env().X`. */
const nameOf = (match: RegExpMatchArray) => (match[1] ?? match[2]) as string

/** Public values and the site's own address: a default there is a development convenience, not a secret guessed. */
const PUBLIC_NAME = /^(NEXT_PUBLIC_|PUBLIC_|VITE_)|(^|_)(SITE|SERVER|BASE|PUBLIC|APP|FRONTEND|CANONICAL)_URL$|(^|_)ORIGIN$/

/** A name this item judges: required-looking, not set by the platform, not public. */
export const judged = (name: string) => REQUIRED_NAME.test(name) && !PLATFORM_SET.test(name) && !PUBLIC_NAME.test(name)

/** Ways a read keeps going without its value, each after the read: a fallback, a cast, a non-null assertion. */
const AFTER: [RegExp, (match: RegExpMatchArray) => string][] = [
  // `?? ''`, `|| 'default'`, `?? DEFAULT_URL` (not another env read, and not a call that may throw)
  [/^\s*(\?\?|\|\|)\s*(['"`]|(?!(?:process|env|Bun|import|undefined|null)\b)[A-Za-z_$][\w$.]*\b(?!\s*[(.]))/, match => `${match[1]} ${match[2]}`],
  [/^\s*as\s+string\b/, () => 'as string'],
  [/^\s*!(?!=)/, () => '! (non-null assertion)'],
  // `process.env.X ? process.env.X : ''`
  [/^\s*\?(?![?.])[^:;\n]*:\s*(['"`]|[A-Z_][\w$]*\b(?!\s*\())/, match => `? … : ${match[1]}`],
]

/**
 * Each read of a required-looking variable that keeps going without it, as `:line NAME how`: a literal or constant
 * fallback, a destructuring default, `String(…)`, `as string`, a non-null assertion or a ternary. Strings don't count;
 * template interpolations do.
 */
export function silentDefaults(text: string): string[] {
  const { code, uncommented } = scrub(text)
  // a match inside a string or a template's text was blanked in `code`
  const inString = (index: number) => code[index] !== uncommented[index]
  const found: string[] = []
  const add = (index: number, name: string, how: string) => found.push(`:${lineAt(text, index)} ${name} ${how}`)
  for (const match of uncommented.matchAll(new RegExp(ENV_READ, 'g'))) {
    const index = match.index ?? 0
    const name = nameOf(match)
    if (inString(index) || !judged(name)) continue
    const rest = uncommented.slice(index + match[0].length, index + match[0].length + 160)
    for (const [pattern, how] of AFTER) {
      const after = rest.match(pattern)
      if (!after) continue
      const shown = how(after)
      // show the literal that is used instead, from the text
      const quote = after[2] ?? after[1]
      const literal = quote && /^['"`]$/.test(quote) ? rest.slice(rest.indexOf(quote) + 1).split(quote)[0] : undefined
      add(index, name, literal === undefined ? shown : `${shown.replace(/['"`]$/, '')}'${literal.slice(0, 40)}'`)
      break
    }
    const before = uncommented.slice(Math.max(0, index - 12), index)
    if (/\bString\(\s*$/.test(before)) add(index, name, 'String(…)')
  }
  // `const { PAYLOAD_SECRET = '' } = process.env`
  for (const match of uncommented.matchAll(/\{([^{}]*)\}\s*=\s*(?:process\.env|Bun\.env|import\.meta\.env|env\(\)|env)\b/g)) {
    if (inString(match.index ?? 0)) continue
    for (const entry of (match[1] as string).matchAll(/\b([A-Z][A-Z0-9_]*)\s*(?::\s*\w+\s*)?=\s*([^,}\n]+)/g))
      if (judged(entry[1] as string))
        add((match.index ?? 0) + (entry.index ?? 0) + 1, entry[1] as string, `= ${(entry[2] as string).trim().slice(0, 40)} (destructuring default)`)
  }
  return found.sort((a, b) => Number(a.split(' ')[0]!.slice(1)) - Number(b.split(' ')[0]!.slice(1)))
}

/** A credential's key in Spring config: `password`, `secret`, `token`, `api-key`, `private-key`, `credentials`, `client-secret`… */
const CREDENTIAL_KEY = /(password|passwd|secret|token|api[-_.]?key|access[-_.]?key|private[-_.]?key|credentials?)$/i

/** `${NAME:default}` in a Spring property, with the default (empty for `${NAME:}`). */
const SPRING_DEFAULT = /\$\{([A-Za-z0-9_.-]+):([^}]*)\}/g

/** Each credential in a Spring `application*.yml` or `.properties` that falls back to a default when its variable is unset. */
export function springDefaults(text: string): string[] {
  const found: string[] = []
  const keys: { indent: number; key: string }[] = []
  text.split('\n').forEach((raw, index) => {
    const yaml = raw.match(/^(\s*)([\w.-]+)\s*:/)
    if (yaml) {
      const indent = (yaml[1] as string).length
      while (keys.length && (keys.at(-1) as { indent: number }).indent >= indent) keys.pop()
      keys.push({ indent, key: yaml[2] as string })
    }
    const property = raw.match(/^\s*([\w.-]+)\s*=/)?.[1]
    const key = property ?? keys.map(entry => entry.key).join('.')
    for (const match of raw.matchAll(SPRING_DEFAULT)) {
      const variable = match[1] as string
      if (!CREDENTIAL_KEY.test(key.split('.').at(-1) ?? '') && !/(PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|CREDENTIALS?)$/.test(variable)) continue
      const fallback = (match[2] as string).trim()
      found.push(`:${index + 1} ${key}: \${${variable}:${fallback}} ${fallback ? `defaults to "${fallback.slice(0, 30)}"` : 'defaults to empty'}`)
    }
  })
  return found
}

/** On in every deployment: a positive VERCEL (or production NODE_ENV) read, OR-ed, never negated or AND-ed. */
const onWhenDeployed = (expression: string) =>
  /(?<![!\w.])(?:process\.env|Bun\.env|env\(\)|env)\.VERCEL\b(?!_)|NODE_ENV\s*===?\s*['"]production['"]/.test(expression) && !/&&|!\s*\(/.test(expression)

/** The expression with each identifier the file assigns once (`const useS3 = Boolean(process.env.S3_BUCKET)`) replaced by what it was assigned. */
function hoisted(expression: string, code: string, uncommented: string) {
  return expression.replace(/(?<![.\w$])([A-Za-z_$][\w$]*)\b(?!\s*[(:])/g, name => {
    const declared = new RegExp(`\\b(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\s*(?::[^=]*)?=\\s*`).exec(code)
    if (!declared) return name
    const start = declared.index + declared[0].length
    const end = code.slice(start).search(/[;\n]/)
    return `(${uncommented.slice(start, end < 0 ? undefined : start + end).trim()})`
  })
}

/**
 * A storage adapter switched by the environment: `...(process.env.S3_BUCKET ? [s3Storage(…)] : [])`,
 * `enabled: Boolean(process.env.BLOB_READ_WRITE_TOKEN)`, `enabled: !process.env.VERCEL`, or the same through a
 * variable (`const useS3 = …; enabled: useS3`). Without the variable, Payload keeps uploads on the server's disk, which a
 * serverless deployment loses. A switch that is on in every deployment (`env.VERCEL || …`) is not one.
 */
export function storageFallbacks(text: string): string[] {
  const scrubbed = scrub(text)
  const { code, uncommented } = scrubbed
  const found: string[] = []
  for (const call of storageCalls(text, scrubbed)) {
    for (const part of call.parts) {
      const enabled = part.text.match(/\benabled\s*:\s*([^,\n}]+(?:\([^)]*\))?)/)
      if (!enabled) continue
      const expression = hoisted(enabled[1] as string, code, uncommented)
      if (readsEnv(expression) && !onWhenDeployed(expression))
        found.push(`:${lineAt(text, part.open + (enabled.index ?? 0))} ${call.name}({ enabled: ${(enabled[1] as string).trim().slice(0, 50)} })`)
    }
    // the call inside a condition: `cond ? [s3Storage(` / `cond && s3Storage(` / `...(cond ? [`
    const before = uncommented.slice(Math.max(0, call.index - 160), call.index)
    const guard = before.match(/([^,;\n[(=]+?)\s*(\?|&&)\s*\[?\s*$/)
    if (!guard) continue
    const expression = hoisted((guard[1] as string).replace(/^[\s.(]+/, ''), code, uncommented)
    if (readsEnv(expression) && !onWhenDeployed(expression))
      found.push(
        `:${lineAt(text, call.index)} ${call.name}(…) only when ${(guard[1] as string)
          .replace(/^[\s.(]+/, '')
          .trim()
          .slice(0, 50)}`,
      )
  }
  return found
}

/**
 * Secrets and required settings fail loudly when they are missing, instead of running on a default: no
 * `process.env.X ?? ''` (or `|| 'default'`) on a variable named like a key, secret, token, password, URL, bucket or
 * folder in deployed code; no Spring `${X:}` default on a credential; no storage adapter that falls back to the
 * server's disk when its variable is unset.
 */
export default function failClosedConfig(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    const code = co.files.filter(path => isDeployed(path) && !TEST_TOOLING.test(path))
    const spring = co.files.filter(path => /(^|\/)application[\w-]*\.(ya?ml|properties)$/.test(path) && !/(^|\/)(test|tests)\//.test(path))
    if (code.length + spring.length === 0) return { na: `no source code or Spring config in ${co.where}` }
    const hits: string[] = []
    for (const path of code) {
      const text = await co.read(path)
      if (!text) continue
      if (readsEnv(text)) hits.push(...silentDefaults(text).map(hit => `${path}${hit}`))
      if (configuresStorage(text)) hits.push(...storageFallbacks(text).map(hit => `${path}${hit} (uploads fall back to the server's disk)`))
    }
    for (const path of spring) {
      const text = await co.read(path)
      if (text) hits.push(...springDefaults(text).map(hit => `${path}${hit}`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'setting')} defaulting silently instead of failing: ${listed(hits)}` }
    const where = [code.length ? plural(code.length, 'source file') : '', spring.length ? plural(spring.length, 'Spring config') : '']
      .filter(Boolean)
      .join(' and ')
    return { pass: `no required setting defaults silently in ${where}` }
  })
}
