import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentRoot, requireRootEntries, rootEntriesProblem, rootWorkFolder } from './agent-root.js'
import { sql, tasks } from './db.js'
import { nestedRefusal } from './owned-dirs.js'
import { restoreRootTmp } from './root-tmp-restore.js'
import { setupAnswers } from './session-setup.js'
import { planClean } from './storage-clean.js'
import { sweepIdleClean } from './storage-schedule.js'
import { agentRoots } from './store/agent-roots.js'
import { auditEvents } from './store/audit.js'
import { storageSettings } from './store/storage.js'

const DAY = 24 * 60 * 60_000

afterEach(async () => {
  await storageSettings.set({ enabled: false, idle_days: 14, nightly: false })
})

function write(file: string, bytes: number, at?: Date): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
  if (at !== undefined) {
    fs.utimesSync(file, at, at)
    fs.utimesSync(path.dirname(file), at, at)
  }
}

/** An agent in a root of its own, last active ten days ago, with old and new /tmp entries. */
async function idleRootedAgent(title: string): Promise<{ task: Task; root: string }> {
  const id = randomUUID()
  const root = createAgentRoot(id)
  await tasks.insert({ id, title, repo_id: null, cwd: rootWorkFolder(root), worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  await sql`UPDATE task SET updated_at = ${new Date(Date.now() - 10 * DAY).toISOString()} WHERE id = ${id}`
  const old = new Date(Date.now() - 3 * DAY)
  write(path.join(root, 'rw', 'tmp', 'build-1', 'out.bin'), 4000, old)
  write(path.join(root, 'rw', 'tmp', 'report.pdf'), 1000, old)
  write(path.join(root, 'rw', 'tmp', 'today', 'notes.txt'), 200)
  write(path.join(root, 'rw', 'home', '.cache', 'uv', 'wheel.bin'), 2000, old)
  write(path.join(root, 'rw', 'work', 'app', 'node_modules', 'pad', 'index.js'), 3000, old)
  fs.utimesSync(path.join(root, 'rw', 'tmp'), old, old)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return { task, root }
}

async function moved(taskId: string, root: string, at: Date): Promise<void> {
  await sql`INSERT INTO agent_root_move (task_id, state, root, at, links)
    VALUES (${taskId}, 'moved', ${root}, ${at.toISOString()}, '[]'::jsonb)`
}

describe('the automatic clean of an agent with a root', () => {
  it('empties only /tmp entries untouched for two days and leaves the agent startable', async () => {
    const { task, root } = await idleRootedAgent('Clean idle root')
    await storageSettings.set({ enabled: true, idle_days: 7, nightly: false })

    expect(await sweepIdleClean()).toBeGreaterThanOrEqual(5000)

    const tmp = path.join(root, 'rw', 'tmp')
    expect(fs.readdirSync(tmp)).toEqual(['today'])
    expect(fs.existsSync(path.join(root, 'rw', 'work', 'app', 'node_modules'))).toBe(false)
    expect(rootEntriesProblem(task)).toBeNull()
    expect(() => {
      requireRootEntries(task)
    }).not.toThrow()
  })

  it("takes nothing from a just-moved root's /tmp or home, and says until when", async () => {
    const { task, root } = await idleRootedAgent('Clean moved root')
    await moved(task.id, root, new Date(Date.now() - DAY))
    const { plan } = await planClean(task)
    expect(plan.targets.map((target) => path.relative(root, target.dir))).toEqual(['rw/work/app/node_modules'])
    expect(plan.kept_until).toBe(new Date(Date.now() + 13 * DAY).toISOString().slice(0, 10))
    expect(plan.kept.map((kept) => path.relative(root, kept.dir)).sort((a, b) => a.localeCompare(b))).toEqual([
      'rw/home/.cache',
      'rw/tmp',
    ])

    await storageSettings.set({ enabled: true, idle_days: 7, nightly: false })
    await sweepIdleClean()
    expect(fs.readdirSync(path.join(root, 'rw', 'tmp')).sort((a, b) => a.localeCompare(b))).toEqual([
      'build-1',
      'report.pdf',
      'today',
    ])
    expect(fs.existsSync(path.join(root, 'rw', 'home', '.cache', 'uv', 'wheel.bin'))).toBe(true)
  })

  it('never removes rw or its home, /tmp or working folder themselves', async () => {
    const { root } = await idleRootedAgent('Clean frame')
    const inside = { base: root, root: 'agents' } as const
    for (const name of ['', 'home', 'tmp', 'work']) {
      expect(nestedRefusal(path.join(root, 'rw', name), inside, [])).toContain('the agent needs to start')
    }
  })
})

describe('starting an agent with a root', () => {
  it('makes a missing /tmp again, mode 700, and audits it, so the start goes on', async () => {
    const { task, root } = await idleRootedAgent('Start without tmp')
    const tmp = path.join(root, 'rw', 'tmp')
    fs.rmSync(tmp, { recursive: true })
    await setupAnswers['session.spec'](task.id).catch(() => undefined)
    expect(fs.statSync(tmp).mode & 0o777).toBe(0o700)
    expect((await auditEvents.latest('task.root_tmp_restored'))?.subject_id).toBe(task.id)
    expect(() => {
      requireRootEntries(task)
    }).not.toThrow()
  })

  it('still refuses a /tmp that is a symlink and a missing working folder', async () => {
    const { task, root } = await idleRootedAgent('Start with swapped folders')
    const tmp = path.join(root, 'rw', 'tmp')
    fs.rmSync(tmp, { recursive: true })
    fs.symlinkSync('/', tmp)
    await restoreRootTmp(task)
    expect(fs.lstatSync(tmp).isSymbolicLink()).toBe(true)
    expect(() => {
      requireRootEntries(task)
    }).toThrow('not a plain folder')
    fs.unlinkSync(tmp)
    fs.rmSync(path.join(root, 'rw', 'work'), { recursive: true })
    await restoreRootTmp(task)
    expect(() => {
      requireRootEntries(task)
    }).toThrow('rw/work is missing')
  })
})
