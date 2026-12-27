import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { bundleDir, bundleTaskFiles } from './archive-files.js'
import { archiveTask, unarchiveTask } from './archive.js'
import { tasks } from './db.js'
import { taskArchives } from './store/archive.js'
import { createScratchDir } from './task-location.js'
import { workspaceDir } from './workspace/dir.js'

function git(cwd: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  return execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], { cwd, stdio: 'pipe' })
    .toString()
    .trim()
}

function write(file: string, text = 'x'): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

/** A repository at `dir` that ignores `ignored`, with one commit. */
function repo(dir: string, ignored: string): string {
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '--initial-branch=main')
  write(path.join(dir, '.gitignore'), ignored)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'seed')
  return dir
}

async function scratchTask(title: string): Promise<{ task: Task; scratch: string }> {
  const id = randomUUID()
  const scratch = createScratchDir(id, title)
  await tasks.insert({ id, title, repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task not inserted')
  }
  return { task, scratch }
}

const filesIn = (dir: string): string[] =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .toSorted((a, b) => a.localeCompare(b))

async function archive(task: Task) {
  await archiveTask(task.id, { actor: 'user', removeWorktree: false })
  return bundleTaskFiles(task.id)
}

/** Archives the task, restores it, and answers which files in its folder did not come back. */
async function lostBy(task: Task, scratch: string): Promise<string[]> {
  const before = filesIn(scratch)
  expect(await archive(task)).toMatchObject({ state: 'bundled', reason: null })
  expect(fs.existsSync(scratch)).toBe(false)
  await unarchiveTask(task.id)
  const after = new Set(filesIn(scratch))
  return before.filter((file) => !after.has(file))
}

describe('what an archive keeps', () => {
  it('keeps build, dist, target and coverage folders no repository ignores', async () => {
    const { task, scratch } = await scratchTask('Loose sources')
    write(path.join(scratch, 'build', 'deploy.sh'), 'echo deploy\n')
    write(path.join(scratch, 'build', 'node_modules', 'dep', 'index.js'))
    write(path.join(scratch, 'notes', 'coverage', 'plan.md'))
    const app = repo(path.join(scratch, 'app'), 'coverage/\n')
    write(path.join(app, 'dist', 'by-hand.js'))
    write(path.join(app, 'target'), 'a plain file')
    write(path.join(workspaceDir(task.id), 'build', 'report.md'), 'report\n')

    expect(await lostBy(task, scratch)).toEqual(['build/node_modules/dep/index.js'])
    expect(fs.readFileSync(path.join(scratch, 'build', 'deploy.sh'), 'utf8')).toBe('echo deploy\n')
    expect(fs.readFileSync(path.join(workspaceDir(task.id), 'build', 'report.md'), 'utf8')).toBe('report\n')
  })

  it('leaves out build output git ignores, in clones, worktrees and submodules', async () => {
    const { task, scratch } = await scratchTask('Ignored output')
    const app = repo(path.join(scratch, 'app'), 'dist/\nbuild/\n')
    git(app, 'worktree', 'add', '-q', '-b', 'side', path.join(scratch, 'side'))
    git(app, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', app, 'sub')
    for (const top of ['app', 'side', 'app/sub']) {
      write(path.join(scratch, top, 'packages', 'ui kit [1]', 'dist', 'out.js'))
      write(path.join(scratch, top, 'build', 'out.js'))
    }

    expect(await lostBy(task, scratch)).toEqual([
      'app/build/out.js',
      'app/packages/ui kit [1]/dist/out.js',
      'app/sub/build/out.js',
      'app/sub/packages/ui kit [1]/dist/out.js',
      'side/build/out.js',
      'side/packages/ui kit [1]/dist/out.js',
    ])
  })

  it('keeps branches named like build output, in a clone and in a bare repository', async () => {
    const { task, scratch } = await scratchTask('Branch names')
    const app = repo(path.join(scratch, 'app'), 'build\nnode_modules\n')
    const bare = path.join(app, 'fixtures', 'origin.git')
    for (const branch of ['build', 'dist/next', 'node_modules/patch']) {
      git(app, 'branch', branch)
    }
    git(app, 'clone', '-q', '--bare', app, bare)
    git(bare, 'pack-refs', '--all')
    git(bare, 'branch', 'node_modules/loose', 'main')
    git(bare, 'branch', 'build-x/build/loose', 'main')

    expect(await lostBy(task, scratch)).toEqual([])
    expect(git(app, 'branch', '--format=%(refname:short)').split('\n')).toEqual([
      'build',
      'dist/next',
      'main',
      'node_modules/patch',
    ])
    git(bare, 'rev-parse', '--verify', 'node_modules/loose')
  })

  it('keeps files, symlinks and unmarked venv folders that carry a dependency folder name', async () => {
    const { task, scratch } = await scratchTask('Plain names')
    write(path.join(scratch, 'shared', 'lib.js'))
    fs.symlinkSync('shared', path.join(scratch, 'node_modules'))
    write(path.join(scratch, 'conf', '.npm'), 'a plain file')
    write(path.join(scratch, 'venv', 'notes.md'))
    write(path.join(scratch, 'py', '.venv', 'pyvenv.cfg'))

    expect(await lostBy(task, scratch)).toEqual(['py/.venv/pyvenv.cfg'])
    expect(fs.readlinkSync(path.join(scratch, 'node_modules'))).toBe('shared')
  })

  it('keeps dependencies git tracks, output below an ignored folder and unsaved nested clones', async () => {
    const { task, scratch } = await scratchTask('Nested work')
    const app = repo(path.join(scratch, 'app'), 'build/\n.scratch/\n')
    write(path.join(app, 'vendor', 'node_modules', 'kept.js'))
    git(app, 'add', '-A')
    write(path.join(app, '.scratch', 'build', 'by-hand.sh'))
    repo(path.join(app, 'build', 'plugin'), '')
    write(path.join(app, 'lib', 'build', 'out.js'))

    expect(await lostBy(task, scratch)).toEqual(['app/lib/build/out.js'])
  })

  it('keeps everything a repository holds when git cannot read it', async () => {
    const { task, scratch } = await scratchTask('Broken git')
    const app = repo(path.join(scratch, 'app'), 'dist/\n')
    write(path.join(app, 'dist', 'out.js'))
    write(path.join(app, 'node_modules', 'dep.js'))
    write(path.join(app, '.git', 'HEAD'), 'nonsense')

    expect(await lostBy(task, scratch)).toEqual([])
  })

  it('packs names with spaces, newlines, quotes, backslashes, glob characters and odd bytes', async () => {
    const { task, scratch } = await scratchTask('Odd names')
    const app = repo(path.join(scratch, 'app'), 'dist/\n')
    const odd = [' lead', 'new\nline', 'tab\t"q"', String.raw`back\slash\n`, '*', '[ab]', ':!x', '-dash', 'b\u00FCro']
    for (const name of odd) {
      write(path.join(app, name, 'build', name))
      write(path.join(app, name, 'dist', name))
      write(path.join(app, name, 'node_modules', name))
    }
    fs.writeFileSync(Buffer.from(`${scratch}/raw\xFF`, 'latin1'), 'x')
    const before = filesIn(scratch).filter((file) => !file.includes('/dist/') && !file.includes('/node_modules/'))

    const lost = await lostBy(task, scratch)

    expect(lost.filter((file) => before.includes(file))).toEqual([])
    expect(lost).toEqual(expect.arrayContaining(['app/*/dist/*', 'app/[ab]/dist/[ab]', 'app/*/node_modules/*']))
    expect(fs.existsSync(path.join(app, '-dash', 'dist'))).toBe(false)
  })
})

describe('a bundle an earlier try left', () => {
  /** Archives the task, puts its folder back, and swaps the bundle for one without `gone`. */
  async function leftBundle(title: string, gone: string) {
    const { task, scratch } = await scratchTask(title)
    write(path.join(scratch, 'build', 'deploy.sh'), 'echo deploy\n')
    write(path.join(scratch, 'notes.md'))
    write(path.join(workspaceDir(task.id), 'note.md'))
    const copy = `${scratch}.copy`
    fs.cpSync(scratch, copy, { recursive: true })
    const files = await archive(task)
    const dir = bundleDir(task.id)
    const bundle = path.join(dir, fs.readdirSync(dir).find((name) => name.endsWith('.tar.zst')) ?? '')
    const base = path.dirname(scratch)
    fs.renameSync(copy, scratch)
    write(path.join(workspaceDir(task.id), 'note.md'))
    const members = ['-C', base, path.basename(scratch), '-C', path.dirname(workspaceDir(task.id)), task.id]
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the tar on PATH like the server
    execFileSync('tar', ['-c', '--zstd', '-f', bundle, `--exclude=${gone}`, ...members])
    if (files !== null) {
      await taskArchives.setFiles(task.id, { ...files, state: 'pending' })
    }
    return { task, scratch, bundle }
  }

  it('is packed again when it lacks a deeper path, so the restore brings that back', async () => {
    const { task, scratch } = await leftBundle('Left short', 'build')

    expect(await bundleTaskFiles(task.id)).toMatchObject({ state: 'bundled', reason: null })
    expect(fs.existsSync(scratch)).toBe(false)
    await unarchiveTask(task.id)

    expect(fs.readFileSync(path.join(scratch, 'build', 'deploy.sh'), 'utf8')).toBe('echo deploy\n')
  })

  it('keeps the folder it lacks something of when its other folder is gone already', async () => {
    const { task, scratch, bundle } = await leftBundle('Left half', 'build')
    fs.rmSync(workspaceDir(task.id), { recursive: true })

    const files = await bundleTaskFiles(task.id)

    expect(files).toMatchObject({ state: 'pending', reason: expect.stringContaining('/build') as string })
    expect(fs.existsSync(path.join(scratch, 'build', 'deploy.sh'))).toBe(true)
    expect(fs.existsSync(bundle)).toBe(true)
  })

  it('is finished when it holds all, also after a removal that stopped halfway', async () => {
    const { task, scratch } = await leftBundle('Left whole', 'nothing')
    fs.rmSync(path.join(scratch, 'notes.md'))

    expect(await bundleTaskFiles(task.id)).toMatchObject({ state: 'bundled', reason: null })
    await unarchiveTask(task.id)

    expect(filesIn(scratch)).toEqual(['build/deploy.sh', 'notes.md'])
  })
})
