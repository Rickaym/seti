import path from 'node:path'
import { expect, request as api } from '@playwright/test'
import { serveOldBuild } from '../tests/support/deploy.js'
import {
  callerWav,
  eaEndsCall,
  finish,
  hide,
  networkDrop,
  RESULTS,
  show,
  startCall,
  test,
  until,
  windowState,
  type Call,
  type Script,
} from './support/desktop.js'
import type { Stack } from './support/stack.js'
import { check, Timeline, type Check } from './support/timeline.js'

const OPENING: Script[number] = [12, 'What is the weather in London?']
const BAD = ['Reconnecting', 'Cannot hear']
/** The page renegotiates once as the call connects; a rebuild is an offer after that. */
const SETTLE_MS = 3000
const QUIET_SECS = 60

function scenario(stack: Stack, name: string, secs: number, lines: Script) {
  const timeline = new Timeline(stack.fakes, path.join(RESULTS, name))
  return { timeline, wav: callerWav(timeline.dir, secs, lines) }
}

/** The caller was heard saying `word`, the model got it and the EA's voice came back. */
function answered(tl: Timeline, word: string, from: number, to = Infinity): Check[] {
  const heard = tl.heard(word, from, to)[0]
  const at = heard?.t ?? Infinity
  const reply = tl.ea('model', at).find((row) => String(row.heard).toLowerCase().includes(word))
  const said = tl.ea('ea-says', at).find((row) => String(row.text).startsWith('You said'))
  const energy = tl.voiceReached(at, Infinity)
  return [
    check(`heard ${word}`, heard !== undefined, heard === undefined ? 'not in any transcript' : String(heard.text)),
    check(
      `answered ${word}`,
      reply !== undefined && said !== undefined,
      said === undefined ? 'no reply spoken' : String(said.text),
    ),
    check(`reply reached page`, energy > 0.001, `inbound energy +${energy.toFixed(4)}`),
  ]
}

function honest(tl: Timeline, from = 0, to = Infinity): Check {
  const seen = tl.statuses(from, to)
  const bad = seen.filter((status) => BAD.includes(status))
  return check('no Reconnecting or Cannot hear', bad.length === 0, `statuses ${seen.join(', ')}`)
}

function oneSession(tl: Timeline): Check {
  const starts = tl.ea('ea-session-start')
  const settled = (starts[0]?.t ?? 0) + SETTLE_MS
  const rebuilt = tl.ea('ea-offer', settled).filter((row) => row.renegotiating === true)
  const pcs = Math.max(0, ...tl.samples().map((row) => row.pcs ?? 0))
  return check(
    'one session, no rebuild',
    starts.length === 1 && rebuilt.length === 0 && pcs <= 1,
    `${String(starts.length)} sessions, ${String(rebuilt.length)} rebuilds, ${String(pcs)} peer connections`,
  )
}

function wasHidden(tl: Timeline, from: number, to: number): Check {
  const hidden = tl.samples(from + 2000, to).filter((row) => row.visibility === 'hidden').length
  return check('page was hidden', hidden > 0, `${String(hidden)} hidden samples`)
}

function deafness(tl: Timeline, from: number, to: number): Check {
  const secs = tl.longestDeafSecs(from, to)
  return check('EA kept receiving audio', secs < 3, `longest gap ${secs.toFixed(1)} s`)
}

async function verdict(call: Call, name: string, checks: () => Check[]): Promise<void> {
  await finish(call)
  const all = checks()
  const line = call.timeline.write(all, name)
  process.stdout.write(`${line}\n`)
  expect(all.filter((each) => !each.ok)).toEqual([])
}

test('answer: speak, be heard, get an answer', async ({ stack }) => {
  const { timeline, wav } = scenario(stack, 'answer', 40, [OPENING])
  const call = await startCall(stack, timeline, wav)
  await until(call, 30)
  await verdict(call, 'answer', () => [
    ...answered(timeline, 'london', call.opened),
    honest(timeline),
    oneSession(timeline),
  ])
})

