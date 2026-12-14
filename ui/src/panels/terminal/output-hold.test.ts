import { describe, expect, it } from 'vitest'
import { outputHold } from './output-hold'

const bytes = (...values: number[]) => Uint8Array.from(values)

describe('outputHold', () => {
  it('passes output straight through while the view shows', () => {
    const hold = outputHold()
    expect(hold.take(bytes(1), false)).toEqual([bytes(1)])
    expect(hold.release()).toEqual([])
  })

  it('holds output while hidden and gives it back in order, before the next shown chunk', () => {
    const hold = outputHold()
    expect(hold.take(bytes(1), true)).toEqual([])
    expect(hold.take(bytes(2), true)).toEqual([])
    expect(hold.take(bytes(3), false)).toEqual([bytes(1), bytes(2), bytes(3)])
    hold.take(bytes(4), true)
    expect(hold.release()).toEqual([bytes(4)])
    expect(hold.release()).toEqual([])
  })

  it('writes the backlog at once past its cap, and drops it on clear', () => {
    const hold = outputHold(2)
    expect(hold.take(bytes(1, 2), true)).toEqual([])
    expect(hold.take(bytes(3), true)).toEqual([bytes(1, 2), bytes(3)])
    hold.take(bytes(4), true)
    hold.clear()
    expect(hold.release()).toEqual([])
  })
})
