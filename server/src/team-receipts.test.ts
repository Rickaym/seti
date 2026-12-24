import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import type { Task, TeamMessage, TeamWindow } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from './access.js'
import { createApp } from './app.js'
import { messages, sql, tasks } from './db.js'
import { readReceipt } from './receipt-read.js'
import { endSession } from './runner.js'
import { auditEvents } from './store/audit.js'
import { rewinds } from './store/rewinds.js'
import { teamMessages } from './store/team.js'
import { withReceipts } from './team-receipts.js'
import { ensureMember, postTeamMessage } from './team.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-team-receipts-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  return new FakeSdk(function* () {
    yield fakeResult()
  })
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

const app = createApp()
const { sendRaw } = userApi(app)

const made: string[] = []
const WORDS = 'Yes, ship the fix to main after the checks'
const ASKED = 'Shall I ship the fix to main after the checks?'

afterAll(async () => {
  for (const id of made) {
    await endSession(id)
  }
  fs.rmSync(scratch, { recursive: true, force: true })
})

type Agent = Task & { handle: string }

async function agent(): Promise<Agent> {
  const id = randomUUID()
  made.push(id)
  await tasks.insert({
    id,
    title: `Words ${id.slice(0, 8)}`,
    repo_id: null,
    cwd: scratch,
    worktree: false,
    pr_urls: [],
  })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return { ...task, handle: (await ensureMember(task)).handle }
}

const agentSays = async (taskId: string, text: string) =>
  messages.insert(
    taskId,
    {
      kind: 'sdk',
      payload: {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { role: 'assistant', content: [{ type: 'text', text }] },
      },
    } as never,
    [],
  )

/** A receipt from a fresh citing agent to a fresh recipient. */
async function sent() {
  const [a, b] = [await agent(), await agent()]
  await agentSays(a.id, ASKED)
  const row = await messages.insert(a.id, { kind: 'prompt', payload: { text: WORDS } }, [])
  const posted = await postTeamMessage({ kind: 'task', taskId: a.id }, 'Please ship it.', {
    to: b.handle,
    cite: 'ship the fix',
  })
  return { a, b, row, id: posted.message.id }
}

async function listedAs(url: string, auth?: Record<string, string>): Promise<TeamMessage[]> {
  const res = await sendRaw('GET', url, undefined, auth)
  expect(res.status).toBe(200)
  const { data } = (await res.json()) as { data: TeamMessage[] | TeamWindow }
  return Array.isArray(data) ? data : data.messages
}

const find = (list: readonly TeamMessage[], id: number) => list.find((message) => message.id === id)

/** Opens the group chat stream with `headers`, inside whatever source the caller runs as. */
async function openStream(url = '/team/stream', headers: Record<string, string> = USER_AUTH) {
  const res = await app.request(`/api${url}`, { headers: { host: 'localhost', ...headers } })
  const body: ReadableStream<Uint8Array> | null = res.body
  const reader = body?.getReader()
  if (res.status !== 200 || reader === undefined) {
    throw new Error(`no stream: ${String(res.status)}`)
  }
  return reader
}

/** Reads the stream until `needle` shows, then closes it. */
async function until(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string): Promise<string> {
  const decoder = new TextDecoder()
  let text = ''
  while (!text.includes(needle)) {
    const chunk = await reader.read()
    if (chunk.done) {
      break
    }
    text += decoder.decode(chunk.value)
  }
  await reader.cancel()
  return text
}

/** The data of the first event named `name` in a stream's text. */
function eventData(text: string, name: string): unknown {
  const lines = text.split('\n')
  const data = lines.slice(lines.indexOf(`event: ${name}`) + 1).find((line) => line.startsWith('data:'))
  return JSON.parse(data?.replace(/^data: ?/, '') ?? 'null')
}

/** A request as an agent's or a mod's in-process call: no token, so the caller's source stands. */
const asCaller = async (url: string) => app.request(`/api${url}`, { headers: { host: 'localhost' } })

