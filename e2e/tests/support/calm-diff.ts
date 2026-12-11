import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { agentPanel } from './calm-panel.js'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd: string, ...args: string[]): void {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- uses the git on the runner PATH
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  })
}

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

const ORDERS = [
  "import { Hono } from 'hono'",
  "import { listOrders } from '../db/orders'",
  '',
  'export const ordersRoute = new Hono()',
  '',
  "ordersRoute.get('/', async (c) => {",
  "  const page = Number(c.req.query('page') ?? 1)",
  '  const rows = await listOrders({ offset: (page - 1) * 50, limit: 50 })',
  '  return c.json({ rows })',
  '})',
  '',
].join('\n')

const CURSOR = ORDERS.replace(
  "  const page = Number(c.req.query('page') ?? 1)\n  const rows = await listOrders({ offset: (page - 1) * 50, limit: 50 })",
  '  const query = pageQuery.parse(c.req.query())\n  const rows = await listOrders(cursorOf(query))',
)

/** A clone of a fresh origin whose first commit holds `files`, at `dir`. */
function cloneOf(dir: string, files: Record<string, string>): void {
  const remotes = path.join(path.dirname(dir), '.remotes')
  const seed = path.join(remotes, `${path.basename(dir)}-seed`)
  git(paths.root, 'init', '-q', '--initial-branch=main', seed)
  for (const [file, text] of Object.entries(files)) {
    write(path.join(seed, file), text)
  }
  git(seed, 'add', '-A')
  git(seed, 'commit', '-q', '-m', 'first')
  git(paths.root, 'clone', '-q', '--bare', seed, path.join(remotes, `${path.basename(dir)}.git`))
  git(paths.root, 'clone', '-q', path.join(remotes, `${path.basename(dir)}.git`), dir)
}

export interface DiffSeed {
  /** Untracked files to add beyond the four drawn changes, for a long list. */
  extra?: number
}

/**
 * An idle agent whose working folder holds two clones: a clean `web`, and `api`, on a branch
 * that changed the orders route, and since then a new test, a deleted file and a huge log.
 */
export async function seedDiffAgent(seed: DiffSeed = {}): Promise<{ id: string; title: string; dir: string }> {
  const id = randomUUID()
  const title = 'Paginate the orders endpoint'
  const dir = path.join(paths.root, `diff-${id.slice(0, 8)}`)
  const api = path.join(dir, 'api')
  cloneOf(api, { 'src/routes/orders.ts': ORDERS, 'src/legacy.ts': 'export const legacy = 1\n' })
  git(api, 'switch', '-q', '-c', 'feat/cursor')
  write(path.join(api, 'src/routes/orders.ts'), CURSOR)
  git(api, 'commit', '-q', '-am', 'cursor')
  fs.rmSync(path.join(api, 'src/legacy.ts'))
  write(path.join(api, 'test/orders.test.ts'), "import { describe } from 'vitest'\ndescribe('GET /orders')\n")
  write(path.join(api, 'dump.log'), 'x\n'.repeat(4000))
  for (let n = 0; n < (seed.extra ?? 0); n += 1) {
    write(path.join(api, 'gen', `file-${String(n).padStart(3, '0')}.ts`), `export const n = ${String(n)}\n`)
  }
  cloneOf(path.join(dir, 'web'), { 'index.html': '<p>hi</p>\n' })
  const db = openSeedDb()
  await db.idleTask(id, title, dir, new Date(Date.now() - 60_000).toISOString())
  await db.close()
  return { id, title, dir }
}

/** The Diff tab's list of changed files, and one row of it by path. */
export const changedFiles = (page: Page) => agentPanel(page).getByRole('list', { name: 'Changed files' })
export const changedFile = (page: Page, file: string) =>
  changedFiles(page).getByRole('button', { name: new RegExp(`^${file.replaceAll('.', '\\.')},`, 'u') })

/** The picked file's diff card. */
export const diffCard = (page: Page, file: string) => agentPanel(page).getByRole('region', { name: `Diff of ${file}` })
