import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { beneath, folderIndex, within, withinFolder } from './path-within.js'

/** Every form the private copies took, each with the shared function that replaced it. */
const FORMS: [string, (child: string, parent: string) => boolean, (child: string, parent: string) => boolean][] = [
  ['parent + path.sep', (c, p) => c === p || c.startsWith(p + path.sep), within],
  ['`${parent}/`', (c, p) => c === p || c.startsWith(`${p}/`), within],
  ['`${parent}${path.sep}`', (c, p) => c === p || c.startsWith(`${p}${path.sep}`), within],
  ["parent + '/'", (c, p) => c === p || c.startsWith(`${p}/`), within],
  [
    'trailing slash kept, path.sep',
    (c, p) => c === p || c.startsWith(p.endsWith(path.sep) ? p : `${p}${path.sep}`),
    withinFolder,
  ],
  ["trailing slash kept, '/'", (c, p) => c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`), withinFolder],
  ['strict, `${root}/`', (c, p) => c.startsWith(`${p}/`), beneath],
]

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** `x === y || x.startsWith(<y and a separator>)`, the check the private copies spelled out. */
const SPELLED_OUT =
  /\b([\w.]+) === ([\w.]+) \|\|\s*\1\.startsWith\((?:`\$\{\2\}(?:\/|\$\{path\.sep\})`|\2 \+ path\.sep|\2 \+ '\/')\)/

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(rel)
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [rel] : []
  })
}

const PARTS = ['', '/', 'a', 'ab', 'b', '.', '..', 'a/', '/a', '/a/', '/ab', '/a/b', '/a/b/', '//a', 'a b', '~']

/** Pairs of paths made from one to three parts, about 180,000 in all. */
function* pairs(): Generator<[string, string]> {
  const paths = PARTS.flatMap((a) => PARTS.flatMap((b) => [a, a + b, ...PARTS.map((c) => a + b + c)]))
  const unique = [...new Set(paths)]
  for (const child of unique) {
    for (const parent of unique.slice(0, 64)) {
      yield [child, parent]
    }
  }
}

describe('path containment', () => {
  it.each(FORMS)('answers as the old %s form did on every generated pair', (_name, old, shared) => {
    for (const [child, parent] of pairs()) {
      expect(shared(child, parent), `${child} in ${parent}`).toBe(old(child, parent))
    }
  })

  it('differs between within and withinFolder only for a parent ending in a slash', () => {
    expect(within('/home', '/')).toBe(false)
    expect(withinFolder('/home', '/')).toBe(true)
    expect(within('/a/b', '/a')).toBe(withinFolder('/a/b', '/a'))
    expect(within('/ab', '/a')).toBe(false)
  })

  it('is spelled out nowhere but path-within.ts, so no copy can drift from it', () => {
    const copies = ['server/src', 'shared/src'].flatMap(sources).filter((file) => {
      return file !== 'server/src/path-within.ts' && SPELLED_OUT.test(fs.readFileSync(path.join(ROOT, file), 'utf8'))
    })
    expect(copies).toEqual([])
  })

  it('keeps the folder itself out of beneath', () => {
    expect(beneath('/a', '/a')).toBe(false)
    expect(beneath('/a/b', '/a')).toBe(true)
  })

  it('answers in a folder index as withinFolder does against every folder at once', () => {
    const groups = new Map<string, string[]>()
    for (const [child, parent] of pairs()) {
      groups.set(child, [...(groups.get(child) ?? []), parent])
    }
    const folders = [...new Set([...groups.values()].flat())]
    for (const size of [1, 3, 64]) {
      const chosen = folders.filter((_, i) => i % size === 0)
      const index = folderIndex(chosen)
      for (const child of groups.keys()) {
        expect(index.within(child), child).toBe(chosen.some((parent) => withinFolder(child, parent)))
        expect(index.beneath(child), child).toBe(chosen.some((dir) => dir !== child && withinFolder(child, dir)))
      }
    }
  })
})
