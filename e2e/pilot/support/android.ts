import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium, type Browser, type Page } from '@playwright/test'
import { probe } from './probe.js'
import { signInWithSetupCode } from './sign-in.js'
import { PUBLIC_HOST, REPO, type Stack } from './stack.js'
import { pilotTls, tlsFront } from './tls.js'

const SDK = process.env.ANDROID_HOME ?? path.join(os.homedir(), 'android-sdk')
const ADB = path.join(SDK, 'platform-tools', 'adb')
/** The emulator's gRPC port, as `emulator -grpc <port>` opened it. */
const GRPC = process.env.SETI_PILOT_EMULATOR_GRPC ?? '127.0.0.1:8554'
const DEVTOOLS_PORT = 9333
export const APP_ID = 'dev.seti.android'
const CHROME = 'com.android.chrome'
const UI_DUMP = '/sdcard/seti-pilot-ui.xml'
const NODE = /<node [^>]*>/g
const BOUNDS = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/

export function adb(...args: string[]): string {
  return execFileSync(ADB, args, { encoding: 'utf8', timeout: 60_000 })
}

export const shell = (...args: string[]) => adb('shell', ...args)

/** The screen's view tree; uiautomator now and then finds no window mid-transition, so try again. */
function dumpUi(): string {
  for (let attempt = 1; ; attempt += 1) {
    try {
      shell('uiautomator', 'dump', UI_DUMP)
      return shell('cat', UI_DUMP)
    } catch (e) {
      if (attempt >= 5) {
        throw e
      }
      shell('sleep', '1')
    }
  }
}

/** A booted emulator or device on adb, else why not. */
export function deviceProblem(): string | null {
  try {
    return shell('getprop', 'sys.boot_completed').trim() === '1' ? null : 'the device has not finished booting'
  } catch (e) {
    return `no Android device on adb (${String(e).split('\n')[0] ?? ''})`
  }
}

/** Taps the first on-screen element whose text or description matches. */
export async function tapText(match: RegExp, timeoutMs = 20_000): Promise<boolean> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const xml = dumpUi()
    const nodes = xml.match(NODE) ?? []
    if (!match.test('Wait') && nodes.some((node) => node.includes("isn't responding"))) {
      await tapText(/^Wait$/, 5000)
      continue
    }
    for (const node of nodes) {
      const label = /(?:text|content-desc)="([^"]*)"/g
      const labels = [...node.matchAll(label)].map((found) => found[1] ?? '')
      const box = BOUNDS.exec(node)
      if (box !== null && labels.some((text) => match.test(text))) {
        const [, x1, y1, x2, y2] = box.map(Number)
        shell('input', 'tap', String(((x1 ?? 0) + (x2 ?? 0)) / 2), String(((y1 ?? 0) + (y2 ?? 0)) / 2))
        return true
      }
    }
    await delay(1000)
  }
  return false
}

/** Chrome as the debug app reads flags: no first run, the test key, no asset links for the origin. */
export function prepareChrome(origin: string, spki: string | null): void {
  shell('am', 'set-debug-app', '--persistent', CHROME)
  const offline =
    spki === null
      ? []
      : [`--ignore-certificate-errors-spki-list=${spki}`, `--disable-digital-asset-link-verification-for-url=${origin}`]
  const flags = ['_', '--disable-fre', '--no-first-run', '--no-default-browser-check', ...offline].join(' ')
  shell(`echo '${flags}' > /data/local/tmp/chrome-command-line`)
  shell('am', 'force-stop', CHROME)
}

/** The loopback port the operator's public HTTPS name forwards to, from the run's options. */
const PUBLIC_PORT = Number(process.env.SETI_PILOT_PUBLIC_PORT ?? '0')

