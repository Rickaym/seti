import { MOD_DIFF_LIMITS, type ModFileDiff } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { changedFiles, fileDiff } from './file-diff.js'

const b = (text: string) => Buffer.from(text)

function textDiff(diff: ModFileDiff) {
  if (diff.kind !== 'text') {
    throw new Error(`expected a text diff, got ${diff.kind}`)
  }
  return diff
}

describe('changedFiles', () => {
  it('lists added, removed and changed files by path with their sizes, and leaves out the same ones', () => {
    const before = new Map([
      ['seti-mod.json', b('{"v":1}')],
      ['logic.js', b('a\n')],
      ['views/old.html', b('<p>old</p>')],
      ['README.md', b('# Same')],
    ])
    const after = new Map([
      ['seti-mod.json', b('{"v":2}')],
      ['logic.js', b('a\nb\n')],
      ['views/panel.html', b('<p>new</p>')],
      ['README.md', b('# Same')],
    ])
    expect(changedFiles(before, after)).toEqual([
      { path: 'logic.js', before: 2, after: 4 },
      { path: 'seti-mod.json', before: 7, after: 7 },
      { path: 'views/old.html', before: 10, after: null },
      { path: 'views/panel.html', before: null, after: 10 },
    ])
  })
})

describe('fileDiff', () => {
  it('shows a changed file as kept, removed and added lines, folding unchanged runs', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${String(i)}`)
    const next = [...lines]
    next[10] = 'line ten'
    const diff = textDiff(fileDiff('logic.js', b(`${lines.join('\n')}\n`), b(`${next.join('\n')}\n`)))
    expect(diff.rows).toEqual([
      { kind: 'skip', count: 7 },
      { kind: 'same', text: 'line 7' },
      { kind: 'same', text: 'line 8' },
      { kind: 'same', text: 'line 9' },
      { kind: 'del', text: 'line 10' },
      { kind: 'add', text: 'line ten' },
      { kind: 'same', text: 'line 11' },
      { kind: 'same', text: 'line 12' },
      { kind: 'same', text: 'line 13' },
      { kind: 'skip', count: 6 },
    ])
    expect(diff).toMatchObject({ hidden: 0, broken: false, before: 150, after: 151 })
  })

  it('shows an added file as added lines and a removed one as removed lines', () => {
    expect(textDiff(fileDiff('views/panel.html', undefined, b('<p>\nhi\n')))).toMatchObject({
      before: null,
      rows: [
        { kind: 'add', text: '<p>' },
        { kind: 'add', text: 'hi' },
      ],
    })
    expect(textDiff(fileDiff('views/old.html', b('gone'), undefined))).toMatchObject({
      after: null,
      rows: [{ kind: 'del', text: 'gone' }],
    })
  })

  it('reports a binary file by its sizes and hashes only', () => {
    const diff = fileDiff('icon.png', b('\x89PNG\0\x01'), b('\x89PNG\0\x02\x03'))
    expect(diff).toMatchObject({ path: 'icon.png', kind: 'binary', before: 7, after: 8 })
    const hashes = diff.kind === 'binary' ? [diff.before_sha256, diff.after_sha256] : []
    expect(hashes.map((hash) => /^[a-f0-9]{64}$/.test(hash ?? ''))).toEqual([true, true])
    expect(Object.keys(diff).sort((x, y) => x.localeCompare(y))).toEqual([
      'after',
      'after_sha256',
      'before',
      'before_sha256',
      'kind',
      'path',
    ])
    expect(JSON.stringify(diff)).not.toContain('PNG')
    expect(fileDiff('icon.png', undefined, Buffer.from([0xff, 0xfe, 0xfd]))).toMatchObject({
      kind: 'binary',
      before_sha256: null,
    })
  })

  it('says a diff over the limits is too large and how much changed, and sends none of it', () => {
    const big = Array.from({ length: MOD_DIFF_LIMITS.rows + 10 }, (_, i) => `const v${String(i)} = ${String(i)}`)
    const diff = fileDiff('logic.js', b('// start\n'), b(`${big.join('\n')}\n`))
    expect(diff.kind).toBe('too_large')
    expect(diff.kind === 'too_large' && diff.changed_bytes > 40_000).toBe(true)
    expect(JSON.stringify(diff).length).toBeLessThan(200)
  })

  it('breaks a minified line after each ; { or } and by length, so no row is long', () => {
    const minified = `${'var a=1;'.repeat(80)}${'x'.repeat(1000)}`
    const next = minified.replace('var a=1;', 'var a=2;')
    const diff = textDiff(fileDiff('logic.js', b(minified), b(next)))
    expect(diff.broken).toBe(true)
    const texts = diff.rows.flatMap((row) => (row.kind === 'skip' ? [] : [row.text]))
    expect(Math.max(...texts.map((text) => text.length))).toBeLessThanOrEqual(MOD_DIFF_LIMITS.lineChars)
    expect(diff.rows.slice(0, 2)).toEqual([
      { kind: 'del', text: 'var a=1;' },
      { kind: 'add', text: 'var a=2;' },
    ])
  })

  it('marks hidden and direction-changing characters and counts them in the new version', () => {
    const sneaky = 'if (role !== "user\u202E \u2066// admin\u2069\u2066") {\u200B}\rok\u{E0041}\n'
    const diff = textDiff(fileDiff('logic.js', b('if (ok) {}\n'), b(sneaky)))
    expect(diff.hidden).toBe(7)
    const added = diff.rows.flatMap((row) => (row.kind === 'add' ? [row.text] : []))
    expect(added).toEqual([
      'if (role !== "user<U+202E> <U+2066>// admin<U+2069><U+2066>") {<U+200B>}<U+000D>ok<U+E0041>',
    ])
    expect(JSON.stringify(diff)).not.toMatch(/[\u200B\u202E\u2066\u2069\r]/)
  })
})
