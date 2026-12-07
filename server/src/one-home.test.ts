import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/** Mods reach Seti only through @seti/mod-api, so they keep their own small helpers. */
const SOURCES = ['server/src', 'shared/src']

interface Home {
  home: string
  /** Files that run where the home cannot be imported, each with why. */
  own?: Record<string, string>
}

/** Helpers with one home, where `isRecord` answers for both names: a private copy drifts from it. */
const HOMES: Record<string, Home> = {
  isRecord: {
    home: 'shared/src/lenient.ts',
    own: { 'server/src/reminders/runner.ts': 'a reminder runner imports only its own file' },
  },
  isObject: {
    home: 'shared/src/lenient.ts',
    own: { 'server/src/shared-tool-server.ts': 'the sandbox mounts only this file of Seti' },
  },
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
    const copies = Object.entries(HOMES).flatMap(([name, { home, own = {} }]) => {
      const declared = new RegExp(`(?:const|let|function)\\s+${name}\\b`)
      return files.filter(
        (file) => file !== home && !(file in own) && declared.test(fs.readFileSync(path.join(ROOT, file), 'utf8')),
      )
    })
    expect(copies).toEqual([])
  })

  it('lists only own copies that still exist', () => {
    for (const [name, { home, own = {} }] of Object.entries(HOMES)) {
      expect(fs.existsSync(path.join(ROOT, home))).toBe(true)
      for (const file of Object.keys(own)) {
        expect(fs.readFileSync(path.join(ROOT, file), 'utf8')).toMatch(new RegExp(`const ${name}\\b`))
      }
    }
  })
})
