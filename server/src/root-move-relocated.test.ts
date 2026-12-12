import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME } from './config.js'
import { operatorChecks } from './root-move-operator.js'
import { planRootMove } from './root-move-plan.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { removeTaskSandbox } from './task-sandbox.js'
import { entry, nestedAgent } from './test-agent-shapes.js'
import { reload, write } from './test-old-agent.js'

const projects = path.join(CLAUDE_HOME, 'projects')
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

describe('a session Seti filed under the subfolder the agent works in, begun in its parent', () => {
  it('moves to the slug of the new working directory, passes verify there and undoes', async () => {
    const agent = await nestedAgent('Relocated session')
    const file = path.join(projects, projectSlug(agent.cwd), `${agent.sessionId}.jsonl`)
    const text = `${entry(agent.work, 'begun in the folder')}${entry(agent.cwd, 'carried on below')}`
    write(file, text)
    const { plan } = await planRootMove(await reload(agent.task.id))
    expect(plan?.kind).toBe('nested cwd + relocated session')
    const [ready] = await operatorChecks(agent.task.id)
    expect(ready).toMatchObject({ state: 'ready', kind: 'nested cwd + relocated session', kind_verified: false })

    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const task = await reload(agent.task.id)
    const moved = path.join(projects, projectSlug(task.cwd), `${agent.sessionId}.jsonl`)
    expect(task.cwd).toBe(path.join(task.root ?? '', 'rw', 'work', 'service'))
    expect(fs.readFileSync(moved, 'utf8')).toBe(text)
    expect(fs.existsSync(path.dirname(file))).toBe(false)

    const checks = await verifyRootMove(task.id)
    await removeTaskSandbox(task.id)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    expect(checks.some((each) => each.check.startsWith(`session ${moved} (`))).toBe(true)
    if (bwrap) {
      expect(checks.map((each) => each.check)).toContainEqual(`a turn starts in ${task.cwd}`)
    }
    const [verified] = await operatorChecks(task.id)
    expect(verified).toMatchObject({ state: 'moved', verified: true, kind_verified: true })

    expect(await undoRootMove(task.id)).toMatchObject({ undone: true })
    expect(fs.readFileSync(file, 'utf8')).toBe(text)
    expect(fs.existsSync(path.dirname(moved))).toBe(false)
    expect((await reload(task.id)).cwd).toBe(agent.cwd)
  }, 120_000)
})
