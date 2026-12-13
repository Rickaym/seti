import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { dropDatabase, socketUrl } from '../../../server/src/pg.js'

export const REPO = path.join(import.meta.dirname, '../../..')
/** The checkout whose Seti and EA the pilot runs: this one, or another's build under test. */
export const APP = path.resolve(process.env.SETI_PILOT_APP ?? REPO)
const SERVER_DIR = path.join(APP, 'server')
const EA_DIR = path.join(APP, 'ea')
const PILOT_EA = path.join(REPO, 'ea', 'pilot', 'pilot_ea.py')
const START_MS = 180_000
const STOP_MS = 10_000
const SETI_LISTENING = /seti listening on (http:\/\/\S+)/
const EA_LISTENING = /EA listening on/
const DROPPED_ENV =
  /^(ANTHROPIC_|AWS_|CLAUDE|GH_|GITHUB_TOKEN$|SETI_|CREDENTIALS_DIRECTORY$|NODE_ENV$|OPENAI_|GEMINI_|EA_|DEEPGRAM_|ELEVENLABS_)/

/** Where models and run folders live: outside the checkout, on the user's cache. */
export const CACHE = process.env.SETI_PILOT_CACHE ?? path.join(os.homedir(), '.cache', 'seti-pilot')
/** The operator's public HTTPS name for the private Seti in this run, from `--public-host`. */
export const PUBLIC_HOST = process.env.SETI_PILOT_PUBLIC_HOST ?? ''

type Child = ChildProcessByStdio<null, Readable, Readable>

/** The private Seti and EA one pilot run talks to, never the live install. */
export interface Stack {
  origin: string
  userToken: string
  root: string
  /** The pilot's own speech services and switches, inside the EA's process. */
  fakes: string
  /** A one-time passkey setup code from the private Seti's own CLI, as an operator makes one. */
  setupCode: () => string
  /** Stops Seti and starts it again on the same port and database, as a deploy does. */
  restartSeti: () => Promise<void>
  close: () => Promise<void>
}

async function freePort(): Promise<number> {
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  server.close()
  if (address === null || typeof address === 'string') {
    throw new Error('no free port')
  }
  return address.port
}

function inherited(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !DROPPED_ENV.test(key)))
}

function seedToken(dir: string, name: string): string {
  const file = path.join(dir, name)
  fs.writeFileSync(file, `${randomBytes(32).toString('base64url')}\n`, { mode: 0o600 })
  return fs.readFileSync(file, 'utf8').trim()
}

async function started(child: Child, log: fs.WriteStream, ready: RegExp, what: string): Promise<string> {
  let output = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${what} did not start within ${String(START_MS / 1000)} s; see ${log.path.toString()}`))
    }, START_MS)
    const read = (chunk: Buffer) => {
      log.write(chunk)
      output += chunk.toString('utf8')
      const found = ready.exec(output)
      if (found !== null) {
        clearTimeout(timer)
        resolve(found[1] ?? '')
      }
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`${what} exited with ${String(code)}; see ${log.path.toString()}`))
    })
  })
}

async function stop(child: Child): Promise<void> {
  const { pid } = child
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return
  }
  const exited = once(child, 'exit')
  process.kill(-pid, 'SIGTERM')
  const timer = setTimeout(() => {
    process.kill(-pid, 'SIGKILL')
  }, STOP_MS)
  await exited
  clearTimeout(timer)
}

interface Ports {
  seti: number
  ea: number
  fakes: number
}

function eaEnv(root: string, ports: Ports, eaToken: string): NodeJS.ProcessEnv {
  const envFile = path.join(root, 'ea.env')
  fs.writeFileSync(envFile, '')
  return {
    ...inherited(),
    HOME: path.join(root, 'ea-home'),
    SETI_HOME: path.join(root, 'seti'),
    SETI_EA_ENV: envFile,
    SETI_EA_MODEL_DIR: path.join(CACHE, 'ea-models'),
    SETI_PILOT_CACHE: CACHE,
    EA_PORT: String(ports.ea),
    PILOT_FAKE_PORT: String(ports.fakes),
    PILOT_EVENTS: path.join(root, 'ea-events.jsonl'),
    PILOT_ICE_ADDRESS: process.env.SETI_PILOT_ICE_ADDRESS ?? '',
    DEEPGRAM_API_KEY: 'pilot-local',
    ELEVENLABS_API_KEY: 'pilot-local',
    EA_LLM_BASE_URL: `http://127.0.0.1:${String(ports.fakes)}/v1`,
    EA_LLM_API_KEY: 'pilot-local',
    SETI_API: `http://127.0.0.1:${String(ports.seti)}`,
    SETI_API_TOKEN: eaToken,
  }
}

