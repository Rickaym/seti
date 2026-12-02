import type { RunbookEntry } from './runbook-entries.js'

/** How often and when this device last pasted an entry. */
export interface Use {
  count: number
  at: number
}

const DAY = 24 * 60 * 60 * 1000

/** Scores of one query word against one field, best first. */
const WEIGHTS = { tagExact: 6, titleWord: 5, tagPrefix: 4, title: 3, commandWord: 3, command: 2, loose: 1 }

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const wordStart = (text: string, word: string): boolean =>
  text.startsWith(word) || new RegExp(String.raw`[\s\-_./:=@"'(\[]${escape(word)}`).test(text)

/** The word's letters in order within a short stretch of the text, as fuzzy finders match. */
function looseMatch(text: string, word: string): boolean {
  if (word.length < 2) {
    return false
  }
  const limit = word.length * 3
  for (let start = text.indexOf(word.charAt(0)); start !== -1; start = text.indexOf(word.charAt(0), start + 1)) {
    let at = start
    let matched = 1
    while (matched < word.length) {
      at = text.indexOf(word.charAt(matched), at + 1)
      if (at === -1 || at - start >= limit) {
        break
      }
      matched += 1
    }
    if (matched === word.length) {
      return true
    }
  }
  return false
}

function wordScore(entry: RunbookEntry, word: string): number {
  const title = entry.title.toLowerCase()
  const command = entry.command.toLowerCase()
  const scores = [
    entry.tags.includes(word) ? WEIGHTS.tagExact : 0,
    wordStart(title, word) ? WEIGHTS.titleWord : 0,
    entry.tags.some((tag) => tag.startsWith(word)) ? WEIGHTS.tagPrefix : 0,
    title.includes(word) ? WEIGHTS.title : 0,
    wordStart(command, word) ? WEIGHTS.commandWord : 0,
    command.includes(word) ? WEIGHTS.command : 0,
    looseMatch(`${title} ${command}`, word) ? WEIGHTS.loose : 0,
  ]
  return Math.max(...scores)
}

/** How well every word of the query matches the entry; 0 when one word matches nowhere. */
export function matchScore(entry: RunbookEntry, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  let total = 0
  for (const word of words) {
    const score = wordScore(entry, word)
    if (score === 0) {
      return 0
    }
    total += score
  }
  return total
}

/** The first difference that is not a tie, for sorting by several keys in turn. */
const firstOf = (...diffs: number[]): number => diffs.find((diff) => diff !== 0) ?? 0

/** Recent first (pasted within a day), then most used, then newest. */
function byUse(uses: Readonly<Partial<Record<string, Use>>>, now: number) {
  const recent = (entry: RunbookEntry) => {
    const at = uses[entry.id]?.at ?? 0
    return now - at < DAY ? at : 0
  }
  return (a: RunbookEntry, b: RunbookEntry) =>
    firstOf(
      recent(b) - recent(a),
      (uses[b.id]?.count ?? 0) - (uses[a.id]?.count ?? 0),
      b.updatedAt.localeCompare(a.updatedAt),
    )
}

/** The entries that match the query, best first; with no query, recent and most used first. */
export function rankEntries(
  entries: readonly RunbookEntry[],
  query: string,
  uses: Readonly<Partial<Record<string, Use>>>,
  now = Date.now(),
): RunbookEntry[] {
  const order = byUse(uses, now)
  if (query.trim() === '') {
    return [...entries].sort(order)
  }
  return entries
    .map((entry) => ({ entry, score: matchScore(entry, query) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => firstOf(b.score - a.score, order(a.entry, b.entry)))
    .map(({ entry }) => entry)
}
