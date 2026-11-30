import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, type Browser, type Page } from '@playwright/test'
import {
  adb,
  APP_ID,
  attachSeti,
  deviceProblem,
  EmulatorMic,
  home,
  installApp,
  openApp,
  pairApp,
  phoneOrigin,
  phoneState,
  prepareChrome,
  screenOff,
  screenOn,
  shell,
  tapText,
  trustApp,
  urlBarShown,
} from './support/android.js'
import { callerWav, RESULTS, test as desktopTest } from './support/desktop.js'
import { APP, type Stack } from './support/stack.js'
import { check, Timeline, type Check, type Row } from './support/timeline.js'

const APK =
  process.env.SETI_PILOT_APK ?? path.join(APP, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const LIVE = ['Listening', 'Hearing you', 'EA speaking', 'Thinking']
const UNVERIFIED = process.env.SETI_PILOT_UNVERIFIED === '1'
const BACKGROUND_LINE = /cannot hear you while Seti is in the background/

const test = desktopTest.extend<object, { phone: string }>({
  phone: [
    async ({ stack }, use) => {
      const problem = deviceProblem() ?? (fs.existsSync(APK) ? null : `no app build at ${APK}`)
      if (problem !== null) {
        throw new Error(`Android pilot cannot run: ${problem}`)
      }
      const { origin, spki, close } = await phoneOrigin(stack)
      prepareChrome(origin, spki)
      if (!UNVERIFIED) {
        await trustApp(stack, APK)
      }
      installApp(APK)
      await pairApp(stack, origin)
      await use(origin)
      close()
    },
    { scope: 'worker', timeout: 300_000 },
  ],
})

interface PhoneCall {
  stack: Stack
  origin: string
  browser: Browser
  page: Page
  timeline: Timeline
  mic: EmulatorMic
  /** Says a caller line into the emulator's microphone. */
  say: (text: string) => void
  state: (label: string) => Row
}

async function startPhoneCall(stack: Stack, origin: string, name: string): Promise<PhoneCall> {
  const timeline = new Timeline(stack.fakes, path.join(RESULTS, `android-${name}`))
  const mic = new EmulatorMic(path.join(timeline.dir, 'phone-events.jsonl'))
  await mic.ready()
  openApp()
  const { browser, page } = await attachSeti(stack, origin)
  await page.goto(`${origin}/#ea`)
  await timeline.begin()
  timeline.watch(page)
  let lines = 0
  const say = (text: string) => {
    lines += 1
    mic.say(
      callerWav(timeline.dir, 6, [[0, text]], { name: `line-${String(lines)}.wav`, rate: 16_000, noiseDbfs: null }),
    )
    timeline.mark('say', { text })
  }
  const state = (label: string) => {
    const seen = phoneState()
    timeline.mark('phone', { label, ...seen })
    return { t: Date.now(), source: 'rig' as const, kind: 'phone', label, ...seen }
  }
  await page
    .getByRole('main')
    .getByRole('button', { name: 'Call', exact: true })
    .click({ timeout: 60_000, noWaitAfter: true })
  timeline.mark('call-pressed')
  for (const prompt of ['site', 'app']) {
    if (await tapText(/^(Allow|While using the app)$/, 8000)) {
      timeline.mark('allowed', { prompt })
    }
  }
  await expect.poll(() => timeline.samples().at(-1)?.status, { timeout: 60_000 }).toBe('Listening')
  await delay(2000)
  return { stack, origin, browser, page, timeline, mic, say, state }
}

/** Settings > EA's own account of the last call: the Background mic and Mic chain lines. */
async function settingsLines(page: Page): Promise<string[]> {
  try {
    await page.evaluate(() => {
      window.location.hash = '#settings/ea'
    })
    const background = await page.getByTestId('ea-background-mic').innerText({ timeout: 10_000 })
    const chain = await page.getByTestId('ea-mic-chain').locator('li').allInnerTexts()
    return [`Background mic: ${background}`, `Mic chain: ${chain.length > 0 ? chain.join(', ') : 'none'}`]
  } catch {
    return ['Settings not readable: the page is gone']
  }
}

async function verdict(call: PhoneCall, name: string, checks: () => Check[], notes: string[] = []): Promise<void> {
  await delay(2000)
  await call.timeline.stop()
  for (const line of call.mic.lines()) {
    const row = JSON.parse(line) as Row
    call.timeline.rows.push({ ...row, source: 'ea', kind: `phone-${row.kind}` })
  }
  call.timeline.rows.sort((a, b) => a.t - b.t)
  call.mic.stop()
  const settings = await settingsLines(call.page)
  await call.browser.close()
  const all = checks()
  const line = call.timeline.write(all, `android-${name}`, [...notes, ...settings])
  process.stdout.write(`${line}\n`)
  expect(all.filter((each) => !each.ok)).toEqual([])
}

async function hangUp(call: PhoneCall): Promise<void> {
  await call.page
    .getByRole('button', { name: 'Hang up' })
    .first()
    .click({ timeout: 10_000 })
    .catch(() => undefined)
}

const receiving = (tl: Timeline, from: number, to: number, label: string): Check => {
  const gap = tl.longestDeafSecs(from, to)
  return check(label, gap < 3, `longest gap ${gap.toFixed(1)} s`)
}

const listed = (lines: string[], none: string) => (lines.length > 0 ? lines.join(' | ') : none)

function held(state: Row, label: string): Check[] {
  const silenced = (state.recording as string[]).filter((line) => /silenced:true|silenced=true/i.test(line))
  return [
    check(
      `${label}: mic service in front`,
      state.foreground === true && state.micType === true,
      `service ${String(state.service)}, foreground ${String(state.foreground)}, microphone type ${String(state.micType)}`,
    ),
    check(`${label}: notice says Microphone on`, state.notice === 'Microphone on', `notice ${String(state.notice)}`),
    check(
      `${label}: capture not silenced`,
      silenced.length === 0,
      listed(silenced, `${String((state.recording as string[]).length)} recording lines`),
    ),
  ]
}

test('call-start: the app holds the call with its notification', async ({ stack, phone }) => {
  const call = await startPhoneCall(stack, phone, 'call-start')
  const bar = urlBarShown()
  const permission = await call.page.evaluate(() => Notification.permission)
  const deafLine = await call.page.getByText(BACKGROUND_LINE).count()
  const from = call.timeline.mark('in-call')
  await delay(3000)
  const state = call.state('in call')
  call.say('What is the weather in London?')
  await delay(15_000)
  const to = call.timeline.mark('hanging-up')
  await hangUp(call)
  const links = UNVERIFIED
    ? []
    : [
        check('no URL bar', !bar, bar ? 'Chrome shows its toolbar: asset links not verified' : 'verified'),
        check('notifications delegated', permission === 'granted', `Notification.permission ${permission}`),
      ]
  await verdict(call, 'call-start', () => [
    ...links,
    check('no background line', deafLine === 0, deafLine === 0 ? 'not shown' : 'says the EA cannot hear you'),
    ...held(state, 'in call'),
    receiving(call.timeline, from, to, 'EA kept receiving audio'),
  ])
})

for (const [name, away, back, secs] of [
  ['home-60s', home, openApp, 60],
  ['screen-off-60s', screenOff, screenOn, 60],
  ['screen-off-5min', screenOff, screenOn, 300],
] as const) {
  test(`${name}: away for ${String(secs)} s, audio flows while away, live on return`, async ({ stack, phone }) => {
    const call = await startPhoneCall(stack, phone, name)
    await delay(3000)
    away()
    const from = call.timeline.mark('away')
    await delay(20_000)
    const early = call.state('away 20 s')
    call.say('Are you still there? Tell me about the garden.')
    await delay((secs - 25) * 1000)
    const late = call.state(`away ${String(secs - 5)} s`)
    back()
    if (name !== 'home-60s') {
      openApp()
    }
    const to = call.timeline.mark('back')
    await delay(8000)
    call.say('What changed in the kitchen today?')
    await delay(15_000)
    const after = call.timeline.statuses(to + 5000)
    await hangUp(call)
    await verdict(call, name, () => [
      ...held(early, 'away 20 s'),
      ...held(late, `away ${String(secs - 5)} s`),
      receiving(call.timeline, from, to, 'EA kept receiving audio'),
      check(
        'live on return',
        after.some((status) => LIVE.includes(status)),
        `statuses after return: ${after.join(', ')}`,
      ),
    ])
  })
}

test('hangup-notification: Hang up on the notification ends the call', async ({ stack, phone }) => {
  const call = await startPhoneCall(stack, phone, 'hangup-notification')
  await delay(3000)
  home()
  shell('cmd', 'statusbar', 'expand-notifications')
  const tapped = await tapText(/^Hang up$/i)
  const at = call.timeline.mark('hang-up-tapped', { tapped })
  await delay(8000)
  shell('cmd', 'statusbar', 'collapse')
  const state = call.state('after hang up')
  await verdict(call, 'hangup-notification', () => [
    check('Hang up on the notification', tapped, tapped ? 'tapped' : 'no Hang up button in the shade'),
    check(
      'EA session ended',
      call.timeline.ea('ea-session-end', at).length > 0,
      `${String(call.timeline.ea('ea-session-end', at).length)} ends`,
    ),
    check(
      'page ended the call',
      !call.timeline.statuses(at + 3000).some((status) => LIVE.includes(status)),
      `statuses after: ${call.timeline.statuses(at + 3000).join(', ')}`,
    ),
    check('service stopped', state.service === false, `service ${String(state.service)}`),
    check('notice gone', state.notice === null, `notice ${String(state.notice)}`),
  ])
})

test('notifications-denied: the app says so', async ({ stack, phone }) => {
  shell('pm', 'revoke', APP_ID, 'android.permission.POST_NOTIFICATIONS')
  shell('pm', 'set-permission-flags', APP_ID, 'android.permission.POST_NOTIFICATIONS', 'user-fixed')
  try {
    const call = await startPhoneCall(stack, phone, 'notifications-denied')
    await delay(5000)
    const text = await call.page.locator('body').innerText()
    const said = text.split('\n').filter((line) => /notification/i.test(line))
    const state = call.state('in call')
    await hangUp(call)
    await verdict(call, 'notifications-denied', () => [
      check('says notifications are off', said.length > 0, listed(said, 'no line mentions notifications')),
      check('no notice shown', state.notice === null, `notice ${String(state.notice)}`),
    ])
  } finally {
    shell('pm', 'clear-permission-flags', APP_ID, 'android.permission.POST_NOTIFICATIONS', 'user-fixed')
    shell('pm', 'grant', APP_ID, 'android.permission.POST_NOTIFICATIONS')
  }
})

test('swiped-away: the app is swiped away from recents', async ({ stack, phone }) => {
  const call = await startPhoneCall(stack, phone, 'swiped-away')
  await delay(3000)
  shell('input', 'keyevent', 'KEYCODE_APP_SWITCH')
  await delay(2000)
  shell('input', 'swipe', '540', '1300', '540', '150', '300')
  const at = call.timeline.mark('swiped')
  await delay(12_000)
  const state = call.state('after swipe')
  openApp()
  await delay(10_000)
  const reopened = await attachSeti(stack, phone, { reload: false }).catch(() => null)
  const text =
    (await reopened?.page
      .locator('body')
      .innerText()
      .catch(() => '')) ?? ''
  await reopened?.browser.close()
  const live = LIVE.find((status) => text.includes(status))
  call.timeline.mark('reopened', { live: live ?? null })
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME')
  const outcome = live === undefined ? 'no live call' : `call live, ${live}`
  const note = `reopened from the icon: ${outcome}`
  await verdict(
    call,
    'swiped-away',
    () => [
      check(
        'EA session ended',
        call.timeline.ea('ea-session-end', at).length > 0,
        `${String(call.timeline.ea('ea-session-end', at).length)} ends`,
      ),
      check('service stopped', state.service === false, `service ${String(state.service)}`),
      check('notice gone', state.notice === null, `notice ${String(state.notice)}`),
    ],
    [note],
  )
})
