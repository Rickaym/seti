import fs from 'node:fs'
import path from 'node:path'
import { HANDOVER_TAG, type MessageRow, type TaskStatus } from '@seti/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { CLAUDE_HOME } from './config.js'
import { messages, sql, tasks } from './db.js'
import { retryLastPrompt } from './dropped-prompt.js'
import { saveTranscript, type FakeSession } from './fake-sdk.js'
import { onTurnEnd, runTurn } from './runner.js'
import { auditEvents } from './store/audit.js'
import { waitIdle } from './wait-idle.js'

/**
 * Claude Code as it answers a resume: a session in `gone` it has no transcript of, one in
 * `broken` it fails for another reason; either way it writes its result and exits with 1.
 */
const sdk = await vi.hoisted(async () => {
  const fakes = await import('./fake-sdk.js')
  const gone = new Set<string>()
  const broken = new Set<string>()
  let started = 0
  const refusal = (errors: string[]) =>
    fakes.fakeMessage('result', {
      subtype: 'error_during_execution',
      is_error: true,
      errors,
      num_turns: 0,
      duration_ms: 0,
      total_cost_usd: 0,
    })
  const fake = new fakes.FakeSdk(function* ({ text, session }) {
    const resume = session.options.resume
    if (resume !== undefined && (gone.has(resume) || broken.has(resume))) {
      yield refusal([gone.has(resume) ? `No conversation found with session ID: ${resume}` : 'API Error: 500'])
      throw new Error('Claude Code process exited with code 1')
    }
    const id = resume ?? `new-session-${String(++started)}`
    yield fakes.fakeMessage('system', { subtype: 'init', session_id: id, model: 'haiku', permissionMode: 'default' })
    yield fakes.fakeAssistant(`answered ${String(text.length)} characters`)
    yield fakes.fakeResult()
  })
  return { fake, query: fake.query, gone, broken }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.query,
}))

createApp()
const turnEnds: [string, TaskStatus][] = []
let count = 0

beforeAll(() => {
  onTurnEnd((taskId, status) => {
    turnEnds.push([taskId, status])
  })
})

/** An agent last used weeks ago, with the transcript of its stored session on disk or not. */
async function idleAgent(session: string, transcript = true): Promise<string> {
  count += 1
  const id = `gone-task-${String(count)}`
  const cwd = `/tmp/gone-${String(count)}`
  await tasks.insert({ id, title: `Release notes ${String(count)}`, repo_id: null, cwd, worktree: false, pr_urls: [] })
  await tasks.setSession(id, { sessionId: session, permissionMode: 'default', model: 'haiku' })
  if (transcript) {
    saveTranscript(cwd, session)
  }
  return id
}

const rows = async (id: string): Promise<MessageRow[]> => (await messages.page(id, 200)).messages
const promptTexts = async (id: string) =>
  (await rows(id)).flatMap((row) => (row.kind === 'prompt' ? [row.payload.text] : []))
const notes = async (id: string) => (await rows(id)).flatMap((row) => (row.kind === 'seti' ? [row.payload] : []))
const endsOf = (id: string) => turnEnds.filter(([taskId]) => taskId === id).map(([, status]) => status)
const sessionsOf = (id: string): FakeSession[] =>
  sdk.fake.sessions.filter((session) => session.options.env?.SETI_TASK_ID === id)

async function audited(id: string): Promise<Record<string, unknown>[]> {
  await auditEvents.settled()
  const found = await sql<{ detail: string }[]>`SELECT detail FROM audit_event
    WHERE kind = 'task.session_lost' AND subject_id = ${id} AND actor = 'system' ORDER BY id`
  return found.map((row) => JSON.parse(row.detail) as Record<string, unknown>)
}

async function send(id: string, text: string): Promise<void> {
  await runTurn(id, text)
  await waitIdle(id)
}

/** The one message the new session read: the preface and brief, then the user's own text. */
function expectBriefThen(session: FakeSession | undefined, text: string): void {
  expect(session?.options.resume).toBeUndefined()
  expect(session?.options.settings).toMatchObject({ cleanupPeriodDays: 3650 })
  expect(session?.prompts).toHaveLength(1)
  const [read = ''] = session?.prompts ?? []
  expect(read.startsWith('Your runtime no longer had your earlier conversation')).toBe(true)
  expect(read).toContain(`<${HANDOVER_TAG}`)
  expect(read.endsWith(`\n\n${text}`)).toBe(true)
}

