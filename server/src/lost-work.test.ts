import { randomUUID } from 'node:crypto'
import type { MessageBody, SetiInput } from '@seti/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { updateAutoArchive } from './archive.js'
import { messages, sql, tasks } from './db.js'
import { fakeBackground, saveTranscript } from './fake-sdk.js'
import { inputPreface } from './input-preface.js'
import { handAnswers } from './inputs.js'
import { findLostWork, resumeAfterRestart } from './lost-work.js'
import { answerPermission } from './permission-rules.js'
import { settleAll } from './question-delivery.js'
import { BACKGROUND_NOTE, HELD_REASON, markRestartCut, RESUME_PROMPT } from './restart-resume.js'
import { keepLeftoverRequests, settleLeftoversOnTurnStart } from './restart-waits.js'
import { runTurn } from './runner.js'
import { backgroundChanged, shellNotification } from './shell-fixtures.js'
import { auditEvents, type NewAuditEvent } from './store/audit.js'
import { permissionRequests } from './store/permissions.js'
import { questions } from './store/questions.js'
import { restartCuts } from './store/restart.js'
import { endTaskSession } from './task-actions.js'
import { registerTurnPreface } from './turn-prompt.js'
import { waitIdle } from './wait-idle.js'

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const turns: { task: string; text: string }[] = []
  const fake = new FakeSdk(function* ({ text, session }) {
    turns.push({ task: session.options.env?.SETI_TASK_ID ?? '', text })
    yield fakeResult()
  })
  return { turns, fake }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.fake.query,
}))

settleLeftoversOnTurnStart()
registerTurnPreface(inputPreface)

const MINUTE = 60_000
const PACE = { group: 3, staggerMs: 0, groupGapMs: 0 }
const WAIT = 'Wait until 21:00, then cut the release'

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString()

const event = (kind: NewAuditEvent['kind'], at: string, subject: string | null = null): NewAuditEvent => ({
  at,
  actor: 'system',
  kind,
  subject_type: subject === null ? 'system' : 'task',
  subject_id: subject,
  summary: kind,
  detail: {},
})

const started = async (at: string) => auditEvents.insert(event('system.started', at))

const tick = async () =>
  new Promise((resolve) => {
    setTimeout(resolve, 3)
  })

