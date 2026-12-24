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
import { EA_AUTH } from './test-auth.js'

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
    expect(find(await listedAs(`/team/messages?after=${String(id - 1)}&limit=5`), id)?.to_task_id).toBe(b.id)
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
    for (const reader of [a, b]) {
      const shown = await asAgent(reader, async () => withReceipts([message]))
      expect(shown[0]).not.toHaveProperty('receipt')
    }
    const byMod = await asMod({ id: 'notes', grants: [] }, async () => withReceipts([message]))
    expect(byMod[0]).not.toHaveProperty('receipt')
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
    const open = async (auth?: Record<string, string>) => {
      const res = await sendRaw('GET', '/team/stream', undefined, auth)
      const body: ReadableStream<Uint8Array> | null = res.body
      const reader = body?.getReader()
      if (reader === undefined) {
        throw new Error('no stream')
      }
      await reader.read()
      return reader
    }
    const until = async (reader: ReadableStreamDefaultReader<Uint8Array>, needle: string) => {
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
    const [user, ea] = [await open(), await open(EA_AUTH)]
    const { id } = await sent()
    const lines = (await until(user, 'event: receipt')).split('\n')
    const data = lines.slice(lines.indexOf('event: receipt') + 1).find((line) => line.startsWith('data:'))
    const message = JSON.parse(data?.replace(/^data: ?/, '') ?? '{}') as TeamMessage
    expect(message.id).toBe(id)
    expect(message.receipt?.words).toBe(WORDS)
    await postTeamMessage({ kind: 'user' }, 'a public line after it')
    const seen = await until(ea, 'a public line after it')
    expect(seen).not.toContain('event: receipt')
    expect(seen).not.toContain(WORDS)
  })
})
