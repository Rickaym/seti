import fs from 'node:fs'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPaths } from './agent-paths.js'
import { createAgentRoot, rootWorkFolder } from './agent-root.js'
import { saveTerminalFolders } from './agent-terminal-files.js'
import { CLAUDE_HOME } from './config.js'
import { tasks } from './db.js'
import { launchPlan } from './launch-plan.js'
import './runner.js'
import type * as SessionOptions from './session-options.js'
import { sandboxContext } from './session-options.js'
import { agentRoots } from './store/agent-roots.js'
import { sandboxPolicy } from './store/sandbox.js'
import { removeTaskSandbox, taskSandbox, type TaskSandbox } from './task-sandbox.js'
import { bwrapWorks, terminalHarness, TOOL, TOOL_FOLDERS, userTool } from './test-agent-terminal.js'

/** The user's home outside /tmp, with the agents root inside it as Seti's own home has it. */
const outside = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const base = nodePath.join((await import('node:os')).homedir(), '.cache')
  nodeFs.mkdirSync(base, { recursive: true })
  const dir = nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(base, 'srt-')))
  process.env.SETI_AGENTS_ROOT = nodePath.join(dir, 'h', '.a')
  return dir
})
const home = path.join(outside, 'h')

vi.mock('./session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home }) }
})

describe.skipIf(!bwrapWorks)("a rooted agent's terminal with the user's setup", () => {
  let task: Task
  let sandbox: TaskSandbox
  let work = ''
  const harness = () =>
    terminalHarness(
      () => sandbox,
      () => task,
      work,
    )

  beforeAll(async () => {
    userTool(home)
    fs.mkdirSync(CLAUDE_HOME, { recursive: true })
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    const id = `rt-${String(Date.now() % 1e6)}`
    const root = createAgentRoot(id)
    work = rootWorkFolder(root)
    await tasks.insert({ id, title: id, repo_id: null, cwd: work, worktree: false, pr_urls: [] })
    await agentRoots.set(id, root)
    const stored = await tasks.get(id)
    if (stored === undefined) {
      throw new Error('Task was not stored')
    }
    task = stored
    const plan = (await launchPlan(task)).sandbox
    if (plan === null) {
      throw new Error('the agent has no sandbox')
    }
    sandbox = await taskSandbox(task, { ctx: { ...sandboxContext(), home }, plan })
    saveTerminalFolders(TOOL_FOLDERS)
  })

  afterAll(async () => {
    saveTerminalFolders([])
    await removeTaskSandbox(task.id)
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it("starts in the user's home path, with the agent's home elsewhere", async () => {
    const old = agentPaths(task).home
    const out = await harness().inTerminal('/bin/bash', [
      'echo "home=$HOME"',
      `"$HOME/${TOOL}"`,
      'pwd',
      `env | grep -F "${old}" || echo no-old-home-$((1+1))`,
    ])
    expect(out).toContain(`home=${home}`)
    expect(out).toContain('no-old-home-2')
    expect(out).toContain('tool read: config-from-the-user')
    expect(out).toContain(work)
    const agent = await harness().inAgentShell(['-c', 'echo "agent-home=$HOME"'])
    expect(agent).not.toContain(`agent-home=${home}\n`)
  })

  it("keeps the user's tool and config while the agent moves its home away and plants its own", async () => {
    const before = await harness().inAgentShell(['-c', 'echo "$HOME"'])
    for (const out of await harness().swapWhileOpen()) {
      expect(out).toContain('tool read: config-from-the-user')
      expect(out).not.toMatch(/evil-(config|tool)/)
      expect(out).not.toContain(before.trim())
    }
    const moved = await harness().inAgentShell(['-c', 'test -d "$HOME.old" && echo home-moved'])
    expect(moved, 'the agent could move its own home, so the test covers that').toContain('home-moved')
  })
})
