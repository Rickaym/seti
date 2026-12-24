import { randomUUID } from 'node:crypto'
import { SETI_CONTROL_LEVELS, type Question, type Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { setAway } from './away.js'
import { tasks } from './db.js'
import { nodeLink } from './node-link.js'
import { WHILE_WAITING, questionsContext } from './question-guidance.js'
import { stopForRestart } from './restart-state.js'
import { toolsFor } from './seti-tools/levels.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { permissionRequests } from './store/permissions.js'
import { refreshBlocked } from './task-blocked.js'
import { userApi } from './test-api.js'

const app = createApp()
const { sendOk } = userApi(app)

const PUSH = 'Should I push the fix to main?'
const CHECKS = 'Which checks should I run first?'
const INPUT = {
  questions: [
    {
      question: PUSH,
      header: 'Push',
      options: [
        { label: 'Yes', description: 'Push it now' },
        { label: 'No', description: 'Keep it local' },
      ],
    },
    {
      question: CHECKS,
      header: 'Checks',
      multiSelect: true,
      options: [{ label: 'Unit' }, { label: 'Lint' }, { label: 'E2E' }],
    },
  ],
}

const tool = toolsFor('off').find((each) => each.name === 'ask_question')

async function newTask(status: Task['status'] = 'running'): Promise<Task> {
  const id = `ask-question-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setStatus(id, status, null)
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('no task')
  }
  return task
}

/** Calls ask_question as the agent's runtime does through Seti's tool server. */
async function ask(task: Task, input: unknown = INPUT, callId?: string) {
  if (tool === undefined) {
    throw new Error('ask_question is missing')
  }
  return callSetiTool(tool, task.id, input, { callId })
}

const textOf = (result: { content: { text: string }[] }) => result.content[0]?.text ?? ''

const openOf = async (taskId: string) => sendOk<Question[]>('GET', `/questions?task_id=${taskId}`)

const blockedOf = async (taskId: string) => (await sendOk<Task>('GET', `/tasks/${taskId}`)).blocked

describe('ask_question', () => {
  it('reaches every agent at every Seti control level', () => {
    for (const level of SETI_CONTROL_LEVELS) {
      expect(toolsFor(level).map((each) => each.name)).toContain('ask_question')
    }
  })

  it('returns at once, telling the agent how the answers come and what to do meanwhile', async () => {
    const task = await newTask()
    const done = await ask(task, INPUT, 'toolu_01AskCall')
    expect(done.isError).toBeUndefined()
    const open = await openOf(task.id)
    expect(open.map((q) => [q.header, q.kind, q.multi])).toEqual([
      ['Push', 'yes_no', false],
      ['Checks', 'choice', true],
    ])
    expect(open.map((q) => q.tool_use_id)).toEqual(['ask_question:toolu_01AskCall', 'ask_question:toolu_01AskCall'])
    const text = textOf(done)
    expect(text).toContain('Asked: the user sees your questions in Seti now.')
    expect(text).toContain('The answers reach you later as a message from Seti')
    expect(text).toContain('do only work the answers cannot change')
    expect(text).toContain('do not act on what you asked about')
    expect(text).toContain('take no step that depends on the answers and cannot be undone')
    expect(text).toContain('If nothing else is left, end your turn')
    expect(text).toContain(`ask="${open[0]?.group_id ?? ''}"`)
    await auditEvents.settled()
    expect((await auditEvents.latest('task.question_asked'))?.subject_id).toBe(task.id)
  })

  it('says the same in the guidance every agent gets', () => {
    expect(questionsContext()).toContain(WHILE_WAITING)
    expect(questionsContext()).toContain('with any risk in the option description, then end your turn')
    expect(questionsContext()).not.toContain('your call waits there')
  })

  it('holds a working agent in nothing, and an idle one in Needs you', async () => {
    const task = await newTask()
    await ask(task)
    expect(await blockedOf(task.id)).toBeNull()
    await tasks.setStatus(task.id, 'idle', null)
    await refreshBlocked(task.id)
    expect(await blockedOf(task.id)).toBe(`Asks 2 questions: ${PUSH}`)
  })

  it('records nothing for questions the agent already has open, and says they still wait', async () => {
    const task = await newTask()
    await ask(task)
    const again = textOf(await ask(task))
    expect(again).toContain('You already asked this, and it still waits for the user in Seti: "Push", "Checks".')
    expect(again).toContain('The answers reach you later as a message from Seti')
    const partly = { questions: [INPUT.questions[0], { ...INPUT.questions[1], question: 'Which lint rules?' }] }
    expect(textOf(await ask(task, partly))).toContain('1 of them you had asked already')
    expect((await openOf(task.id)).map((q) => q.prompt)).toEqual([PUSH, CHECKS, 'Which lint rules?'])
  })

  it('leaves the questions open while Away is on, with the away words beside the result', async () => {
    const task = await newTask()
    await setAway({ on: true })
    try {
      const text = textOf(await ask(task))
      expect(text).toContain('Asked: the user sees your questions in Seti now.')
      expect(text).toContain('[Away]')
      expect((await openOf(task.id)).map((q) => [q.status, q.answered_by])).toEqual([
        ['open', null],
        ['open', null],
      ])
    } finally {
      await setAway({ on: false })
    }
  })

  it('needs no permission request when a runtime asks Seti about the call first', async () => {
    const task = await newTask()
    const decided = {
      callId: 'call-ask',
      kind: 'mcp',
      name: 'mcp__seti__ask_question',
      input: INPUT,
      mcp: { server: 'seti', tool: 'ask_question' },
    }
    expect(await nodeLink.ask(task.id, 'call.decide', { call: decided })).toEqual({ allow: true })
    expect(await permissionRequests.pending(task.id)).toEqual([])
  })

  it('refuses a question with fewer than two options before recording it', async () => {
    const task = await newTask()
    const one = { questions: [{ question: 'Go?', header: 'Go', options: [{ label: 'Yes' }] }] }
    const done = await ask(task, one)
    expect(done.isError).toBe(true)
    expect(await sendOk<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)).toEqual([])
  })

  it('stays one group when a node sends the same call again after a restart', async () => {
    const task = await newTask()
    const frame = {
      type: 'ask' as const,
      id: randomUUID(),
      agent: task.id,
      ask: 'tool.call' as const,
      body: { server: 'seti', tool: 'ask_question', args: INPUT },
    }
    expect(JSON.stringify(await nodeLink.answer(frame, new AbortController().signal))).toContain('Asked:')
    const open = await openOf(task.id)
    expect(await permissionRequests.pending(task.id)).toEqual([])
    stopForRestart()
    expect(JSON.stringify(await nodeLink.answer(frame, new AbortController().signal))).toContain('Asked:')
    expect((await openOf(task.id)).map((q) => q.id)).toEqual(open.map((q) => q.id))
    expect(await sendOk<Question[]>('GET', `/questions?task_id=${task.id}&all=true`)).toHaveLength(2)
  })
})
