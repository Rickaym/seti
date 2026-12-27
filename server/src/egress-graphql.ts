import { isRecord, MERGE_BODY_MAX, MERGE_SUBJECT_MAX, type EgressWrite } from '@seti/shared'
import { parseDocument, rootFields, type FieldNode, type Value } from './egress-graphql-parse.js'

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

/** Where the line at `at` ends, at a line feed or a carriage return as GraphQL reads one. */
function lineEnd(doc: string, at: number): number {
  let end = at
  while (end < doc.length && doc.charAt(end) !== '\n' && doc.charAt(end) !== '\r') {
    end++
  }
  return end
}

/** One token on: where the next one starts and the nesting there, or null to stop reading. */
function step(doc: string, at: number, depth: number): { at: number; depth: number } | null {
  const c = doc.charAt(at)
  if (c === '#') {
    return { at: lineEnd(doc, at), depth }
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

const MERGES: Readonly<Record<string, boolean>> = {
  mergePullRequest: false,
  enablePullRequestAutoMerge: true,
  enqueuePullRequest: true,
}

const METHODS: Readonly<Record<string, 'merge' | 'squash' | 'rebase'>> = {
  MERGE: 'merge',
  SQUASH: 'squash',
  REBASE: 'rebase',
}

/** A merge Seti cannot tie to one pull request: it asks as a merge and names none. */
export const UNNAMED_MERGE: NonNullable<EgressWrite['merge']> = { number: null, node: null, method: null, auto: false }

/** The most mutations a write carries; a request with more asks as a merge. */
const MAX_MUTATIONS = 20

/** A root field a request runs, with the variables its operation declares and the request gives. */
interface Called {
  field: FieldNode
  declared: ReadonlyMap<string, Value | null>
  variables: Readonly<Record<string, unknown>>
}

/** A number, boolean, null or enum value the document writes inline, which is never a string. */
class Literal {
  readonly value: string
  constructor(value: string) {
    this.value = value
  }
}

/** A value as GitHub will read it, the request's variables filled in; undefined where it has none. */
function resolved(value: Value | undefined, call: Called): unknown {
  switch (value?.kind) {
    case undefined:
      return undefined
    case 'variable':
      if (!call.declared.has(value.name)) {
        return undefined
      }
      return Object.hasOwn(call.variables, value.name)
        ? call.variables[value.name]
        : resolved(call.declared.get(value.name) ?? undefined, call)
    case 'string':
      return value.value ?? undefined
    case 'scalar':
      return new Literal(value.value)
    case 'list':
      return value.items.map((item) => resolved(item, call))
    case 'object':
      return Object.fromEntries([...value.fields].map(([key, field]) => [key, resolved(field, call)]))
  }
}

const text = (input: unknown, key: string): string | null => {
  const field = isRecord(input) ? input[key] : undefined
  return typeof field === 'string' ? field : null
}

/** The `input` argument of a field as GitHub will read it. */
const inputOf = (call: Called) => resolved(call.field.args.get('input'), call)

/**
 * The merge a request asks for: one pull request by node id when the request runs that merge and
 * nothing else, else a merge it cannot name; null when it merges nothing.
 */
function mergeOf(calls: readonly Called[]): EgressWrite['merge'] {
  const merges = calls.filter((call) => Object.hasOwn(MERGES, call.field.name))
  const [only] = merges
  if (only === undefined) {
    return null
  }
  const input = inputOf(only)
  const node = text(input, 'pullRequestId')
  if (calls.length > 1 || node === null) {
    return UNNAMED_MERGE
  }
  const given = isRecord(input) ? input.mergeMethod : undefined
  const method = given instanceof Literal ? given.value : text(input, 'mergeMethod')
  const auto = MERGES[only.field.name] ?? false
  const merge = { number: null, node, method: method === null ? null : (METHODS[method] ?? null), auto }
  return { ...merge, ...commitWords(text(input, 'commitHeadline'), text(input, 'commitBody')) }
}

/** A merge commit's subject and body as the card shows them, a body past its cap cut and marked. */
export function commitWords(subject: unknown, body: unknown): { subject?: string; body?: string } {
  const shown = { subject: shownText(subject, MERGE_SUBJECT_MAX), body: shownText(body, MERGE_BODY_MAX) }
  return {
    ...(shown.subject === null ? {} : { subject: shown.subject }),
    ...(shown.body === null ? {} : { body: shown.body }),
  }
}

/** Characters that hide or reorder text: zero-width, bidirectional, fillers, selectors, tags. */
const UNSEEN =
  /[\u034F\u061C\u115F\u1160\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\u3164\uFEFF\u{E0000}-\u{E007F}]|[\uFE00-\uFE0F]/gu

/**
 * Text as the card shows it: each unseen character as a visible mark such as `<U+202E>`, cut to
 * `max` characters with the cut said, so what shows is never what the text hides.
 */
function shownText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const marked = value.replace(
    UNSEEN,
    (char) => `<U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}>`,
  )
  if (marked.length <= max) {
    return marked
  }
  const note = (left: number) => `\n[Seti cut ${String(left)} more characters]`
  const room = max - note(marked.length).length
  return `${marked.slice(0, room)}${note(marked.length - room)}`
}

/** A commit a request makes straight onto a branch, where it names one, read as GitHub reads it. */
interface GraphqlCommit {
  repo: string
  branch: string
}

/** The one commit a request makes onto a branch; unnamed when it makes one Seti cannot place. */
function commitOf(calls: readonly Called[]): GraphqlCommit | 'unnamed' | null {
  const commits = calls.filter((call) => call.field.name === 'createCommitOnBranch')
  const [only] = commits
  if (only === undefined) {
    return null
  }
  const input = inputOf(only)
  const branch = isRecord(input) ? input.branch : undefined
  const repo = text(branch, 'repositoryNameWithOwner')
  const name = text(branch, 'branchName')?.replace(/^refs\/heads\//, '')
  const named = repo !== null && /^[\w.-]+\/[\w.-]+$/.test(repo) && name !== undefined && name !== ''
  return calls.length === 1 && named ? { repo, branch: name } : 'unnamed'
}

/** One operation of a request: its document and variables. */
interface Op {
  query: string
  variables: unknown
}

const operationOf = (each: unknown): Op | null =>
  isRecord(each) && typeof each.query === 'string' ? { query: each.query, variables: each.variables ?? null } : null

/** The root fields every operation of a request that writes runs; null when one cannot be read. */
function writeCalls(ops: readonly Op[]): Called[] | null {
  const calls: Called[] = []
  for (const op of ops) {
    const doc = parseDocument(op.query)
    if (doc === null) {
      return null
    }
    const variables = isRecord(op.variables) ? op.variables : {}
    for (const operation of doc.operations.filter((one) => one.type !== 'query')) {
      const fields = rootFields(doc, operation)
      if (fields === null) {
        return null
      }
      calls.push(...fields.map((field) => ({ field, declared: operation.variables, variables })))
    }
  }
  return calls
}

/**
 * A GraphQL request read: only queries, or the mutations it runs by field name, fragments
 * expanded, with the merge or the commit it asks for. A request Seti cannot read in full asks as
 * a merge it cannot name.
 */
export type GraphqlRead =
  | { reads: true }
  | {
      reads: false
      mutations: string[]
      merge: EgressWrite['merge']
      commit: GraphqlCommit | null
      /** Set when a mutation may change which branch a pull request merges into. */
      retargets?: { retargets: true; edits?: string }
    }

/** Whether a mutation sets a pull request's base, or may since its input does not read. */
function setsBase(call: Called): boolean {
  if (call.field.name !== 'updatePullRequest') {
    return false
  }
  const input = inputOf(call)
  return !isRecord(input) || (Object.hasOwn(input, 'baseRefName') && input.baseRefName !== null)
}

/** What a request may do to the base of a pull request, with the one it names when it is alone. */
function retargetOf(calls: readonly Called[]): Pick<Extract<GraphqlRead, { reads: false }>, 'retargets'> {
  const edit = calls.find(setsBase)
  if (edit === undefined) {
    return {}
  }
  const node = calls.length === 1 ? text(inputOf(edit), 'pullRequestId') : null
  return { retargets: { retargets: true, ...(node === null || node.length > 200 ? {} : { edits: node }) } }
}

/** Reads a GraphQL request body, one operation or a batch. */
export function readGraphql(body: Buffer): GraphqlRead {
  const json = parsed(body)
  const all = (Array.isArray(json) ? json : [json]).map(operationOf)
  if (all.length > 0 && all.every((one) => one !== null && onlyQueries(one.query))) {
    return { reads: true }
  }
  const ops = all.flatMap((one) => (one === null ? [] : [one]))
  const calls = ops.length === all.length ? writeCalls(ops) : null
  if (calls === null) {
    return { reads: false, mutations: [], merge: UNNAMED_MERGE, commit: null }
  }
  const mutations = calls.map((call) => call.field.name)
  const commit = commitOf(calls)
  const unnamed = commit === 'unnamed' || mutations.length > MAX_MUTATIONS
  const merge = mergeOf(calls) ?? (unnamed ? UNNAMED_MERGE : null)
  const named = commit === 'unnamed' ? null : commit
  return { reads: false, mutations, merge, commit: named, ...retargetOf(calls) }
}

/** The request's one root field when it is a merge, with the request as JSON; else null. */
function onlyMerge(body: Buffer): { json: Record<string, unknown>; call: Called } | null {
  const json = parsed(body)
  const op = isRecord(json) ? operationOf(json) : null
  const calls = op === null ? null : writeCalls([op])
  const [call] = calls ?? []
  return isRecord(json) && call !== undefined && calls?.length === 1 && Object.hasOwn(MERGES, call.field.name)
    ? { json, call }
    : null
}

/**
 * The request with its one merge held to the head commit the user approved, through the variable
 * that carries its input or its `expectedHeadOid`; null when it names the merge no such way.
 */
export function bindGraphqlMerge(body: Buffer, head: string): Buffer | null {
  const merge = onlyMerge(body)
  if (merge === null) {
    return null
  }
  const { json, call } = merge
  const variables: Record<string, unknown> = isRecord(json.variables) ? { ...json.variables } : {}
  const input = call.field.args.get('input')
  const named = input?.kind === 'variable' && call.declared.has(input.name) ? input.name : null
  const given = named === null ? undefined : variables[named]
  if (named !== null && isRecord(given)) {
    return Buffer.from(
      JSON.stringify({ ...json, variables: { ...variables, [named]: { ...given, expectedHeadOid: head } } }),
    )
  }
  const oid = input?.kind === 'object' ? input.fields.get('expectedHeadOid') : undefined
  if (oid?.kind !== 'variable' || !call.declared.has(oid.name)) {
    return null
  }
  return Buffer.from(JSON.stringify({ ...json, variables: { ...variables, [oid.name]: head } }))
}
