import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { CLAUDE_HOME } from './config.js'
import { sql } from './db.js'
import { DAY_MS } from './dreams/idle.js'
import { movesAllowed } from './dreams/root-moves.js'
import { sweepRoots } from './dreams/root-sweep.js'
import { midMoveReason, refuseMidMove } from './root-move-guard.js'
import { operatorUndo } from './root-move-operator.js'
import { planRootMove } from './root-move-plan.js'
import { recoverRootMove, recoverRootMoves } from './root-move-recover.js'
import { undoRootMove } from './root-move-undo.js'
import { moveIntoRoot } from './root-move.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { shareRows } from './store/shares.js'
import { refreshBlocked } from './task-blocked.js'
import { ageAll, listing, oldAgent, reload, write, type OldAgent } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

const sharesOf = async (taskId: string) =>
  (await shareRows.list())
    .filter((share) => share.task_id === taskId)
    .map((share) => `${share.root}:${share.real_path}`)
    .toSorted((a, b) => a.localeCompare(b, 'en'))

async function stateOf(agent: OldAgent) {
  return { files: await listing(), task: await reload(agent.task.id), shares: await sharesOf(agent.task.id) }
}

/** Starts a move that stops for good before change `at`, as a killed process does; resolves there. */
async function killedAt(agent: OldAgent, at: number): Promise<void> {
  await new Promise<void>((reached) => {
    void moveIntoRoot(agent.task.id, {
      before: async (index) => {
        if (index === at) {
          reached()
          await new Promise(() => undefined)
        }
      },
    })
  })
}

describe('a move a stop cut off', () => {
  it('is taken back at start-up from its record, whichever change it stopped before', async () => {
    const first = await oldAgent('Killed 0')
    const changes = ((await planRootMove(first.task)).plan?.steps.length ?? 0) + 2
    expect(changes).toBeGreaterThan(15)
    for (let at = 0; at < changes; at += 1) {
      const agent = at === 0 ? first : await oldAgent(`Killed ${String(at)}`)
      await ageAll()
      const before = await stateOf(agent)
      await killedAt(agent, at)
      expect((await rootMoves.get(agent.task.id))?.state, `change ${String(at)}`).toBe('moving')
      expect(movesAllowed(await rootMoves.all())).toBe(0)
      expect(await recoverRootMoves(), `change ${String(at)}`).toContain(agent.task.id)
      expect(await stateOf(agent), `change ${String(at)}`).toEqual(before)
      expect((await rootMoves.get(agent.task.id))?.state).toBe('undone')
    }
  }, 600_000)

  it('recovers every cut-off move at start-up and leaves moved agents alone', async () => {
    const done = await oldAgent('Done')
    await ageAll()
    expect(await moveIntoRoot(done.task.id)).toMatchObject({ moved: true })
    const cut = await oldAgent('Cut at git')
    const projects = path.join(CLAUDE_HOME, 'projects')
    const steps = (await planRootMove(cut.task)).plan?.steps ?? []
    const beforeGit = steps.filter((step) => !(step.kind === 'rename' && step.from.startsWith(projects))).length
    await ageAll()
    const before = await stateOf(cut)
    await killedAt(cut, beforeGit + 1)
    expect(await recoverRootMoves()).toContain(cut.task.id)
    expect(await stateOf(cut)).toEqual(before)
    expect((await rootMoves.get(done.task.id))?.state).toBe('moved')
  })
})

describe('an agent with a move cut off', () => {
  it('cannot start a turn or a session until start-up takes the move back', async () => {
    const agent = await oldAgent('Cut row')
    await sql`INSERT INTO agent_root_move (task_id, state, root, at, links, record)
      VALUES (${agent.task.id}, 'moving', '/nowhere', ${new Date().toISOString()}, '[]'::jsonb,
        ${sql.json({ steps: [], work: null, pointers: [], cwd: { from: agent.clone, to: agent.clone } })})`
    const reason = 'A move of its folders was cut off; Seti takes it back when it starts'
    await expect(refuseMidMove(agent.task.id)).rejects.toThrow(reason)
    expect(await recoverRootMoves()).toContain(agent.task.id)
    await expect(refuseMidMove(agent.task.id)).resolves.toBeUndefined()
  })
})

