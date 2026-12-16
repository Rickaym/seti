import path from 'node:path'
import { expect, request as api } from '@playwright/test'
import { callerWav, finish, RESULTS, startCall, test, until, type Call, type Script } from './support/desktop.js'
import { GITHUB_MERGE, holdRequests, MAIL_SEND, SLACK_SEND } from './support/held.js'
import type { Stack } from './support/stack.js'
import { check, Timeline, type Check } from './support/timeline.js'

/** Words a spoken line must never carry: a channel's mark said aloud, or a send's format. */
const UNSPOKEN = ['hashtag', 'plain text', 'plaintext', 'markdown', 'content type', 'text/plain', '#']
const ANNOUNCE_WAIT_SECS = 80
const WAKES = 10
const WAKE_GAP_SECS = 20
/** Said while asleep without the phrase, which the EA must not answer. */
const BARE = 'What is on my list?'
const COMMANDS = [
  'what is on my list',
  'read me the last update',
  'how is the build going',
  'what needs me now',
  'any news from the agents',
  'pause the release work',
  'what time is my next meeting',
  'is the deploy finished',
  'summarise the open pull requests',
  'what did the reviewer say',
]

async function verdict(call: Call, name: string, checks: () => Check[], notes: () => string[]): Promise<void> {
  await finish(call)
  const line = call.timeline.write(checks(), name, notes())
  process.stdout.write(`${line}\n`)
  expect(checks().filter((each) => !each.ok)).toEqual([])
}

/** What the EA said from `from` on, in order, as one text. */
const saidSince = (tl: Timeline, from: number, to = Infinity) =>
  tl
    .ea('ea-says', from, to)
    .map((row) => String(row.text))
    .join(' ')

/** Holds `rows` and waits for the EA to announce the last of them on its own. */
async function announced(call: Call, stack: Stack, rows: Record<string, unknown>[], expected: string) {
  const from = call.timeline.mark('held', { ids: rows.map((row) => row.id) })
  await holdRequests(stack, rows)
  const deadline = Date.now() + ANNOUNCE_WAIT_SECS * 1000
  while (Date.now() < deadline && !saidSince(call.timeline, from).includes(expected)) {
    await new Promise((resolve) => setTimeout(resolve, 1000))
    await call.timeline.pull()
  }
  return from
}

test('announce: held Slack, mail and GitHub calls are said in words, never marks or formats', async ({ stack }) => {
  const timeline = new Timeline(stack.fakes, path.join(RESULTS, 'announce'))
  const wav = callerWav(timeline.dir, 300, [[12, 'What is the weather in London?']])
  const call = await startCall(stack, timeline, wav)
  await until(call, 30)
  const steps = [
    { rows: [SLACK_SEND], expected: 'the release-notes Slack channel' },
    { rows: [SLACK_SEND, MAIL_SEND], expected: 'ana@example.com' },
    { rows: [SLACK_SEND, MAIL_SEND, GITHUB_MERGE], expected: 'pull request 582 in web' },
  ]
  const starts: number[] = []
  for (const step of steps) {
    starts.push(await announced(call, stack, step.rows, step.expected))
  }
  const said = (i: number) => saidSince(timeline, starts[i] ?? 0, starts[i + 1] ?? Infinity)
  await verdict(
    call,
    'announce',
    () => [
      ...steps.map((step, i) => check(`announced ${String(i + 1)}`, said(i).includes(step.expected), said(i))),
      ...UNSPOKEN.map((word) => {
        const all = saidSince(timeline, starts[0] ?? 0).toLowerCase()
        return check(`never says ${word}`, !all.includes(word), all)
      }),
    ],
    () => steps.map((_, i) => `said: ${said(i)}`),
  )
})

test('wake: Hey Seti and a command wakes an asleep EA', async ({ stack }) => {
  const client = await api.newContext({
    baseURL: stack.origin,
    extraHTTPHeaders: { authorization: `Bearer ${stack.userToken}` },
  })
  const before = ((await (await client.get('/api/ea/settings')).json()) as { data: Record<string, unknown> }).data
  const on = await client.put('/api/ea/settings', { data: { ...before, wake_enabled: true, keep_awake_seconds: 5 } })
  expect(on.ok()).toBe(true)
  const lines: Script = COMMANDS.slice(0, WAKES).map((command, i) => [10 + i * WAKE_GAP_SECS, `Hey Seti, ${command}.`])
  const bare = 10 + WAKES * WAKE_GAP_SECS
  const secs = bare + WAKE_GAP_SECS
  const timeline = new Timeline(stack.fakes, path.join(RESULTS, 'wake'))
  const call = await startCall(stack, timeline, callerWav(timeline.dir, secs, [...lines, [bare, BARE]]), {
    joins: true,
  })
  await until(call, secs - 5)
  await client.put('/api/ea/settings', { data: before })
  await client.dispose()
  const windows = lines.map(([at], i) => {
    const from = call.opened + at * 1000
    return { from, to: from + WAKE_GAP_SECS * 1000, command: COMMANDS[i] ?? '' }
  })
  const lastWord = (command: string) => command.split(' ').at(-1) ?? command
  const woke = () =>
    windows.filter((w) =>
      timeline.ea('model', w.from, w.to).some((row) => String(row.heard).toLowerCase().includes(lastWord(w.command))),
    ).length
  const written = () =>
    windows.map((w) => {
      const heard = timeline.ea('ea-heard', w.from, w.to).map((row) => String(row.text))
      return heard.length === 0 ? '(nothing)' : heard.join(' / ')
    })
  await verdict(
    call,
    'wake',
    () => {
      const asleep = call.opened + bare * 1000
      const answered = timeline.ea('model', asleep).map((row) => String(row.heard))
      return [
        check('woke on every phrase', woke() === WAKES, `${String(woke())} of ${String(WAKES)}`),
        check('no answer without the phrase', answered.length === 0, answered.join(' / ')),
      ]
    },
    () => [`woke ${String(woke())} of ${String(WAKES)}`, ...written().map((text) => `heard: ${text}`)],
  )
})
