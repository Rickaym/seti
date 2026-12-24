import { expect } from 'vitest'
import { closed, ofType, turnEnd, type Case } from './case.js'
import { echoOf } from './script.js'
import type { NeutralHost, Questions } from './target.js'

const ASK = {
  call: { tool: 'ask', args: { questions: [{ text: 'Which colour?', options: ['red', 'blue'] }] } },
}

/** Seti's ask_question as a tool server's call: it returns at once with Seti's own words. */
const ASK_THROUGH_SETI = {
  call: {
    tool: 'seti.ask_question',
    args: {
      questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'red' }, { label: 'blue' }] }],
    },
    output: 'Asked: the user sees your questions in Seti now.',
  },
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
    title: "an ask through Seti's tool returns at once, the turn goes on, and the answers sent later join it",
    proves: 'LVL-24 answers join the running turn at its next step, or run next',
    run: async (subject) => {
      const script = {
        turns: [[ASK_THROUGH_SETI, { say: 'working' }, { awaitInput: true as const }, { recall: true as const }]],
      }
      const run = await subject.open(subject.rig(script))
      const joins = subject.profile.input.steer === 'next_step'
      run.send('one')
      const ended = await run.until((event) => event.type === 'tool.ended', 'the ask')
      expect(ended.type === 'tool.ended' ? ended.result.text : '').toContain('Asked')
      if (joins) {
        await run.until((event) => event.type === 'message' && event.text === 'working', 'working')
      }
      run.send('answers')
      const first = await turnEnd(run, 1)
      if (joins) {
        expect(first.result).toBe('one|answers')
      } else {
        expect((await turnEnd(run, 2)).result).toBe(echoOf(['answers']))
      }
      await closed(run)
    },
  },
]
