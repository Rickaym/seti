import { describe, expect, it } from 'vitest'
import { STACK_GAP, stackPlace } from './stack-place'

const corner = { x: 1440, y: 875 }
const TOP = 60
const box = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom })
const place = (obstacles: ReturnType<typeof box>[], height = 100) =>
  stackPlace({ corner, top: TOP, width: 384, height, obstacles })
const edge = (obstacles: ReturnType<typeof box>[], height = 100) => place(obstacles, height).edge

describe('stackPlace', () => {
  it('sits the gap above the corner with nothing beneath', () => {
    expect(edge([])).toBe(875 - STACK_GAP)
  })

  it('sits the gap above a composer in its column', () => {
    expect(edge([box(368, 1440, 786, 875)])).toBe(786 - STACK_GAP)
  })

  it('ignores a composer outside its column, such as a centred start box on a wide screen', () => {
    expect(edge([box(568, 1000, 700, 860)])).toBe(875 - STACK_GAP)
  })

  it('ignores a composer high above it, such as one in the grid row above', () => {
    expect(edge([box(909, 1431, 400, 480), box(909, 1431, 786, 875)])).toBe(786 - STACK_GAP)
  })

  it('climbs over stacked obstacles it would touch, a call card over a composer', () => {
    expect(edge([box(900, 1300, 790, 860), box(900, 1300, 700, 782)])).toBe(700 - STACK_GAP)
  })

  it('rises over a higher obstacle only when its own height reaches it', () => {
    const above = box(909, 1431, 500, 560)
    expect(edge([above], 100)).toBe(875 - STACK_GAP)
    expect(edge([above], 300)).toBe(500 - STACK_GAP)
  })

  it('takes all the height it needs where it fits', () => {
    expect(place([], 300).room).toBeGreaterThanOrEqual(300)
  })

  it('stays under a start box placed high when the room above it is smaller, and scrolls there', () => {
    const start = box(288, 1440, 264, 484)
    expect(place([start], 394)).toEqual({ edge: 875 - STACK_GAP, room: 875 - STACK_GAP - (484 + STACK_GAP) })
  })

  it('never reaches above the top, scrolling in the larger room when neither holds it', () => {
    const start = box(288, 1440, 560, 700)
    const { edge: bottom, room } = place([start], 600)
    expect(bottom).toBe(560 - STACK_GAP)
    expect(bottom - room).toBe(TOP)
  })
})
