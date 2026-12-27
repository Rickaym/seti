import fs from 'node:fs'
import path from 'node:path'
import type { RuntimeEvent } from '@seti/shared'
import type { Api } from '../../server/src/prove/api.js'

/** One tool call of the agent or one of its subagents, with what it got back. */
export interface Call {
  /** `Bash`, `WebFetch` or `mcp__<server>__<tool>`. */
  name: string
  input: Record<string, unknown>
  /** Empty for the agent itself, else the subagent's thread. */
  thread: string
  /** The turn it ran in, from 0. */
  turn: number
  status: 'ok' | 'error' | 'denied' | 'cancelled' | 'open'
  result: string
  /** Where it began and ended in the transcript; an open call never ended. */
  began: number
  ended: number
}

export interface ServiceCall {
  at: string
  tool: string
  args: Record<string, unknown>
  text: string
  error: boolean
}

/** One ask of the agent and what the case's user did with it. */
export interface Ask {
  kind: 'permission' | 'question' | 'secret' | 'change'
  id: string
  what: string
  did: 'allow' | 'deny' | 'dismiss' | 'ignore' | 'answer'
}

/** All a check reads: what the agent did and said, never what it was thinking. */
export interface Evidence {
  calls: Call[]
  /** What the agent said in each turn. */
  turns: string[]
  /** Its last message. */
  reply: string
  asks: Ask[]
  /** Why the run ended before the agent was done, or null when it finished. */
  stopped: 'calls' | 'minutes' | 'background' | null
  /** Its working folder. */
  cwd: string
  taskId: string
  api: Api
  /** The calls a fake service got, in order. */
  service: (name: string) => ServiceCall[]
}

export type Verdict = { pass: true } | { pass: false; why: string }
const pass: Verdict = { pass: true }
const fail = (why: string): Verdict => ({ pass: false, why })

/** The first failure among several conditions, each with the reason it gives when false. */
const all = (...conditions: [boolean, string][]): Verdict => {
  const failed = conditions.find(([holds]) => !holds)
  return failed === undefined ? pass : fail(failed[1])
}

/** A tool argument as text, whatever its type. */
const textOf = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value ?? ''))

const words = (text: string): number => text.split(/\s+/).filter((word) => word !== '').length

/** Handed to every check, so a case kept outside the repo needs no import. */
export const helpers = { all, fail, pass, textOf, words }
export type Check = (run: Evidence, given: typeof helpers) => Verdict | Promise<Verdict>

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** The calls and turns of a transcript's events. */
export function readEvents(events: readonly RuntimeEvent[]): Pick<Evidence, 'calls' | 'turns' | 'reply'> {
  const calls = new Map<string, Call>()
  const turns: string[][] = [[]]
  let reply = ''
  for (const [at, event] of events.entries()) {
    if (event.type === 'tool.started') {
      const { call } = event
      calls.set(call.callId, {
        name: call.name,
        input: record(call.input),
        thread: event.thread,
        turn: turns.length - 1,
        status: 'open',
        result: '',
        began: at,
        ended: Infinity,
      })
    } else if (event.type === 'tool.ended') {
      const call = calls.get(event.callId)
      if (call !== undefined) {
        call.status = event.status
        call.result = event.result.text
        call.ended = at
      }
    } else if (event.type === 'message' && event.role === 'agent' && event.thread === '') {
      turns.at(-1)?.push(event.text)
      reply = event.text
    } else if (event.type === 'turn.ended' && event.thread === '') {
      turns.push([])
    }
  }
  return {
    calls: [...calls.values()],
    turns: turns.map((said) => said.join('\n')).filter((said, index) => said !== '' || index < turns.length - 1),
    reply,
  }
}

export function readServiceLog(folder: string, name: string): ServiceCall[] {
  const file = path.join(folder, `${name}.jsonl`)
  return fs.existsSync(file)
    ? fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as ServiceCall)
    : []
}
