import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { SETI_HOME } from './config.js'
import { sql } from './db.js'
import { moveIdleAgents } from './dreams/root-moves.js'
import { planRootMove } from './root-move-plan.js'
import { setSharing } from './shares.js'
import { dropTaskHomeAccess } from './tasks.js'
import { nestedAgent, worktreeAgent } from './test-agent-shapes.js'
import { oldAgent, quiet, reload } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

const night = () => ({ deadline: Date.now() + 60_000 })

const kindOf = async (taskId: string) => {
  const { plan, refusal } = await planRootMove(await reload(taskId))
  return { kind: plan?.kind ?? null, refusal }
}

describe('the kinds of move and the nightly sweep', () => {
  it('moves only a sandboxed scratch agent at night, leaving every other kind to the user', async () => {
    const nested = await nestedAgent('Nested at night')
    const extra = await nestedAgent('Extra folder at night')
    const mine = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'mine-'))
    await sql`UPDATE task SET cwd = ${mine} WHERE id = ${extra.task.id}`
    const former = await oldAgent('Former home access')
    await sql`UPDATE task SET home_access = TRUE WHERE id = ${former.task.id}`
    await dropTaskHomeAccess(await reload(former.task.id))
    await quiet(former.task.id)
    const tree = await worktreeAgent('Worktree at night', { sandbox: false })
    expect(await kindOf(nested.task.id)).toEqual({ kind: 'nested cwd', refusal: null })
    expect(await kindOf(extra.task.id)).toEqual({ kind: 'extra folder', refusal: null })
    expect(await kindOf(former.task.id)).toEqual({ kind: 'former home access', refusal: null })
    expect(await kindOf(tree.task.id)).toEqual({ kind: 'linked worktree + unsandboxed', refusal: null })

    expect(await moveIdleAgents(night())).toEqual([])
    for (const agent of [nested, extra, former, tree]) {
      expect((await reload(agent.task.id)).root).toBeNull()
    }

    const scratch = await oldAgent('Scratch at night')
    expect(await kindOf(scratch.task.id)).toEqual({ kind: 'sandboxed scratch', refusal: null })
    expect(await moveIdleAgents(night())).toEqual([scratch.task.id])
  }, 120_000)
})
