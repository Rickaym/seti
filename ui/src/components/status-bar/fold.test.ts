import { describe, expect, it } from 'vitest'
import { foldKeys } from './fold'

const LINE = [
  { key: 'update', width: 50 },
  { key: 'sample.count', width: 70 },
  { key: 'push', width: 30 },
  { key: 'disk', width: 50 },
]
const total = LINE.reduce((sum, item) => sum + item.width, 0)

describe('foldKeys', () => {
  it('folds nothing while the line fits', () => {
    expect(foldKeys(LINE, total)).toEqual(new Set())
  })

  it('folds mods first, then Update, keeping health to the end', () => {
    expect([...foldKeys(LINE, total - 1)]).toEqual(['sample.count'])
    expect([...foldKeys(LINE, total - 80)]).toEqual(['sample.count', 'update'])
    expect([...foldKeys(LINE, 79)]).toEqual(['sample.count', 'update', 'disk'])
    expect([...foldKeys(LINE, 0)]).toContain('push')
  })

  it('folds the rightmost of equal ranks first', () => {
    const mods = [
      { key: 'a.one', width: 40 },
      { key: 'b.two', width: 40 },
    ]
    expect([...foldKeys(mods, 50)]).toEqual(['b.two'])
  })
})
