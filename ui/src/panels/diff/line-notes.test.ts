import type { ChangeHunk } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { composeReview, type LineNote, placeNote, QUOTE_MAX, quoteLine, rangeLabel } from './line-notes'

const note = (over: Partial<LineNote>): LineNote => ({
  id: 'n',
  clone: 'w:api',
  root: '/work/api',
  path: 'src/orders.ts',
  from: { side: 'new', line: 7 },
  to: { side: 'new', line: 7 },
  quote: '  const query = parse(c.req.query())',
  text: 'Validate the page size too.',
  changed: false,
  ...over,
})

describe('composeReview', () => {
  it('names each file, line and range with the quoted line and the note, files in path order', () => {
    const text = composeReview({
      comment: '  Close; fix these before the PR.  ',
      notes: [
        note({ id: 'b', path: 'test/orders.test.ts', from: { side: 'new', line: 2 }, to: { side: 'new', line: 2 } }),
        note({ id: 'c', from: { side: 'new', line: 12 }, to: { side: 'new', line: 14 }, text: 'Keep\n\nthe limit.' }),
        note({ id: 'a' }),
        note({ id: 'd', from: { side: 'old', line: 4 }, to: { side: 'old', line: 4 }, quote: 'old()' }),
      ],
    })
    expect(text).toBe(
      [
        'Notes on your changes in /work/api: 4 notes on 2 files.',
        '',
        'Close; fix these before the PR.',
        '',
        'src/orders.ts',
        '- Removed line 4',
        '  > old()',
        '  Validate the page size too.',
        '- Line 7',
        '  > const query = parse(c.req.query())',
        '  Validate the page size too.',
        '- Lines 12-14',
        '  > const query = parse(c.req.query())',
        '  Keep',
        '',
        '  the limit.',
        '',
        'test/orders.test.ts',
        '- Line 2',
        '  > const query = parse(c.req.query())',
        '  Validate the page size too.',
      ].join('\n'),
    )
  })

  it('marks a note whose line has changed and keeps its quote', () => {
    const text = composeReview({ comment: '', notes: [note({ changed: true })] })
    expect(text).toContain('- Line 7, which has changed since this note\n  > const query = parse(c.req.query())')
    expect(text?.startsWith('Notes on your changes in /work/api: 1 note on 1 file.\n\nsrc/orders.ts\n')).toBe(true)
  })

  it('heads each file with its repository when the notes span two', () => {
    const text = composeReview({
      comment: '',
      notes: [note({}), note({ id: 'w', root: '/work/web', path: 'index.html' })],
    })
    expect(text).toContain('Notes on your changes: 2 notes on 2 files.')
    expect(text).toContain('\n/work/api/src/orders.ts\n')
    expect(text).toContain('\n/work/web/index.html\n')
  })

  it('trims a long quoted line to the limit', () => {
    const long = `   ${'x'.repeat(300)}   `
    const text = composeReview({ comment: '', notes: [note({ quote: long })] }) ?? ''
    const quoted = text.split('\n').find((line) => line.startsWith('  > ')) ?? ''
    expect(quoted.slice(4)).toHaveLength(QUOTE_MAX)
    expect(quoted.endsWith('...')).toBe(true)
    expect(quoteLine('   ')).toBe('(empty line)')
  })

  it('gives nothing to send for an empty draft or blank notes', () => {
    expect(composeReview({ comment: 'Only a comment', notes: [] })).toBeNull()
    expect(composeReview({ comment: '', notes: [note({ text: '  \n ' })] })).toBeNull()
  })
})

describe('rangeLabel', () => {
  it('words single lines, ranges and a range that starts on a removed line', () => {
    expect(rangeLabel({ side: 'new', line: 3 }, { side: 'new', line: 3 })).toBe('Line 3')
    expect(rangeLabel({ side: 'old', line: 3 }, { side: 'old', line: 5 })).toBe('Removed lines 3-5')
    expect(rangeLabel({ side: 'old', line: 3 }, { side: 'new', line: 4 })).toBe('Removed line 3 to line 4')
  })
})

describe('placeNote', () => {
  const hunks: ChangeHunk[] = [
    {
      header: '@@ -1,3 +1,3 @@',
      lines: [
        { kind: 'same', old: 1, new: 1, text: 'a' },
        { kind: 'del', old: 2, new: null, text: 'b' },
        { kind: 'add', old: null, new: 2, text: 'c' },
      ],
    },
  ]
  it('finds a range by its anchors and refuses a line whose text moved on', () => {
    const at = { quote: 'b', from: { side: 'old', line: 2 }, to: { side: 'new', line: 2 } } as const
    expect(placeNote(at, hunks)).toEqual({ hunk: 0, from: 1, to: 2 })
    expect(placeNote({ ...at, quote: 'B' }, hunks)).toBeNull()
    expect(placeNote({ ...at, from: { side: 'new', line: 9 } }, hunks)).toBeNull()
  })
})
