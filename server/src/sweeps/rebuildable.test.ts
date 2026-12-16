import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { createScratchDir } from '../task-location.js'
import { sweepRebuildable } from './rebuildable.js'

const DAY_MS = 24 * 60 * 60_000

function write(file: string, bytes: number): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(bytes, 'x'))
  return file
}

/** Makes a path and everything in it look untouched for `days`. */
function age(target: string, days: number): void {
  const then = new Date(Date.now() - days * DAY_MS)
  if (fs.lstatSync(target).isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      age(path.join(target, name), days)
    }
  }
  fs.lutimesSync(target, then, then)
}

async function agent(title: string, sandbox: boolean): Promise<Task> {
  const id = randomUUID()
  const cwd = createScratchDir(id, title)
  await tasks.insert({ id, title, repo_id: null, cwd, worktree: false, pr_urls: [], sandbox })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('not stored')
  }
  return task
}

/** Two projects in the agent's folder: one with its dependencies unused for 8 days, one in use. */
function projects(task: Task): { stale: string; fresh: string } {
  const stale = path.join(task.cwd, 'old', 'node_modules')
  const fresh = path.join(task.cwd, 'new', 'node_modules')
  write(path.join(stale, 'dep', 'index.js'), 4096)
  write(path.join(task.cwd, 'old', 'package.json'), 10)
  write(path.join(fresh, 'dep', 'index.js'), 4096)
  write(path.join(task.cwd, 'new', 'package.json'), 10)
  age(path.join(task.cwd, 'old'), 8)
  return { stale, fresh }
}

describe("the nightly clean's rebuildable step", () => {
  it('removes rebuildable folders unused for a week and keeps those in use, sandboxed or not', async () => {
    for (const sandbox of [true, false]) {
      const task = await agent(sandbox ? 'Builder' : 'Unsandboxed builder', sandbox)
      const { stale, fresh } = projects(task)
      const since = new Date(Date.now() - 60_000).toISOString()

      const freed = await sweepRebuildable(task, '2026-12-01')

      expect(fs.existsSync(stale)).toBe(false)
      expect(fs.existsSync(fresh)).toBe(true)
      expect(freed).toBeGreaterThanOrEqual(4096)
      expect((await cloneSweep.freedSince(since)).get(task.id)).toBe(freed)
      expect((await auditEvents.latest('task.storage_cleaned'))?.summary).toMatch(/Storage's nightly clean/)
    }
  })

  it('leaves everything while the agent is at work', async () => {
    const task = await agent('Busy', true)
    const { stale } = projects(task)

    expect(await sweepRebuildable({ ...task, status: 'running' }, '2026-12-01')).toBe(0)
    expect(fs.existsSync(stale)).toBe(true)
  })
})
