import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT_SOFT_QUOTA_BYTES, type Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { newAgentRoot } from './agent-paths.js'
import { memosSettled } from './background-memo.js'
import { AGENTS_ROOT } from './config.js'
import { messages, tasks } from './db.js'
import { quotaPreface } from './root-quota.js'
import { rootsSettled } from './root-size.js'
import { planClean } from './storage-clean.js'
import { storageOverview } from './storage-overview.js'
import { agentRoots } from './store/agent-roots.js'
import { auditEvents } from './store/audit.js'

const MONTH_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
}

/** An idle agent in the rooted layout, its root holding a clone, a cache, a /tmp entry and files. */
async function rootedAgent(title: string, cacheBytes: number): Promise<Task> {
  const id = randomUUID()
  const root = newAgentRoot(id)
  const work = path.join(root, 'rw', 'work')
  write(path.join(work, 'widget', 'src', 'index.ts'), 2000)
  write(path.join(work, 'widget', 'node_modules', 'left-pad', 'index.js'), 6000)
  write(path.join(root, 'rw', 'tmp', 'build', 'out.bin'), 3000)
  write(path.join(root, 'files', 'notes.md'), 500)
  write(path.join(root, 'run', 'env'), 100)
  const blob = path.join(root, 'rw', 'home', '.cache', 'uv', 'wheel.bin')
  write(blob, 0)
  fs.truncateSync(blob, cacheBytes)
  await tasks.insert({ id, title, repo_id: null, cwd: work, worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return task
}

async function rowOf(taskId: string) {
  await storageOverview()
  await rootsSettled()
  await memosSettled()
  return (await storageOverview()).agents.find((agent) => agent.task_id === taskId)
}

describe('an agent with a root in Storage', () => {
  it('shows one row with its root walked once, split into rebuildable and kept bytes', async () => {
    const task = await rootedAgent('Rooted small', 10_000)
    const row = await rowOf(task.id)
    expect(row?.folders.map((folder) => folder.kind)).toEqual(['root'])
    expect(row?.root).toMatchObject({
      path: task.root,
      size: { bytes: 21_600, capped: false },
      rebuildable_bytes: 19_000,
      over_quota: false,
    })
    expect(row?.size?.bytes).toBe(21_600)
    expect(await quotaPreface(task.id)).toBeNull()
  })

  it('marks a root over the soft quota, audits it once and tells the agent once at its next turn', async () => {
    const task = await rootedAgent('Rooted large', ROOT_SOFT_QUOTA_BYTES + 1024 ** 3)
    const row = await rowOf(task.id)
    expect(row?.root?.over_quota).toBe(true)
    expect(row?.root?.biggest[0]?.path).toBe('rw/home/.cache')
    const event = await auditEvents.latest('task.storage_over_quota')
    expect(event).toMatchObject({ subject_id: task.id, detail: { root: task.root } })

    const preface = await quotaPreface(task.id)
    expect(preface?.count).toBe(0)
    expect(preface?.text).toContain(`your root ${String(task.root)} holds 26 GB, over the 25 GB soft quota`)
    expect(preface?.text).toContain(
      'rw/home/.cache (26 GB), rw/work/widget (7.8 KB), rw/tmp/build (2.9 KB). Remove what',
    )

    await messages.insert(task.id, { kind: 'prompt', payload: { text: 'carry on' } }, [])
    expect(await quotaPreface(task.id)).toBeNull()
  })

  it('cleans the rebuildable folders in the root and leaves Seti state and files alone', async () => {
    const task = await rootedAgent('Rooted clean', 1000)
    const { plan } = await planClean(task)
    const root = String(task.root)
    expect(plan.targets.map((target) => path.relative(root, target.dir)).sort((a, b) => a.localeCompare(b))).toEqual([
      'rw/home/.cache',
      'rw/tmp',
      'rw/work/widget/node_modules',
    ])
  })
})

describe('orphans in the agents root', () => {
  it('lists a folder no agent id names and never an agent root', async () => {
    const task = await rootedAgent('Rooted owner', 1000)
    const stray = path.join(AGENTS_ROOT, 'left-by-a-deleted-agent')
    write(path.join(stray, 'rw', 'work', 'notes.txt'), 300)
    const work = path.join(stray, 'rw', 'work')
    for (const entry of [path.join(work, 'notes.txt'), work, path.dirname(work), stray]) {
      fs.utimesSync(entry, MONTH_AGO, MONTH_AGO)
    }
    await vi.waitFor(
      async () => {
        const { orphans } = await storageOverview()
        expect(orphans.find((orphan) => orphan.path === stray)).toMatchObject({ where: AGENTS_ROOT, kept: null })
        expect(orphans.some((orphan) => orphan.path === task.root)).toBe(false)
      },
      { timeout: 25_000 },
    )
  }, 30_000)
})
