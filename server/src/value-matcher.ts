import type { Mark, Tally } from './scrub-session.js'

/** What the marker calls every exact match, so a hidden value never names its connection. */
export const VALUE_KIND = 'secret'

const MIN_LENGTH = 16
const MIN_DISTINCT = 8
const LONG_LENGTH = 24
const CLASSES = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/]

/**
 * Whether a value is strong enough to match exactly: at least 16 characters with 8 distinct,
 * and 3 of the 4 classes (lower, upper, digit, other), or 24 characters with 2. A weaker value
 * is left to the shape rules, so seeing it hidden cannot confirm a guess.
 */
export function strongValue(value: string): boolean {
  const classes = CLASSES.filter((each) => each.test(value)).length
  return (
    value.length >= MIN_LENGTH &&
    new Set(value).size >= MIN_DISTINCT &&
    (classes >= 3 || (classes >= 2 && value.length >= LONG_LENGTH))
  )
}

const NONE = -1
const MANY = -2

/**
 * An Aho-Corasick automaton over UTF-16 code units. Most nodes of random secrets have one child,
 * kept in two arrays; only branching nodes get a map, so thousands of values stay small.
 */
class Automaton {
  private readonly char: number[] = [NONE]
  private readonly child: number[] = [0]
  private readonly branches = new Map<number, Map<number, number>>()
  private readonly fail: number[] = [0]
  /** The pattern of the longest value that ends at each node, or NONE. */
  private readonly out: number[] = [NONE]

  next(state: number, code: number): number | undefined {
    const single = this.char[state]
    if (single === code) {
      return this.child[state]
    }
    return single === MANY ? this.branches.get(state)?.get(code) : undefined
  }

  private add(state: number, code: number): number {
    const node = this.char.length
    this.char.push(NONE)
    this.child.push(0)
    this.fail.push(0)
    this.out.push(NONE)
    const single = this.char[state] ?? NONE
    if (single === NONE) {
      this.char[state] = code
      this.child[state] = node
    } else if (single === MANY) {
      this.branches.get(state)?.set(code, node)
    } else {
      this.branches.set(
        state,
        new Map([
          [single, this.child[state] ?? 0],
          [code, node],
        ]),
      )
      this.char[state] = MANY
    }
    return node
  }

  insert(text: string, pattern: number): void {
    let state = 0
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i)
      state = this.next(state, code) ?? this.add(state, code)
    }
    this.out[state] = pattern
  }

  private children(state: number): [number, number][] {
    const single = this.char[state] ?? NONE
    if (single === NONE) {
      return []
    }
    return single === MANY ? [...(this.branches.get(state) ?? [])] : [[single, this.child[state] ?? 0]]
  }

  /** Links each node to its longest proper suffix in the trie, breadth first. */
  link(): void {
    const queue = this.children(0).map(([, node]) => node)
    for (const node of queue) {
      for (const [code, to] of this.children(node)) {
        this.fail[to] = this.step(this.fail[node] ?? 0, code)
        if (this.out[to] === NONE) {
          this.out[to] = this.out[this.fail[to] ?? 0] ?? NONE
        }
        queue.push(to)
      }
    }
  }

  /** The state after `code` from `state`, following suffix links on a miss. */
  step(from: number, code: number): number {
    let state = from
    let to = this.next(state, code)
    while (to === undefined && state !== 0) {
      state = this.fail[state] ?? 0
      to = this.next(state, code)
    }
    return to ?? 0
  }

  longestAt(state: number): number {
    return this.out[state] ?? NONE
  }
}

interface Span {
  start: number
  end: number
}

/** The forms a value takes in output: as is, base64, URL-encoded and JSON-escaped. */
function valueForms(value: string): string[] {
  const url = Buffer.from(value, 'utf8').toString('base64url')
  const forms = [
    value,
    url.replaceAll('-', '+').replaceAll('_', '/'),
    url,
    encodeURIComponent(value),
    JSON.stringify(value).slice(1, -1),
  ]
  return [...new Set(forms)]
}

/** Finds exact secret values in text in one pass, however many values it holds. */
export class ValueMatcher {
  private readonly automaton = new Automaton()
  private readonly lengths: number[] = []

  constructor(values: Iterable<string>) {
    const seen = new Set<string>()
    for (const value of values) {
      for (const form of strongValue(value) ? valueForms(value) : []) {
        if (!seen.has(form)) {
          seen.add(form)
          this.automaton.insert(form, this.lengths.length)
          this.lengths.push(form.length)
        }
      }
    }
    this.automaton.link()
  }

  /** True when no value is strong enough to match. */
  get empty(): boolean {
    return this.lengths.length === 0
  }

  /** The places values appear, merged where they overlap, in text order. */
  private spans(text: string): Span[] {
    const spans: Span[] = []
    let state = 0
    for (let i = 0; i < text.length; i += 1) {
      state = this.automaton.step(state, text.charCodeAt(i))
      const pattern = this.automaton.longestAt(state)
      if (pattern !== NONE) {
        this.merge(spans, { start: i + 1 - (this.lengths[pattern] ?? 0), end: i + 1 })
      }
    }
    return spans
  }

  private merge(spans: Span[], found: Span): void {
    let next = found
    let top = spans.at(-1)
    while (top !== undefined && top.end > next.start) {
      next = { start: Math.min(top.start, next.start), end: next.end }
      spans.pop()
      top = spans.at(-1)
    }
    spans.push(next)
  }

  /** The text with each value written by `mark`, each place told to `tally`. */
  hide(text: string, mark: Mark, tally?: Tally): string {
    if (this.empty || text.length < MIN_LENGTH) {
      return text
    }
    const spans = this.spans(text)
    if (spans.length === 0) {
      return text
    }
    let out = ''
    let last = 0
    for (const span of spans) {
      tally?.(VALUE_KIND)
      out += text.slice(last, span.start) + mark(VALUE_KIND)
      last = span.end
    }
    return out + text.slice(last)
  }
}
