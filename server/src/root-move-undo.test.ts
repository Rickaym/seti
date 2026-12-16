import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { sql } from './db.js'
import { planRootMove } from './root-move-plan.js'
import { moveIntoRoot } from './root-move.js'
import { setSharing } from './shares.js'
import { auditEvents } from './store/audit.js'
import { rootMoves } from './store/root-moves.js'
import { shareRows } from './store/shares.js'
import { movesAllowed } from './sweeps/root-moves.js'
import { ageAll, listing, oldAgent, reload, type OldAgent } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

const sharePaths = async (taskId: string) =>
  (await shareRows.list())
    .filter((share) => share.task_id === taskId)
    .map((share) => `${share.root}:${share.real_path}`)
    .toSorted((a, b) => a.localeCompare(b, 'en'))

/** Everything a move could change: the folders on disk, the task's row, its shares and records. */
async function stateOf(agent: OldAgent) {
  return {
    files: await listing(),
    task: await reload(agent.task.id),
    shares: await sharePaths(agent.task.id),
    record: await rootMoves.get(agent.task.id),
  }
}

const failAt = (at: number) => (index: number) => {
  if (index === at) {
    throw new Error(`a failure at change ${String(at)}`)
  }
}

describe('a move that fails takes every change back', () => {
  it('leaves the agent exactly as it was, whichever change fails, and moves it afterwards', async () => {
    const agent = await oldAgent('Undo each')
    const { plan } = await planRootMove(agent.task)
    const changes = (plan?.steps.length ?? 0) + 2
    expect(changes).toBeGreaterThan(15)
    for (let at = 0; at < changes; at += 1) {
      await ageAll()
      const before = await stateOf(agent)
      const outcome = await moveIntoRoot(agent.task.id, { before: failAt(at) })
      expect(outcome, `change ${String(at)}`).toMatchObject({ moved: false, lasting: false })
      expect(await stateOf(agent), `change ${String(at)}`).toEqual(before)
    }
    const event = await auditEvents.latest('task.root_move_failed')
    expect(event?.detail).toMatchObject({ failed: `recorded ${String(plan?.root)} as the agent's root` })
    await ageAll()
    expect(await moveIntoRoot(agent.task.id)).toMatchObject({ moved: true })
  }, 300_000)

  it('takes back rewritten git pointers when git loses a worktree during the move, and the folders', async () => {
    const agent = await oldAgent('Lost worktree')
    const hidden = `${agent.work}-hidden`
    await ageAll()
    const before = await stateOf(agent)
    const hide = async (_index: number, what: string) => {
      if (what.startsWith('repaired the git checkouts')) {
        const root = (await rootMoves.get(agent.task.id))?.root ?? ''
        fs.renameSync(path.join(root, 'rw', 'work', path.basename(agent.worktree)), hidden)
      }
    }
    const outcome = await moveIntoRoot(agent.task.id, { before: hide })
    expect(outcome).toMatchObject({ moved: false, lasting: false })
    expect(outcome.moved ? '' : outcome.reason).toContain('git lost the worktree')
    fs.renameSync(hidden, agent.worktree)
    expect(await stateOf(agent)).toEqual(before)
  })

  it('rolls the database back when recording the move fails, and the folders with it', async () => {
    const agent = await oldAgent('Record fails')
    await sql`INSERT INTO agent_root_move (task_id, state, root, at, links)
      VALUES (${agent.task.id}, 'moved', '/elsewhere', '2026-01-01T00:00:00.000Z', '[]'::jsonb)`
    await ageAll()
    const before = await stateOf(agent)
    const outcome = await moveIntoRoot(agent.task.id)
    expect(outcome).toMatchObject({ moved: false, lasting: false })
    expect(await stateOf(agent)).toEqual(before)
    await sql`DELETE FROM agent_root_move WHERE task_id = ${agent.task.id}`
  })

  it('records a move it could not take back as stuck, which stops every further move', async () => {
    const agent = await oldAgent('Stuck')
    const { plan } = await planRootMove(agent.task)
    const linkAt = plan?.steps.findIndex((step) => step.kind === 'link') ?? -1
    expect(linkAt).toBeGreaterThan(0)
    await ageAll()
    const before = (index: number) => {
      if (index === linkAt) {
        fs.mkdirSync(agent.work)
        throw new Error('a failure after the work folder moved')
      }
    }
    const outcome = await moveIntoRoot(agent.task.id, { before })
    expect(outcome).toMatchObject({ moved: false, lasting: true })
    expect(await rootMoves.get(agent.task.id)).toMatchObject({ state: 'stuck' })
    expect(movesAllowed(await rootMoves.all())).toBe(0)
    const detail = (await auditEvents.latest('task.root_move_failed'))?.detail as { undo_failures: string[] }
    expect(detail.undo_failures.some((failure) => failure.includes(`${agent.work} exists again`))).toBe(true)
    expect((await reload(agent.task.id)).root).toBeNull()
  })
})
