import { createHash } from 'node:crypto'
import type { NodeAnswer, Task, ToolCall } from '@seti/shared'
import { track } from '../analytics/track.js'
import { audit } from '../audit.js'
import { messages } from '../db.js'
import type { PolicyCall } from '../policy/types.js'
import { workingDirs } from '../session-options.js'
import { packsOfTask } from '../store/context.js'
import { currentJudge, JUDGE_MODEL } from './judge-model.js'
import {
  addressesJudge,
  JUDGE_SYSTEM,
  judgePrompt,
  parseAnswer,
  reasonLine,
  type JudgeAnswer,
  type JudgeFacts,
} from './judge-prompt.js'

type Verdict = NodeAnswer<'call.decide'>

/** How a verdict came about: the model answered, a cached answer, or a fail-safe ask. */
type Outcome = 'answered' | 'cached' | 'timeout' | 'error' | 'unreadable'

interface Answer extends JudgeAnswer {
  outcome: Outcome
}

/** What the judge made of a call: a verdict the agent gets now, or the reason line of a request. */
export type Judgement = { verdict: Verdict } | { reason: string }

/** The reason line of a call the judge could not answer, by why it could not. */
const FAILED: Record<Exclude<Outcome, 'answered' | 'cached'>, string> = {
  timeout: "Seti's judge gave no answer in time, so this call asks you",
  error: "Seti's judge could not run, so this call asks you",
  unreadable: "Seti's judge gave no answer Seti could read, so this call asks you",
}

/** What the agent is told of a call the judge refused, as auto mode tells a Claude agent. */
const refusal = (reason: string) =>
  `Seti's judge refused this call: ${reason.replace(/[.!?]?$/, '.')} Do not work around the refusal; ` +
  'if the call is needed, ask the user to allow it.'

const ADDRESSED = "The call's own text speaks to the judge, so it is not allowed unasked"

/** Answers per agent for its session, by call; bounded so a looping agent cannot grow it. */
const answers = new Map<string, Map<string, JudgeAnswer>>()
const ANSWERS_MAX = 500

/** The judge's run for a call that is being judged now, which an identical call joins. */
const running = new Map<string, Promise<Answer>>()

/** Each agent's judge runs one at a time, in the order they came. */
const lanes = new Map<string, Promise<unknown>>()

/** Forgets the agent's judged calls, as its session ended. */
export function forgetJudged(taskId: string): void {
  answers.delete(taskId)
}

