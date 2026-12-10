import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPaths } from './agent-paths.js'
import { createAgentRoot, rootWorkFolder } from './agent-root.js'
import { findBinary } from './binaries.js'
import { AGENTS_ROOT, CLAUDE_HOME } from './config.js'
import { tasks } from './db.js'
import { sandboxPlanFor } from './launch-plan.js'
import './runner.js'
import { sandboxContext } from './session-options.js'
import { agentRoots } from './store/agent-roots.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox } from './task-sandbox.js'

/**
 * Roots and the fake home outside /tmp, where the sandbox links /tmp into the agent's own folder;
 * a folder mounted under /tmp would leave no room for that link.
 */
const outside = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const base = nodePath.join((await import('node:os')).homedir(), '.cache')
  nodeFs.mkdirSync(base, { recursive: true })
  const dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(base, 'seti-root-test-')))
  process.env.SETI_AGENTS_ROOT = nodePath.join(dir, 'agents')
  return dir
})

const available = (() => {
  try {
    findBinary('bwrap')
    findBinary('socat')
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

/** Starts a rooted agent with a fresh root, as startTask does, without running a turn. */
async function rootedAgent(id: string): Promise<Task> {
  const root = createAgentRoot(id)
  await tasks.insert({ id, title: id, repo_id: null, cwd: rootWorkFolder(root), worktree: false, pr_urls: [] })
  await agentRoots.set(id, root)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('Task was not stored')
  }
  return task
}

describe.skipIf(!available)("a rooted agent's sandbox", () => {
  const home = path.join(outside, 'home')
  let task: Task
  let other: Task

  async function inSandbox(agent: Task, script: string): Promise<{ code: number | null; out: string }> {
    const ctx = { ...sandboxContext(), home }
    const plan = await sandboxPlanFor(agent, await sandboxPolicy.get(), 'claude')
    const sandbox = await taskSandbox(agent, { ctx, plan })
    const child = sandbox.spawn('/bin/bash', ['-c', script], { stdin: 'ignore' })
    let out = ''
    child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))
    return { code, out }
  }

  beforeAll(async () => {
    fs.mkdirSync(path.join(home, '.rustup', 'toolchains'), { recursive: true })
    fs.mkdirSync(path.join(home, '.cache', 'uv'), { recursive: true })
    fs.writeFileSync(path.join(home, '.cache', 'uv', 'shared.txt'), 'shared\n')
    fs.mkdirSync(CLAUDE_HOME, { recursive: true })
    fs.writeFileSync(path.join(CLAUDE_HOME, 'settings.json'), '{}')
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    task = await rootedAgent(`root-${String(Date.now())}`)
    other = await rootedAgent(`other-${String(Date.now())}`)
    fs.writeFileSync(path.join(agentPaths(other).files, 'notes.md'), 'theirs\n')
    fs.writeFileSync(path.join(agentPaths(task).secrets, 'TOKEN'), 'secret\n')
  })

  afterAll(async () => {
    await removeTaskSandbox(task.id)
    await removeTaskSandbox(other.id)
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('works in its working folder with $HOME and /tmp in the one writable folder', async () => {
    const rw = path.dirname(task.cwd)
    const script = [
      'echo "home=$HOME"',
      'echo "cwd=$(pwd -P)"',
      'echo "tmp=$(readlink /tmp)"',
      'echo "pnpm=${PNPM_HOME:-none}"',
      'mkdir -p ~/.cache/tool && echo blob > ~/.cache/tool/blob && ln ~/.cache/tool/blob linked && echo home-linked',
      'echo t > /tmp/t && ln /tmp/t linked-tmp && echo tmp-linked',
      'true',
    ].join('\n')
    const { code, out } = await inSandbox(task, script)
    expect(out).toContain(`home=${path.join(rw, 'home')}\n`)
    expect(out).toContain(`cwd=${task.cwd}\n`)
    expect(out).toContain(`tmp=${path.join(rw, 'tmp')}\n`)
    expect(out).toContain('pnpm=none\n')
    expect(out).toContain('home-linked')
    expect(out).toContain('tmp-linked')
    expect(code).toBe(0)
    expect(fs.statSync(path.join(task.cwd, 'linked')).nlink).toBe(2)
  })

  it('shows its toolchains read-only in both homes and no shared cache', async () => {
    const own = agentPaths(task).home
    const script = [
      `test -d '${path.join(home, '.rustup', 'toolchains')}' && echo host-path`,
      `test -d '${path.join(own, '.rustup', 'toolchains')}' && echo own-home`,
      `touch '${path.join(own, '.rustup', 'planted')}' 2>/dev/null && echo WROTE-TOOLCHAIN`,
      `test -e '${path.join(home, '.cache', 'uv', 'shared.txt')}' && echo SHARED-CACHE`,
      'true',
    ].join('\n')
    const { code, out } = await inSandbox(task, script)
    expect(out).toContain('host-path')
    expect(out).toContain('own-home')
    expect(out).not.toContain('WROTE-TOOLCHAIN')
    expect(out).not.toContain('SHARED-CACHE')
    expect(code).toBe(0)
  })

  it("never shows its root, its secrets or another agent's root", async () => {
    const root = agentPaths(task)
    const script = [
      `echo "root=$(ls -A '${root.root ?? ''}' | tr '\\n' ' ')"`,
      `test -e '${root.secrets}' && echo SECRETS`,
      `test -e '${agentPaths(other).files}/notes.md' && echo OTHER`,
      `echo "agents=$(ls -A '${AGENTS_ROOT}' | tr '\\n' ' ')"`,
      `touch '${root.files}/mine.md' && echo files-writable`,
      'true',
    ].join('\n')
    const { code, out } = await inSandbox(task, script)
    expect(out).toContain('root=files rw \n')
    expect(out).toContain(`agents=${task.id} \n`)
    expect(out).not.toContain('SECRETS')
    expect(out).not.toContain('OTHER')
    expect(out).toContain('files-writable')
    expect(code).toBe(0)
  })

  it('refuses to start once the agent swapped its home, /tmp or working folder for a link', async () => {
    const tmp = agentPaths(task).tmp
    fs.renameSync(tmp, `${tmp}.aside`)
    fs.symlinkSync(home, tmp)
    try {
      await expect(inSandbox(task, 'true')).rejects.toThrow(`${tmp} is not a plain folder`)
    } finally {
      fs.rmSync(tmp)
      fs.renameSync(`${tmp}.aside`, tmp)
    }
    expect((await inSandbox(task, 'true')).code).toBe(0)
  })
})
