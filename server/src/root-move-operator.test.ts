import fs from 'node:fs'
import path from 'node:path'
import type { RootMoveCheck, RootMoveResult, RootUndoResult, RootVerifyCheck } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { asAgent } from './access.js'
import { createApp } from './app.js'
import { CLAUDE_HOME } from './config.js'
import { sql } from './db.js'
import { moveIdleAgents } from './dreams/root-moves.js'
import { loadManifest } from './root-move-manifest.js'
import { operatorChecks } from './root-move-operator.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { shareRows } from './store/shares.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'
import { ageAll, listing, oldAgent, reload, write, type OldAgent } from './test-old-agent.js'

const app = createApp()
const { send, sendOk } = userApi(app)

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

/** An agent active a minute ago, which the sweep would leave for a day and the operator moves. */
async function lateAgent(title: string): Promise<OldAgent> {
  const agent = await oldAgent(title)
  await sql`UPDATE task SET updated_at = ${new Date(Date.now() - 60_000).toISOString()} WHERE id = ${agent.task.id}`
  return { ...agent, task: await reload(agent.task.id) }
}

const sandboxOk = async () => Promise.resolve(null)
const sandboxFails = async () => Promise.resolve({ code: 1, out: '', start: null })

const watched = async () =>
  (await sql<{ path: string }[]>`SELECT path FROM folder_settings_watch`).map((row) => row.path)

