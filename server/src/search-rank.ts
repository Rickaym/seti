import type { RankedDoc } from './store/ea-index.js'

/** Reciprocal rank fusion: each list adds weight / (RRF_K + rank), whatever its scale. */
const RRF_K = 10
/** A document from today counts up to a tenth more, so recency only breaks near ties. */
const RECENCY_BOOST = 0.1
const RECENCY_HALF_LIFE_DAYS = 7
/** Archived tasks' documents stay findable but count for half. */
const ARCHIVED_WEIGHT = 0.5
/** Nearest documents much further than the nearest one are no match, only the least far. */
const NEAR_SHARE = 0.8
const DAY_MS = 86_400_000
const MAX_QUERY_WORDS = 16
const SNIPPET_CHARS = 500
/** A snippet sentence shorter than this brings the next one along. */
const SHORT_SENTENCE = 120

/** How much each list counts: a question about a topic leans on meaning, other queries on words. */
const WEIGHTS = { about: { text: 0.4, vector: 1 }, words: { text: 1, vector: 0.6 } }

const STOP_WORDS = new Set([
  ...'a an the and or but if so of to in on at by as for from with into is are was were be been it its'.split(' '),
  ...'we our us you your they their i my me not no do does did done what how why when who which that this'.split(' '),
  ...'have has had can will would should any some all there'.split(' '),
])

/** What a query asks: its topic, and whether it asks about a topic rather than for words. */
export interface QueryIntent {
  topic: string
  about: boolean
}

const ABOUT = [' about ', ' regarding ', ' concerning ']
const END_MARKS = new Set(['?', '.', '!'])

/** "What did we decide about X" and "conversations about X" ask about X, by meaning first. */
export function queryIntent(query: string): QueryIntent {
  const whole = query.trim()
  const padded = ` ${whole.toLowerCase()} `
  const last = ABOUT.map((one) => ({ at: padded.lastIndexOf(one), length: one.length }))
    .filter((found) => found.at >= 0)
    .toSorted((x, y) => y.at - x.at)[0]
  let topic = last === undefined ? '' : whole.slice(last.at + last.length - 1).trim()
  while (topic !== '' && END_MARKS.has(topic.slice(-1))) {
    topic = topic.slice(0, -1).trimEnd()
  }
  return topic === '' ? { topic: whole, about: false } : { topic, about: true }
}

/** Lowercase words of a query, deduplicated, for an any-word full-text match. */
export function queryWords(query: string): string[] {
  const words = query.toLowerCase().match(/[a-z0-9]+/g) ?? []
  return [...new Set(words.filter((word) => word.length > 1))].slice(0, MAX_QUERY_WORDS)
}

export interface Fused {
  id: number
  score: number
  text: number
  archived: boolean
}

/**
 * Ranks by weighted reciprocal rank fusion: a text hit counts by the share of the query's words
 * it holds, nearest documents by their place. Recent ones go up a little, archived ones down.
 */
export function fuse(
  textHits: readonly RankedDoc[],
  vectorHits: readonly RankedDoc[],
  now: number,
  about = false,
): Fused[] {
  const weights = about ? WEIGHTS.about : WEIGHTS.words
  const scores = new Map<number, { rrf: number; at: string; text: number; archived: boolean }>()
  const add = (hits: readonly RankedDoc[], weight: (hit: RankedDoc) => number, isText: boolean) => {
    hits.forEach((hit, rank) => {
      const entry = scores.get(hit.id) ?? { rrf: 0, at: hit.at, text: 0, archived: hit.archived }
      entry.rrf += weight(hit) / (RRF_K + rank + 1)
      if (isText) {
        entry.text = hit.score
      }
      scores.set(hit.id, entry)
    })
  }
  const nearest = vectorHits[0]?.score ?? 0
  add(textHits, (hit) => weights.text * hit.score, true)
  add(
    vectorHits.filter((hit) => hit.score >= nearest * NEAR_SHARE),
    () => weights.vector,
    false,
  )
  const ranked = [...scores.entries()].map(([id, entry]) => {
    const ageDays = Math.max(0, now - Date.parse(entry.at)) / DAY_MS
    const recency = 1 + RECENCY_BOOST * 0.5 ** (ageDays / RECENCY_HALF_LIFE_DAYS)
    const weight = entry.archived ? ARCHIVED_WEIGHT : 1
    return { id, score: entry.rrf * recency * weight, text: entry.text, archived: entry.archived }
  })
  return ranked.toSorted((a, b) => (a.score === b.score ? b.id - a.id : b.score - a.score))
}

/** A document's sentences, split at sentence ends and line breaks. */
export function sentences(body: string): string[] {
  return body
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => sentence !== '')
}

/** The start of each query word that counts as a match, so "restore" finds "restored". */
const stemOf = (word: string) => (word.length <= 4 ? word : word.slice(0, Math.max(4, word.length - 3)))

/** How many of the query's words a sentence holds; 0 when it holds none. */
function wordsIn(sentence: string, words: readonly string[]): number {
  const own = sentence.toLowerCase().match(/[a-z0-9]+/g) ?? []
  const stems = words.filter((word) => !STOP_WORDS.has(word)).map(stemOf)
  return stems.filter((stem) => own.some((word) => word.startsWith(stem))).length
}

/** The sentence at `index`, with the next one when it is short, clipped for a snippet. */
export function snippetAt(all: readonly string[], index: number): string {
  const first = all[index] ?? ''
  const next = all[index + 1]
  const text = first.length < SHORT_SENTENCE && next !== undefined ? `${first} ${next}` : first
  return text.length > SNIPPET_CHARS ? `${text.slice(0, SNIPPET_CHARS - 3).trimEnd()}...` : text
}

/** The index of the sentence that holds the most query words, the first on a tie; -1 for none. */
export function bestByWords(all: readonly string[], words: readonly string[]): number {
  let best = -1
  let most = 0
  all.forEach((sentence, index) => {
    const count = wordsIn(sentence, words)
    if (count > most) {
      best = index
      most = count
    }
  })
  return best
}

/** The index of the vector nearest to `target` by cosine. */
export function nearestTo(target: readonly number[], vectors: readonly (readonly number[])[]): number {
  const norm = (v: readonly number[]) => Math.max(Math.hypot(...v), Number.EPSILON)
  const cosine = (v: readonly number[]) => v.reduce((sum, x, i) => sum + x * (target[i] ?? 0), 0) / norm(v)
  let best = 0
  vectors.forEach((vector, index) => {
    if (cosine(vector) > cosine(vectors[best] ?? [])) {
      best = index
    }
  })
  return best
}
