import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { newAgentRoot } from '../agent-paths.js'
import { sql, tasks } from '../db.js'
import { agentRoots } from '../store/agent-roots.js'
import { prWatch } from '../store/pr-watch.js'
import { staleClones } from '../store/stale-clones.js'
import { git, write } from '../test-old-agent.js'
import { sweepClones } from './clone-sweep.js'
import { DAY_MS } from './uses.js'

const ORIGINS = fs.mkdtempSync(path.join(os.tmpdir(), 'clone-stale-'))
const made: string[] = []

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

afterAll(() => {
  fs.rmSync(ORIGINS, { recursive: true, force: true })
})

let count = 0
let prNumber = 0

interface Project {
  origin: string
  slug: string
}

function commit(dir: string, file: string, text: string): string {
  write(path.join(dir, file), text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', `add ${file}`)
  return git(dir, 'rev-parse', 'HEAD')
}

function project(): Project {
  count += 1
  const slug = `acme/stale-${String(count)}`
  const origin = path.join(ORIGINS, `o${String(count)}.git`)
  git(ORIGINS, 'init', '-q', '--bare', '--initial-branch=main', origin)
  const seed = path.join(ORIGINS, `seed${String(count)}`)
  git(ORIGINS, 'clone', '-q', origin, seed)
  commit(seed, '.gitignore', 'node_modules/\n')
  git(seed, 'push', '-q', 'origin', 'main')
  return { origin, slug }
}

/** A clone of the project in `dir`, on `branch` pushed when given, with a node_modules. */
function cloneAt(p: Project, dir: string, branch: string | null): { dir: string; head: string } {
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  git(path.dirname(dir), 'clone', '-q', p.origin, dir)
  let head = git(dir, 'rev-parse', 'HEAD')
  if (branch !== null) {
    git(dir, 'switch', '-q', '-c', branch)
    head = commit(dir, `${branch}.txt`, branch)
    git(dir, 'push', '-q', 'origin', branch)
  }
  git(dir, 'remote', 'set-url', 'origin', `https://github.com/${p.slug}.git`)
  write(path.join(dir, 'node_modules', 'dep', 'index.js'), 'x'.repeat(4096))
  return { dir, head }
}

async function polledPr(p: Project, branch: string, head: string, state: 'open' | 'merged') {
  prNumber += 1
  const url = `https://github.com/${p.slug}/pull/${String(prNumber)}`
  await prWatch.save(url, {
    state,
    conflicting: false,
    ci: null,
    head: { ref: branch, oid: head },
    review_ids: [],
    comment_ids: [],
  })
}

/** An agent with a root of its own, working in its `rw/work`. */
async function rootedAgent(title: string): Promise<{ task: Task; root: string; work: string }> {
  const id = randomUUID()
  const root = newAgentRoot(id)
  const work = path.join(root, 'rw', 'work')
  fs.mkdirSync(work, { recursive: true })
  fs.mkdirSync(path.join(root, 'rw', 'tmp'), { recursive: true })
  made.push(root)
  await tasks.insert({ id, title, repo_id: null, cwd: work, worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return { task, root, work }
}

/** Sets the folder, what is directly in it and git's marks to `ms` ago. */
function age(dir: string, ms: number): void {
  const then = new Date(Date.now() - ms)
  const marks = ['HEAD', 'index', 'FETCH_HEAD', 'ORIG_HEAD', path.join('logs', 'HEAD')]
    .map((name) => path.join(dir, '.git', name))
    .filter((file) => fs.existsSync(file))
  for (const target of [...fs.readdirSync(dir).map((name) => path.join(dir, name)), ...marks, dir]) {
    fs.utimesSync(target, then, then)
  }
}

const has = (dir: string, ...parts: string[]) => fs.existsSync(path.join(dir, ...parts))
const soon = (at: number) => at + 10 * 60_000

describe("the clone sweep in an agent's root", () => {
  it('reaches a clone a level below a ticket folder in rw/work, and leaves one too large to search', async () => {
    const { work } = await rootedAgent('Ticket folders')
    const p = project()
    const main = cloneAt(p, path.join(work, 'a-main'), null)
    const done = cloneAt(p, path.join(work, 'plt-1', 'widget'), 'issue-1')
    const huge = cloneAt(p, path.join(work, 'huge'), 'issue-2')
    for (let i = 0; i <= 5000; i += 1) {
      fs.mkdirSync(path.join(huge.dir, 'data', String(i)), { recursive: true })
    }
    await polledPr(p, 'issue-1', done.head, 'merged')
    await polledPr(p, 'issue-2', huge.head, 'merged')
    for (const dir of [main.dir, done.dir, huge.dir]) {
      age(dir, 3 * DAY_MS)
    }

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })

    expect(has(done.dir, 'node_modules')).toBe(false)
    expect(has(done.dir, 'issue-1.txt')).toBe(true)
    expect(has(huge.dir, 'node_modules')).toBe(true)
  })

  it('removes an idle clone three nights after its slim, which does not start the idle wait over', async () => {
    const { work } = await rootedAgent('Idle clone')
    const p = project()
    const main = cloneAt(p, path.join(work, 'a-main'), null)
    const idle = cloneAt(p, path.join(work, 'spike', 'widget'), 'spike-1')
    write(path.join(work, 'spike', 'notes.txt'), 'kept beside the clone\n')
    const elsewhere = cloneAt(p, path.join(ORIGINS, `main-${String(count)}`), null)
    const linked = path.join(work, 'spike', 'linked')
    git(elsewhere.dir, 'worktree', 'add', '-q', '-b', 'spike-2', linked)
    commit(linked, 'spike-2.txt', 'spike-2')
    git(linked, 'push', '-q', p.origin, 'spike-2:spike-2')
    git(linked, 'update-ref', 'refs/remotes/origin/spike-2', 'HEAD')
    write(path.join(linked, 'node_modules', 'dep', 'index.js'), 'x'.repeat(4096))
    for (const dir of [main.dir, idle.dir, linked]) {
      age(dir, 20 * DAY_MS)
    }

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })
    expect(has(idle.dir, 'node_modules')).toBe(false)
    expect(has(linked, 'node_modules')).toBe(false)

    const later = Date.now() + 3 * DAY_MS
    await sweepClones({ night: '2026-12-04', deadline: soon(later), now: () => later })
    expect(has(idle.dir)).toBe(false)
    expect(has(linked)).toBe(false)
    expect(has(elsewhere.dir, '.git', 'worktrees', 'linked')).toBe(false)
    expect(fs.readFileSync(path.join(work, 'spike', 'notes.txt'), 'utf8')).toBe('kept beside the clone\n')
    expect(has(main.dir)).toBe(true)
  })

  it('keeps a clone whose nested repository, hidden by its .gitignore, holds unpushed work', async () => {
    const { work } = await rootedAgent('Nested repository')
    const p = project()
    cloneAt(p, path.join(work, 'a-main'), null)
    const outer = cloneAt(p, path.join(work, 'plt-2', 'widget'), 'issue-3')
    write(path.join(outer.dir, '.git', 'info', 'exclude'), 'vendor/\n')
    const nested = path.join(outer.dir, 'vendor', 'lib')
    fs.mkdirSync(nested, { recursive: true })
    git(nested, 'init', '-q', '--initial-branch=main')
    commit(nested, 'patch.txt', 'only here')
    await polledPr(p, 'issue-3', outer.head, 'merged')
    age(outer.dir, 3 * DAY_MS)

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })

    expect(has(outer.dir, 'node_modules')).toBe(true)
    expect(has(nested, 'patch.txt')).toBe(true)
  })

  it("leaves a moved root's rw/tmp alone through its grace", async () => {
    const { task, work, root } = await rootedAgent('Moved root')
    const p = project()
    cloneAt(p, path.join(work, 'a-main'), null)
    const shallow = cloneAt(p, path.join(root, 'rw', 'tmp', 'widget'), 'issue-4')
    const deep = cloneAt(p, path.join(root, 'rw', 'tmp', 'plt-3', 'widget'), 'issue-5')
    await polledPr(p, 'issue-4', shallow.head, 'merged')
    await polledPr(p, 'issue-5', deep.head, 'merged')
    age(shallow.dir, 3 * DAY_MS)
    age(deep.dir, 3 * DAY_MS)
    const movedAt = new Date(Date.now() - 2 * DAY_MS).toISOString()
    await sql`INSERT INTO agent_root_move (task_id, state, root, at, links)
      VALUES (${task.id}, 'moved', ${root}, ${movedAt}, '[]'::jsonb)`

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })

    expect(has(shallow.dir, 'node_modules')).toBe(true)
    expect(has(deep.dir, 'node_modules')).toBe(true)
  })

  it('keeps the oldest checkout its root search finds as the main one, whatever a deeper one is', async () => {
    const { work } = await rootedAgent('Main checkout')
    const p = project()
    const older = cloneAt(p, path.join(work, 'plt-4', 'widget'), 'issue-6')
    const main = cloneAt(p, path.join(work, 'widget'), 'issue-7')
    await polledPr(p, 'issue-6', older.head, 'merged')
    await polledPr(p, 'issue-7', main.head, 'merged')
    age(older.dir, 3 * DAY_MS)
    age(main.dir, 3 * DAY_MS)

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })

    expect(has(main.dir, 'node_modules')).toBe(true)
    expect(has(older.dir, 'node_modules')).toBe(true)
  })

  it("lists an agent's week-old clones only it can clear, with why each stays, and none of another's", async () => {
    const own = await rootedAgent('Keeps clones')
    const other = await rootedAgent('Other agent')
    const p = project()
    cloneAt(p, path.join(own.work, 'a-main'), null)
    const dirty = cloneAt(p, path.join(own.work, 't1', 'widget'), 'issue-11')
    write(path.join(dirty.dir, 'notes.md'), 'draft\n')
    const ahead = cloneAt(p, path.join(own.work, 't2'), 'issue-12')
    commit(ahead.dir, 'more.txt', 'not pushed')
    const noPr = cloneAt(p, path.join(own.root, 'rw', 'tmp', 't3', 'widget'), 'issue-13')
    const open = cloneAt(p, path.join(own.work, 't4'), 'issue-14')
    cloneAt(p, path.join(own.work, 't5', 'on-main'), null)
    const theirs = cloneAt(p, path.join(other.work, 'theirs'), 'issue-15')
    await polledPr(p, 'issue-11', dirty.head, 'merged')
    await polledPr(p, 'issue-12', ahead.head, 'merged')
    await polledPr(p, 'issue-14', open.head, 'open')

    await sweepClones({ night: '2026-12-01', deadline: soon(Date.now()) })
    expect((await staleClones.byTask(20, own.task.id)).get(own.task.id)).toBeUndefined()

    const later = Date.now() + 8 * DAY_MS
    await sweepClones({ night: '2026-12-09', deadline: soon(later), now: () => later })

    const listed = (await staleClones.byTask(20, own.task.id)).get(own.task.id)
    const kept = Object.fromEntries((listed?.rows ?? []).map((row) => [row.path, row.kept]))
    expect(kept).toEqual({
      'rw/work/t1/widget': 'uncommitted changes',
      'rw/work/t2': '1 unpushed commit',
      'rw/tmp/t3/widget': 'no pull request',
      'rw/work/t4': 'open pull request',
    })
    expect(listed?.total).toBe(4)
    expect(JSON.stringify(listed)).not.toContain(path.basename(theirs.dir))
    expect(has(noPr.dir, 'node_modules')).toBe(true)
    const theirList = (await staleClones.byTask(20, other.task.id)).get(other.task.id)
    expect(theirList?.rows.map((row) => row.path)).toEqual(['rw/work/theirs'])
  })
})
