import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = import.meta.dirname

/** Folders whose components draw only in the Calm layout; files named Calm* or calm-* do too. */
const CALM_ONLY = ['shell/calm', 'panels/tasks/calm', 'panels/tasks/start']
const CALM_NAME = /(?:^|\/)(?:Calm[A-Z]|calm-)[^/]*$/

/** A font size, line height or tracking class with an arbitrary value, such as `text-[13px]`. */
const ARBITRARY_TYPE = /(?<![\w-])(?:text|leading)-\[[\d.]+(?:px|rem|em)?\]/g
const ARBITRARY_IN_CALM = /calm:(?:[a-z-]+:)?(?:text|leading)-\[[\d.]+(?:px|rem|em)?\]/g
const CLASSIC_SIZE_IN_CALM = /calm:(?:[\w-]+:)*text-(?:2xs|xs|sm|base|lg|[2-9]?xl)(?![\w-])/g

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return sources(full)
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

const files = sources(SRC).map((file) => ({
  name: path.relative(SRC, file),
  text: fs.readFileSync(file, 'utf8'),
}))

const hits = (pattern: RegExp, only?: (name: string) => boolean) =>
  files
    .filter(({ name }) => only?.(name) ?? true)
    .flatMap(({ name, text }) => [...text.matchAll(pattern)].map((match) => `${name}: ${match[0]}`))

describe('the Calm type scale', () => {
  it('sizes Calm text by a step, never an arbitrary value', () => {
    expect(hits(ARBITRARY_IN_CALM)).toEqual([])
  })

  it('names steps in calm variants rather than classic sizes', () => {
    expect(hits(CLASSIC_SIZE_IN_CALM)).toEqual([])
  })

  it('keeps arbitrary sizes out of Calm-only components', () => {
    const calmOnly = (name: string) => CALM_NAME.test(name) || CALM_ONLY.some((dir) => name.startsWith(`${dir}/`))
    expect(hits(ARBITRARY_TYPE, calmOnly)).toEqual([])
  })
})
