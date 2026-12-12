import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { findBinary } from './binaries.js'
import { sandboxFor } from './launch-plan.js'
import { inSandboxChecks, runInSandbox } from './root-move-verify-sandbox.js'
import { moveIntoRoot } from './root-move.js'
import { sdkClaude } from './runtimes/claude/bin.js'
import { sandboxContext } from './session-options.js'
import { setSharing } from './shares.js'
import { removeTaskSandbox } from './task-sandbox.js'
import { oldAgent, reload, write } from './test-old-agent.js'

const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()

beforeAll(async () => {
  await setSharing(true)
})

/** Runs a shell script in the agent's own sandbox, as its next turn would get it; its output. */
async function inSandbox(taskId: string, script: string): Promise<string> {
  const sandbox = await sandboxFor(await reload(taskId))
  if (sandbox === null) {
    throw new Error('the agent runs without a sandbox')
  }
  const child = sandbox.spawn('sh', ['-c', script], { stdin: 'ignore' })
  let out = ''
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()))
  child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
  await new Promise((resolve) => child.on('exit', resolve))
  return out
}

describe.skipIf(!bwrap)("a moved agent's old paths inside its own sandbox", () => {
  it('run its venv, its home tool and git through the old paths, and hard links still work', async () => {
    const agent = await oldAgent('In the sandbox')
    const oldHome = sandboxContext().home
    const tool = path.join(agent.sandbox, 'home', '.local', 'share', 'mytool', 'bin', 'python')
    write(tool, '#!/bin/sh\necho "home tool ok"\n', 0o755)
    write(
      path.join(agent.sandbox, 'home', 'tools', 'run'),
      `#!${path.join(oldHome, '.local/share/mytool/bin/python')}\n`,
      0o755,
    )
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const task = await reload(agent.task.id)
    const work = path.join(task.root ?? '', 'rw', 'work')
    const out = await inSandbox(
      task.id,
      [
        `"${agent.work}/widget/.venv/bin/tool"`,
        `"${oldHome}/tools/run"`,
        `cd "${agent.work}" && echo "cd $(pwd -P)"`,
        `git -C "${agent.work}/widget-fix" rev-parse --abbrev-ref HEAD`,
        `git -C "${agent.work}/widget" worktree list --porcelain | grep -c prunable || true`,
        `ln "$HOME/.cache/uv/wheel.bin" "${work}/linked.bin" && echo "new link ok"`,
        `ln "${oldHome}/.cache/uv/wheel.bin" "${agent.work}/old-linked.bin" && echo "old link ok"`,
        `cat "${agent.workspace}/report.md" | head -1`,
        'echo "home $HOME"',
      ].join('\n'),
    )
    expect(out.split('\n')).toEqual([
      expect.stringContaining('venv ok'),
      'home tool ok',
      `cd ${work}`,
      'fix',
      '0',
      'new link ok',
      'old link ok',
      '# Report',
      `home ${path.join(task.root ?? '', 'rw', 'home')}`,
      '',
    ])
    await removeTaskSandbox(task.id)
  }, 120_000)

  const program = sdkClaude()
  const underHome = program?.startsWith(`${sandboxContext().home}${path.sep}`)

  it.skipIf(underHome !== true)(
    "starts a turn's program when its old home held that program's mount point",
    async () => {
      const agent = await oldAgent('Mount point left behind')
      const stub = path.join(agent.sandbox, 'home', path.relative(sandboxContext().home, program ?? ''))
      write(stub, '')
      write(path.join(agent.sandbox, 'home', 'notes', 'todo.md'), '# Todo\n')
      expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
      const task = await reload(agent.task.id)
      const pathEnv = process.env.PATH ?? ''
      // A PATH folder in the checkout, such as node_modules/.bin, would keep the stub unlinked anyway
      process.env.PATH = pathEnv
        .split(path.delimiter)
        .filter((dir) => !dir.startsWith(`${sandboxContext().home}${path.sep}`))
        .join(path.delimiter)
      try {
        const checks = await inSandboxChecks(task, {
          manifest: null,
          movedFrom: null,
          run: runInSandbox,
          sandboxed: true,
        })
        expect(checks.filter((each) => each.problem !== null)).toEqual([])
        expect(checks[0]?.check).toContain(program ?? '')
        expect(await inSandbox(task.id, `cat "${sandboxContext().home}/notes/todo.md"`)).toBe('# Todo\n')
      } finally {
        process.env.PATH = pathEnv
        await removeTaskSandbox(task.id)
      }
    },
    120_000,
  )
})