/** An agent that finished its turn, with a session to go on in. */
async function idleAgent(): Promise<string> {
  const id = `lost-${randomUUID().slice(0, 8)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setSession(id, { sessionId: `session-${id}`, permissionMode: 'default', model: 'haiku' })
  saveTranscript('/tmp', `session-${id}`)
  return id
}

const store = async (id: string, ...bodies: MessageBody[]) => {
  for (const body of bodies) {
    await messages.insert(id, body, [])
  }
}

/** A Codex subagent's turn as Seti stores it. */
const codexTurn = (name: string, method: 'turn/started' | 'turn/completed'): MessageBody => ({
  kind: 'sdk',
  runtime: 'codex',
  payload: {
    root: 'root-thread',
    message: { method, params: { threadId: name, turn: { id: `turn-${name}`, status: 'completed', items: [] } } },
    child: { parent: '', path: `root/${name}` },
  },
})

/** Seti starts again: what it does about cut turns and lost work, then it runs on. */
async function restart() {
  await tick()
  await keepLeftoverRequests()
  const at = Date.now()
  const cut = await markRestartCut()
  await resumeAfterRestart(cut.resume, at, PACE)
  await started(new Date(at).toISOString())
  await tick()
}

const rows = async (id: string) => (await messages.page(id, 100)).messages

const notices = async (id: string) =>
  (await rows(id)).flatMap((row) =>
    row.kind === 'input' && row.payload.source === 'seti' && row.payload.kind === 'work_stopped' ? [row.payload] : [],
  ) satisfies SetiInput[]

const read = (id: string) => sdk.turns.filter((turn) => turn.task === id).map((turn) => turn.text)

async function audited(id: string): Promise<unknown[]> {
  await auditEvents.settled()
  const found = await sql<{ detail: string }[]>`SELECT detail FROM audit_event
    WHERE kind = 'task.work_stopped' AND subject_id = ${id} ORDER BY id`
  return found.map((row) => JSON.parse(row.detail) as unknown)
}

const asks = async (id: string, toolUseId: string) => {
  const [question] = await questions.open([
    {
      id: randomUUID(),
      group_id: randomUUID(),
      task_id: id,
      subagent_id: null,
      tool_use_id: toolUseId,
      position: 0,
      header: 'Release',
      prompt: 'Release tonight?',
      kind: 'yes_no',
      multi: false,
      options: [
        { label: 'Yes', description: null },
        { label: 'No', description: null },
      ],
    },
  ])
  if (question === undefined) {
    throw new Error('not asked')
  }
  return question
}

beforeAll(async () => {
  await started(ago(60))
})

afterEach(async () => {
  await sql`UPDATE task SET archived_at = ${ago(0)}`
})

describe('an idle agent whose background work a restart stopped', () => {
  it('is woken once with what stopped, commands and subagents by name, and it is audited', async () => {
    const id = await idleAgent()
    await store(
      id,
      backgroundChanged(['b1', WAIT], ['a1', 'Review the parser', 'local_agent'], ['w1', 'Watcher', 'x', true]),
    )
    await restart()
    await waitIdle(id)
    const [notice] = await notices(id)
    expect(notice?.body).toContain(`- Command: ${WAIT}\n- Subagent: Review the parser\nCheck how far`)
    expect(read(id)).toHaveLength(1)
    expect(read(id)[0]).toContain(WAIT)
    expect(await audited(id)).toEqual([{ title: id, commands: 1, subagents: 1, other: 0, woken: true }])

    await restart()
    await restart()
    expect(await notices(id)).toHaveLength(1)
    expect(read(id)).toHaveLength(1)
  })

  it('is told from what its open session reported, with nothing recorded by the stop', async () => {
    const id = await idleAgent()
    await runTurn(id, 'Start the review')
    await waitIdle(id)
    sdk.fake.sessions.findLast((session) => session.options.env?.SETI_TASK_ID === id)?.emit(fakeBackground('Review'))
    await vi.waitFor(async () => {
      expect((await rows(id)).at(-1)?.kind).toBe('sdk')
    })
    await vi.waitFor(async () => {
      await tick()
      expect((await findLostWork(Date.now())).map((loss) => loss.taskId)).toEqual([id])
    })
    expect(await restartCuts.recorded()).toEqual(new Map())
  })

  it('hears nothing of work that ended, and only of what still ran', async () => {
    const done = await idleAgent()
    await store(done, backgroundChanged(['b1', WAIT]), backgroundChanged())
    const reported = await idleAgent()
    await store(reported, backgroundChanged(['b1', WAIT]), shellNotification('b1', 'completed', 'done'))
    const part = await idleAgent()
    await store(part, backgroundChanged(['b1', 'Build'], ['b2', WAIT]), backgroundChanged(['b2', WAIT]))
    await restart()
    await waitIdle(part)
    expect(await notices(done)).toEqual([])
    expect(await notices(reported)).toEqual([])
    expect((await notices(part))[0]?.body).not.toContain('Build')
    expect(await notices(part)).toHaveLength(1)
  })

  it('hears nothing of work that ended with its session, or in a life of Seti before the last', async () => {
    const ended = await idleAgent()
    await runTurn(ended, 'Start it')
    await waitIdle(ended)
    await store(ended, backgroundChanged(['b1', WAIT]))
    await tick()
    await endTaskSession(ended)
    const old = await idleAgent()
    await store(old, backgroundChanged(['b1', WAIT]))
    await sql`UPDATE task_message SET created_at = ${ago(90)} WHERE task_id = ${old}`
    await restart()
    expect(await notices(ended)).toEqual([])
    expect(await notices(old)).toEqual([])
  })

  it('hears at the next start what a start cut short left untold', async () => {
    const id = await idleAgent()
    await store(id, backgroundChanged(['b1', WAIT]))
    await tick()
    await started(ago(0))
    await restart()
    await waitIdle(id)
    expect(await notices(id)).toHaveLength(1)
  })

  it('is woken whatever its update mode', async () => {
    const id = await idleAgent()
    await tasks.setInputMode(id, 'off')
    await store(id, backgroundChanged(['b1', WAIT]))
    await restart()
    await waitIdle(id)
    expect(read(id)[0]).toContain(WAIT)
  })

  it('is found on Codex by its subagent that had not finished', async () => {
    const id = await idleAgent()
    await sql`UPDATE task SET runtime = 'codex' WHERE id = ${id}`
    await store(id, codexTurn('done', 'turn/started'), codexTurn('review', 'turn/started'))
    await store(id, codexTurn('done', 'turn/completed'))
    await tick()
    const loss = (await findLostWork(Date.now())).find((each) => each.taskId === id)
    expect(loss?.jobs).toMatchObject([{ kind: 'subagent', label: 'review' }])
  })

  it('names a bounded number of jobs, each clipped and without credentials', async () => {
    const id = await idleAgent()
    const token = `ghp_${'a'.repeat(36)}`
    const many = Array.from({ length: 13 }, (_, n): [string, string] => [`b${String(n)}`, `Job ${String(n)} ${token}`])
    await store(id, backgroundChanged(['long', 'x'.repeat(5000)], ...many))
    await restart()
    await waitIdle(id)
    const body = (await notices(id))[0]?.body ?? ''
    expect(body).toContain('- and 4 more')
    expect(body).not.toContain(token)
    expect(body.length).toBeLessThan(2500)
  })
})

describe('an agent that is not to be woken', () => {
  it('waits on an answer: the answer brings it', async () => {
    const id = await idleAgent()
    await store(id, backgroundChanged(['b1', WAIT]))
    const question = await asks(id, `ask_question:${randomUUID()}`)
    await restart()
    expect(read(id)).toEqual([])
    expect(await audited(id)).toMatchObject([{ woken: false }])
    await settleAll([{ question, item: { action: 'answer', id: question.id, selected: ['Yes'], other: null } }], 'user')
    await handAnswers(id, 'user')
    await waitIdle(id)
    expect(read(id)).toHaveLength(1)
    expect(read(id)[0]).toContain(WAIT)
  })

  it('waits on a permission request a crash cut off: the decision brings it', async () => {
    const id = await idleAgent()
    await store(id, backgroundChanged(['b1', WAIT]))
    await tasks.setStatus(id, 'running', null)
    const request = await permissionRequests.open({
      id: randomUUID(),
      task_id: id,
      tool_name: 'Bash',
      kind: 'tool',
      summary: 'make deploy',
      input: '{}',
      reason: null,
      suggestions: [],
      editable: false,
      timeout_minutes: 60,
    })
    await restart()
    expect(read(id)).toEqual([])
    const task = await tasks.get(id)
    if (task === undefined) {
      throw new Error('no task')
    }
    await answerPermission(task, request.id, { decision: 'deny' })
    await waitIdle(id)
    await vi.waitFor(() => {
      expect(read(id)).toHaveLength(1)
    })
    expect(read(id)[0]).toContain(WAIT)
  })

  it('is archived: it hears nothing', async () => {
    const id = await idleAgent()
    await store(id, backgroundChanged(['b1', WAIT]))
    await sql`UPDATE task SET archived_at = ${ago(0)} WHERE id = ${id}`
    await restart()
    expect(await rows(id)).toHaveLength(1)
  })

  it('has Resume after restart off, or is held by the loop guard: its next message brings it', async () => {
    const off = await idleAgent()
    await store(off, backgroundChanged(['b1', WAIT]))
    await updateAutoArchive({ resume_after_restart: false })
    await restart()
    await updateAutoArchive({ resume_after_restart: true })
    const held = await idleAgent()
    await store(held, backgroundChanged(['b1', WAIT]))
    await tasks.setStatus(held, 'interrupted', null)
    await restartCuts.hold(held, HELD_REASON)
    await restart()
    for (const id of [off, held]) {
      expect(read(id)).toEqual([])
      expect(await notices(id)).toMatchObject([{ delivery: 'with_message' }])
      await runTurn(id, 'Carry on')
      await waitIdle(id)
      expect(read(id)[0]).toContain(WAIT)
    }
  })
})

describe('a cut turn with background work', () => {
  it('hears of it in the resume message only, after a stop and after a crash', async () => {
    const stopped = await idleAgent()
    const crashed = await idleAgent()
    for (const id of [stopped, crashed]) {
      await store(id, backgroundChanged(['b1', WAIT]))
      await tasks.setStatus(id, 'running', null)
    }
    await restartCuts.record([{ task_id: stopped, kind: 'user', background: 1 }])
    await restart()
    await restart()
    for (const id of [stopped, crashed]) {
      await waitIdle(id)
      const prompts = (await rows(id)).flatMap((row) => (row.kind === 'prompt' ? [row.payload.text] : []))
      expect(prompts).toEqual([`${RESUME_PROMPT} ${BACKGROUND_NOTE}`])
      expect(await notices(id)).toEqual([])
    }
  })
})
