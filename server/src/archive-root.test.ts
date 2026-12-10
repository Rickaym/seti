import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { agentPaths } from './agent-paths.js'
import { createAgentRoot, rootWorkFolder } from './agent-root.js'
import { bundleDir, bundleTaskFiles, removeTaskFolders } from './archive-files.js'
import { archiveTask, unarchiveTask } from './archive.js'
import { AGENTS_ROOT } from './config.js'
import { tasks } from './db.js'
import { sandboxContext } from './session-options.js'
import { agentRoots } from './store/agent-roots.js'
import { sandboxPolicy } from './store/sandbox.js'
import { workspaceOwner } from './task-files-list.js'
import { fileRules, pathProblem, taskRoots } from './task-files.js'

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** A new agent with a root holding work, dependencies, a document and its home's caches. */
async function rootedTask(title: string): Promise<Task> {
  const id = randomUUID()
  const root = createAgentRoot(id)
  await tasks.insert({ id, title, repo_id: null, cwd: rootWorkFolder(root), worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  write(path.join(task.cwd, 'notes.md'), '# notes\n')
  write(path.join(task.cwd, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1\n')
  write(path.join(agentPaths(task).files, 'report.md'), 'report\n')
  write(path.join(agentPaths(task).home, '.cache', 'uv', 'blob'), 'cache\n')
  return task
}

describe("a rooted agent's Files view", () => {
  it('shows Folder and Files, keeps the workspace root id, and serves nothing else of the root', async () => {
    const task = await rootedTask('Files roots')
    const rules = fileRules(task, await sandboxPolicy.get(), sandboxContext())
    const roots = taskRoots(task, rules)
    expect(roots.map((root) => [root.id, root.label, root.path])).toEqual([
      ['cwd', 'Folder', task.cwd],
      ['workspace', 'Files', agentPaths(task).files],
    ])
    expect(roots.every((root) => root.exists)).toBe(true)
    const own = agentPaths(task)
    expect(pathProblem(fs.realpathSync(path.join(task.cwd, 'notes.md')), rules)).toBeNull()
    for (const dir of [own.secrets, own.run, own.ssh]) {
      expect(pathProblem(fs.realpathSync(dir), rules)).toMatch(/Seti's own data/)
    }
  })

  it('shows Folder beside the clone it moved into, and nothing once the folder is swapped', async () => {
    const task = await rootedTask('Moved roots')
    const clone = path.join(task.cwd, 'app')
    fs.mkdirSync(clone)
    const moved = { ...task, cwd: clone, dirs: [task.cwd] }
    const rules = fileRules(moved, await sandboxPolicy.get(), sandboxContext())
    expect(taskRoots(moved, rules).map((root) => [root.id, root.label])).toEqual([
      ['cwd', 'app'],
      ['folder', 'Folder'],
      [expect.stringMatching(/^dir-/), 'work'],
      ['workspace', 'Files'],
    ])
    const tmp = agentPaths(task).tmp
    fs.rmSync(tmp, { recursive: true })
    fs.symlinkSync(os.tmpdir(), tmp)
    expect(taskRoots(task, rules).map((root) => root.id)).toEqual(['workspace'])
  })

  it("finds the agent whose files folder a path names, as the EA's $SETI_WORKSPACE paths do", async () => {
    const task = await rootedTask('Owner')
    expect(workspaceOwner(path.join(agentPaths(task).files, 'report.md'), os.homedir())).toBe(task.id)
    expect(workspaceOwner(path.join(task.cwd, 'notes.md'), os.homedir())).toBeNull()
  })
})

describe('archiving a rooted agent', () => {
  it('packs its work and files, leaves out home and tmp, removes the root, and restores both', async () => {
    const task = await rootedTask('Packed root')
    const root = task.root ?? ''
    await archiveTask(task.id, { actor: 'user', removeWorktree: false })
    const files = await bundleTaskFiles(task.id)
    expect(files?.state).toBe('bundled')
    expect(files?.folders.map((folder) => folder.dir)).toEqual(
      expect.arrayContaining([agentPaths(task).files, task.cwd]),
    )
    expect(files?.folders).toHaveLength(2)
    expect(fs.existsSync(root)).toBe(false)

    await unarchiveTask(task.id)
    expect(fs.readFileSync(path.join(task.cwd, 'notes.md'), 'utf8')).toBe('# notes\n')
    expect(fs.readFileSync(path.join(agentPaths(task).files, 'report.md'), 'utf8')).toBe('report\n')
    expect(fs.existsSync(path.join(task.cwd, 'node_modules'))).toBe(false)
    expect(fs.existsSync(path.join(agentPaths(task).home, '.cache'))).toBe(false)
    expect(fs.lstatSync(path.join(root, 'rw', 'tmp')).isDirectory()).toBe(true)
    expect(fs.existsSync(bundleDir(task.id))).toBe(false)
  })

  it('keeps the root when the agent swapped a folder of it for a link', async () => {
    const task = await rootedTask('Swapped root')
    const home = agentPaths(task).home
    fs.renameSync(home, `${home}.aside`)
    fs.symlinkSync(os.tmpdir(), home)
    await archiveTask(task.id, { actor: 'user', removeWorktree: false })
    const files = await bundleTaskFiles(task.id)
    expect(files).toMatchObject({ state: 'pending', reason: `${home} is not a plain folder` })
    expect(fs.existsSync(task.root ?? '')).toBe(true)
  })
})

describe('deleting a rooted agent', () => {
  it('removes its whole root and nothing beside it', async () => {
    const task = await rootedTask('Deleted root')
    const neighbour = await rootedTask('Neighbour')
    expect(await removeTaskFolders(task)).toEqual([])
    expect(fs.existsSync(task.root ?? '')).toBe(false)
    expect(fs.existsSync(neighbour.root ?? '')).toBe(true)
    expect(fs.readdirSync(AGENTS_ROOT)).toContain(neighbour.id)
  })
})
