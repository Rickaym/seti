import { randomUUID } from 'node:crypto'
import { askQuestionInput, type Task } from '@seti/shared'
import { expect } from 'vitest'
import { tasks } from '../../db.js'
import { inputPreface } from '../../input-preface.js'
import { settleAll } from '../../question-delivery.js'
import { askThroughSeti } from '../../question-tool.js'
import { questions as openQuestions } from '../../store/questions.js'
import { closed, ofType, turnEnd, type Case } from './case.js'
import type { NeutralHost, Questions } from './target.js'

const ASK = {
  call: { tool: 'ask', args: { questions: [{ text: 'Which colour?', options: ['red', 'blue'] }] } },
}

const ASK_ARGS = {
  questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'red' }, { label: 'blue' }] }],
}

/** An agent in Seti for the ask, as Seti's own ask_question records it. */
async function askingAgent(): Promise<Task> {
  const id = `conformance-ask-${randomUUID()}`
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the agent was not recorded')
  }
  return task
}

/** The user answers the agent's open question in Seti; returns the update Seti hands the agent. */
async function answered(task: Task): Promise<{ groupId: string; text: string }> {
  const [question] = await openQuestions.openList(task.id)
  if (question === undefined) {
    throw new Error('no open question')
  }
  const item = { action: 'answer' as const, id: question.id, selected: ['blue'], other: null }
  await settleAll([{ question, item }], 'user')
  return { groupId: question.group_id, text: (await inputPreface(task.id))?.text ?? '' }
}

/** Structured questions: they reach the user, the answers reach the runtime, interrupts end them. */
export const QUESTIONS: Case[] = [
  {
    id: 'Q-1',
    title: "a structured question reaches the host with its options, and the user's answer reaches the runtime",
    proves: 'LVL-8 the question tool; ATT asking',
    run: async (subject) => {
      const asked: Questions[] = []
      const host: NeutralHost = {
        decide: async () => Promise.resolve({ allow: true }),
        ask: async (questions) => {
          asked.push(questions)
          return Promise.resolve({ 'Which colour?': 'blue' })
        },
      }
      const run = await subject.open(subject.rig({ turns: [[ASK, { say: 'noted' }]] }), { host })
      run.send('go')
      await turnEnd(run, 1)
      expect(asked).toEqual([[expect.objectContaining({ text: 'Which colour?', options: ['red', 'blue'] })]])
      const [started] = ofType(run, 'tool.started')
      const [ended] = ofType(run, 'tool.ended')
      expect(started?.call.kind).toBe('question')
      expect(ended).toMatchObject({ status: 'ok', callId: started?.call.callId })
      expect(ended?.result.text).toContain('blue')
      await closed(run)
    },
  },
  {
    id: 'Q-2',
    title: 'an interrupt while a question waits ends the turn and aborts the question',
    proves: 'TURN-3',
    run: async (subject) => {
      const signals: AbortSignal[] = []
      const host: NeutralHost = {
        decide: async () => Promise.resolve({ allow: true }),
        ask: async (_questions, signal) => {
          signals.push(signal)
          return new Promise(() => undefined)
        },
      }
      const run = await subject.open(subject.rig({ turns: [[ASK]] }), { host })
      run.send('go')
      await run.until((event) => event.type === 'tool.started', 'the question')
      await run.interrupt()
      await turnEnd(run, 1)
      expect(signals.map((signal) => signal.aborted)).toEqual([true])
      await closed(run)
    },
  },
  {
    id: 'Q-3',
    title: "an ask through Seti's tool returns at once, the turn goes on, and Seti's answers join it",
    proves: 'LVL-8 ask_question returns at once; LVL-24 answers join the running turn, or run next',
    run: async (subject) => {
      const task = await askingAgent()
      const run = async (args: Record<string, unknown>) => askThroughSeti(task, askQuestionInput.parse(args))
      const call = { tool: 'seti.ask_question', args: ASK_ARGS, run }
      const script = {
        turns: [[{ call }, { say: 'working' }, { awaitInput: true as const }, { recall: true as const }]],
      }
      const joins = subject.profile.input.steer === 'next_step'
      const opened = await subject.open(subject.rig(script))
      opened.send('one')
      const ended = await opened.until((event) => event.type === 'tool.ended', 'the ask')
      expect(ended.type === 'tool.ended' ? ended.result.text : '').toContain('Asked: the user sees your questions')
      if (joins) {
        await opened.until((event) => event.type === 'message' && event.text === 'working', 'working')
      }
      const update = await answered(task)
      expect(update.text).toContain(`<seti-answer ask="${update.groupId}" answered_by="the user">`)
      opened.send(update.text)
      const first = await turnEnd(opened, 1)
      const read = joins ? first.result : (await turnEnd(opened, 2)).result
      expect(read).toContain(`ask="${update.groupId}"`)
      expect(read).toContain('"user_picked"')
      if (joins) {
        expect(read.startsWith('one|')).toBe(true)
      }
      await closed(opened)
    },
  },
]
