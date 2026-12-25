import { useCallback, useState } from 'react'
import { keysOf, mergePresence, type Outcome, type Presence } from './presence'

interface Drawn<T> {
  keys: string
  entries: readonly Presence<T>[]
  outcomes: ReadonlyMap<string, Outcome>
}

/**
 * `items` as a list draws them, each removed item kept and marked leaving until `left` says its
 * exit ended. `settle` records what answering an item did, just before the item is removed.
 */
export function usePresence<T>(items: readonly T[], keyOf: (item: T) => string) {
  const keys = keysOf(items, keyOf)
  const [drawn, setDrawn] = useState<Drawn<T>>(() => ({
    keys,
    entries: mergePresence([], items, keyOf, { initial: true }),
    outcomes: new Map(),
  }))
  let current = drawn
  if (drawn.keys !== keys) {
    current = { ...drawn, keys, entries: mergePresence(drawn.entries, items, keyOf, { outcomes: drawn.outcomes }) }
    setDrawn(current)
  }
  const left = useCallback((key: string) => {
    setDrawn((was) => ({
      ...was,
      entries: was.entries.filter((entry) => !(entry.key === key && entry.leaving)),
      outcomes: new Map([...was.outcomes].filter(([other]) => other !== key)),
    }))
  }, [])
  const settle = useCallback((key: string, outcome: Outcome) => {
    setDrawn((was) => ({ ...was, outcomes: new Map([...was.outcomes, [key, outcome]]) }))
  }, [])
  const fresh = new Map(items.map((item) => [keyOf(item), item]))
  const entries = current.entries.map((entry) => {
    const item = fresh.get(entry.key)
    return item === undefined || entry.leaving ? entry : { ...entry, item }
  })
  return { entries, left, settle }
}
