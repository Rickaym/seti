import { describe, expect, it } from 'vitest'
import { foldKeys } from './fold'

const LINE = [
  { key: 'update', width: 50 },
  { key: 'sample.count', width: 70 },
  { key: 'sample.clock', width: 30 },
]
const total = LINE.reduce((sum, item) => sum + item.width, 0)

describe('foldKeys', () => {
  it('folds nothing while the line fits', () => {
    expect(foldKeys(LINE, total)).toEqual(new Set())
  })

  it('folds mods first, rightmost first, and Update last', () => {
    expect([...foldKeys(LINE, total - 1)]).toEqual(['sample.clock'])
    expect([...foldKeys(LINE, 50)]).toEqual(['sample.clock', 'sample.count'])
    expect([...foldKeys(LINE, 0)]).toEqual(['sample.clock', 'sample.count', 'update'])
  })

  it('folds the rightmost of equal ranks first', () => {
    const mods = [
      { key: 'a.one', width: 40 },
      { key: 'b.two', width: 40 },
    ]
    expect([...foldKeys(mods, 50)]).toEqual(['b.two'])
  })
})
