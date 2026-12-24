/** What answering a card did, shown on it for a moment as it leaves. */
export type Outcome = 'allowed' | 'denied' | 'sent'

/** One item of a list as drawn: still listed, or removed and on its way out. */
export interface Presence<T> {
  key: string
  item: T
  leaving: boolean
  /** Arrived after the list first drew, so it fades in. */
  entering: boolean
  outcome: Outcome | null
}

/** The outcome an answer's decision shows: Always is an allow too. */
export const outcomeOf = (decision: 'allow' | 'always' | 'deny'): Outcome =>
  decision === 'deny' ? 'denied' : 'allowed'

/**
 * The list to draw after `items` replaced the list drawn before: listed items in their new order,
 * and every removed one kept where it stood, marked leaving with what last showed of it.
 */
export function mergePresence<T>(
  was: readonly Presence<T>[],
  items: readonly T[],
  keyOf: (item: T) => string,
  { outcomes = new Map(), initial = false }: { outcomes?: ReadonlyMap<string, Outcome>; initial?: boolean } = {},
): Presence<T>[] {
  const listed = new Map(items.map((item) => [keyOf(item), item]))
  const before = new Map<string, Presence<T>[]>()
  let gone: Presence<T>[] = []
  for (const entry of was) {
    if (listed.has(entry.key)) {
      before.set(entry.key, gone)
      gone = []
    } else {
      gone.push(entry.leaving ? entry : { ...entry, leaving: true, outcome: outcomes.get(entry.key) ?? null })
    }
  }
  const known = new Map(was.map((entry) => [entry.key, entry]))
  const merged: Presence<T>[] = []
  for (const [key, item] of listed) {
    merged.push(...(before.get(key) ?? []))
    merged.push({ key, item, leaving: false, entering: known.get(key)?.entering ?? !initial, outcome: null })
  }
  return [...merged, ...gone]
}

/** The keys of a list in order, to tell when its makeup changed. */
export const keysOf = <T>(items: readonly T[], keyOf: (item: T) => string) => items.map(keyOf).join('\n')
