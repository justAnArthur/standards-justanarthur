import type { Context, Outcome } from 'just-standards/sdk'
import { inRepo } from 'just-standards/sdk/checkout'
import { listed, plural } from 'just-standards/sdk/evidence'
import { isCode } from 'just-standards/sdk/modules'
import { generatedByHeader, scrub } from '../../integrity.ts'

/** A comment that switches a check off, at the start of the comment: ESLint's, TypeScript's or Biome's. */
const DIRECTIVE = /^\s*\*?\s*(eslint-disable(?:-next-line|-line)?|@ts-ignore|@ts-expect-error|@ts-nocheck|biome-ignore(?:-all|-start)?)(?![\w-])([\s\S]*)$/

/** Words that fill the reason slot without giving one. */
const NO_REASON =
  /^(todo|fixme|fix ?later|later|temp|temporary|hack|wip|ignore|ignored|needed|required|necessary|ok|okay|n\/?a|none|x|-+|\.+|<explanation>|explanation|reason|because|works|it works|legacy|whatever)\.?$/i

/** A reason says something: two words at least, or a link to an issue. */
const says = (reason: string) => {
  const text = reason.replace(/\*\/\s*$/, '').trim()
  if (!text || NO_REASON.test(text)) return false
  return (text.match(/\p{L}{2,}/gu) ?? []).length >= 2 || /https?:\/\/\S+|#\d+|\b[A-Z]{2,}-\d+\b/.test(text)
}

/** The directive's reason, as each tool writes it: ESLint after ` -- `, TypeScript after the directive, Biome after the rule's `:`. */
function reasonOf(kind: string, rest: string) {
  if (kind.startsWith('eslint')) {
    const at = rest.search(/(^|\s)--+(\s|$)/)
    return { reason: at < 0 ? '' : rest.slice(at).replace(/^\s*--+/, ''), target: (at < 0 ? rest : rest.slice(0, at)).trim().replace(/\s+/g, ' ') }
  }
  if (kind.startsWith('biome')) {
    const colon = rest.indexOf(':')
    return { reason: colon < 0 ? '' : rest.slice(colon + 1), target: (colon < 0 ? rest : rest.slice(0, colon)).trim() }
  }
  return { reason: rest.replace(/^[\s:–—-]+/, ''), target: '' }
}

/** Each comment in `text` that silences a check without a written reason, as `:line what`. */
export function silenced(text: string): string[] {
  const found: string[] = []
  for (const comment of scrub(text).comments) {
    const match = comment.body.match(DIRECTIVE)
    if (!match) continue
    const kind = match[1] as string
    const { reason, target } = reasonOf(kind, match[2] ?? '')
    if (says(reason)) continue
    const what = kind.startsWith('eslint') ? `${kind} ${target || '(every rule)'}` : kind.startsWith('biome') ? `${kind} ${target || '(no rule)'}` : kind
    found.push(`:${comment.line} ${what.trim()}${reason.trim() ? ` with an empty reason ("${reason.trim().slice(0, 30)}")` : ' without a reason'}`)
  }
  return found
}

/**
 * Every comment that switches off ESLint (`eslint-disable…`), TypeScript (`@ts-ignore`, `@ts-expect-error`,
 * `@ts-nocheck`) or Biome (`biome-ignore…`) says why: ESLint's ` -- reason`, the text after a TypeScript directive, or
 * Biome's explanation after the rule. Tests and hand-written migrations included; files whose header says a generator
 * wrote them aside.
 */
export default function noSilencedChecks(ctx: Context): Promise<Outcome> {
  return inRepo(ctx, async co => {
    // generated files by their header, not their folder: hand-written migrations are scanned
    const files = co.files.filter(path => isCode(path) && !path.endsWith('.d.ts'))
    const hits: string[] = []
    let total = 0
    for (const path of files) {
      const text = await co.read(path)
      if (!text || !/eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck|biome-ignore/.test(text) || generatedByHeader(text)) continue
      total += scrub(text).comments.filter(comment => DIRECTIVE.test(comment.body)).length
      hits.push(...silenced(text).map(hit => `${path}${hit}`))
    }
    if (hits.length) return { fail: `${plural(hits.length, 'check')} silenced without a reason: ${listed(hits)}` }
    if (total === 0) return { pass: `no comment in ${plural(files.length, 'code file')} silences ESLint, TypeScript or Biome` }
    return { pass: `${plural(total, 'directive')} silencing a check, each with its reason` }
  })
}