/** Forwards `port` on loopback to the private Seti for this run only. */
async function loopbackFront(port: number, target: number): Promise<() => void> {
  const server = net.createServer((socket) => {
    const upstream = net.connect(target, '127.0.0.1')
    socket.pipe(upstream).pipe(socket)
    socket.on('error', () => upstream.destroy())
    upstream.on('error', () => socket.destroy())
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return () => server.close()
}

/** The emulator's port for the private Seti over HTTPS, so the origin stays the same every run. */
const PHONE_PORT = 8443

/** The private Seti over HTTPS at the emulator's localhost, forwarded to this host's TLS front. */
export async function phoneOrigin(stack: Stack): Promise<{ origin: string; spki: string | null; close: () => void }> {
  const seti = Number(new URL(stack.origin).port)
  if (PUBLIC_HOST !== '' && PUBLIC_PORT > 0) {
    return { origin: `https://${PUBLIC_HOST}`, spki: null, close: await loopbackFront(PUBLIC_PORT, seti) }
  }
  const keys = pilotTls()
  const front = await tlsFront(seti, keys)
  adb('reverse', `tcp:${String(PHONE_PORT)}`, `tcp:${String(front.port)}`)
  return { origin: `https://localhost:${String(PHONE_PORT)}`, spki: keys.spki, close: front.close }
}

/** Names the debug app and its signing key in the private Seti's asset links, as a self-built app. */
export async function trustApp(stack: Stack, apk: string): Promise<void> {
  const apksigner = path.join(
    SDK,
    'build-tools',
    fs
      .readdirSync(path.join(SDK, 'build-tools'))
      .sort((a, b) => a.localeCompare(b))
      .at(-1) ?? '',
    'apksigner',
  )
  const printed = execFileSync(apksigner, ['verify', '--print-certs', apk], { encoding: 'utf8' })
  const hex = /SHA-256 digest: ([0-9a-f]{64})/.exec(printed)?.[1] ?? ''
  const print = (hex.toUpperCase().match(/../g) ?? []).join(':')
  const answer = await fetch(`${stack.origin}/api/devices/android`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${stack.userToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ override: { package_name: APP_ID, cert_sha256: [print] }, replace_official: false }),
  })
  if (!answer.ok) {
    throw new Error(`Seti refused the debug app: ${String(answer.status)} ${await answer.text()}`)
  }
}

export function installApp(apk: string): void {
  adb('install', '-r', '-g', apk)
}