describe('a resume the runtime refuses because it no longer has the session', () => {
  it('goes on in a new session with a brief, the message once, a quiet note and an audit', async () => {
    sdk.gone.add('weeks-old-1')
    const id = await idleAgent('weeks-old-1')
    await send(id, 'Pick up the release notes again')

    const [refused, fresh] = sessionsOf(id)
    expect(sessionsOf(id)).toHaveLength(2)
    expect(refused?.options.resume).toBe('weeks-old-1')
    expectBriefThen(fresh, 'Pick up the release notes again')
    expect(await promptTexts(id)).toEqual(['Pick up the release notes again'])
    expect(await notes(id)).toEqual([
      {
        error:
          'Claude Code could not resume the earlier conversation, so the agent continues in a new session ' +
          'with a brief of its work. The conversation above stays here.',
        session: 'fresh',
      },
    ])
    expect(await tasks.get(id)).toMatchObject({ status: 'idle', last_error: null, session_id: 'new-session-1' })
    expect(endsOf(id)).toEqual(['idle'])
    expect(await audited(id)).toEqual([
      expect.objectContaining({ session: 'weeks-old-1', seen: 'on_resume', runtime: 'claude' }),
    ])

    await send(id, 'Thanks')
    expect(sessionsOf(id)).toHaveLength(2)
    expect(sessionsOf(id)[1]?.prompts.at(-1)).toBe('Thanks')
  })

  it('fails as before when the runtime refuses the resume for another reason', async () => {
    sdk.broken.add('weeks-old-2')
    const id = await idleAgent('weeks-old-2')
    await send(id, 'Pick up the release notes again')

    expect(sessionsOf(id)).toHaveLength(1)
    expect((await tasks.get(id))?.status).toBe('error')
    expect(endsOf(id)).toEqual(['error'])
    expect((await notes(id)).some((note) => note.session === 'fresh')).toBe(false)
    expect(await audited(id)).toEqual([])
  })

  it('recovers an agent already in the error state when the user retries', async () => {
    sdk.gone.add('weeks-old-3')
    const id = await idleAgent('weeks-old-3')
    await messages.insert(id, { kind: 'prompt', payload: { text: 'Draft the changelog' } }, [])
    await messages.insert(id, { kind: 'seti', payload: { error: 'error_during_execution' } }, [])
    await tasks.setStatus(id, 'error', 'error_during_execution')

    expect(await retryLastPrompt(id)).toEqual({ prompt: 'Draft the changelog', outcome: 'started' })
    await waitIdle(id)

    expectBriefThen(sessionsOf(id)[1], 'Draft the changelog')
    expect(await tasks.get(id)).toMatchObject({ status: 'idle', last_error: null })
    expect(await audited(id)).toHaveLength(1)
  })
})

describe('a stored session whose transcript Seti sees is missing', () => {
  const projects = path.join(CLAUDE_HOME, 'projects')

  afterEach(() => {
    fs.rmSync(projects, { recursive: true, force: true })
  })

  it('starts the new session at once, without asking the runtime to resume it', async () => {
    fs.mkdirSync(projects, { recursive: true })
    const id = await idleAgent('weeks-old-4', false)
    await send(id, 'Pick up the release notes again')

    expect(sessionsOf(id)).toHaveLength(1)
    expectBriefThen(sessionsOf(id)[0], 'Pick up the release notes again')
    expect((await notes(id)).filter((note) => note.session === 'fresh')).toHaveLength(1)
    expect(await tasks.get(id)).toMatchObject({ status: 'idle', last_error: null })
    expect(await audited(id)).toEqual([expect.objectContaining({ session: 'weeks-old-4', seen: 'before_start' })])
  })

  it('resumes the session while its transcript is there', async () => {
    const id = await idleAgent('kept-5')
    await send(id, 'Carry on')

    expect(sessionsOf(id).map((session) => session.options.resume)).toEqual(['kept-5'])
    expect(sessionsOf(id)[0]?.prompts).toEqual(['Carry on'])
    expect(await audited(id)).toEqual([])
  })
})
