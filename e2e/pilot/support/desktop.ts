import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test as base, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { probe } from './probe.js'
import { REPO, startStack, type Stack } from './stack.js'
import type { Timeline } from './timeline.js'

/** The run's folder: set by the pilot config before any worker starts. */
export const RESULTS = process.env.PILOT_RESULTS ?? ''

export const test = base.extend<object, { stack: Stack }>({
  stack: [
    // eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures argument to be destructured
    async ({}, use) => {
      const stack = await startStack(RESULTS)
      await use(stack)
      await stack.close()
    },
    { scope: 'worker', timeout: 300_000 },
  ],
})

/** What the caller says, at seconds from the moment the microphone opens. */
export type Script = [secs: number, text: string][]

interface WavOptions {
  name?: string
  rate?: number
  /** The noise floor between lines in dBFS; null gives digital zeros. */
  noiseDbfs?: number | null
}

/** Renders the caller's audio with the local voice into the scenario's folder. */
export function callerWav(dir: string, secs: number, lines: Script, options: WavOptions = {}): string {
  const out = path.join(dir, options.name ?? 'caller.wav')
  const script = JSON.stringify({
    secs,
    lines,
    rate: options.rate ?? 48_000,
    noise_dbfs: options.noiseDbfs === undefined ? -60 : options.noiseDbfs,
  })
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- uv runs the EA project's Python
  execFileSync('uv', ['run', '--locked', 'python', 'pilot/caller.py', out, script], { cwd: path.join(REPO, 'ea') })
  return out
}

export interface Call {
  browser: Browser
  context: BrowserContext
  page: Page
  timeline: Timeline
  /** When the call button was pressed, which is when the caller's audio starts playing. */
  opened: number
  close: () => Promise<void>
}

/** The call button by its name, wherever the layout puts the EA's controls. */
const callButton = (page: Page) => page.getByRole('button', { name: 'Start an EA call', exact: true }).first()

const DEVTOOLS = /DevTools listening on (ws:\/\/\S+)/

/** Chrome as a user runs it, without Playwright's flags that keep background tabs awake. */
async function launchChrome(wav: string, profile: string): Promise<{ chrome: ChildProcess; endpoint: string }> {
  const headless = process.env.DISPLAY === undefined ? ['--headless=new'] : []
  const chrome = spawn(
    chromium.executablePath(),
    [
      ...headless,
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--password-store=basic',
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let output = ''
  const endpoint = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Chrome did not open DevTools: ${output}`))
    }, 30_000)
    chrome.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
      const found = DEVTOOLS.exec(output)?.[1]
      if (found !== undefined) {
        clearTimeout(timer)
        resolve(found)
      }
    })
  })
  return { chrome, endpoint }
}

/**
 * Opens the scenario's Chrome and takes its own default context over CDP, where Playwright adds
 * no focus emulation: a tab behind another is hidden and throttled as for a user.
 */
let windowManager: ChildProcess | undefined

/** Openbox on the run's own display, if installed, so minimising a window hides it as for a user. */
function startWindowManager(): void {
  if (windowManager !== undefined || process.env.DISPLAY === undefined) {
    return
  }
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- openbox is optional and found on PATH
  windowManager = spawn('openbox', [], { stdio: 'ignore' })
  windowManager.on('error', () => undefined)
  process.once('exit', () => windowManager?.kill())
}

async function openBrowser(stack: Stack, wav: string): Promise<Opened> {
  startWindowManager()
  const { chrome, endpoint } = await launchChrome(wav, path.join(path.dirname(wav), 'chrome-profile'))
  const options: Record<string, unknown> = { noDefaults: true }
  const browser = await chromium.connectOverCDP(endpoint, options)
  const context = browser.contexts()[0]
  if (context === undefined) {
    throw new Error('Chrome opened with no context')
  }
  await context.setExtraHTTPHeaders({ authorization: `Bearer ${stack.userToken}` })
  await context.grantPermissions(['microphone', 'notifications'], { origin: stack.origin })
  await probe(context)
  const close = async () => {
    await browser.close()
    chrome.kill('SIGTERM')
    await once(chrome, 'exit')
  }
  return { browser, context, close }
}

interface Opened {
  browser: Browser
  context: BrowserContext
  close: () => Promise<void>
}

interface StartOptions {
  /** Runs on the browser before Seti opens. */
  prepare?: (context: BrowserContext) => Promise<void>
  joins?: boolean
}

/**
 * Opens Seti, starts a call and keeps sampling the page until the call is closed. With `joins`,
 * Seti joins the call on its own as the page opens, as with the wake word on, so nothing is
 * pressed and the call counts from the page's opening, when the microphone starts.
 */
export async function startCall(
  stack: Stack,
  timeline: Timeline,
  wav: string,
  { prepare, joins = false }: StartOptions = {},
): Promise<Call> {
  const { browser, context, close } = await openBrowser(stack, wav)
  await prepare?.(context)
  const page = context.pages()[0] ?? (await context.newPage())
  await timeline.begin()
  const loaded = timeline.mark('page-open')
  await page.goto(`${stack.origin}/#agents`)
  timeline.watch(page)
  if (joins) {
    await page.getByRole('button', { name: 'Hang up the EA call', exact: true }).first().waitFor({ timeout: 60_000 })
    timeline.mark('call-joined')
    return { browser, context, page, timeline, opened: loaded, close }
  }
  await callButton(page).click({ timeout: 60_000 })
  const opened = timeline.mark('call-pressed')
  return { browser, context, page, timeline, opened, close }
}

export async function until(call: Call, secsAfterOpen: number): Promise<void> {
  const wait = call.opened + secsAfterOpen * 1000 - Date.now()
  if (wait > 0) {
    await delay(wait)
  }
}

/** Puts another tab in front, so Seti's tab is hidden as when the user switches tabs. */
export async function hide(call: Call): Promise<Page> {
  const other = await call.context.newPage()
  await other.goto('about:blank')
  await other.bringToFront()
  call.timeline.mark('hidden')
  return other
}

export async function show(call: Call, other: Page): Promise<void> {
  await call.page.bringToFront()
  await other.close()
  call.timeline.mark('shown')
}

export async function windowState(call: Call, state: 'minimized' | 'normal'): Promise<void> {
  const cdp = await call.context.newCDPSession(call.page)
  const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number }
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: state } })
  await cdp.detach()
  call.timeline.mark(`window-${state}`)
}

/** Drops every UDP datagram at the EA and takes the browser offline, for `secs`. */
export async function networkDrop(call: Call, stack: Stack, secs: number): Promise<void> {
  call.timeline.mark('drop-start', { secs })
  await fetch(`${stack.fakes}/pilot/blackout?secs=${String(secs)}`, { method: 'POST' })
  await call.context.setOffline(true)
  await delay(secs * 1000)
  await call.context.setOffline(false)
  call.timeline.mark('drop-end')
}

export async function eaEndsCall(call: Call, stack: Stack): Promise<void> {
  call.timeline.mark('ea-ends-call')
  await fetch(`${stack.fakes}/pilot/end`, { method: 'POST' })
}

export async function finish(call: Call): Promise<void> {
  await delay(2000)
  await call.timeline.stop()
  await call.close()
}