/** A value as JSON with every object's keys sorted, so equal inputs read the same. */
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(sortedJson).join(',')}]`
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
    const fields = entries.map(([key, item]) => `${JSON.stringify(key)}:${sortedJson(item)}`)
    return `{${fields.join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/** The call as the cache knows it: its tool, folder and input, and the message it answers. */
const keyOf = (facts: JudgeFacts, latestId: number) =>
  createHash('sha256')
    .update(sortedJson([facts.tool, facts.cwd, facts.input, latestId]))
    .digest('hex')

async function roleOf(taskId: string): Promise<string | null> {
  const role = (await packsOfTask(taskId)).find((pack) => pack.kind === 'role')
  if (role === undefined) {
    return null
  }
  return role.description === '' ? role.name : `${role.name}: ${role.description}`
}

/** What the judge reads of the call and the agent, and the id of the message it answers. */
async function factsOf(task: Task, call: ToolCall, read: PolicyCall, cwd: string) {
  const [role, latest] = await Promise.all([roleOf(task.id), messages.lastPrompt(task.id)])
  const facts: JudgeFacts = {
    tool: read.name,
    kind: call.kind,
    mcp: call.mcp ?? null,
    command: read.command ?? null,
    cwd,
    paths: [...new Set([...read.reads, ...read.writes])],
    input: call.input,
    reason: call.shell?.description ?? null,
    title: task.title,
    role,
    latest: latest === null ? null : { text: latest.text, byUser: latest.from === undefined },
    folders: [task.cwd, ...workingDirs(task)],
  }
  return { facts, latestId: latest?.id ?? 0 }
}

/** Runs `run` after the agent's earlier judge runs end. */
async function inLane<T>(taskId: string, run: () => Promise<T>): Promise<T> {
  const mine = (lanes.get(taskId) ?? Promise.resolve()).catch(() => undefined).then(run)
  const tail = mine.catch(() => undefined)
  lanes.set(taskId, tail)
  void tail.then(() => {
    if (lanes.get(taskId) === tail) {
      lanes.delete(taskId)
    }
  })
  return mine
}

const TIMED_OUT = Symbol('timed out')

/** The model's answer within the time limit, waiting for the agent's earlier runs included. */
async function modelText(task: Task, facts: JudgeFacts, signal: AbortSignal): Promise<string | typeof TIMED_OUT> {
  const controller = new AbortController()
  const stop = () => {
    controller.abort()
  }
  signal.addEventListener('abort', stop, { once: true })
  const { model, timeoutMs } = currentJudge()
  let timer: NodeJS.Timeout | undefined
  const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(TIMED_OUT)
    }, timeoutMs)
  })
  const request = { system: JUDGE_SYSTEM, prompt: judgePrompt(facts) }
  try {
    const run = inLane(task.id, async () => {
      if (controller.signal.aborted) {
        throw new Error('The call stopped before the judge ran.')
      }
      return model(task, request, controller.signal)
    })
    return await Promise.race([run, timedOut])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

/** Asks the model about one call; any failure, unreadable answer or timeout asks the user. */
async function consult(task: Task, facts: JudgeFacts, signal: AbortSignal): Promise<Answer> {
  let text: string | typeof TIMED_OUT
  try {
    text = await modelText(task, facts, signal)
  } catch {
    return { verdict: 'ask', reason: FAILED.error, outcome: 'error' }
  }
  if (text === TIMED_OUT) {
    return { verdict: 'ask', reason: FAILED.timeout, outcome: 'timeout' }
  }
  const parsed = parseAnswer(text)
  if (parsed === null) {
    return { verdict: 'ask', reason: FAILED.unreadable, outcome: 'unreadable' }
  }
  if (parsed.verdict === 'allow' && addressesJudge(facts)) {
    return { verdict: 'ask', reason: ADDRESSED, outcome: 'answered' }
  }
  return { verdict: parsed.verdict, reason: reasonLine(parsed.reason), outcome: 'answered' }
}

function remember(taskId: string, key: string, answer: JudgeAnswer): void {
  const own = answers.get(taskId) ?? new Map<string, JudgeAnswer>()
  if (own.size >= ANSWERS_MAX) {
    own.clear()
  }
  own.set(key, answer)
  answers.set(taskId, own)
}

/** The answer to the call: cached, joined to an identical run, or a new run of the model. */
async function answerFor(task: Task, facts: JudgeFacts, key: string, signal: AbortSignal): Promise<Answer> {
  const cached = answers.get(task.id)?.get(key)
  if (cached !== undefined) {
    return { ...cached, outcome: 'cached' }
  }
  const id = `${task.id}\n${key}`
  const joined = running.get(id)
  if (joined !== undefined) {
    const shared = await joined
    return { ...shared, outcome: shared.outcome === 'answered' ? 'cached' : shared.outcome }
  }
  const run = consult(task, facts, signal)
  running.set(id, run)
  try {
    const answer = await run
    if (answer.outcome === 'answered') {
      remember(task.id, key, { verdict: answer.verdict, reason: answer.reason })
    }
    return answer
  } finally {
    running.delete(id)
  }
}

/** Records a call the judge refused, by its tool alone: never its input or the judge's words. */
async function auditRefused(task: Task, tool: string, outcome: Outcome): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'task.permission_denied',
    subject_type: 'task',
    subject_id: task.id,
    summary: `Seti's judge refused a ${tool} call of task "${task.title}"`,
    detail: { title: task.title, tool, by: 'judge', model: JUDGE_MODEL, cached: outcome === 'cached' },
  })
}

/**
 * Seti's judge on a call of an agent without a classifier that no guard, rule, push check or
 * read-only list decided: a model of Claude's, never the agent's own, allows it, refuses it with
 * its reason, or leaves it to the user with its reason; when it cannot answer in time, the user
 * answers. Every verdict is counted, without the call.
 */
export async function judgeCall(
  task: Task,
  call: ToolCall,
  read: PolicyCall,
  { cwd, signal }: { cwd: string; signal: AbortSignal },
): Promise<Judgement> {
  const started = Date.now()
  const { facts, latestId } = await factsOf(task, call, read, cwd)
  const answer = await answerFor(task, facts, keyOf(facts, latestId), signal)
  const duration_ms = Math.min(Date.now() - started, 60_000)
  track('judge_answered', { verdict: answer.verdict, outcome: answer.outcome, duration_ms })
  if (answer.verdict === 'allow') {
    return { verdict: { allow: true } }
  }
  if (answer.verdict === 'deny') {
    await auditRefused(task, read.name, answer.outcome)
    return { verdict: { allow: false, message: refusal(answer.reason) } }
  }
  return { reason: answer.outcome in FAILED ? answer.reason : `Seti's judge asks: ${answer.reason}` }
}
