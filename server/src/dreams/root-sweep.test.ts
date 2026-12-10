import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { newAgentRoot } from '../agent-paths.js'
import { sql, tasks } from '../db.js'
import { agentRoots } from '../store/agent-roots.js'
import { auditEvents } from '../store/audit.js'
import { cloneSweep } from '../store/clone-sweep.js'
import { cloneLines } from './clone-log.js'
import { DAY_MS } from './idle.js'
import { sweepRoots } from './root-sweep.js'

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function write(file: string, bytes: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'x'.repeat(bytes))
}

/** Sets a path and everything in it to `at`, as if nobody touched it since. */
function touchAll(target: string, at: Date): void {
  if (fs.lstatSync(target).isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      touchAll(path.join(target, name), at)
    }
  }
  fs.utimesSync(target, at, at)
}

async function rootedAgent(title: string, lastWork: Date): Promise<{ task: Task; root: string }> {
  const id = randomUUID()
  const root = newAgentRoot(id)
  const work = path.join(root, 'rw', 'work')
  fs.mkdirSync(work, { recursive: true })
  await tasks.insert({ id, title, repo_id: null, cwd: work, worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  await sql`UPDATE task SET updated_at = ${lastWork.toISOString()} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return { task, root }
}

const night = (at: number) => new Date(at).toISOString().slice(0, 10)

describe("the nightly sweep of agents' roots", () => {
  it('empties /tmp entries untouched for two days, keeps fresh ones and unsaved work, and logs one line', async () => {
    const now = Date.now()
    const { task, root } = await rootedAgent('Sweep tmp', new Date(now))
    const tmp = path.join(root, 'rw', 'tmp')
    const old = new Date(now - 3 * DAY_MS)
    write(path.join(tmp, 'build-1', 'out.bin'), 4000)
    write(path.join(tmp, 'download.tar'), 1000)
    write(path.join(tmp, 'fresh', 'out.bin'), 500)
    const unsaved = path.join(tmp, 'scratch-clone')
    write(path.join(unsaved, 'README.md'), 10)
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
    execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: unsaved, env: GIT_ENV, stdio: 'pipe' })
    for (const entry of ['build-1', 'download.tar', 'scratch-clone']) {
      touchAll(path.join(tmp, entry), old)
    }

    await sweepRoots({ night: night(now), deadline: now + 60 * 60_000 })

    expect(fs.readdirSync(tmp).sort((a, b) => a.localeCompare(b))).toEqual(['fresh', 'scratch-clone'])
    const [line] =
      cloneLines(await cloneSweep.sums(night(now)))
        .get(night(now))
        ?.filter((l) => l.task_id === task.id) ?? []
    expect(line).toMatchObject({ tmp: 2, tmp_bytes: 5000, caches: 0, removed: 0 })
    expect((await auditEvents.latest('dream.cleaned'))?.detail).toMatchObject({
      kind: 'tmp_emptied',
      target: tmp,
      paths: expect.arrayContaining([path.join(tmp, 'build-1'), path.join(tmp, 'download.tar')]) as unknown,
      bytes: 5000,
    })
  })

  it("prunes an agent's caches only once it did no work for a week, and not one changed today", async () => {
    const now = Date.now()
    const week = new Date(now - 8 * DAY_MS)
    const idle = await rootedAgent('Sweep caches idle', week)
    const busy = await rootedAgent('Sweep caches busy', new Date(now - DAY_MS))
    for (const { root } of [idle, busy]) {
      const home = path.join(root, 'rw', 'home')
      write(path.join(home, '.cache', 'uv', 'wheel.bin'), 2000)
      write(path.join(home, '.npm', '_cacache', 'index'), 300)
      write(path.join(home, '.config', 'tool.json'), 50)
      touchAll(home, week)
    }
    const fresh = path.join(idle.root, 'rw', 'home', '.npm', 'new-entry')
    write(fresh, 10)

    await sweepRoots({ night: night(now), deadline: now + 60 * 60_000 })

    const left = (root: string) => fs.readdirSync(path.join(root, 'rw', 'home')).sort((a, b) => a.localeCompare(b))
    expect(left(idle.root)).toEqual(['.config', '.npm'])
    expect(left(busy.root)).toEqual(['.cache', '.config', '.npm'])
    const event = await auditEvents.latest('dream.cleaned')
    expect(event).toMatchObject({ subject_id: idle.task.id, detail: { kind: 'cache_pruned', bytes: 2000 } })
  })
})
