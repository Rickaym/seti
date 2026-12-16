import type { EgressWrite } from '@seti/shared'

/** Skips a GraphQL string at `at`, block or plain: the index after it, or -1 if it never ends. */
function skipString(doc: string, at: number): number {
  if (doc.startsWith('"""', at)) {
    let end = doc.indexOf('"""', at + 3)
    while (end !== -1 && doc[end - 1] === '\\') {
      end = doc.indexOf('"""', end + 3)
    }
    return end === -1 ? -1 : end + 3
  }
  for (let i = at + 1; i < doc.length; i++) {
    const c = doc[i]
    if (c === '\\') {
      i++
    } else if (c === '"') {
      return i + 1
    } else if (c === '\n' || c === '\r') {
      return -1
    }
  }
  return -1
}

const OPENS = new Set(['{', '(', '['])
const CLOSES = new Set(['}', ')', ']'])
const WRITE_OPERATIONS = new Set(['mutation', 'subscription'])

/** One token on: where the next one starts and the nesting there, or null to stop reading. */
function step(doc: string, at: number, depth: number): { at: number; depth: number } | null {
  const c = doc.charAt(at)
  if (c === '#') {
    const end = doc.indexOf('\n', at)
    return { at: end === -1 ? doc.length : end, depth }
  }
  if (c === '"') {
    const end = skipString(doc, at)
    return end === -1 ? null : { at: end, depth }
  }
  if (/[A-Za-z_]/.test(c)) {
    const name = /^[A-Za-z_]\w*/.exec(doc.slice(at))?.[0] ?? c
    return depth === 0 && WRITE_OPERATIONS.has(name) ? null : { at: at + name.length, depth }
  }
  const change = OPENS.has(c) ? 1 : 0
  const next = depth + change - (CLOSES.has(c) ? 1 : 0)
  return next < 0 ? null : { at: at + 1, depth: next }
}

/** Whether a GraphQL document only queries: no operation at its top level is a mutation. */
export function onlyQueries(doc: string): boolean {
  let place: { at: number; depth: number } | null = { at: 0, depth: 0 }
  while (place !== null && place.at < doc.length) {
    place = step(doc, place.at, place.depth)
  }
  return place?.depth === 0
}

/** A JSON body, or null when it does not parse. */
export const parsed = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8')) as unknown
  } catch {
    return null
  }
}

/** A GraphQL document as tokens: names and punctuation, strings and comments left out. */
function tokens(doc: string): string[] {
  const out: string[] = []
  let at = 0
  while (at < doc.length) {
    const c = doc.charAt(at)
    if (c === '#') {
      const end = doc.indexOf('\n', at)
      at = end === -1 ? doc.length : end
    } else if (c === '"') {
      const end = skipString(doc, at)
      out.push('"')
      at = end === -1 ? doc.length : end
    } else {
      const name = /^[A-Za-z_]\w*/.exec(doc.slice(at))?.[0]
      if (name !== undefined) {
        out.push(name)
      } else if (/[{}()[\]:]/.test(c)) {
        out.push(c)
      }
      at += name?.length ?? 1
    }
  }
  return out
}

/** The root fields of every mutation in a document, by field name, aliases left out. */
export function mutationFields(doc: string): string[] {
  const words = tokens(doc)
  let scan: Scan = { depth: 0, pending: false, inside: false, fields: [] }
  words.forEach((word, at) => {
    scan = scanWord(scan, word, words[at + 1])
  })
  return scan.fields
}

/** Where a scan of a document stands: its nesting, and whether it is in a mutation's fields. */
interface Scan {
  depth: number
  pending: boolean
  inside: boolean
  fields: string[]
}

/** The scan after one more word: nesting, whether a mutation began, and the root fields so far. */
function scanWord(scan: Scan, word: string, next: string | undefined): Scan {
  if (OPENS.has(word)) {
    const inside = scan.inside || (scan.depth === 0 && scan.pending && word === '{')
    return { ...scan, inside, depth: scan.depth + 1 }
  }
  if (CLOSES.has(word)) {
    const depth = scan.depth - 1
    const closed = word === '}' && depth === 0
    return { ...scan, depth, inside: scan.inside && !closed, pending: scan.pending && !closed }
  }
  if (scan.depth === 0 && word === 'mutation') {
    return { ...scan, pending: true }
  }
  const field = scan.inside && scan.depth === 1 && /^[A-Za-z_]/.test(word) && next !== ':'
  return field ? { ...scan, fields: [...scan.fields, word] } : scan
}

const MERGES: Readonly<Record<string, boolean>> = {
  mergePullRequest: false,
  enablePullRequestAutoMerge: true,
  enqueuePullRequest: true,
}

/**
 * A merge Seti cannot tie to one pull request: a branch merged into another, or a write whose
 * body it could not read, which asks as a merge does.
 */
export const UNNAMED_MERGE: NonNullable<EgressWrite['merge']> = { number: null, node: null, method: null, auto: false }

const METHODS = { MERGE: 'merge', SQUASH: 'squash', REBASE: 'rebase' } as const

/** A string a variable or the document gives for `key`, as gh sends it in `input` or inline. */
function given(doc: string, variables: unknown, key: string): string | null {
  const vars = typeof variables === 'object' && variables !== null ? (variables as Record<string, unknown>) : {}
  const input = typeof vars.input === 'object' && vars.input !== null ? (vars.input as Record<string, unknown>) : {}
  const value = input[key] ?? vars[key]
  if (typeof value === 'string') {
    return value
  }
  return new RegExp(`${key}\\s*:\\s*"?([A-Za-z0-9_=-]+)`).exec(doc)?.[1] ?? null
}

/**
 * The merge a GraphQL operation asks for, wherever the document names it (a root field, an alias,
 * a fragment): the pull request's node id and the method; else null.
 */
function mergeOf(doc: string, variables: unknown): EgressWrite['merge'] {
  const field = tokens(doc).find((name) => Object.hasOwn(MERGES, name))
  if (field === undefined) {
    return null
  }
  const method = given(doc, variables, 'mergeMethod')?.toUpperCase()
  return {
    number: null,
    node: given(doc, variables, 'pullRequestId'),
    method: method !== undefined && method in METHODS ? METHODS[method as keyof typeof METHODS] : null,
    auto: MERGES[field] ?? false,
  }
}

const operationOf = (each: unknown) =>
  typeof each === 'object' && each !== null && 'query' in each && typeof each.query === 'string'
    ? { query: each.query, variables: 'variables' in each ? each.variables : null }
    : null

/** A GraphQL request read: only queries, or the mutations it runs and the merge it asks for. */
export type GraphqlRead = { reads: true } | { reads: false; mutations: string[]; merge: EgressWrite['merge'] }

/** Reads a GraphQL request body, one operation or a batch; what it cannot read merges. */
export function readGraphql(body: Buffer): GraphqlRead {
  const json = parsed(body)
  const all = (Array.isArray(json) ? json : [json]).map(operationOf)
  if (all.length > 0 && all.every((one) => one !== null && onlyQueries(one.query))) {
    return { reads: true }
  }
  const ops = all.flatMap((one) => (one === null ? [] : [one]))
  const mutations = ops.flatMap((one) => mutationFields(one.query)).slice(0, 20)
  const merge = ops.map((one) => mergeOf(one.query, one.variables)).find((m) => m !== null)
  const unread = ops.length < all.length
  return { reads: false, mutations, merge: merge ?? (unread ? UNNAMED_MERGE : null) }
}
