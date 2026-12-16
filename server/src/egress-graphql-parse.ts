/** One token of a GraphQL document: punctuation, a name, a number, or a string's value. */
type Token = { t: 'punct' | 'name' | 'number'; v: string } | { t: 'string'; v: string | null }

/** A value as a document writes it; a string Seti cannot decode has no value. */
export type Value =
  | { kind: 'variable'; name: string }
  | { kind: 'string'; value: string | null }
  | { kind: 'scalar'; value: string }
  | { kind: 'list'; items: Value[] }
  | { kind: 'object'; fields: ReadonlyMap<string, Value> }

/** A field a selection names, by its name and not its alias, with its arguments. */
export interface FieldNode {
  name: string
  args: ReadonlyMap<string, Value>
}

type Selection =
  { kind: 'field'; field: FieldNode } | { kind: 'spread'; name: string } | { kind: 'inline'; selections: Selection[] }

/** One operation: its type, the variables it declares with their defaults, and its selections. */
export interface Operation {
  type: string
  variables: ReadonlyMap<string, Value | null>
  selections: Selection[]
}

/** A parsed document: its operations and its fragments by name. */
export interface Document {
  operations: Operation[]
  fragments: ReadonlyMap<string, Selection[]>
}

const PUNCT = new Set(['!', '$', '&', '(', ')', ':', '=', '@', '[', ']', '{', '|', '}'])
const IGNORED = new Set(['\t', ' ', '\n', '\r', ',', '\uFEFF'])
const OPERATION_TYPES = new Set(['query', 'mutation', 'subscription'])
const STICKY = {
  name: /[A-Za-z_]\w*/y,
  number: /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y,
  comment: /[^\n\r]*/y,
}

/** How deep a document may nest before Seti stops reading it. */
const MAX_DEPTH = 64

/** How many root fields Seti expands before it stops reading a document. */
const MAX_ROOT_FIELDS = 100

class Unreadable extends Error {}

const sticky = (kind: keyof typeof STICKY, doc: string, at: number): string | null => {
  const pattern = STICKY[kind]
  pattern.lastIndex = at
  return pattern.exec(doc)?.[0] ?? null
}

/** A plain string's value, or null for an escape Seti does not decode the way GitHub does. */
function decoded(raw: string): string | null {
  if (raw.includes('\\u{')) {
    return null
  }
  try {
    return JSON.parse(`"${raw.replaceAll('\t', '\\t')}"`) as string
  } catch {
    return null
  }
}

function blockStringAt(doc: string, at: number): { token: Token; end: number } {
  let end = doc.indexOf('"""', at + 3)
  while (end !== -1 && doc.charAt(end - 1) === '\\') {
    end = doc.indexOf('"""', end + 3)
  }
  if (end === -1) {
    throw new Unreadable()
  }
  const raw = doc.slice(at + 3, end).replaceAll('\\"""', '"""')
  return { token: { t: 'string', v: /[\n\r]/.test(raw) ? null : raw }, end: end + 3 }
}

function stringAt(doc: string, at: number): { token: Token; end: number } {
  if (doc.startsWith('"""', at)) {
    return blockStringAt(doc, at)
  }
  for (let i = at + 1; i < doc.length; i++) {
    const c = doc.charAt(i)
    if (c === '\\') {
      i++
    } else if (c === '"') {
      return { token: { t: 'string', v: decoded(doc.slice(at + 1, i)) }, end: i + 1 }
    } else if (c === '\n' || c === '\r') {
      break
    }
  }
  throw new Unreadable()
}

function tokenAt(doc: string, at: number): { token: Token | null; end: number } {
  const c = doc.charAt(at)
  if (IGNORED.has(c)) {
    return { token: null, end: at + 1 }
  }
  if (c === '#') {
    return { token: null, end: at + 1 + (sticky('comment', doc, at + 1)?.length ?? 0) }
  }
  if (c === '"') {
    return stringAt(doc, at)
  }
  if (doc.startsWith('...', at)) {
    return { token: { t: 'punct', v: '...' }, end: at + 3 }
  }
  if (PUNCT.has(c)) {
    return { token: { t: 'punct', v: c }, end: at + 1 }
  }
  const name = sticky('name', doc, at)
  if (name !== null) {
    return { token: { t: 'name', v: name }, end: at + name.length }
  }
  const number = sticky('number', doc, at)
  if (number !== null) {
    return { token: { t: 'number', v: number }, end: at + number.length }
  }
  throw new Unreadable()
}

function tokenize(doc: string): Token[] {
  const out: Token[] = []
  let at = 0
  while (at < doc.length) {
    const next = tokenAt(doc, at)
    if (next.token !== null) {
      out.push(next.token)
    }
    at = next.end
  }
  return out
}

/** Reads tokens in order, refusing anything the grammar does not allow. */
class Reader {
  private at = 0
  private depth = 0
  private readonly tokens: readonly Token[]

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens
  }

  done(): boolean {
    return this.at >= this.tokens.length
  }

  is(v: string): boolean {
    const token = this.tokens[this.at]
    return token !== undefined && token.t !== 'string' && token.t !== 'number' && token.v === v
  }

  isName(): boolean {
    return this.tokens[this.at]?.t === 'name'
  }

  take(): Token {
    const token = this.tokens[this.at++]
    if (token === undefined) {
      throw new Unreadable()
    }
    return token
  }

  punct(v: string): void {
    if (!this.is(v)) {
      throw new Unreadable()
    }
    this.at++
  }

  name(): string {
    const token = this.take()
    if (token.t !== 'name') {
      throw new Unreadable()
    }
    return token.v
  }

  nest<T>(read: () => T): T {
    if (++this.depth > MAX_DEPTH) {
      throw new Unreadable()
    }
    try {
      return read()
    } finally {
      this.depth--
    }
  }

  /** Reads `open item... close` with at least one item. */
  many<T>(open: string, close: string, item: () => T): T[] {
    this.punct(open)
    const out: T[] = []
    do {
      out.push(item())
    } while (!this.is(close))
    this.punct(close)
    return out
  }
}

