import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { FULL_CAPS, walkSize } from './dir-size.js'
import { ROOT_SPLIT } from './root-split.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'root-split-'))
const RUNS = 40

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

function write(rel: string, bytes: number): string {
  const file = path.join(ROOT, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
  return file
}

function link(from: string, rel: string): void {
  const to = path.join(ROOT, rel)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.linkSync(from, to)
}

/** A pnpm store linked into two clones, a file linked from source into node_modules, and more. */
function seedRoot(): void {
  const stored = write('rw/home/.local/share/pnpm/store/v10/files/ab/left-pad', 40_000)
  link(stored, 'rw/work/one/node_modules/left-pad/index.js')
  link(stored, 'rw/work/two/node_modules/left-pad/index.js')
  const vendored = write('rw/work/one/node_modules/shim/index.js', 5000)
  link(vendored, 'rw/work/one/src/shim.js')
  write('rw/work/one/src/index.ts', 3000)
  write('rw/work/two/src/index.ts', 1000)
  write('rw/tmp/build-123/out.bin', 20_000)
  write('rw/home/.config/tool.json', 500)
  write('files/notes.md', 700)
  write('run/env', 100)
}

/** A seeded order of `items`, so every run reads each folder in another order. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items]
  let state = seed + 1
  for (let i = out.length - 1; i > 0; i -= 1) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    const j = state % (i + 1)
    const swap = out[i]
    out[i] = out[j] as T
    out[j] = swap as T
  }
  return out
}

/** Makes every folder the walk opens hand out its entries in the order `reorder` gives. */
function readInOrder(reorder: (entries: fs.Dirent[]) => fs.Dirent[]): void {
  vi.spyOn(fs.promises, 'opendir').mockImplementation(async (dir) => {
    const entries = reorder(await fs.promises.readdir(dir, { withFileTypes: true }))
    const handle = {
      read: async () => Promise.resolve(entries.shift() ?? null),
      close: async () => Promise.resolve(),
    }
    return handle as unknown as fs.Dir
  })
}

const EXPECTED = {
  rebuildable_bytes: 60_000,
  biggest: [
    ['rw/home/.local', 40_000],
    ['rw/tmp/build-123', 20_000],
    ['rw/work/one', 8000],
  ],
}

describe('the walk of an agent root', () => {
  seedRoot()

  it('counts a hard link once, splits off what is rebuildable and names the biggest folders', async () => {
    const walked = await walkSize(ROOT, { ...FULL_CAPS, split: ROOT_SPLIT })
    expect(walked.size).toMatchObject({ bytes: 70_300, files: 8, capped: false })
    expect(walked.split).toEqual(EXPECTED)
  })

  it('splits the same way whatever order folders are read in', async () => {
    const orders = [
      (entries: fs.Dirent[]) => entries.toReversed(),
      ...Array.from({ length: RUNS }, (_, seed) => (entries: fs.Dirent[]) => shuffled(entries, seed)),
    ]
    for (const order of orders) {
      readInOrder(order)
      expect((await walkSize(ROOT, { ...FULL_CAPS, split: ROOT_SPLIT })).split).toEqual(EXPECTED)
      vi.restoreAllMocks()
    }
  })

  it('splits nothing unless asked', async () => {
    expect((await walkSize(ROOT)).split).toBeNull()
  })
})
