import { tokensText, type ContextPart } from '@seti/shared'

/** Characters per token in Seti's estimates; English prose and JSON schemas both run near it. */
const CHARS_PER_TOKEN = 4

/** A text's size in tokens, estimated from its length. */
export const estimateTokens = (text: string): number => Math.ceil(text.length / CHARS_PER_TOKEN)

/** A model's window in tokens, from the thousands the user gave. */
export const windowTokens = (contextK: number): number => contextK * 1000

/** The share of a declared window the runtime compacts at; the rest is room for output. */
export const COMPACT_SHARE = 0.8

/** The most of a declared window Seti's own instructions and tools may take. */
export const SETI_SHARE = 0.15

/** Below this declared window, the MCP servers on by default start off for the agent. */
export const SMALL_WINDOW = 128_000

/** Whether a declared window is too small for the servers on by default. */
export const smallWindow = (window: number | null): boolean => window !== null && window < SMALL_WINDOW

/**
 * One section of Seti's instructions: its full text, and on a tight budget what it becomes
 * (`lean`, null to drop it) in the order `trim` gives, lowest first; a null `trim` always stays.
 * Trim 0 sections go lean together with Seti's tools.
 */
export interface Section {
  text: string | null
  lean: string | null
  trim: number | null
}

/** Seti's tools at the agent's level, and the lean set that keeps asks, requests and files. */
export interface ToolSizes {
  full: number
  lean: number
}

export interface SetiFit {
  leanTools: boolean
  texts: string[]
  tokens: number
}

const sizeOf = (texts: readonly (string | null)[]) =>
  texts.reduce((sum, text) => sum + (text === null ? 0 : estimateTokens(text)), 0)

/**
 * Fits Seti's own part into its share of the window: first the lean tools with the lines that
 * name them, then each trimmable section in order, until the part fits or nothing is left to
 * trim. The sections that keep the agent safe (sandbox, connections, house rules, questions)
 * have no trim and always stay.
 */
export function fitSeti(window: number, tools: ToolSizes, sections: readonly Section[]): SetiFit {
  const budget = Math.floor(window * SETI_SHARE)
  const texts = sections.map((section) => section.text)
  const total = (lean: boolean) => (lean ? tools.lean : tools.full) + sizeOf(texts)
  if (total(false) <= budget) {
    return { leanTools: false, texts: texts.filter((text) => text !== null), tokens: total(false) }
  }
  const order = sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => section.trim !== null)
    .toSorted((a, b) => (a.section.trim ?? 0) - (b.section.trim ?? 0))
  for (const { section, index } of order) {
    if (section.trim !== 0 && total(true) <= budget) {
      break
    }
    texts[index] = section.lean
  }
  return { leanTools: true, texts: texts.filter((text) => text !== null), tokens: total(true) }
}

/** The tokens the user's own parts may take: what is left under the compaction limit. */
export const userRoom = (window: number, others: number): number => Math.floor(window * COMPACT_SHARE) - others

/** The parts largest first. */
export const largestFirst = (parts: readonly ContextPart[]): ContextPart[] =>
  parts.filter((part) => part.tokens > 0).toSorted((a, b) => b.tokens - a.tokens)

/**
 * A plain line when the user's own parts alone leave no room under the compaction limit:
 * which part is largest, how much of the window it takes, and what to do.
 */
export function roomNote(window: number, parts: readonly ContextPart[]): string | null {
  const others = parts.filter((part) => part.owner !== 'user').reduce((sum, part) => sum + part.tokens, 0)
  const own = largestFirst(parts.filter((part) => part.owner === 'user'))
  const used = own.reduce((sum, part) => sum + part.tokens, 0)
  const room = userRoom(window, others)
  const top = own[0]
  if (top === undefined || used <= room) {
    return null
  }
  return (
    `${top.label} use about ${tokensText(top.tokens)} of this model's ${tokensText(window)}, ` +
    `${tokensText(used - room)} more than fits. Shorten it, turn off what this agent does not need, ` +
    'or use a model with a larger window.'
  )
}