describe('an undo a stop cut off, and an undo during a move', () => {
  it('is finished at start-up from its record, whichever change it stopped before', async () => {
    for (const at of [0, 4, 12]) {
      const agent = await oldAgent(`Undo cut ${String(at)}`)
      await ageAll()
      const before = await stateOf(agent)
      expect(await moveIntoRoot(agent.task.id)).toMatchObject({ moved: true })
      await new Promise<void>((reached) => {
        void undoRootMove(agent.task.id, async (index) => {
          if (index === at) {
            reached()
            await new Promise(() => undefined)
          }
        })
      })
      expect((await rootMoves.get(agent.task.id))?.state).toBe('undoing')
      expect(await recoverRootMoves()).toContain(agent.task.id)
      const after = await stateOf(agent)
      expect({ ...after, task: { ...after.task, updated_at: '' } }, `change ${String(at)}`).toEqual({
        ...before,
        task: { ...before.task, updated_at: '' },
      })
    }
  }, 300_000)

  it('is refused while a move of the agent runs, never raced', async () => {
    const agent = await oldAgent('Undo during move')
    await ageAll()
    await killedAt(agent, 5)
    expect(await operatorUndo(agent.task.id)).toEqual({
      undone: false,
      reason: 'a move or an undo of this agent is running; try again when it ends',
      changes: [],
    })
  })
})

describe('a move that could not be taken back', () => {
  it('blocks the agent with a plain reason in Needs you until the operator undoes it', async () => {
    const agent = await oldAgent('Stuck block')
    const { plan } = await planRootMove(agent.task)
    const linkAt = plan?.steps.findIndex((step) => step.kind === 'link') ?? -1
    await ageAll()
    const before = await stateOf(agent)
    const outcome = await moveIntoRoot(agent.task.id, {
      before: (index) => {
        if (index === linkAt) {
          fs.mkdirSync(agent.work)
          throw new Error('a failure after the work folder moved')
        }
      },
    })
    expect(outcome).toMatchObject({ moved: false, failed: true })
    const reason = `Its folder move failed halfway; run seti roots undo ${agent.task.id}`
    expect(await midMoveReason(agent.task.id)).toBe(reason)
    await expect(refuseMidMove(agent.task.id)).rejects.toThrow(reason)
    expect(await refreshBlocked(agent.task.id)).toBe(reason)

    expect(await recoverRootMove(agent.task.id)).toBe(false)
    fs.rmdirSync(agent.work)
    expect(await recoverRootMove(agent.task.id)).toBe(true)
    const after = await stateOf(agent)
    expect({ ...after, task: { ...after.task, updated_at: '' } }).toEqual({
      ...before,
      task: { ...before.task, updated_at: '' },
    })
    expect(await midMoveReason(agent.task.id)).toBeNull()
    expect(await refreshBlocked(agent.task.id)).toBeNull()
  })

  it('rolls the folders back when recording the move fails', async () => {
    const agent = await oldAgent('Commit fails')
    const changes = ((await planRootMove(agent.task)).plan?.steps.length ?? 0) + 2
    await ageAll()
    const before = await stateOf(agent)
    const outcome = await moveIntoRoot(agent.task.id, {
      before: async (index) => {
        if (index === changes - 1) {
          await sql`UPDATE task SET root = '/elsewhere' WHERE id = ${agent.task.id}`
        }
      },
    })
    expect(outcome).toMatchObject({ moved: false, failed: true, lasting: false })
    await sql`UPDATE task SET root = NULL WHERE id = ${agent.task.id}`
    expect(await stateOf(agent)).toEqual(before)
    expect(await rootMoves.get(agent.task.id)).toBeUndefined()
  })
})

describe('the sweep after a move', () => {
  it("leaves a moved root's /tmp alone for the grace period, then sweeps it as any root's", async () => {
    const agent = await oldAgent('Grace')
    write(path.join(agent.sandbox, 'tmp', 'report.pdf'), 'weeks of work\n')
    await ageAll()
    expect(await moveIntoRoot(agent.task.id)).toMatchObject({ moved: true })
    const root = (await reload(agent.task.id)).root ?? ''
    const report = path.join(root, 'rw', 'tmp', 'report.pdf')
    const old = new Date(Date.now() - 3 * DAY_MS)
    fs.utimesSync(report, old, old)
    const night = new Date().toISOString().slice(0, 10)
    await sweepRoots({ night, deadline: Date.now() + 60_000 })
    expect(fs.existsSync(report)).toBe(true)
    await sql`UPDATE agent_root_move SET at = ${new Date(Date.now() - 15 * DAY_MS).toISOString()}
      WHERE task_id = ${agent.task.id}`
    await sql`UPDATE task SET status = 'idle' WHERE id = ${agent.task.id}`
    await sweepRoots({ night, deadline: Date.now() + 60_000 })
    expect(fs.existsSync(report)).toBe(false)
  })
})
