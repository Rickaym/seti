import { randomUUID } from 'node:crypto'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import { type ChangeRequest, type Task } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { awayText } from './away-answers.js'
import { setAway } from './away.js'
import { messages, tasks } from './db.js'
import { answerElicitation } from './elicitation.js'
import { askCodexUser } from './permission-requests.js'
import { askedQuestions, askQuestions, newRows } from './questions.js'
import { listAcks } from './request-acks.js'
import { askSecret } from './secret-questions.js'
import { REQUEST_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { changeRequests } from './store/change-requests.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<typeof Sdk>()), query: fake.query }
})

createApp()
const [requestChange] = REQUEST_TOOLS
const AWAY = awayText(
  'The user is currently away. Proceed with caution if the work is reversible; otherwise shelve it and ask for ' +
    'approval again when the user returns.',
)

async function newTask(): Promise<Task> {
  const id = randomUUID()
  const fields = { title: `Away ${id.slice(0, 8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] }
  await tasks.insert({ id, ...fields, seti_control: 'self', sandbox: true })
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('task was not stored')
  }
  return task
}

async function fileChange(caller: Task): Promise<{ text: string; request: ChangeRequest }> {
  if (requestChange === undefined) {
    throw new Error('no request_change tool')
  }
  const change = { kind: 'allow_host', host: 'fixtures.example.com' }
  const result = await callSetiTool(requestChange, caller.id, { change, reason: 'The build fetches fixtures.' })
  const text = result.content.map((block) => block.text).join('')
  return JSON.parse(text) as { text: string; request: ChangeRequest }
}

const options = (signal: AbortSignal) => ({ signal, toolUseID: 'toolu_q', requestId: 'req_q', suggestions: [] })

afterEach(async () => {
  await setAway({ on: false })
})

describe('Away, by request kind', () => {
  it('shelves a change request: it stays pending in Requests, out of Needs you, until the user is back', async () => {
    const task = await newTask()
    await setAway({ on: true })
    const filed = await fileChange(task)
    expect(filed.text).toContain(AWAY)
    expect(filed.text).toContain('waits in Seti until the user is back')
    expect((await changeRequests.pending(task.id)).map((request) => request.state)).toEqual(['pending'])
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    await setAway({ on: false })
    expect((await listAcks(task.id)).acks).toEqual([])
    expect((await changeRequests.pending(task.id)).map((request) => request.state)).toEqual(['pending'])
    expect((await tasks.get(task.id))?.blocked).toBe('Asks for access to fixtures.example.com:443')
  })

  it('shelves a change request that already waits when Away turns on, and allows nothing', async () => {
    const task = await newTask()
    await fileChange(task)
    expect((await tasks.get(task.id))?.blocked).not.toBeNull()
    await setAway({ on: true })
    expect((await tasks.get(task.id))?.blocked).toBeNull()
    expect((await changeRequests.pending(task.id)).map((request) => request.state)).toEqual(['pending'])
  })

  it('shelves a secret prompt at once with the away words, keeping no question open', async () => {
    const task = await newTask()
    await setAway({ on: true })
    const purpose = { name: 'FIXTURE_TOKEN', purpose: 'Fetch the fixtures', hosts: ['fixtures.example.com'] }
    await expect(askSecret(task, purpose)).rejects.toThrow(AWAY)
    expect(await questions.openList(task.id)).toEqual([])
    expect((await listAcks(task.id)).acks).toMatchObject([{ reason: 'away', outcome: 'shelved' }])
  })

  it("shelves an MCP server's question: declined with the away words, asking nothing", async () => {
    const task = await newTask()
    await setAway({ on: true })
    const ask = { server: 'mail', message: 'Send it?', schema: { type: 'object', properties: {} } }
    expect(await answerElicitation(task.id, ask, new AbortController().signal)).toEqual({
      action: 'decline',
      note: AWAY,
    })
    expect(await questions.openList(task.id)).toEqual([])
    expect((await listAcks(task.id)).acks).toMatchObject([
      { reason: 'away', outcome: 'shelved', what: 'A question of the mail MCP server' },
    ])
  })

  it('denies a held call of a runtime without a classifier, with the away words', async () => {
    const task = await newTask()
    await setAway({ on: true })
    const call = { tool: 'shell', input: { command: 'make deploy' }, reason: null, review: false }
    expect(await askCodexUser(task.id, call, [new AbortController().signal])).toEqual({
      allow: false,
      message: AWAY,
      dropped: false,
    })
    expect(await permissionRequests.pending(task.id)).toEqual([])
  })

  it('leaves the questions that already wait open when Away turns on, ask_question or not', async () => {
    const task = await newTask()
    const input = {
      questions: [{ question: 'Merge it?', header: 'Merge', options: [{ label: 'Yes' }, { label: 'No' }] }],
    }
    const stop = new AbortController()
    const answer = askQuestions(task.id, input, options(stop.signal), new AbortController().signal)
    const asked = { ...options(stop.signal), toolUseID: 'ask_question:toolu_async' }
    await questions.open(newRows(task.id, randomUUID(), askedQuestions(input) ?? [], asked))
    await vi.waitFor(async () => {
      expect(await questions.openList(task.id)).toHaveLength(2)
    })
    await setAway({ on: true })
    expect((await questions.openList(task.id)).map((question) => question.answered_by)).toEqual([null, null])
    expect(await listAcks(task.id)).toMatchObject({ acks: [] })
    stop.abort()
    expect(await answer).toMatchObject({ behavior: 'deny' })
  })

  it('never grants: no request is allowed, no change applied, no rule added', async () => {
    const task = await newTask()
    await setAway({ on: true })
    await fileChange(task)
    await askCodexUser(task.id, { tool: 'shell', input: { command: 'rm -r build' }, reason: null, review: true }, [
      new AbortController().signal,
    ])
    await setAway({ on: false })
    expect((await permissionRequests.recent(task.id, 10)).filter((request) => request.state === 'allowed')).toEqual([])
    expect((await changeRequests.pending(task.id)).map((request) => request.state)).toEqual(['pending'])
    const rows = (await messages.page(task.id, 50)).messages
    expect(
      rows.some((row) => row.kind === 'input' && row.payload.source === 'seti' && row.payload.kind === 'allowed'),
    ).toBe(false)
  })
})
