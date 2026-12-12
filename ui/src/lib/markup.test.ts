import { describe, expect, it } from 'vitest'
import { extendMark, finishMark, markedName, markUnit, pinNumbers, startMark, type Mark } from './markup'

describe('markup', () => {
  it('numbers pins from 1 in the order they were placed, skipping other marks', () => {
    const marks: Mark[] = [
      startMark('pin', { x: 1, y: 1 }),
      { kind: 'box', from: { x: 0, y: 0 }, to: { x: 50, y: 50 } },
      startMark('pin', { x: 2, y: 2 }),
    ]
    expect([...pinNumbers(marks).values()]).toEqual([1, 2])
    expect(pinNumbers(marks.slice(1)).get(marks[2] as Mark & { kind: 'pin' })).toBe(1)
  })

  it('keeps a box only when it was dragged open in both directions', () => {
    const unit = markUnit(800, 400)
    const box = startMark('box', { x: 10, y: 10 })
    expect(finishMark(extendMark(box, { x: 11, y: 80 }), unit)).toBeNull()
    expect(finishMark(extendMark(box, { x: 80, y: 80 }), unit)).toEqual({
      kind: 'box',
      from: { x: 10, y: 10 },
      to: { x: 80, y: 80 },
    })
  })

  it('keeps a stroke of two points or more, and a dragged pin where it was let go', () => {
    const pen = startMark('pen', { x: 0, y: 0 })
    expect(finishMark(pen, 2)).toBeNull()
    expect(finishMark(extendMark(pen, { x: 5, y: 5 }), 2)).toEqual({
      kind: 'pen',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
    })
    expect(extendMark(startMark('pin', { x: 0, y: 0 }), { x: 9, y: 4 })).toEqual({ kind: 'pin', at: { x: 9, y: 4 } })
  })

  it('sizes marks in screen pixels and names the copy as a PNG', () => {
    expect(markUnit(64, 64)).toBe(2)
    expect(markUnit(1920, 480)).toBe(8)
    expect(markUnit(100, 0)).toBe(200)
    expect(markedName('screen shot.jpeg')).toBe('screen shot.png')
    expect(markedName('image.png')).toBe('image.png')
    expect(markedName('noext')).toBe('noext.png')
  })
})