const unique = <T>(entries: readonly (readonly [string, T])[]): Map<string, T> => {
  const map = new Map(entries)
  if (map.size !== entries.length) {
    throw new Unreadable()
  }
  return map
}

function value(r: Reader): Value {
  return r.nest(() => {
    if (r.is('[')) {
      r.take()
      const items: Value[] = []
      while (!r.is(']')) {
        items.push(value(r))
      }
      r.take()
      return { kind: 'list', items }
    }
    if (r.is('{')) {
      r.take()
      const fields: [string, Value][] = []
      while (!r.is('}')) {
        fields.push(pair(r))
      }
      r.take()
      return { kind: 'object', fields: unique(fields) }
    }
    return scalar(r)
  })
}

function scalar(r: Reader): Value {
  if (r.is('$')) {
    r.take()
    return { kind: 'variable', name: r.name() }
  }
  const token = r.take()
  if (token.t === 'string') {
    return { kind: 'string', value: token.v }
  }
  if (token.t === 'punct') {
    throw new Unreadable()
  }
  return { kind: 'scalar', value: token.v }
}

function pair(r: Reader): [string, Value] {
  const key = r.name()
  r.punct(':')
  return [key, value(r)]
}

function args(r: Reader): Map<string, Value> {
  return r.is('(') ? unique(r.many('(', ')', () => pair(r))) : new Map<string, Value>()
}

function directives(r: Reader): void {
  while (r.is('@')) {
    r.take()
    r.name()
    args(r)
  }
}

function typeRef(r: Reader): void {
  r.nest(() => {
    if (r.is('[')) {
      r.take()
      typeRef(r)
      r.punct(']')
    } else {
      r.name()
    }
    if (r.is('!')) {
      r.take()
    }
  })
}

function variable(r: Reader): [string, Value | null] {
  r.punct('$')
  const name = r.name()
  r.punct(':')
  typeRef(r)
  let fallback: Value | null = null
  if (r.is('=')) {
    r.take()
    fallback = value(r)
  }
  directives(r)
  return [name, fallback]
}

function selectionSet(r: Reader): Selection[] {
  return r.nest(() => r.many('{', '}', () => selection(r)))
}

function fragmentSelection(r: Reader): Selection {
  if (r.is('on')) {
    r.take()
    r.name()
  } else if (r.isName()) {
    const name = r.name()
    directives(r)
    return { kind: 'spread', name }
  }
  directives(r)
  return { kind: 'inline', selections: selectionSet(r) }
}

function selection(r: Reader): Selection {
  if (r.is('...')) {
    r.take()
    return fragmentSelection(r)
  }
  let name = r.name()
  if (r.is(':')) {
    r.take()
    name = r.name()
  }
  const field = { name, args: args(r) }
  directives(r)
  if (r.is('{')) {
    selectionSet(r)
  }
  return { kind: 'field', field }
}

function definition(r: Reader, operations: Operation[], fragments: [string, Selection[]][]): void {
  if (r.is('{')) {
    operations.push({ type: 'query', variables: new Map(), selections: selectionSet(r) })
    return
  }
  const word = r.name()
  if (word === 'fragment') {
    const name = r.name()
    if (name === 'on' || r.name() !== 'on') {
      throw new Unreadable()
    }
    r.name()
    directives(r)
    fragments.push([name, selectionSet(r)])
    return
  }
  if (!OPERATION_TYPES.has(word)) {
    throw new Unreadable()
  }
  if (r.isName()) {
    r.name()
  }
  const variables = r.is('(') ? unique(r.many('(', ')', () => variable(r))) : new Map<string, Value | null>()
  directives(r)
  operations.push({ type: word, variables, selections: selectionSet(r) })
}

/** A GraphQL document read as GitHub reads it, or null when Seti cannot read all of it. */
export function parseDocument(doc: string): Document | null {
  try {
    const r = new Reader(tokenize(doc))
    const operations: Operation[] = []
    const fragments: [string, Selection[]][] = []
    do {
      definition(r, operations, fragments)
    } while (!r.done())
    return { operations, fragments: unique(fragments) }
  } catch (e) {
    if (e instanceof Unreadable) {
      return null
    }
    throw e
  }
}

function expandOne(doc: Document, one: Selection, open: Set<string>, out: FieldNode[]): boolean {
  if (one.kind === 'field') {
    out.push(one.field)
    return true
  }
  if (one.kind === 'inline') {
    return expand(doc, one.selections, open, out)
  }
  const fragment = doc.fragments.get(one.name)
  if (fragment === undefined || open.has(one.name)) {
    return false
  }
  open.add(one.name)
  const read = expand(doc, fragment, open, out)
  open.delete(one.name)
  return read
}

function expand(doc: Document, selections: readonly Selection[], open: Set<string>, out: FieldNode[]): boolean {
  return selections.every((one) => expandOne(doc, one, open, out) && out.length <= MAX_ROOT_FIELDS)
}

/** The root fields an operation runs, fragments and inline fragments expanded; null if it cannot. */
export function rootFields(doc: Document, operation: Operation): FieldNode[] | null {
  const out: FieldNode[] = []
  return expand(doc, operation.selections, new Set(), out) ? out : null
}
