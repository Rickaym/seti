import { beforeAll, describe, expect, it } from 'vitest'
import { sql, tasks } from '../db.js'
import { checkMovedTurn } from '../root-move-turn.js'
import { setSharing } from '../shares.js'
import type { RootMoveRow } from '../store/root-moves.js'
import { oldAgent, reload } from '../test-old-agent.js'
import { MOVES_PER_NIGHT, moveIdleAgents, movesAllowed } from './root-moves.js'

beforeAll(async () => {
  await setSharing(true)
})

const row = (fields: Partial<RootMoveRow>): RootMoveRow => ({
  task_id: 't',
  state: 'moved',
  root: '/agents/t',
  at: '2026-12-01T00:00:00.000Z',
  session_id: 's',
  links: [],
  first_turn_at: null,
  resumed: null,
  record: null,
  verified_at: null,
  ...fields,
})

const night = () => ({ deadline: Date.now() + 60_000 })

describe('how many agents a night moves, staged by evidence', () => {
  it('moves one first, none until it carried on its session, then a few a night', () => {
    expect(movesAllowed([])).toBe(1)
    expect(movesAllowed([row({})])).toBe(0)
    expect(movesAllowed([row({ resumed: true })])).toBe(MOVES_PER_NIGHT)
    expect(movesAllowed([row({ resumed: true }), row({})])).toBe(MOVES_PER_NIGHT)
  })

  it('moves none after a moved agent started a new session or a move stuck', () => {
    expect(movesAllowed([row({ resumed: true }), row({ resumed: false })])).toBe(0)
    expect(movesAllowed([row({ resumed: true }), row({ state: 'stuck' })])).toBe(0)
  })
})

describe('the nightly move of idle agents', () => {
  it('moves the most recently active agent with a session, then waits for its resumed turn', async () => {
    const older = await oldAgent('Older')
    const newer = await oldAgent('Newer')
    const fresh = await oldAgent('No session')
    await sql`UPDATE task SET session_id = NULL WHERE id = ${fresh.task.id}`
    await sql`UPDATE task SET updated_at = ${new Date(Date.now() - 30 * 3_600_000).toISOString()}
      WHERE id = ${fresh.task.id}`
    await sql`UPDATE task SET updated_at = ${new Date(Date.now() - 40 * 3_600_000).toISOString()}
      WHERE id = ${newer.task.id}`

    expect(await moveIdleAgents(night())).toEqual([newer.task.id])
    expect(await moveIdleAgents(night())).toEqual([])

    await tasks.setSession(newer.task.id, { sessionId: newer.sessionId, permissionMode: null, model: 'claude-test' })
    await checkMovedTurn(newer.task.id, 'idle')
    expect(await moveIdleAgents(night())).toEqual([fresh.task.id, older.task.id])
    expect((await reload(older.task.id)).root).not.toBeNull()
  })
})