/** Hidden, then back and quiet for a minute, as when the owner's calls rebuilt again and again. */
for (const [name, awaySecs, noiseDbfs] of [
  ['hidden-30s', 30, -60],
  ['hidden-3min', 180, -60],
  ['return-quiet-room', 30, -70],
  ['return-quiet-zeros', 30, null],
] as const) {
  test(`${name}: hidden, then back and quiet for 60 s, then speak`, async ({ stack }) => {
    const back = 15 + awaySecs
    const timeline = new Timeline(stack.fakes, path.join(RESULTS, name))
    const lines: Script = [OPENING, [back + QUIET_SECS, 'Are you still there? Tell me about the garden.']]
    const wav = callerWav(timeline.dir, back + QUIET_SECS + 30, lines, { noiseDbfs })
    const call = await startCall(stack, timeline, wav)
    await until(call, 15)
    const other = await hide(call)
    const from = Date.now()
    await until(call, back)
    const to = Date.now()
    await show(call, other)
    await until(call, back + QUIET_SECS + 20)
    await verdict(call, name, () => [
      wasHidden(timeline, from, to),
      deafness(timeline, from, to),
      honest(timeline),
      oneSession(timeline),
      ...answered(timeline, 'garden', to),
    ])
  })
}

test('speak-hidden: speak while another tab is in front', async ({ stack }) => {
  const { timeline, wav } = scenario(stack, 'speak-hidden', 80, [
    OPENING,
    [30, 'Remind me to call the doctor at noon.'],
  ])
  const call = await startCall(stack, timeline, wav)
  await until(call, 15)
  const other = await hide(call)
  const from = Date.now()
  await until(call, 55)
  const to = Date.now()
  await show(call, other)
  await until(call, 62)
  await verdict(call, 'speak-hidden', () => [
    wasHidden(timeline, from, to),
    deafness(timeline, from, to),
    check('heard while hidden', timeline.heard('doctor', from, to).length > 0, 'doctor in a transcript before return'),
    ...answered(timeline, 'doctor', from),
    honest(timeline),
    oneSession(timeline),
  ])
})

test('minimised: speak while the window is minimised', async ({ stack }) => {
  const lines: Script = [
    OPENING,
    [30, 'What changed in the kitchen today?'],
    [52, 'Thank you, that is all for the window.'],
  ]
  const { timeline, wav } = scenario(stack, 'minimised', 80, lines)
  const call = await startCall(stack, timeline, wav)
  await until(call, 15)
  await windowState(call, 'minimized')
  const from = Date.now()
  await until(call, 45)
  const to = Date.now()
  await windowState(call, 'normal')
  await until(call, 65)
  await verdict(call, 'minimised', () => [
    wasHidden(timeline, from, to),
    deafness(timeline, from, to),
    check(
      'heard while minimised',
      timeline.heard('kitchen', from, to).length > 0,
      'kitchen in a transcript before restore',
    ),
    ...answered(timeline, 'window', to),
    honest(timeline),
    oneSession(timeline),
  ])
})

for (const [name, dropSecs] of [
  ['drop-5s', 5],
  ['drop-40s', 40],
] as const) {
  test(`${name}: the network drops, then comes back`, async ({ stack }) => {
    const back = 15 + dropSecs
    const lines: Script = [
      OPENING,
      [back + 15, 'Can you hear me now? I am back on the train.'],
      [back + 30, 'I am still on the train.'],
    ]
    const { timeline, wav } = scenario(stack, name, back + 60, lines)
    const call = await startCall(stack, timeline, wav)
    await until(call, 15)
    await networkDrop(call, stack, dropSecs)
    const to = Date.now()
    const from = to - dropSecs * 1000
    await until(call, back + 45)
    const during = timeline.statuses(from, to + 3000)
    const last = timeline.samples().at(-1)
    await verdict(call, name, () => [
      check(
        'said so',
        during.some((status) => BAD.includes(status)),
        `statuses during the drop: ${during.join(', ')}`,
      ),
      check('back to Listening', last?.status === 'Listening', `last status ${String(last?.status)}`),
      check(
        'same EA session',
        timeline.ea('ea-session-start').length === 1,
        `${String(timeline.ea('ea-session-start').length)} sessions`,
      ),
      ...answered(timeline, 'train', to),
    ])
  })
}

