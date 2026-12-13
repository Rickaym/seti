import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = import.meta.dirname

/** Folders held to the type scale's steps; files named Calm* or calm-* are too. */
const STEPPED = ['shell/calm', 'panels/tasks/calm', 'panels/tasks/start']
const STEPPED_NAME = /(?:^|\/)(?:Calm[A-Z]|calm-)[^/]*$/

/** A font size, line height or tracking class with an arbitrary value, such as `text-[13px]`. */
const ARBITRARY_TYPE = /(?<![\w-])(?:text|leading)-\[[\d.]+(?:px|rem|em)?\]/g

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

const hits = (pattern: RegExp, only: (name: string) => boolean) =>
  files
    .filter(({ name }) => only(name))
    .flatMap(({ name, text }) => [...text.matchAll(pattern)].map((match) => `${name}: ${match[0]}`))

describe('the type scale', () => {
  it('keeps arbitrary sizes out of the shell, the agent view and the start page', () => {
    const stepped = (name: string) => STEPPED_NAME.test(name) || STEPPED.some((dir) => name.startsWith(`${dir}/`))
    expect(hits(ARBITRARY_TYPE, stepped)).toEqual([])
  })
})
