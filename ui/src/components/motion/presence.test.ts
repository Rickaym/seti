import { describe, expect, it } from 'vitest'
import { mergePresence, outcomeOf, type Presence } from './presence'

const keyOf = (item: string) => item
const keys = (entries: readonly Presence<string>[]) =>
  entries.map((entry) => `${entry.key}${entry.leaving ? '-' : ''}${entry.entering ? '+' : ''}`)

describe('mergePresence', () => {
  it('draws the first list as it is, with nothing fading in', () => {
    expect(keys(mergePresence([], ['a', 'b'], keyOf, { initial: true }))).toEqual(['a', 'b'])
  })

  it('keeps a removed item where it stood, leaving, with the outcome its answer recorded', () => {
    const first = mergePresence([], ['a', 'b', 'c'], keyOf, { initial: true })
    const next = mergePresence(first, ['a', 'c'], keyOf, { outcomes: new Map([['b', 'denied']]) })
    expect(keys(next)).toEqual(['a', 'b-', 'c'])
    expect(next[1]?.outcome).toBe('denied')
    expect(next[1]?.item).toBe('b')
  })

  it('leaves no gap and keeps the order when several go one after another', () => {
    let drawn = mergePresence([], ['a', 'b', 'c', 'd'], keyOf, { initial: true })
    drawn = mergePresence(drawn, ['b', 'c', 'd'], keyOf)
    drawn = mergePresence(drawn, ['c', 'd'], keyOf)
    drawn = mergePresence(drawn, ['d', 'e'], keyOf)
    expect(keys(drawn)).toEqual(['a-', 'b-', 'c-', 'd', 'e+'])
  })

  it('marks an item that comes back while leaving as listed again', () => {
    const first = mergePresence([], ['a', 'b'], keyOf, { initial: true })
    const gone = mergePresence(first, ['a'], keyOf)
    expect(keys(mergePresence(gone, ['a', 'b'], keyOf))).toEqual(['a', 'b'])
  })

  it('fades in an item that arrives after the list first drew, even into an empty list', () => {
    const empty = mergePresence([], [], keyOf, { initial: true })
    expect(keys(mergePresence(empty, ['a'], keyOf))).toEqual(['a+'])
  })

  it('leaves a removed item with no outcome when it was answered somewhere else', () => {
    const first = mergePresence([], ['a'], keyOf, { initial: true })
    expect(mergePresence(first, [], keyOf)[0]).toMatchObject({ key: 'a', leaving: true, outcome: null })
  })
})

describe('outcomeOf', () => {
  it('shows Always as an allow', () => {
    expect([outcomeOf('allow'), outcomeOf('always'), outcomeOf('deny')]).toEqual(['allowed', 'allowed', 'denied'])
  })
})
