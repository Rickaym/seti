import fs from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { sql } from './db.js'
import { atWork } from './dreams/busy.js'
import { sweepBases } from './dreams/clone-places.js'
import { DAY_MS } from './dreams/idle.js'
import { sweepRoots } from './dreams/root-sweep.js'
import { sessionCheck } from './root-move-verify-sandbox.js'
import { moveIntoRoot } from './root-move.js'
import { openWarmSession, runTurn } from './runner.js'
import { setSharing } from './shares.js'
import { runShell } from './shell.js'
import { cleanAgent } from './storage-clean.js'
import { terminalPlace } from './terminal.js'
import { userApi } from './test-api.js'
import { oldAgent, reload, write, type OldAgent } from './test-old-agent.js'
import { placeAttachments } from './uploads.js'
import { openWorkspace, workspaceSettled } from './workspace/engine.js'

const STUCK = 'Its folder move failed halfway; run seti roots undo'
const { send } = userApi(createApp())

beforeAll(async () => {
  await setSharing(true)
})

/** A moved agent whose record says its folders are half moved, as a failed undo leaves one. */
async function stuckAgent(title: string): Promise<OldAgent & { root: string }> {
  const agent = await oldAgent(title)
  expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
  await sql`UPDATE agent_root_move SET state = 'stuck' WHERE task_id = ${agent.task.id}`
  return { ...agent, task: await reload(agent.task.id), root: (await reload(agent.task.id)).root ?? '' }
}

describe('nothing starts on an agent caught in a move of its folders', () => {
  it('refuses a turn, a session, a terminal, a shell command, Clean and attachments, and no dream', async () => {
    const agent = await stuckAgent('Guarded')
    const id = agent.task.id
    await expect(runTurn(id, 'hello')).rejects.toThrow(STUCK)
    await expect(openWarmSession(id)).rejects.toThrow(STUCK)
    await expect(terminalPlace('guarded-terminal', id)).rejects.toThrow(STUCK)
    await expect(runShell(agent.task, 'true')).rejects.toThrow(STUCK)
    await expect(cleanAgent(agent.task, { actor: 'user' })).rejects.toThrow(STUCK)
    await expect(
      placeAttachments(id, 'see', [{ id: '00000000-0000-4000-8000-000000000000', token: 'x' }]),
    ).rejects.toThrow(STUCK)
    expect(await atWork(id)).toContain(STUCK)
  })

  it('refuses a save from the Files panel and keeps workspace sync out of its files', async () => {
    const agent = await stuckAgent('Files guarded')
    const id = agent.task.id
    const saved = await send('PUT', `/tasks/${id}/files/text`, {
      root: 'workspace',
      path: 'new.md',
      text: 'x',
      base_hash: null,
    })
    expect(saved.status).toBe(409)
    expect(saved.error).toContain(STUCK)
    const chat = path.join(agent.root, 'files', 'chat.md')
    await openWorkspace(id)
    await workspaceSettled(id)
    expect(fs.readFileSync(chat, 'utf8')).toBe('# Chat\n')
    expect(fs.existsSync(path.join(agent.root, 'files', 'new.md'))).toBe(false)
  })

  it("fails verify's session check for a runtime whose session it cannot check", async () => {
    const agent = await oldAgent('Codex verify')
    expect(sessionCheck({ ...agent.task, runtime: 'codex' }).problem).toBe(
      "Seti cannot check this runtime's session after a move",
    )
  })

  it('keeps both nightly sweeps out of its folders', async () => {
    const agent = await stuckAgent('Unswept')
    const old = path.join(agent.root, 'rw', 'tmp', 'old.log')
    write(old, 'old\n')
    const weekAgo = new Date(Date.now() - 20 * DAY_MS)
    fs.utimesSync(old, weekAgo, weekAgo)
    await sql`UPDATE agent_root_move SET at = ${weekAgo.toISOString()} WHERE task_id = ${agent.task.id}`
    await sweepRoots({ night: new Date().toISOString().slice(0, 10), deadline: Date.now() + 60_000 })
    expect(fs.existsSync(old)).toBe(true)
    expect((await sweepBases()).map((base) => base.owner?.id)).not.toContain(agent.task.id)
  })
})
