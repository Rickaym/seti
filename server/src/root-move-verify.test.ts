import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { now, sql } from './db.js'
import { recoverRootMove } from './root-move-recover.js'
import { undoRootMove } from './root-move-undo.js'
import { verifyRootMove } from './root-move-verify.js'
import { moveIntoRoot } from './root-move.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { shareRows } from './store/shares.js'
import { oldAgent, reload, type OldAgent } from './test-old-agent.js'

beforeAll(async () => {
  await setSharing(true)
})

const sandboxOk = async () => Promise.resolve(null)

const problems = async (taskId: string) =>
  (await verifyRootMove(taskId, sandboxOk)).filter((each) => each.problem !== null)

/** Leaves a unix socket at `file` with no process behind it, as a session that closed uncleanly. */
async function staleSocket(file: string): Promise<void> {
  const bound = `${file}.bound`
  const server = net.createServer()
  await new Promise<void>((listening) => server.listen(bound, listening))
  fs.renameSync(bound, file)
  await new Promise<void>((closed) => {
    server.close(() => {
      closed()
    })
  })
}

async function movedWithSocket(title: string): Promise<{ agent: OldAgent; root: string; socket: string }> {
  const agent = await oldAgent(title)
  await staleSocket(path.join(agent.sandbox, 'run', 'proxy.sock'))
  expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
  const root = (await reload(agent.task.id)).root ?? ''
  const socket = path.join(root, 'run', 'proxy.sock')
  expect(fs.lstatSync(socket).isSocket()).toBe(true)
  return { agent, root, socket }
}

describe('verify after a move, runtime sockets', () => {
  it('passes when a socket of the manifest is gone, fails when a regular file is, and undoes', async () => {
    const { agent, root, socket } = await movedWithSocket('Socket gone')
    fs.unlinkSync(socket)
    const checks = await verifyRootMove(agent.task.id, sandboxOk)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    expect(checks.find((each) => each.check.endsWith(` at ${socket}`))).toMatchObject({
      problem: null,
      note: 'a socket or pipe, gone with its process',
    })

    const env = path.join(root, 'run', 'env')
    const kept = fs.readFileSync(env)
    fs.unlinkSync(env)
    expect((await problems(agent.task.id)).map((each) => each.problem)).toEqual([`${env} is missing, was file`])
    fs.writeFileSync(env, kept)

    expect(await undoRootMove(agent.task.id)).toMatchObject({ undone: true })
    expect(fs.existsSync(path.join(agent.sandbox, 'run', 'env'))).toBe(true)
  }, 120_000)

  it('passes while the socket is still there', async () => {
    const { agent } = await movedWithSocket('Socket kept')
    expect(await problems(agent.task.id)).toEqual([])
  }, 120_000)

  it('recovers a stuck move whose socket is gone', async () => {
    const { agent, socket } = await movedWithSocket('Socket stuck')
    fs.unlinkSync(socket)
    await rootMoves.stuck(agent.task.id)
    expect(await recoverRootMove(agent.task.id)).toBe(true)
    expect((await rootMoves.get(agent.task.id))?.state).toBe('undone')
    expect(fs.existsSync(path.join(agent.sandbox, 'run', 'env'))).toBe(true)
  }, 120_000)
})

describe('verify after a move, shares', () => {
  it('reports an expired share with dropped content without failing, and fails a live one without a page', async () => {
    const agent = await oldAgent('Shares')
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const shares = (await shareRows.list()).filter((share) => share.task_id === agent.task.id)
    const expired = shares.find((share) => share.path === 'report.md')
    const live = shares.find((share) => share.path === 'README.md')
    await sql`UPDATE share SET expires_at = ${new Date(Date.now() - 60_000).toISOString()} WHERE id = ${expired?.id ?? ''}`
    await shareRows.purgeExpired(now())

    const checks = await verifyRootMove(agent.task.id, sandboxOk)
    expect(checks.filter((each) => each.problem !== null)).toEqual([])
    expect(checks.find((each) => each.check === 'share of report.md')).toEqual({
      check: 'share of report.md',
      problem: null,
      note: 'expired, content dropped',
    })
    expect(checks.find((each) => each.check === 'share of README.md')).toEqual({
      check: 'share of README.md',
      problem: null,
    })

    await sql`DELETE FROM share_blob WHERE share_id = ${live?.id ?? ''}`
    expect(await problems(agent.task.id)).toEqual([{ check: 'share of README.md', problem: 'it has no page to serve' }])
  }, 120_000)
})
