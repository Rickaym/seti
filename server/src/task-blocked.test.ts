import { randomUUID } from 'node:crypto'
import type { TaskStatus } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { answerQuestions } from './question-answers.js'
import { callWaitsOn, questionCalls } from './question-calls.js'
import { askQuestions, expireGroup } from './questions.js'
import { questions } from './store/questions.js'
import { refreshBlocked, refreshOnTurnChange, setStall } from './task-blocked.js'
import { publish } from './task-events.js'

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const { FakeSdk, fakeResult } = await import('./fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeResult()
  })
  return { ...(await importOriginal<Record<string, unknown>>()), query: fake.query }
})

refreshOnTurnChange()

let count = 0

async function newTask(status: TaskStatus): Promise<string> {
  count += 1
  const id = `blocked-rule-${String(count)}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  await tasks.setStatus(id, status, null)
  return id
}

/** Records a group of questions the way an ask_question call names it, or as a runtime's own. */
async function openGroup(taskId: string, prompts: readonly string[], own = false) {
  const groupId = randomUUID()
  const asked = await questions.open(
    prompts.map((prompt, position) => ({
      id: randomUUID(),
      group_id: groupId,
      task_id: taskId,
      subagent_id: null,
      tool_use_id: own ? `toolu_${groupId}` : `ask_question:${groupId}`,
      position,
      header: prompt.split(' ')[0] ?? prompt,
      prompt,
      kind: 'yes_no' as const,
      multi: false,
      options: [
        { label: 'Yes', description: null },
        { label: 'No', description: null },
      ],
    })),
  )
  return { groupId, asked }
}

const blockedOf = async (id: string) => (await tasks.get(id))?.blocked ?? null

const DEPLOY = 'Deploy to staging?'
const TAG = 'Tag the release?'

const askInput = {
  questions: [
    {
      question: DEPLOY,
      header: 'Deploy',
      multiSelect: false,
      options: [
        { label: 'Yes', description: '' },
        { label: 'No', description: '' },
      ],
    },
  ],
}

describe('the blocked rule for open questions', () => {
  it('leaves a working agent out of Needs you while no call waits on its question', async () => {
    const id = await newTask('running')
    await openGroup(id, [DEPLOY])
    expect(await refreshBlocked(id)).toBeNull()
  })

  it('holds an idle agent with an open question, until the question is answered', async () => {
    const id = await newTask('idle')
    const { asked } = await openGroup(id, [DEPLOY])
    expect(await refreshBlocked(id)).toBe(`Asks a question: ${DEPLOY}`)
    await answerQuestions({ items: [{ id: asked[0]?.id ?? '', action: 'answer', selected: ['Yes'], other: null }] })
    expect(await blockedOf(id)).toBeNull()
  })

  it('lets an expired question go', async () => {
    const id = await newTask('idle')
    const { groupId } = await openGroup(id, [DEPLOY])
    expect(await refreshBlocked(id)).toBe(`Asks a question: ${DEPLOY}`)
    await expireGroup(groupId, 'the agent went on without an answer')
    expect(await blockedOf(id)).toBeNull()
  })

  it('counts every open group of an idle agent, and only the waited ones of a working agent', async () => {
    const id = await newTask('idle')
    const first = await openGroup(id, [DEPLOY], true)
    const second = await openGroup(id, [TAG])
    expect(await refreshBlocked(id)).toBe(`Asks 2 questions: ${DEPLOY}`)
    await tasks.setStatus(id, 'running', null)
    expect(await refreshBlocked(id)).toBeNull()
    questionCalls.wait(first.groupId)
    questionCalls.wait(second.groupId)
    expect(await refreshBlocked(id)).toBe(`Asks a question: ${DEPLOY}`)
    questionCalls.end(first.groupId)
    questionCalls.end(second.groupId)
    expect(await refreshBlocked(id)).toBeNull()
  })

  it('never holds a working agent on an ask_question, even one a node said it waits on', async () => {
    const id = await newTask('running')
    const { groupId, asked } = await openGroup(id, [DEPLOY])
    questionCalls.nodeWaits(new Set([groupId]))
    try {
      expect(asked.map(callWaitsOn)).toEqual([false])
      const secret = {
        ...asked[0],
        kind: 'secret' as const,
        group_id: groupId,
        server: null,
        tool_use_id: 'ask_question:x',
      }
      expect(callWaitsOn(secret)).toBe(true)
      expect(callWaitsOn({ ...secret, kind: 'choice', server: 'mail' })).toBe(true)
      expect(await refreshBlocked(id)).toBeNull()
    } finally {
      questionCalls.nodeWaits(new Set())
    }
  })

  it("holds a working agent while a runtime's own question call waits", async () => {
    const id = await newTask('running')
    const signal = new AbortController().signal
    const result = askQuestions(id, askInput, { signal, toolUseID: 'toolu_call', requestId: 'call' }, signal)
    await vi.waitFor(async () => {
      expect(await blockedOf(id)).toBe(`Asks a question: ${DEPLOY}`)
    })
    const [open] = await questions.openList(id)
    await answerQuestions({ items: [{ id: open?.id ?? '', action: 'answer', selected: ['No'], other: null }] })
    expect(await result).toMatchObject({ behavior: 'allow' })
    expect(await blockedOf(id)).toBeNull()
  })

  it("shows a working agent's stall over a question no call waits on", async () => {
    const id = await newTask('running')
    await openGroup(id, [DEPLOY])
    await setStall(id, 'silent', 'No output for 25 min while running')
    expect(await blockedOf(id)).toBe('No output for 25 min while running')
    await setStall(id, 'silent', null)
    expect(await blockedOf(id)).toBeNull()
  })

  it('refreshes at turn start and turn end, so the line follows the turn', async () => {
    const id = await newTask('idle')
    await openGroup(id, [DEPLOY])
    expect(await refreshBlocked(id)).toBe(`Asks a question: ${DEPLOY}`)
    await tasks.setStatus(id, 'running', null)
    publish(id, { type: 'status', status: 'running' })
    await vi.waitFor(async () => {
      expect(await blockedOf(id)).toBeNull()
    })
    await tasks.setStatus(id, 'idle', null)
    publish(id, { type: 'status', status: 'idle' })
    await vi.waitFor(async () => {
      expect(await blockedOf(id)).toBe(`Asks a question: ${DEPLOY}`)
    })
  })
})
