import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { oneLine } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SPELLED_OUT = ".replace(/\\s+/g, ' ').trim()"

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(rel)
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [rel] : []
  })
}

describe('oneLine', () => {
  it('puts text on one line', () => {
    expect(oneLine('  a\n\tb  c ')).toBe('a b c')
  })

  it('is spelled out nowhere but its home, so no copy can drift from it', () => {
    const copies = ['server/src', 'shared/src'].flatMap(sources).filter((file) => {
      return file !== 'shared/src/one-line.ts' && fs.readFileSync(path.join(ROOT, file), 'utf8').includes(SPELLED_OUT)
    })
    expect(copies).toEqual([])
  })
})