function setiEnv(root: string, ports: Ports, database: string): NodeJS.ProcessEnv {
  const home = path.join(root, 'home')
  return {
    ...inherited(),
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    SETI_HOME: path.join(root, 'seti'),
    SETI_DATABASE_URL: socketUrl(database),
    SETI_HOST: '127.0.0.1',
    SETI_PORT: String(ports.seti),
    SETI_EA_URL: `http://127.0.0.1:${String(ports.ea)}`,
    SETI_WEATHER_URL: 'off',
    SETI_DEV_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ...(PUBLIC_HOST === '' ? {} : { SETI_PUBLIC_URL: `https://${PUBLIC_HOST}` }),
    NODE_ENV: 'development',
  }
}

const SETUP_CODE = /Setup code: (\S+)/

/** Runs `pnpm setup-code`'s script on the run's database; the code stays in this process. */
function setupCodeOf(root: string, ports: Ports, database: string): string {
  const printed = execFileSync(process.execPath, ['--import', 'tsx', 'src/setup-code-cli.ts'], {
    cwd: SERVER_DIR,
    env: setiEnv(root, ports, database),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const code = SETUP_CODE.exec(printed)?.[1]
  if (code === undefined) {
    throw new Error('the private Seti printed no setup code')
  }
  return code
}

/** Starts a process group that ends with this process, even when the run is cut short. */
function launch(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Child {
  const child = spawn(command, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const { pid } = child
  const orphaned = () => {
    if (pid !== undefined && child.exitCode === null && child.signalCode === null) {
      process.kill(-pid, 'SIGTERM')
    }
  }
  process.once('exit', orphaned)
  child.once('exit', () => process.off('exit', orphaned))
  return child
}

/** Starts a private EA with local speech services and a private Seti, in a folder under `runs`. */
export async function startStack(runs: string): Promise<Stack> {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    if (process.listenerCount(signal) === 0) {
      process.once(signal, () => process.exit(1))
    }
  }
  const root = fs.mkdtempSync(path.join(runs, 'stack-'))
  const credentials = path.join(root, 'credentials')
  fs.mkdirSync(credentials, { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.join(root, 'home'), { recursive: true })
  fs.mkdirSync(path.join(root, 'ea-home'), { recursive: true })
  const userToken = seedToken(credentials, 'local-token-user')
  const eaToken = seedToken(credentials, 'local-token-ea')
  const ports: Ports = { seti: await freePort(), ea: await freePort(), fakes: await freePort() }
  const database = `seti_pilot_${createHash('sha256').update(root).digest('hex').slice(0, 12)}`
  const eaLog = fs.createWriteStream(path.join(root, 'ea.log'), { flags: 'a' })
  const setiLog = fs.createWriteStream(path.join(root, 'seti.log'), { flags: 'a' })
  const ea = launch('uv', ['run', '--locked', 'python', PILOT_EA], EA_DIR, eaEnv(root, ports, eaToken))
  let seti: Child | undefined
  const startSeti = async () => {
    const child = launch(
      process.execPath,
      ['--import', 'tsx', 'src/index.ts'],
      SERVER_DIR,
      setiEnv(root, ports, database),
    )
    seti = child
    return started(child, setiLog, SETI_LISTENING, 'the private Seti')
  }
  const close = async () => {
    if (seti !== undefined) {
      await stop(seti)
    }
    await stop(ea)
    eaLog.end()
    setiLog.end()
    await dropDatabase(socketUrl(database))
  }
  try {
    await started(ea, eaLog, EA_LISTENING, 'the private EA')
    const origin = await startSeti()
    const restartSeti = async () => {
      if (seti !== undefined) {
        await stop(seti)
      }
      await startSeti()
    }
    const setupCode = () => setupCodeOf(root, ports, database)
    const fakes = `http://127.0.0.1:${String(ports.fakes)}`
    return { origin, userToken, root, fakes, setupCode, restartSeti, close }
  } catch (e) {
    await close()
    throw e
  }
}
