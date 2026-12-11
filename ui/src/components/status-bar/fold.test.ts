import { describe, expect, it } from 'vitest'
import { foldKeys, foldRank } from './fold'

const BAR = [
  { key: 'ea', width: 50 },
  { key: 'needs-you', width: 90 },
  { key: 'away', width: 30 },
  { key: 'missed', width: 80 },
  { key: 'sample.count', width: 70 },
  { key: 'account', width: 120 },
  { key: 'disk', width: 50 },
]
const NONE = new Set<string>()
const total = BAR.reduce((sum, item) => sum + item.width, 0)

describe('foldKeys', () => {
  it('folds nothing while the row fits', () => {
    expect(foldKeys(BAR, total, NONE)).toEqual(new Set())
  })

  it('folds mods first, then the informational items, keeping needs you to the end', () => {
    expect([...foldKeys(BAR, total - 1, NONE)]).toEqual(['sample.count'])
    expect([...foldKeys(BAR, total - 80, NONE)]).toEqual(['sample.count', 'away'])
    expect([...foldKeys(BAR, 100, NONE)]).toEqual(['sample.count', 'away', 'missed', 'account', 'ea', 'disk'])
    expect([...foldKeys(BAR, 0, NONE)]).toContain('needs-you')
  })

  it('folds the rightmost of equal ranks first', () => {
    const mods = [
      { key: 'a.one', width: 40 },
      { key: 'b.two', width: 40 },
    ]
    expect([...foldKeys(mods, 50, NONE)]).toEqual(['b.two'])
  })

  it('never folds a pinned item', () => {
    const pinned = new Set(['ea'])
    expect(foldRank('ea', pinned)).toBe(Number.POSITIVE_INFINITY)
    expect(foldKeys(BAR, 0, pinned).has('ea')).toBe(false)
  })
})