test('mic-switch: switch the microphone mid-call', async ({ stack }) => {
  const lines: Script = [OPENING, [45, 'Is the new microphone working for the orange?']]
  const { timeline, wav } = scenario(stack, 'mic-switch', 80, lines)
  const call = await startCall(stack, timeline, wav)
  await until(call, 15)
  await call.page.evaluate(() => {
    window.location.hash = '#settings/ea'
  })
  const picker = call.page.getByRole('combobox', { name: 'Microphone' })
  const list = call.page.getByRole('listbox')
  let options: string[] = []
  await expect
    .poll(async () => {
      await picker.click()
      options = await list.getByRole('option').allTextContents()
      await call.page.keyboard.press('Escape')
      return options.length
    })
    .toBeGreaterThan(2)
  const target = options.find((label) => label.includes('2')) ?? options.at(-1) ?? ''
  await picker.click()
  await list.getByRole('option', { name: target, exact: true }).click({ timeout: 10_000 })
  const switched = timeline.mark('mic-switched', { to: target, options })
  await until(call, 60)
  const opens = timeline.page('mic-open')
  await verdict(call, 'mic-switch', () => [
    check('new microphone opened', opens.length >= 2, opens.map((row) => String(row.value)).join(' -> ')),
    check(
      'heard after switch',
      timeline.heard('london', switched + 1000).length + timeline.heard('orange', switched).length > 0,
      'london (the file restarts on the new device) or orange after the switch',
    ),
    check('no Cannot hear', !timeline.statuses().includes('Cannot hear'), timeline.statuses().join(', ')),
    check(
      'same EA session',
      timeline.ea('ea-session-start').length === 1,
      `${String(timeline.ea('ea-session-start').length)} sessions`,
    ),
  ])
})

test('ea-ends-hidden: the EA ends the call while the page is hidden', async ({ stack }) => {
  const { timeline, wav } = scenario(stack, 'ea-ends-hidden', 60, [OPENING])
  const call = await startCall(stack, timeline, wav)
  await until(call, 18)
  const other = await hide(call)
  await until(call, 22)
  await eaEndsCall(call, stack)
  const ended = Date.now()
  await until(call, 40)
  await show(call, other)
  const shown = Date.now()
  await until(call, 48)
  const after = timeline.samples(shown + 2000)
  const toasts = after.flatMap((row) => (Array.isArray(row.toasts) ? row.toasts.map(String) : []))
  await verdict(call, 'ea-ends-hidden', () => [
    check(
      'call gone from the bar',
      after.length > 0 && after.every((row) => row.status === null),
      `statuses after return: ${timeline.statuses(shown + 2000).join(', ')}`,
    ),
    check(
      'page says it ended',
      toasts.some((text) => /ended/i.test(text)),
      toasts.length > 0 ? `toasts: ${[...new Set(toasts)].join(' | ')}` : 'no toast',
    ),
    check(
      'no new EA session',
      timeline.ea('ea-session-start', ended).length === 0,
      `${String(timeline.ea('ea-session-start', ended).length)} new sessions`,
    ),
    check(
      'no Reconnecting loop after return',
      !timeline.statuses(shown + 5000).includes('Reconnecting'),
      timeline.statuses(shown).join(', '),
    ),
  ])
})

test('deploy: a new build and a server restart mid-call', async ({ stack }) => {
  const lines: Script = [OPENING, [45, 'Did the update break the bridge?']]
  const { timeline, wav } = scenario(stack, 'deploy', 80, lines)
  const client = await api.newContext({
    baseURL: stack.origin,
    extraHTTPHeaders: { authorization: `Bearer ${stack.userToken}` },
  })
  let deploy: Awaited<ReturnType<typeof serveOldBuild>> | undefined
  const call = await startCall(stack, timeline, wav, {
    prepare: async (context) => {
      deploy = await serveOldBuild(context, client)
    },
  })
  let loads = 0
  call.page.on('load', () => {
    loads += 1
  })
  await until(call, 20)
  timeline.mark('deploy')
  await deploy?.run()
  await stack.restartSeti()
  await call.page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update())
  const deployed = timeline.mark('deployed')
  await until(call, 65)
  await client.dispose()
  await verdict(call, 'deploy', () => [
    check('page not reloaded mid-call', loads === 0, `${String(loads)} loads`),
    check(
      'same EA session',
      timeline.ea('ea-session-start').length === 1,
      `${String(timeline.ea('ea-session-start').length)} sessions`,
    ),
    honest(timeline, deployed),
    ...answered(timeline, 'bridge', deployed),
  ])
})
