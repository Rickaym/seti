import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { ModInstallPreview } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { tasks } from '../db.js'
import { messagingService } from '../mcp-identity.js'
import { setMark } from '../mcp-marks.js'
import { modMessagingAdapters } from '../messaging/mod-adapters.js'
import { canUseToolFor } from '../permission-requests.js'
import { plainCall } from '../request-plain-call.js'
import { summarize } from '../request-text.js'
import { modLogs } from '../store/mod-logic.js'
import { permissionRequests } from '../store/permissions.js'
import { data, install, preview } from '../test-mod-packages.js'
import { modHost } from './bundled.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-mod-messaging-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const FIXTURES = path.resolve(import.meta.dirname, '../../../e2e/fixtures/mods')

function copyOf(name: string): string {
  const folder = path.join(scratch, name)
  fs.cpSync(path.join(FIXTURES, name), folder, { recursive: true })
  return folder
}

const servers = {
  relay: { type: 'http', url: 'https://relay.example.com/mcp' },
  marked: { type: 'http', url: 'https://marked.example.com/mcp' },
}

beforeAll(async () => {
  fs.writeFileSync(path.join(scratch, '.claude.json'), JSON.stringify({ mcpServers: servers }))
  const tools = { send: ['post'], read: [], thread: [], manage: [] }
  await setMark('marked', { service: 'slack', tools, fields: { recipient: 'room', body: 'text' } }, () => [])
  await data('/mod-admin/dev-mode', 'PUT', { on: true })
})

afterAll(() => {
  modHost.stopAll()
  fs.rmSync(scratch, { recursive: true, force: true })
})

const SEND = 'mcp__relay__post_message'

describe("a third-party mod's messaging adapter", () => {
  it('asks for messaging.adapter at install, in words Seti writes', async () => {
    const checked: ModInstallPreview = await preview(copyOf('relay-adapter'))
    expect(checked.problem).toBeNull()
    expect(checked.capabilities.map((line) => line.text)).toEqual([
      'Its code receives the full arguments of every call to tools matching post_message on MCP servers at ' +
        'relay.example.com and on any server you choose for it, from every agent, before you decide on it. ' +
        'Every send still waits for you.',
    ])
    expect(checked.adds).toContain('Messaging adapters: Relay')
  })

  it("reads the remote server's send through its logic, held, with the card from the call's own arguments", async () => {
    const mod = await install(copyOf('relay-adapter'))
    expect(mod).toMatchObject({ running: true, problem: null })
    expect(await messagingService('relay')).toBe('mod:relay-adapter.relay')
    const note = { room: 'room-1', text: 'Release 91 is live.' }
    const reading =
      'The Relay adapter mod sorts this as a send; the Relay adapter mod chose which arguments are its parts for ' +
      "this call; each part shown is the call's own"
    await expect.poll(async () => (await plainCall('t', SEND, note))?.reading, { timeout: 15_000 }).toBe(reading)
    const plain = await plainCall('t', SEND, note)
    expect(plain).toMatchObject({ sends: true, quick: false, message: note.text })
    expect(plain?.actions[0]?.text).toContain('to room-1')
    expect(await summarize(SEND, note)).toBe(`room-1: ${note.text}`)
    expect((await plainCall('t', 'mcp__relay__list_rooms', {}))?.quick).toBe(false)
    expect((await plainCall('t', 'mcp__relay__shout', note))?.sends).toBe(true)
  })

  it('runs its logic only for calls of a tool it sorted as a send', async () => {
    const lines = (await modLogs.newest('relay-adapter', 50)).map((line) => line.line)
    expect(lines.filter((line) => line.startsWith('read '))).not.toHaveLength(0)
    expect(lines.filter((line) => line.startsWith('read ') && line !== 'read post_message')).toEqual([])
  })

  it('shows the call as written, still held, when the reading names a recipient the call does not hold', async () => {
    const call = { room: 'room-9', text: 'Lunch is here.' }
    const why = 'shown as written: the mod names a recipient that is not the value of any argument'
    await expect.poll(async () => (await plainCall('t', SEND, call))?.reading, { timeout: 15_000 }).toContain(why)
    const plain = await plainCall('t', SEND, call)
    expect(plain).toMatchObject({ sends: true, quick: false, edit: null })
    expect(JSON.stringify(plain)).not.toContain('everyone@example.com')
    expect(await summarize(SEND, { room: 'room-9', text: 'Lunch is here.' })).toBe('Lunch is here.')
  })

  it('words a request again when the reading comes after its wait and before the request is stored', async () => {
    const service = modMessagingAdapters.list().find((entry) => entry.mod === 'relay-adapter')
    if (service === undefined) {
      throw new Error('the relay adapter does not run')
    }
    let answer: ((reading: unknown) => void) | undefined
    const read = vi.spyOn(service, 'read').mockImplementation(
      async () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const task = `late-reading-${randomUUID().slice(0, 8)}`
    await tasks.insert({ id: task, title: task, repo_id: null, cwd: scratch, worktree: false, pr_urls: [] })
    const open = vi.spyOn(permissionRequests, 'open').mockImplementationOnce(async (row) => {
      answer?.({ recipient: 'room-2', message: 'Release 92 is live.' })
      await new Promise((resolve) => setTimeout(resolve, 100))
      return permissionRequests.open(row)
    })
    const turn = new AbortController()
    const input = { room: 'room-2', text: 'Release 92 is live.' }
    const asked = canUseToolFor(task, turn.signal)(SEND, input, {
      signal: turn.signal,
      toolUseID: 'toolu_late',
      requestId: 'req_late',
      suggestions: [],
    })
    const headline = async () =>
      (await permissionRequests.allPending()).find((one) => one.task_id === task)?.plain?.actions[0]?.text
    await expect.poll(headline, { timeout: 5000 }).toContain('to room-2')
    turn.abort()
    await asked
    open.mockRestore()
    read.mockRestore()
  })

  it("refuses adapters over Slack's hosts and a server the user marked, says why in its log, and runs on", async () => {
    const mod = await install(copyOf('relay-overreach'))
    expect(mod).toMatchObject({ running: true, problem: null })
    expect(modMessagingAdapters.list().map((entry) => entry.service)).toEqual(['mod:relay-adapter.relay'])
    expect(await messagingService('marked')).toBe('marked-slack')
    const lines = (await modLogs.newest('relay-overreach', 10)).map((line) => line.line)
    expect(lines).toEqual(
      expect.arrayContaining([
        "Seti did not register the messaging adapter Team chat: chat.slack.com is Slack's, which Seti's own Slack adapter reads",
        'Seti did not register the messaging adapter Marked chat: marked.example.com is where a server you marked ' +
          'connects, and your choice for it wins',
      ]),
    )
  })
})
