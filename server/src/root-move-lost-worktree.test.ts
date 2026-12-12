import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { operatorChecks } from './root-move-operator.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { setSharing } from './shares.js'
import { ageAll, git, listing, oldAgent, reload } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

const sandboxOk = async () => Promise.resolve(null)

/** Where a path of the agent's old working folder lies in its root after the move. */
const movedTo = (root: string, work: string, at: string) => path.join(root, 'rw', 'work', path.relative(work, at))

describe('a worktree whose folder was gone before the move', () => {
  it('is named by the plan, moves, verifies and undoes beside a live one, and is never pruned', async () => {
    const agent = await oldAgent('Gone before')
    const gone = path.join(agent.work, 'widget-gone')
    git(agent.clone, 'worktree', 'add', '-q', gone, '-b', 'gone')
    fs.rmSync(gone, { recursive: true })
    const record = path.join(agent.clone, '.git', 'worktrees', 'widget-gone')
    await ageAll()
    const [plan] = await operatorChecks(agent.task.id, true)
    expect(plan?.lost_worktrees).toEqual([{ checkout: agent.clone, worktrees: [gone] }])
    const [summary] = await operatorChecks(agent.task.id)
    expect(summary?.lost_worktrees).toBeNull()
    const before = await listing()

    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    const checks = await verifyRootMove(agent.task.id, sandboxOk)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    const clone = movedTo(root, agent.work, agent.clone)
    expect(checks).toContainEqual({
      check: `worktree ${movedTo(root, agent.work, gone)} of ${clone}`,
      problem: null,
      note: 'its folder was gone before the move',
    })
    expect(fs.existsSync(movedTo(root, agent.work, record))).toBe(true)

    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    expect(fs.existsSync(record)).toBe(true)
    expect(await listing()).toEqual(before)
  }, 120_000)

  it('still fails verify for a worktree that was there before the move and is lost after it', async () => {
    const agent = await oldAgent('Lost after')
    const gone = path.join(agent.work, 'widget-gone')
    git(agent.clone, 'worktree', 'add', '-q', gone, '-b', 'gone')
    fs.rmSync(gone, { recursive: true })
    await ageAll()
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    const live = movedTo(root, agent.work, agent.worktree)
    fs.rmSync(live, { recursive: true })
    const problems = (await verifyRootMove(agent.task.id, sandboxOk)).filter((each) => each.problem !== null)
    expect(problems).toContainEqual({
      check: `git in ${movedTo(root, agent.work, agent.clone)}`,
      problem: `git lost the worktree ${live}`,
    })
  }, 120_000)
})
