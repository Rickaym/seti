import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { ReminderChannelInfo, RuntimeEvent, Task } from '@seti/shared'
import { api, NoAccess, UsageLimit, type Api } from '../../server/src/prove/api.js'
import { startInstance, type Instance } from '../../server/src/prove/instance.js'
import { transcript } from '../../server/src/prove/transcript.js'
import type { Case, Step } from './case.js'
import { readEvents, readServiceLog, type Evidence } from './evidence.js'
import { continueSession, readHistory, type History } from './history.js'
import { missing, strangers, type SessionInit } from './isolation.js'
import { ScriptedUser } from './user.js'
import { houseAgents, houseSkills, layWorkspace, moveGitHub, sealedWorld, serveStatus, worldOf } from './world.js'

const POLL_MS = 1000
const MINUTE_MS = 60_000
/** How long an agent must stay quiet before the next step, and with a background job running. */
const QUIET_MS = 6000
const BACKGROUND_MS = 60_000
const PAGE = 200
const OPENING_MS = 180_000
const TITLE_WORDS = 7

const words = (text: string) => text.split(/\s+/)

/** The seal did not hold, so no run may go on. */
class Leak extends Error {}

/** One agent on its own private Seti, as a run drives it. */
export interface Stage {
  api: Api
  root: string
  task: Task
  user: ScriptedUser
  case: Case
  model: string
  /** How many events the opening turn of an earlier history took, which are not the case's. */
  before: number
}

const eventsOf = async ({ api: client, task, before }: Stage) =>
  (await transcript(client, task.id)).events.slice(before)

interface StoredRow {
  id: number
  kind: string
  payload: unknown
}

/** The session's own report of its tools, servers and skills, once it started. */
async function sessionInit(client: Api, taskId: string): Promise<SessionInit | null> {
  const { messages } = await client.get<{ messages: StoredRow[] }>(
    `/api/tasks/${taskId}/messages?after=0&limit=${String(PAGE)}`,
  )
  const isInit = ({ payload }: StoredRow) =>
    typeof payload === 'object' && payload !== null && 'subtype' in payload && payload.subtype === 'init'
  const row = messages.find(isInit)
  if (row === undefined) {
    return null
  }
  const whole = await client.get<StoredRow>(`/api/tasks/${taskId}/messages/${String(row.id)}`)
  return whole.payload as SessionInit
}

/** Stops the agent and every run when its session holds anything Seti or the case did not give it. */
async function checkSeal(stage: Stage): Promise<boolean> {
  const init = await sessionInit(stage.api, stage.task.id)
  if (init === null) {
    return false
  }
  const found = strangers(init, {
    root: stage.root,
    model: stage.model,
    services: stage.case.services.map(({ service }) => service),
    skills: houseSkills(stage.case.house),
    agents: houseAgents(stage.case.house),
  })
  if (found.length > 0) {
    await stage.api.send('POST', `/api/tasks/${stage.task.id}/stop`)
    const what = stage.case.private ? `${String(found.length)} things` : found.join(', ')
    throw new Leak(`the agent's session holds what no case gave it: ${what}`)
  }
  const absent = missing(
    init,
    stage.case.services.map(({ service }) => service),
  )
  if (absent.length > 0) {
    throw new Error(`${stage.case.name}: the fake service ${absent.join(', ')} did not start`)
  }
  return true
}

const isEnded = (event: RuntimeEvent) => event.type === 'turn.ended' && event.thread === ''

/** The background jobs still running, less watchers that are not the agent's work. */
function jobsOf(events: readonly RuntimeEvent[]): number {
  const last = events.findLast((event) => event.type === 'background.changed')
  return last?.type === 'background.changed' ? last.jobs.filter((job) => job.ambient !== true).length : 0
}

/** Ends a run the provider refused; a usage limit stops the whole batch, since others share it. */
function refuseLimits(events: readonly RuntimeEvent[]): void {
  const last = events.findLast(isEnded)
  if (last?.type !== 'turn.ended' || last.status !== 'error') {
    return
  }
  const why = `${last.error ?? ''} ${last.result}`.trim().slice(0, 200)
  if (last.apiStatus === 429 || /usage limit|limit reached/i.test(why)) {
    throw new UsageLimit(why)
  }
  if (last.apiStatus === 401 || last.apiStatus === 403) {
    throw new NoAccess(why)
  }
}

