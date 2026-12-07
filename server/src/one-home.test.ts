import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/** Mods reach Seti only through @seti/mod-api, so they keep their own small helpers. */
const SOURCES = ['server/src', 'shared/src']

/** Helpers with one home: a private copy elsewhere drifts from it, as nineteen of errorText did. */
const HOMES: Record<string, string> = {
  errorText: 'server/src/error-text.ts',
}

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist' ? [] : sources(rel)
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [rel] : []
  })
}

describe('helpers with one home', () => {
  it('declares each only in its home, so a copy cannot drift from it', () => {
    const files = SOURCES.flatMap(sources)
    const copies = Object.entries(HOMES).flatMap(([name, home]) => {
      const declared = new RegExp(`(?:const|let|function)\\s+${name}\\b`)
      return files.filter((file) => file !== home && declared.test(fs.readFileSync(path.join(ROOT, file), 'utf8')))
    })
    expect(copies).toEqual([])
  })

  it('still finds each helper in its home', () => {
    for (const [name, home] of Object.entries(HOMES)) {
      expect(fs.readFileSync(path.join(ROOT, home), 'utf8')).toMatch(new RegExp(`export const ${name}\\b`))
    }
  })
})
