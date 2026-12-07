import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clip } from '@seti/shared'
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

  it('is spelled out nowhere but its home, so no copy can drift from it', () => {
    const copies = ['server/src', 'shared/src'].flatMap(sources).filter((file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
      return file !== 'shared/src/clip.ts' && !(file in OWN) && SPELLED_OUT.test(text)
    })
    expect(copies).toEqual([])
  })
})
