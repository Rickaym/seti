import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FolderSize } from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { ARCHIVE_ROOT } from './config.js'
import { tasks } from './db.js'
import { walkSize, type Walked } from './dir-size.js'
import { sandboxDirOf } from './owned-dirs.js'
import { cachedSize, settled } from './size-cache.js'
import { agentFolders } from './storage-folders.js'
import { storageOverview } from './storage-overview.js'
import { createScratchDir } from './task-location.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-sizes-'))

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
}

/** A tree of `dirs` folders of `files` files of `bytes` bytes each. */
function tree(dir: string, dirs: number, files: number, bytes: number): void {
  for (let d = 0; d < dirs; d += 1) {
    for (let f = 0; f < files; f += 1) {
      write(path.join(dir, `d${String(d)}`, `f${String(f)}.bin`), bytes)
    }
  }
}

describe('a full walk', () => {
  const budget = { entries: 500, ms: 60_000 }
  const dir = path.join(ROOT, 'large')
  tree(dir, 40, 50, 10)

  it('finishes a tree larger than the quick budget, resting between slices, and says so', async () => {
    const quick = await walkSize(dir, budget)
    expect(quick.size.capped).toBe(true)
    expect(quick.size.bytes).toBeLessThan(20_000)

    const rests: number[] = []
    const floors: FolderSize[] = []
    const full = await walkSize(dir, { entries: 1_000_000, ms: 60_000 }, Date.now, {
      sliceEntries: 500,
      rest: async (ms) => {
        rests.push(ms)
        return Promise.resolve()
      },
      onSlice: (partial: Walked) => {
        floors.push(partial.size)
      },
    })

    expect(full.size).toMatchObject({ bytes: 20_000, files: 2000, capped: false })
    expect(full.size.measured_at).not.toBeNull()
    expect(rests.length).toBeGreaterThanOrEqual(3)
    expect(floors.every((floor) => floor.capped && floor.bytes <= 20_000)).toBe(true)
    expect(floors.map((floor) => floor.bytes)).toEqual([...floors.map((floor) => floor.bytes)].sort((a, b) => a - b))
  })

  it('counts only working time against the time budget when it rests', async () => {
    let now = 0
    const walked = await walkSize(dir, { entries: 1_000_000, ms: 1000 }, () => now, {
      sliceEntries: 100,
      rest: async () => {
        now += 10_000
        return Promise.resolve()
      },
    })
    expect(walked.size.capped).toBe(false)
  })

  it('measures in the background to the end, with when it was measured', async () => {
    expect(cachedSize(dir)).toBeNull()
    await settled()
    expect(cachedSize(dir)).toMatchObject({ bytes: 20_000, files: 2000, capped: false })
  })
})

describe("an agent's folders", () => {
  it("include its sandbox with the sandbox's own /tmp, its scratch folder and its archive", async () => {
    const id = randomUUID()
    const scratch = createScratchDir(id, 'Sized agent')
    write(path.join(scratch, 'notes.md'), 100)
    write(path.join(sandboxDirOf(id), 'home', '.bashrc'), 10)
    tree(path.join(sandboxDirOf(id), 'tmp', 'clone'), 30, 30, 20)
    write(path.join(ARCHIVE_ROOT, id, 'files.tar.zst'), 300)
    await tasks.insert({ id, title: 'Sized agent', repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
    const task = await tasks.get(id)
    if (task === undefined) {
      throw new Error('task not inserted')
    }

    const kinds = (await agentFolders(task)).map((folder) => folder.kind).sort((a, b) => a.localeCompare(b))
    expect(kinds).toEqual(['archive', 'sandbox', 'scratch'])

    await storageOverview()
    await settled()
    const agent = (await storageOverview()).agents.find((entry) => entry.task_id === id)
    expect(agent?.size).toMatchObject({ bytes: 100 + 10 + 30 * 30 * 20 + 300, capped: false })
    expect(agent?.size?.measured_at).toEqual(expect.any(String))
  })
})