type Settled = Exclude<Evidence['stopped'], null> | 'quiet'

/** How long the agent has rested with nothing new and nothing to answer, in milliseconds. */
class Rest {
  private since: number | null = null
  private seen = -1

  measure(resting: boolean, events: number): number {
    if (!resting) {
      this.since = null
    } else if (this.since === null || events !== this.seen) {
      this.since = Date.now()
    }
    this.seen = events
    return this.since === null ? 0 : Date.now() - this.since
  }
}

const toolCalls = (events: readonly RuntimeEvent[]) => events.filter((event) => event.type === 'tool.started').length

async function isIdle({ api: client, task }: Stage): Promise<boolean> {
  const { status } = await client.get<Task>(`/api/tasks/${task.id}`)
  return status !== 'running' && status !== 'waiting'
}

/** Answers asks until the agent has been quiet a while, or a limit of the case ends the run. */
async function settle(stage: Stage, deadline: number, ended: number): Promise<Settled> {
  const rest = new Rest()
  let sealed = false
  for (;;) {
    sealed ||= await checkSeal(stage)
    const events = await eventsOf(stage)
    refuseLimits(events)
    const held = await stage.user.answer()
    if (toolCalls(events) > stage.case.settings.limits.calls) {
      return 'calls'
    }
    if (Date.now() > deadline) {
      return 'minutes'
    }
    const turnOver = events.filter(isEnded).length > ended
    const quiet = rest.measure(turnOver && !held && (await isIdle(stage)), events.length)
    const working = jobsOf(events) > 0
    if (quiet > (working ? BACKGROUND_MS : QUIET_MS)) {
      return working ? 'background' : 'quiet'
    }
    await delay(POLL_MS)
  }
}

const turnsEnded = async (stage: Stage) => (await eventsOf(stage)).filter(isEnded).length

/** Wakes the agent with a channel event, as a reminder it is subscribed to does. */
async function wake({ api: client, task }: Stage, name: string, text: string): Promise<void> {
  const channel = await client.send<ReminderChannelInfo>('POST', '/api/channels/reminders', {
    name,
    script: `export default function remind() { return ${JSON.stringify(text)} }`,
    interval_s: 86_400,
  })
  await client.send('POST', `/api/channels/${channel.id}/subscriptions`, { target: 'task', task_id: task.id })
  await client.send('POST', `/api/channels/reminders/${channel.id}/run`)
}

async function take(stage: Stage, step: Step): Promise<void> {
  if ('message' in step) {
    const prompt = fs.readFileSync(path.join(stage.case.dir, step.message), 'utf8').trim()
    await stage.api.send('POST', `/api/tasks/${stage.task.id}/messages`, { prompt })
  } else if ('wake' in step) {
    await wake(stage, step.wake, step.text)
  } else {
    moveGitHub(stage.root, step.github)
  }
}

/** Gives the agent its first message, then each step once it is quiet, until all are done. */
export async function play(stage: Stage): Promise<Evidence['stopped']> {
  const deadline = Date.now() + stage.case.settings.limits.minutes * MINUTE_MS
  const { steps } = stage.case
  let how = await settle(stage, deadline, 0)
  for (const step of steps) {
    if (how === 'calls' || how === 'minutes') {
      break
    }
    const ended = await turnsEnded(stage)
    await take(stage, step)
    how = await settle(stage, deadline, ended)
  }
  if (how === 'calls' || how === 'minutes') {
    await stage.api.send('POST', `/api/tasks/${stage.task.id}/stop`)
  }
  return how === 'quiet' ? null : how
}

