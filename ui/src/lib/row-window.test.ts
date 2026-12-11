import { describe, expect, it } from 'vitest'
import { rowWindow } from '@/lib/row-window'

describe('rowWindow', () => {
  it('mounts every row without a view', () => {
    expect(rowWindow(5, null, 24)).toEqual({ first: 0, last: 4, padStart: 0, padEnd: 0 })
  })

  it('mounts the rows in view and a margin, leaving space for the rest', () => {
    const range = rowWindow(2000, { top: 24 * 100, height: 240 }, 24)
    expect(range).toEqual({ first: 92, last: 118, padStart: 92 * 24, padEnd: (2000 - 119) * 24 })
  })

  it('mounts only the first rows before the scroller is measured', () => {
    expect(rowWindow(2000, { top: 0, height: 0 }, 24)).toMatchObject({ first: 0, last: 8 })
  })

  it('stops at the last row', () => {
    expect(rowWindow(50, { top: 24 * 45, height: 240 }, 24)).toMatchObject({ last: 49, padEnd: 0 })
  })

  it('mounts nothing for an empty list', () => {
    expect(rowWindow(0, { top: 0, height: 100 }, 24)).toEqual({ first: 0, last: -1, padStart: 0, padEnd: 0 })
  })
})
