import { describe, expect, it } from 'vitest'
import { foldKeys } from './fold'

const LINE = [
  { key: 'ea', width: 50 },
  { key: 'away', width: 30 },
  { key: 'missed', width: 80 },
  { key: 'sample.count', width: 70 },
  { key: 'account', width: 120 },
  { key: 'disk', width: 50 },
]
const total = LINE.reduce((sum, item) => sum + item.width, 0)

describe('foldKeys', () => {
  it('folds nothing while the line fits', () => {
    expect(foldKeys(LINE, total)).toEqual(new Set())
  })

  it('folds mods first, then the informational items, keeping health to the end', () => {
    expect([...foldKeys(LINE, total - 1)]).toEqual(['sample.count'])
    expect([...foldKeys(LINE, total - 80)]).toEqual(['sample.count', 'away'])
    expect([...foldKeys(LINE, 99)]).toEqual(['sample.count', 'away', 'missed', 'account', 'ea'])
    expect([...foldKeys(LINE, 0)]).toContain('disk')
  })

  it('folds the rightmost of equal ranks first', () => {
    const mods = [
      { key: 'a.one', width: 40 },
      { key: 'b.two', width: 40 },
    ]
    expect([...foldKeys(mods, 50)]).toEqual(['b.two'])
  })
})