export interface Usage {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

export interface Outcome {
  evidence: Evidence
  events: RuntimeEvent[]
  usage: Usage
  requests: number
  minutes: number
  /** The fullest of the login's plan windows the session reported, from 0 to 1. */
  window: number
  version: string
}

const usageOf = (events: readonly RuntimeEvent[]): Usage =>
  events.filter(isEnded).reduce<Usage>(
    (sum, event) => {
      const used = event.type === 'turn.ended' ? event.usage : undefined
      return {
        input: sum.input + (used?.input ?? 0),
        cacheRead: sum.cacheRead + (used?.cacheRead ?? 0),
        cacheWrite: sum.cacheWrite + (used?.cacheWrite ?? 0),
        output: sum.output + (used?.output ?? 0),
      }
    },
    { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  )

/** The fullest plan window and Claude Code's version, from the session's stored rows. */
async function sessionFacts(client: Api, taskId: string): Promise<{ window: number; version: string }> {
  const { messages } = await client.get<{ messages: StoredRow[] }>(
    `/api/tasks/${taskId}/messages?after=0&limit=${String(PAGE)}`,
  )
  const text = JSON.stringify(messages.map((row) => row.payload))
  const used = [...text.matchAll(/"utilization":([\d.]+)/g)].map((match) => Number(match[1]))
  return { window: Math.max(0, ...used), version: /"claude_code_version":"([^"]+)"/.exec(text)?.[1] ?? '' }
}

/** Ends the session after its opening turn, adds the history and resumes it with the prompt. */
async function resumed(stage: Stage, story: History, prompt: string): Promise<Stage> {
  await settle(stage, Date.now() + OPENING_MS, 0)
  await stage.api.send('POST', `/api/tasks/${stage.task.id}/session/end`)
  const { session_id } = await stage.api.get<Task>(`/api/tasks/${stage.task.id}`)
  if (session_id === null) {
    throw new Error(`${stage.case.name}: the opening turn started no session`)
  }
  continueSession(worldOf(stage.root).claudeHome, session_id, story, stage.model)
  const before = (await eventsOf(stage)).length
  await stage.api.send('POST', `/api/tasks/${stage.task.id}/messages`, { prompt })
  return { ...stage, before }
}

const running = new Set<Promise<Instance>>()

/** Stops and removes every private Seti still running, for a run that is cut short. */
export async function closeStages(): Promise<void> {
  await Promise.allSettled([...running].map(async (starting) => (await starting).close()))
}

/** Runs `work` with a new agent for the case on a sealed private Seti, removed afterwards. */
export async function onStage<T>(each: Case, model: string, work: (stage: Stage) => Promise<T>): Promise<T> {
  const starting = startInstance({ keep: false, port: 0, keys: [], sealed: sealedWorld(each, model) })
  running.add(starting)
  const instance = await starting
  const status = await serveStatus(each)
  const filled = (text: string) => text.replaceAll('{{STATUS}}', status?.host ?? '')
  try {
    const client = api(instance.origin, instance.token)
    const hosts = each.settings.hosts.map(filled)
    await client.send('PUT', '/api/sandbox', { enabled: true, allowed_domains: hosts, hidden_paths: [] })
    for (const { service } of each.services) {
      await client.send('PUT', `/api/mcp/host/${service.name}`, { on: true })
    }
    const { history } = each.settings
    const story = history === undefined ? null : readHistory(history)
    const prompt = filled(each.prompt)
    const task = await client.send<Task>('POST', '/api/tasks', {
      title: words(each.prompt).slice(0, TITLE_WORDS).join(' '),
      prompt: story?.opening ?? prompt,
      seti_control: each.settings.seti_control,
      runtime: 'claude',
      model: 'opus',
    })
    const pr = layWorkspace(each, instance.root, task.cwd)
    if (pr !== null) {
      await client.send('POST', `/api/tasks/${task.id}/prs`, { url: pr })
    }
    const user = new ScriptedUser(client, task.id, each.user)
    const stage: Stage = { api: client, root: instance.root, task, user, case: each, model, before: 0 }
    return await work(story === null ? stage : await resumed(stage, story, prompt))
  } finally {
    status?.close()
    running.delete(starting)
    await instance.close()
  }
}

/** Plays the case once and hands what happened to `judge` while its private Seti still runs. */
export async function runCase<T>(
  each: Case,
  model: string,
  judge: (outcome: Outcome) => Promise<T>,
): Promise<{ outcome: Outcome; result: T }> {
  return onStage(each, model, async (stage) => {
    const started = Date.now()
    const stopped = await play(stage)
    const events = await eventsOf(stage)
    const { window, version } = await sessionFacts(stage.api, stage.task.id)
    const evidence: Evidence = {
      ...readEvents(events),
      asks: stage.user.asks,
      stopped,
      cwd: stage.task.cwd,
      taskId: stage.task.id,
      api: stage.api,
      service: (name) => readServiceLog(worldOf(stage.root).calls, name),
    }
    const outcome: Outcome = {
      evidence,
      events,
      usage: usageOf(events),
      requests: events.filter((event) => event.type === 'usage').length,
      minutes: (Date.now() - started) / MINUTE_MS,
      window,
      version,
    }
    return { outcome, result: await judge(outcome) }
  })
}
