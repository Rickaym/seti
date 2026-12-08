import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SOURCES = ['server/src', 'shared/src', 'packages', 'mods']

/** Mods reach Seti only through @seti/mod-api, so they keep their own small helpers. */
const MOD_COPY = 'a mod imports only @seti/mod-api'

interface Home {
  home: string
  /** The export in the home that answers for this name, when it has another name. */
  as?: string
  /** Files that run where the home cannot be imported, each with why. */
  own?: Record<string, string>
}

/** Helpers with one home: a private copy elsewhere drifts from it, as eight copies of unquote did. */
const HOMES: Record<string, Home> = {
  unquote: { home: 'server/src/policy/shell-forms.ts' },
  errorText: {
    home: 'server/src/error-text.ts',
    own: { 'mods/whats-new/mod-context.ts': MOD_COPY },
  },
  isRecord: {
    home: 'shared/src/lenient.ts',
    own: {
      'server/src/reminders/runner.ts': 'a reminder runner imports only its own file',
      'mods/weather/forecast.ts': MOD_COPY,
    },
  },
  READ_TOOLS: { home: 'server/src/read-kinds.ts' },
  EDIT_TOOLS: { home: 'server/src/read-kinds.ts' },
  READ_METHODS: { home: 'server/src/read-kinds.ts' },
  isObject: {
    home: 'shared/src/lenient.ts',
    as: 'isRecord',
    own: {
      'server/src/shared-tool-server.ts': 'the sandbox mounts only this file of Seti',
      'mods/draw/scene.ts': MOD_COPY,
    },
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

  it('still finds each helper in its home, and each own copy where it is listed', () => {
    for (const [name, { home, as = name, own = {} }] of Object.entries(HOMES)) {
      expect(fs.readFileSync(path.join(ROOT, home), 'utf8')).toMatch(new RegExp(`export const ${as}\\b`))
      for (const file of Object.keys(own)) {
        expect(fs.readFileSync(path.join(ROOT, file), 'utf8')).toMatch(new RegExp(`const ${name}\\b`))
      }
    }
  })
})
