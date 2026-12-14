import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clip, cutAfter, cutBefore, wellFormed } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** A length check, then the cut to `max - 3` and `...`, as the private copies spelled it. */
const SPELLED_OUT =
  /\.length (?:> \w+ \? `\$\{\w+\.slice\(0, \w+ - 3\)\}|<= \w+ \? \w+ : `\$\{\w+\.slice\(0, \w+ - 3\)\})/

/** Files that run where clip.ts cannot be imported, each with why. */
const OWN: Record<string, string> = {
  'server/src/quickjs/engine.ts': 'the mod runner loads only its own files',
  'server/src/reminders/runner.ts': 'a reminder runner imports only its own file',
}

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(rel)
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [rel] : []
  })
}

describe('clip', () => {
  it('keeps text up to the limit and cuts longer text to it, ending in ...', () => {
    expect(clip('abcdef', 6)).toBe('abcdef')
    expect(clip('abcdefg', 6)).toBe('abc...')
    expect(clip('', 3)).toBe('')
  })

  it('never splits an emoji, a letter from its mark, or a joined emoji', () => {
    expect(clip(`${'A'.repeat(76)}\u{1F600}xxxx`, 80)).toBe(`${'A'.repeat(76)}...`)
    expect(clip(`${'a'.repeat(6)}e\u0301\u0301xyz`, 10)).toBe('aaaaaa...')
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'
    expect(clip(`ab${family}cdef`, 8)).toBe('ab...')
  })

  it('cuts from either side at a whole character', () => {
    const text = `ab\u{1F600}cd`
    expect(cutBefore(text, 3)).toBe(2)
    expect(cutAfter(text, 3)).toBe(4)
    expect(cutBefore(text, 2)).toBe(2)
  })

  it('is spelled out nowhere but its home, so no copy can drift from it', () => {
    const copies = ['server/src', 'shared/src'].flatMap(sources).filter((file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
      return file !== 'shared/src/clip.ts' && !(file in OWN) && SPELLED_OUT.test(text)
    })
    expect(copies).toEqual([])
  })
})

describe('wellFormed', () => {
  it('turns each lone surrogate into U+FFFD and leaves pairs alone', () => {
    expect(wellFormed('a\uD83Db\uDE00\u{1F600}')).toBe('a\uFFFDb\uFFFD\u{1F600}')
  })
})
