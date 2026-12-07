import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { afterAll, describe, expect, it } from 'vitest'
import { unusedIn } from '../idle-walk.js'
import { dreamJob, lastUses, lookAt, unusedFiles, unusedText } from './idle.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-dream-scan-'))
const PROJECTS = 50
const FOLDERS = 50
const FILES = 100
/** The longest the server's main loop may wait while a dream looks through the tree. */
const MAX_DELAY_MS = 250

afterAll(async () => {
  await fs.promises.rm(root, { recursive: true, force: true })
})

/** A workspace of `PROJECTS` x `FOLDERS` x `FILES` files, all in use, so every level is walked. */
function bigTree(): string {
  const top = path.join(root, 'workspace')
  for (let p = 0; p < PROJECTS; p++) {
    for (let f = 0; f < FOLDERS; f++) {
      const dir = path.join(top, `p${String(p)}`, `f${String(f)}`)
      fs.mkdirSync(dir, { recursive: true })
      for (let n = 0; n < FILES; n++) {
        fs.writeFileSync(path.join(dir, String(n)), '')
      }
    }
  }
  return top
}

describe("a dream's file scan", () => {
  it('keeps the main loop free while it looks through a quarter of a million entries', async () => {
    const top = bigTree()
    const delay = monitorEventLoopDelay({ resolution: 10 })
    delay.enable()
    const started = Date.now()
    const list = await unusedFiles([{ dir: top, keep: new Set() }], dreamJob('test', 'unused'))
    const looked = await lookAt(path.join(top, 'p0'), dreamJob('test', 'look'))
    const used = await lastUses([path.join(top, 'p0', 'f0', 'node_modules')], 'rebuildable', dreamJob('test', 'use'))
    delay.disable()
    const maxMs = delay.max / 1e6
    process.stdout.write(
      `dream scan: ${String(Date.now() - started)} ms in the worker, main loop delay max ${maxMs.toFixed(1)} ms\n`,
    )
    expect(list).toEqual({ items: [], cut: null })
    expect(looked.capped).toBe(false)
    expect(used[0]).toBeGreaterThan(0)
    expect(maxMs).toBeLessThan(MAX_DELAY_MS)
  }, 180_000)

  it('cuts the list at its cap or a stop, and says where', async () => {
    const dir = path.join(root, 'small')
    fs.mkdirSync(path.join(dir, 'a'), { recursive: true })
    for (let n = 0; n < 1100; n++) {
      fs.writeFileSync(path.join(dir, 'a', String(n)), '')
    }
    const ask = { roots: [{ dir, keep: [] }], cutoff: Date.now() + 60_000, minBytes: 0, max: 30 }
    const caps = { entries: 10_000, ms: 60_000 }
    const capped = await unusedIn({ ...ask, caps: { ...caps, entries: 20 } }, () => false)
    expect(capped.cut).toBe(20)
    expect(capped.items.filter((item) => path.dirname(item.path) !== path.join(dir, 'a'))).toEqual([])
    expect(unusedText(capped)).toContain('Seti stopped looking after 20 entries')
    expect((await unusedIn({ ...ask, caps }, () => true)).cut).toBe(1024)
    const whole = await unusedIn({ ...ask, caps }, () => false)
    expect(whole).toMatchObject({ cut: null, items: [{ path: path.join(dir, 'a') }] })
  })
})