/** Pairs the app with the private Seti through a pairing link, as a scanned code does. */
export async function pairApp(stack: Stack, origin: string): Promise<void> {
  const answer = await fetch(`${stack.origin}/api/devices/pairing`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stack.userToken}`, 'content-type': 'application/json' },
    body: '{}',
  })
  const body = await answer.text()
  if (!answer.ok) {
    throw new Error(`Seti refused a pairing code: ${String(answer.status)} ${body}`)
  }
  const { data } = JSON.parse(body) as { data: { code: string } }
  const link = `${origin}/pair#code=${data.code}`
  shell('am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${link}'`, '-n', `${APP_ID}/.MainActivity`)
  if (!(await tapText(/^Pair$/))) {
    throw new Error(`the app showed no Pair button: ${screenTexts().join(' | ')}`)
  }
  const until = Date.now() + 30_000
  while (topActivity().includes(`${APP_ID}/`)) {
    if (Date.now() > until) {
      throw new Error(`the app did not open Seti after pairing: ${screenTexts().join(' | ')}`)
    }
    await delay(1000)
  }
}

const topActivity = () => /topResumedActivity=\S+ \S+ (\S+)/.exec(shell('dumpsys', 'activity', 'activities'))?.[1] ?? ''

/** Every text and description on screen, for errors and the timeline. */
function screenTexts(): string[] {
  return [...dumpUi().matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((found) => found[1] ?? '')
}

/** Whether Chrome shows its custom tab toolbar, as it does when the app's asset links fail. */
export function urlBarShown(): boolean {
  return /resource-id="com\.android\.chrome:id\/(url_bar|title_bar|toolbar)"/.test(dumpUi())
}

/** Opens the app as its launcher icon does. */
export function openApp(): void {
  shell('monkey', '-p', APP_ID, '-c', 'android.intent.category.LAUNCHER', '1')
}

/** On the public host a passkey signs in, as on a phone; on localhost the local token. */
async function signIn(page: Page, stack: Stack): Promise<void> {
  if (PUBLIC_HOST !== '') {
    await signInWithSetupCode(page, stack)
    return
  }
  await page.evaluate(async (token) => {
    await fetch('/api/local-session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    })
  }, stack.userToken)
}

/** Attaches to the Seti page in Chrome over its DevTools socket; with reload, signs it in first. */
export async function attachSeti(
  stack: Stack,
  origin: string,
  { reload = true }: { reload?: boolean } = {},
): Promise<{ browser: Browser; page: Page }> {
  adb('forward', `tcp:${String(DEVTOOLS_PORT)}`, 'localabstract:chrome_devtools_remote')
  const devtools = `http://127.0.0.1:${String(DEVTOOLS_PORT)}`
  const ready = Date.now() + 60_000
  while (
    !(await fetch(`${devtools}/json/version`).then(
      (answer) => answer.ok,
      () => false,
    ))
  ) {
    if (Date.now() > ready) {
      throw new Error('Chrome on the device opened no DevTools socket')
    }
    await delay(1000)
  }
  const options: Record<string, unknown> = { noDefaults: true }
  const browser = await chromium.connectOverCDP(devtools, options)
  const context = browser.contexts()[0]
  if (context === undefined) {
    throw new Error('Chrome on the device has no context')
  }
  await probe(context)
  const until = Date.now() + 60_000
  while (Date.now() < until) {
    const page = context.pages().find((each) => each.url().startsWith(origin))
    if (page !== undefined && !reload) {
      return { browser, page }
    }
    if (page !== undefined) {
      await signIn(page, stack)
      await page.reload()
      return { browser, page }
    }
    await delay(1000)
  }
  throw new Error(`no page of ${origin} in Chrome on the device`)
}

/** What the system says about the call: the app's service, its notification and the microphone. */
export interface PhoneState {
  service: boolean
  foreground: boolean
  micType: boolean
  notice: string | null
  recording: string[]
  chromeMicOp: string
}

const FGS_MICROPHONE = 0x80

export function phoneState(): PhoneState {
  const services = shell('dumpsys', 'activity', 'services', APP_ID)
  const record = services.split('ServiceRecord{').find((block) => block.includes('CallService')) ?? ''
  const type = Number.parseInt(/\btypes=0x([0-9a-f]+)/i.exec(record)?.[1] ?? '0', 16)
  const notices = shell('dumpsys', 'notification', '--noredact')
  const notice = notices.split('NotificationRecord(').find((block) => block.includes('Call with the EA'))
  const text = notice === undefined ? null : (/android\.text=String \(([^)]*)\)/.exec(notice)?.[1] ?? '')
  const audio = shell('dumpsys', 'audio')
  const recording = audio
    .split('\n')
    .filter((line) => /AudioRecordingConfiguration|session:\d+ .*(silenced|source)/i.test(line))
    .map((line) => line.trim())
  return {
    service: record !== '',
    foreground: record.includes('isForeground=true'),
    micType: (type & FGS_MICROPHONE) !== 0,
    notice: text,
    recording,
    chromeMicOp: shell('cmd', 'appops', 'get', CHROME, 'RECORD_AUDIO').trim(),
  }
}

export const home = () => shell('input', 'keyevent', 'KEYCODE_HOME')
export const screenOff = () => shell('input', 'keyevent', 'KEYCODE_SLEEP')

export function screenOn(): void {
  shell('input', 'keyevent', 'KEYCODE_WAKEUP')
  shell('wm', 'dismiss-keyguard')
}

/** Feeds the emulator's microphone with room noise and plays caller lines into it on cue. */
export class EmulatorMic {
  private readonly child: ChildProcessWithoutNullStreams
  readonly events: string

  constructor(events: string) {
    this.events = events
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- uv runs the EA project's Python
    this.child = spawn('uv', ['run', '--locked', 'python', 'pilot/emu_audio.py', GRPC, events], {
      cwd: path.join(REPO, 'ea'),
      env: { ...process.env, ANDROID_HOME: SDK },
    })
  }

  async ready(): Promise<void> {
    let output = ''
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`the emulator microphone did not start: ${output}`))
      }, 120_000)
      const read = (chunk: Buffer) => {
        output += chunk.toString('utf8')
        if (output.includes('emulator audio ready')) {
          clearTimeout(timer)
          resolve()
        }
      }
      this.child.stdout.on('data', read)
      this.child.stderr.on('data', read)
    })
  }

  say(wav: string): void {
    this.child.stdin.write(`say ${wav}\n`)
  }

  stop(): void {
    this.child.stdin.end('quit\n')
  }

  lines(): string[] {
    return fs.existsSync(this.events) ? fs.readFileSync(this.events, 'utf8').split('\n').filter(Boolean) : []
  }
}
