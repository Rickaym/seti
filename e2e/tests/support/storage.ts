import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { expect, type Locator, type Page, type Route } from '@playwright/test'
import type { OrphanRemoval } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

/** The dependency file a seeded agent holds, 6 KB, so Clean frees a known amount. */
const SEEDED_DEPENDENCY_BYTES = 6000

const workRoot = () => path.join(paths.home, 'work')

const MONTH_AGO = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** Sets a folder and what is directly in it to a month ago, past the grace for a starting agent. */
function aged(dir: string): void {
  for (const entry of [dir, ...fs.readdirSync(dir).map((name) => path.join(dir, name))]) {
    fs.utimesSync(entry, MONTH_AGO, MONTH_AGO)
  }
}

/**
 * An agent's row in Storage's Agents by size, scrolling the list, which mounts a batch at a time,
 * until the row mounts; agents other specs left behind can rank a small one past the first batch.
 */
export async function storageRow(page: Page, title: string): Promise<Locator> {
  const rows = page.getByRole('main').getByRole('list', { name: 'Agents by size' }).getByRole('listitem')
  const row = rows.filter({ hasText: title })
  await expect(rows.first()).toBeVisible()
  await expect
    .poll(
      async () => {
        if ((await row.count()) === 0) {
          await rows.last().scrollIntoViewIfNeeded()
        }
        return row.count()
      },
      { message: `the Storage row of ${title}` },
    )
    .toBe(1)
  return row
}

/** An idle agent whose scratch folder holds source and a node_modules folder of known size. */
export async function seedStorageAgent(title: string): Promise<{ id: string; dir: string }> {
  const id = randomUUID()
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const dir = path.join(workRoot(), `${slug}-${id.slice(0, 8)}`)
  write(path.join(dir, 'src', 'main.ts'), 'export const answer = 42\n')
  write(path.join(dir, 'node_modules', 'left-pad', 'index.js'), 'x'.repeat(SEEDED_DEPENDENCY_BYTES))
  const db = openSeedDb()
  await db.idleTask(id, title, dir, new Date(Date.now() - 60_000).toISOString())
  await db.close()
  return { id, dir }
}

/** A month-old folder no agent owns, and one holding a repository with uncommitted changes. */
export function seedOrphans(tag: string): { plain: string; dirty: string } {
  const plain = path.join(workRoot(), `left-behind-${tag}`)
  write(path.join(plain, 'output.log'), 'x'.repeat(3000))
  aged(plain)
  const dirty = path.join(workRoot(), `unsaved-${tag}`)
  write(path.join(dirty, 'README.md'), '# unsaved\n')
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- uses the git on the runner PATH
  execFileSync('git', ['init', '-q', '--initial-branch=main'], { cwd: dirty, env, stdio: 'pipe' })
  aged(dirty)
  return { plain, dirty }
}

/** `count` month-old folders no agent owns, each with a 3 KB log. */
export function seedPlainOrphans(tag: string, count: number): string[] {
  return Array.from({ length: count }, (_, n) => {
    const dir = path.join(workRoot(), `left-behind-${tag}-${String(n).padStart(2, '0')}`)
    write(path.join(dir, 'output.log'), 'x'.repeat(3000))
    aged(dir)
    return dir
  })
}

/** A folder the agent made in the work root and Seti claimed for it, with a 6 KB node_modules. */
export async function seedAgentClone(taskId: string, tag: string): Promise<string> {
  const dir = path.join(workRoot(), `clone-${tag}`)
  write(path.join(dir, 'src', 'index.ts'), 'export const clone = true\n')
  write(path.join(dir, 'node_modules', 'left-pad', 'index.js'), 'x'.repeat(SEEDED_DEPENDENCY_BYTES))
  aged(dir)
  const born = Math.floor(fs.statSync(dir).birthtimeMs)
  const db = openSeedDb()
  await db.run(
    'INSERT INTO work_folder_claim (dir, task_id, born_ms, seen_at) VALUES (?, ?, ?, ?)',
    dir,
    taskId,
    born,
    new Date().toISOString(),
  )
  await db.close()
  return dir
}

/** Over the 25 GB soft quota by one GB, as an empty sparse file whose size the walk counts. */
const OVER_QUOTA_BYTES = 26 * 1024 ** 3

/**
 * An idle agent with a root: a clone with a 6 KB node_modules in its work folder, and a cache in
 * its home that puts the root over the soft quota without taking the disk.
 */
export async function seedRootedAgent(title: string): Promise<{ id: string; root: string }> {
  const id = randomUUID()
  const root = path.join(paths.setiHome, 'agents', id)
  const work = path.join(root, 'rw', 'work')
  write(path.join(work, 'widget', 'src', 'index.ts'), 'export const widget = true\n')
  write(path.join(work, 'widget', 'node_modules', 'left-pad', 'index.js'), 'x'.repeat(SEEDED_DEPENDENCY_BYTES))
  const cache = path.join(root, 'rw', 'home', '.cache', 'uv', 'wheels.bin')
  write(cache, '')
  fs.truncateSync(cache, OVER_QUOTA_BYTES)
  const db = openSeedDb()
  await db.idleTask(id, title, work, new Date(Date.now() - 60_000).toISOString())
  await db.run('UPDATE task SET root = ? WHERE id = ?', root, id)
  await db.close()
  return { id, root }
}

/** A month-old folder in the agents root that no agent's id names. */
export function seedRootOrphan(tag: string): string {
  const dir = path.join(paths.setiHome, 'agents', `left-by-${tag}`)
  write(path.join(dir, 'rw', 'work', 'notes.txt'), 'x'.repeat(2000))
  for (const sub of [path.join(dir, 'rw', 'work'), path.join(dir, 'rw')]) {
    aged(sub)
  }
  aged(dir)
  return dir
}

/** 4 GB as the page counts it, so a removal's line reads "4.0 GB freed". */
const FOUR_GB = 4 * 1024 ** 3

/**
 * Answers every reading of Storage as if the server were removing 136 orphans, 80 done, with
 * `pending` still to go; returns a call that lets the real answers through again. That call waits
 * for readings already being answered, since unrouting under one hands its request on unanswered.
 */
export async function showRunningRemoval(page: Page, pending: readonly string[]): Promise<() => Promise<void>> {
  const removal: OrphanRemoval = {
    total: 136,
    done: 80,
    removed: 80,
    freed_bytes: FOUR_GB,
    unsized: 0,
    refused: [],
    pending: [...pending],
    started_at: new Date().toISOString(),
    finished_at: null,
  }
  const overview = /\/api\/storage(\?.*)?$/
  const answering = new Set<Promise<void>>()
  let released = false
  const fake = async (route: Route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: { orphans: { path: string }[] } & Record<string, unknown> }
    const orphans = body.data.orphans.filter((orphan) => !pending.includes(orphan.path))
    await route.fulfill({ status: 200, json: { ...body, data: { ...body.data, orphans, removal } } })
  }
  await page.route(overview, async (route) => {
    if (released) {
      await route.fallback()
      return
    }
    const answered = fake(route)
    answering.add(answered)
    try {
      await answered
    } finally {
      answering.delete(answered)
    }
  })
  return async () => {
    released = true
    await Promise.all(answering)
    await page.unroute(overview)
  }
}