describe("the operator's moves", () => {
  it('refuses the EA and agents on the server', async () => {
    const ea = await send('GET', '/root-moves', undefined, EA_AUTH)
    expect(ea.status).toBe(403)
    const agent = { id: 'some-agent', title: 'Some agent', seti_control: 'full' as const }
    await expect(asAgent(agent, async () => operatorChecks(null))).rejects.toThrow(/Agents cannot/)
  })

  it('dry-runs without touching anything: ready at once, with destinations and sizes', async () => {
    const agent = await lateAgent('Dry run')
    const before = await stateOf(agent)
    const [check] = await sendOk<RootMoveCheck[]>('GET', `/root-moves?task_id=${agent.task.id}`)
    expect(check).toMatchObject({ state: 'ready', reason: null, cwd: agent.clone })
    expect(check?.cwd_after).toBe(path.join(check?.root ?? '', 'rw', 'work', 'widget'))
    const work = check?.folders.find((folder) => folder.from === agent.work)
    expect(work).toMatchObject({ to: path.join(check?.root ?? '', 'rw', 'work'), capped: false })
    expect(work?.bytes).toBeGreaterThan(0)
    expect(await stateOf(agent)).toEqual(before)
    await sql`UPDATE task SET status = 'running' WHERE id = ${agent.task.id}`
    const [running] = await sendOk<RootMoveCheck[]>('GET', `/root-moves?task_id=${agent.task.id}`)
    expect(running).toMatchObject({ state: 'waiting', reason: 'it is running a turn' })
    expect((await send<RootMoveResult>('POST', `/root-moves/${agent.task.id}/move`)).data).toMatchObject({
      moved: false,
      failed: false,
      reason: 'it is running a turn',
    })
    expect(await stateOf(agent)).toEqual({ ...before, task: await reload(agent.task.id) })
  })

  it('moves at once, writes the manifest, verifies, and undoes byte for byte', async () => {
    const agent = await lateAgent('Operator')
    const held = path.join(agent.clone, '.claude', 'settings.json')
    await sql`INSERT INTO folder_settings_watch (path, appeared_hash, watched_at)
      VALUES (${held}, 'planted', ${new Date().toISOString()})`
    const before = await stateOf(agent)
    const moved = await sendOk<RootMoveResult>('POST', `/root-moves/${agent.task.id}/move`)
    expect(moved).toMatchObject({ moved: true, failed: false })
    const movedCwd = (await reload(agent.task.id)).cwd
    expect(await watched()).toContain(path.join(movedCwd, '.claude', 'settings.json'))
    expect(await watched()).not.toContain(held)

    const manifest = loadManifest(agent.task.id)
    const head = manifest?.checkouts.find((checkout) => checkout.path === agent.clone)?.git
    expect(head?.branch).toBe('main')
    expect(head?.head).toMatch(/^[0-9a-f]{40}$/)
    expect(manifest?.folders.find((folder) => folder.from === agent.work)?.entries.map((e) => e.path)).toEqual(
      expect.arrayContaining([agent.clone, agent.worktree]),
    )

    const checks = await verifyRootMove(agent.task.id, sandboxOk)
    expect(checks.filter((check) => check.problem !== null)).toEqual([])
    expect(checks.map((check) => check.check)).toEqual(
      expect.arrayContaining(['the root', 'the sandbox', `git in ${(await reload(agent.task.id)).cwd}`]),
    )

    const undone = await sendOk<RootUndoResult>('POST', `/root-moves/${agent.task.id}/undo`)
    expect(undone).toMatchObject({ undone: true })
    expect(await stateOf(agent)).toEqual(before)
    expect(await watched()).toContain(held)
    expect(await rootMoves.get(agent.task.id)).toMatchObject({ state: 'undone', links: [] })
    const [after] = await sendOk<RootMoveCheck[]>('GET', `/root-moves?task_id=${agent.task.id}`)
    expect(after?.state).toBe('undone')
    await ageAll()
    expect(await moveIdleAgents({ deadline: Date.now() + 60_000 })).not.toContain(agent.task.id)

    expect(await sendOk<RootMoveResult>('POST', `/root-moves/${agent.task.id}/move`)).toMatchObject({ moved: true })
    expect(await rootMoves.get(agent.task.id)).toMatchObject({ state: 'moved' })
  })

  it('verify names what broke: a link, a shrunk transcript and the sandbox', async () => {
    const agent = await lateAgent('Broken')
    await sendOk('POST', `/root-moves/${agent.task.id}/move`)
    const task = await reload(agent.task.id)
    fs.unlinkSync(agent.workspace)
    const transcript = path.join(CLAUDE_HOME, 'projects', projectSlug(task.cwd), `${agent.sessionId}.jsonl`)
    fs.writeFileSync(transcript, '')
    const checks = await verifyRootMove(agent.task.id, sandboxFails)
    const problems = checks.filter((check) => check.problem !== null).map((check) => check.problem)
    expect(problems).toEqual(
      expect.arrayContaining([
        `${agent.workspace} is not the link to ${path.join(task.root ?? '', 'files')}`,
        `${transcript} is smaller than before`,
        'failed in the sandbox',
      ]),
    )
    expect((await sendOk<RootVerifyCheck[]>('POST', `/root-moves/${agent.task.id}/verify`)).length).toBeGreaterThan(5)
  })

  it('undo keeps what the agent wrote after the move, and refuses what it cannot put back', async () => {
    const agent = await lateAgent('After turns')
    await sendOk('POST', `/root-moves/${agent.task.id}/move`)
    const root = (await reload(agent.task.id)).root ?? ''
    write(path.join(root, 'rw', 'work', 'widget', 'later.txt'), 'written after the move\n')
    write(path.join(root, 'rw', 'stray', 'x'), 'x')
    expect(await undoRootMove(agent.task.id)).toEqual({
      undone: false,
      reason: `${path.join(root, 'rw', 'stray')} is not from the move`,
    })
    fs.rmSync(path.join(root, 'rw', 'stray'), { recursive: true })
    await sql`UPDATE task SET cwd = ${path.join(root, 'rw', 'work')} WHERE id = ${agent.task.id}`
    expect((await undoRootMove(agent.task.id)).undone).toBe(false)
    await sql`UPDATE task SET cwd = ${path.join(root, 'rw', 'work', 'widget')} WHERE id = ${agent.task.id}`
    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    expect(fs.readFileSync(path.join(agent.clone, 'later.txt'), 'utf8')).toBe('written after the move\n')
    expect(fs.existsSync(root)).toBe(false)
  })

  it('an undo that fails midway leaves the agent moved, as it was', async () => {
    const agent = await lateAgent('Undo fails')
    await sendOk('POST', `/root-moves/${agent.task.id}/move`)
    const moved = await stateOf(agent)
    for (const at of [0, 3, 9]) {
      const outcome = await undoRootMove(agent.task.id, (index) => {
        if (index === at) {
          throw new Error(`a failure at change ${String(at)}`)
        }
      })
      expect(outcome).toEqual({ undone: false, reason: `a failure at change ${String(at)}` })
      expect(await stateOf(agent)).toEqual(moved)
    }
    expect(await rootMoves.get(agent.task.id)).toMatchObject({ state: 'moved' })
  })
})
