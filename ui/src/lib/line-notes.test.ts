import { describe, expect, it } from 'vitest'
import { notesBlock, notesRefusal, NOTES_LINES_MAX, rangeLabel, span, tidyNote } from '@/lib/line-notes'

describe('line notes', () => {
  it('names a file and each range with its note, in line order', () => {
    const block = notesBlock('retry.py', [
      { from: 30, to: 30, text: 'log the attempt' },
      { from: 12, to: 18, text: 'this retry loop never backs off' },
    ])
    expect(block).toBe('Notes on retry.py:\n- lines 12-18: this retry loop never backs off\n- line 30: log the attempt')
  })

  it('spans two lines either way round and labels one line alone', () => {
    expect(span(18, 12)).toEqual({ from: 12, to: 18 })
    expect(rangeLabel({ from: 4, to: 4 })).toBe('line 4')
  })

  it('keeps a note to one trimmed line', () => {
    expect(tidyNote('  two\n lines\there  ')).toBe('two lines here')
    expect(tidyNote('x'.repeat(400))).toHaveLength(300)
  })

  it('refuses only files past the line limit', () => {
    expect(notesRefusal(NOTES_LINES_MAX)).toBeNull()
    expect(notesRefusal(null)).toBeNull()
    expect(notesRefusal(NOTES_LINES_MAX + 1)).toBe(
      '5,001 lines is too long to add line notes here; the limit is 5,000 lines',
    )
  })
})