describe('receipts in the group chat (CHAT-22)', () => {
  it('gives the user the receipt and whether it counts, on every page of the messages', async () => {
    const { a, b, row, id } = await sent()
    for (const url of ['/team/messages?limit=200', `/team/messages?around=${String(id)}&limit=1`]) {
      expect(find(await listedAs(url), id)?.receipt).toMatchObject({
        kind: 'message',
        task_id: a.id,
        handle: a.handle,
        source_id: String(row.id),
        words: WORDS,
        before: ASKED,
        lapsed: null,
      })
    }
    expect(find(await listedAs(`/team/messages?before=${String(id + 1)}&limit=5`), id)?.receipt?.words).toBe(WORDS)
    const after = find(await listedAs(`/team/messages?after=${String(id - 1)}&limit=5`), id)
    expect(after?.to_task_id).toBe(b.id)
    expect(after?.receipt?.words).toBe(WORDS)
    expect(after?.receipt?.cited_at).toBe(after?.created_at)
  })

  it('never gives the receipt to the EA, an agent or a mod', async () => {
    const { a, b, id } = await sent()
    for (const url of ['/team/messages?limit=200', `/team/messages?around=${String(id)}&limit=1`]) {
      expect(JSON.stringify(await listedAs(url, EA_AUTH))).not.toContain('"receipt"')
    }
    const message = await teamMessages.get(id)
    if (message === undefined) {
      throw new Error('message was not stored')
    }
    const asNotes = async <T>(fn: () => Promise<T>) => asMod({ id: 'notes', grants: [] }, fn)
    const callers = [
      async <T>(fn: () => Promise<T>) => asAgent(a, fn),
      async <T>(fn: () => Promise<T>) => asAgent(b, fn),
      asNotes,
    ]
    for (const as of callers) {
      expect((await as(async () => withReceipts([message])))[0]).not.toHaveProperty('receipt')
      for (const url of ['/team/messages?limit=200', `/team/messages?around=${String(id)}&limit=1`]) {
        const res = await as(async () => asCaller(url))
        expect(res.status).toBe(200)
        const body = JSON.stringify(await res.json())
        expect(body).toContain('Please ship it.')
        expect(body).not.toContain('"receipt"')
        expect(body).not.toContain(WORDS)
      }
      const backlog = await as(async () => until(await openStream('/team/stream', {}), 'event: backlog'))
      expect(backlog).toContain('Please ship it.')
      expect(backlog).not.toContain(WORDS)
    }
    expect(await withReceipts([message])).toEqual([message])
  })

  it('shows the user when the recipient read it, and when it no longer counts', async () => {
    const { a, b, row, id } = await sent()
    await readReceipt(b.id, id)
    const read = find(await listedAs('/team/messages?limit=200'), id)?.receipt
    expect(read).toMatchObject({ reads: 1, lapsed: null })
    expect(read?.read_at).toEqual(expect.any(String))
    const event = await auditEvents.latest('team.user_words_read')
    expect(event?.summary).toBe(`@${b.handle} read the user's own words @${a.handle} showed it (read 1 of 5)`)
    const shown = await auditEvents.latest('team.user_words_shown')
    expect(shown?.summary).toMatch(
      new RegExp(`^@${a.handle} showed @${b.handle} the user's own message, said .+ before`),
    )
    await rewinds.insert({
      task_id: a.id,
      prompt_message_id: row.id,
      last_message_id: row.id,
      message_count: 1,
      prompt_text: WORDS,
      restore: 'conversation',
      state: 'applied',
      resume_at: null,
      drops_turn: null,
      files_changed: [],
    })
    expect(find(await listedAs('/team/messages?limit=200'), id)?.receipt?.lapsed).toBe('withdrawn')
    const old = await sent()
    await sql`UPDATE team_message SET created_at = ${new Date(Date.now() - 25 * 3_600_000).toISOString()}
      WHERE id = ${old.id}`
    expect(find(await listedAs('/team/messages?limit=200'), old.id)?.receipt?.lapsed).toBe('expired')
  })

  it("sends the receipt down the user's stream once Seti stored it, and never down the EA's", async () => {
    const [user, ea] = [await openStream(), await openStream('/team/stream', EA_AUTH)]
    const { id } = await sent()
    const message = eventData(await until(user, 'event: receipt'), 'receipt') as TeamMessage
    expect(message.id).toBe(id)
    expect(message.receipt?.words).toBe(WORDS)
    await postTeamMessage({ kind: 'user' }, 'a public line after it')
    const seen = await until(ea, 'a public line after it')
    expect(seen).not.toContain('event: receipt')
    expect(seen).not.toContain(WORDS)
  })

  it('opens a stream with receipts already stored, from the newest, after a catch-up and after a reset', async () => {
    const anchor = await postTeamMessage({ kind: 'user' }, 'before the flood')
    const flood = { author_kind: 'user' as const, author_task_id: null, author_handle: null, mentions: [] }
    for (let i = 0; i < 501; i++) {
      await teamMessages.insert({ ...flood, text: `flood ${String(i)}` })
    }
    const { id } = await sent()
    const opening = async (url: string, name: string) =>
      find(eventData(await until(await openStream(url), `event: ${name}`), name) as TeamMessage[], id)?.receipt
    expect((await opening('/team/stream', 'backlog'))?.words).toBe(WORDS)
    expect((await opening(`/team/stream?after=${String(id - 1)}`, 'backlog'))?.words).toBe(WORDS)
    expect((await opening(`/team/stream?after=${String(anchor.message.id)}`, 'reset'))?.words).toBe(WORDS)
  })
})
