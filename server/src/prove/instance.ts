import { execFileSync, spawn, type ChildProcessByStdio } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { dropDatabase, socketUrl } from '../pg.js'
import { KEY_SOURCES_ENV, type KeySource } from './keys.js'
import { seedTypicalOverhead } from './overhead.js'
import { keyShapes } from './results.js'

const SERVER_DIR = path.join(import.meta.dirname, '../..')
const START_MS = 120_000
const STOP_MS = 10_000
const LISTENING = /seti listening on (http:\/\/\S+)/

/** A private Seti: its own port, data folder and database, which a run removes unless kept. */
export interface Instance {
  origin: string
  token: string
  root: string
  /** The local token file the owner signs in with to add a key connection. */
  tokenFile: string
  close: () => Promise<void>
}

/** The Claude Code program on this host's PATH, which a private Seti runs as the user's would. */
function claudeProgram(): string | undefined {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- looks the program up on the user's PATH
    const found = execFileSync('which', ['claude'], { encoding: 'utf8' }).trim()
    return found === '' ? undefined : found
  } catch {
    return undefined
  }
}

const DROPPED_ENV = /^(ANTHROPIC_|AWS_|CLAUDE|GH_|GITHUB_TOKEN$|SETI_|CREDENTIALS_DIRECTORY$|NODE_ENV$|OPENAI_|GEMINI_)/

/**
 * The private Seti's environment: the host's Claude Code login, nothing else of the user's; with
 * `ownClaude`, a Claude home of the run's own, so none of the user's instructions, skills or MCP
 * servers reaches the model; it holds stand-ins of a typical user's size instead.
 */
function instanceEnv(root: string, database: string, port: number, ownClaude: boolean): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !DROPPED_ENV.test(key)))
  const home = path.join(root, 'home')
  const program = claudeProgram()
  return {
    ...inherited,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    SETI_HOME: path.join(root, 'seti'),
    SETI_CLAUDE_HOME: ownClaude ? path.join(root, 'claude', '.claude') : path.join(os.homedir(), '.claude'),
    ...(program === undefined ? {} : { SETI_CLAUDE_BIN: program }),
    SETI_DATABASE_URL: socketUrl(database),
    SETI_HOST: '127.0.0.1',
    SETI_PORT: String(port),
    SETI_EA_URL: 'http://127.0.0.1:1',
    SETI_WEATHER_URL: 'off',
    SETI_DEV_CREDENTIALS_DIR: path.join(root, 'credentials'),
    SETI_PROVING: '1',
    NODE_ENV: 'development',
  }
}

/** What a sealed run keeps of the host's environment: the account, the locale and the user bus. */
const SEALED_ENV = ['LANG', 'LOGNAME', 'SHELL', 'TERM', 'TZ', 'USER', 'XDG_RUNTIME_DIR']

/**
 * A sealed private Seti's environment, named rather than filtered: a Claude home of its own, the
 * model token read in place from the host's login, and no program folder of the user's.
 */
function sealedEnv(root: string, database: string, port: number, sealed: Sealed): NodeJS.ProcessEnv {
  const base = instanceEnv(root, database, port, true)
  const own = Object.entries(base).filter(([key]) => /^(HOME$|XDG_CONFIG_HOME$|SETI_|NODE_ENV$)/.test(key))
  return {
    ...Object.fromEntries(own),
    ...Object.fromEntries(
      SEALED_ENV.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])),
    ),
    PATH: [...sealed.programs, path.dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
    SETI_PROVING_LOGIN_FILE: path.join(os.homedir(), '.claude', '.credentials.json'),
    SETI_REDIS_URL: 'off',
    SETI_ANALYTICS: 'off',
    ...sealed.env,
  }
}

function seedToken(root: string): { token: string; file: string } {
  const dir = path.join(root, 'credentials')
  const file = path.join(dir, 'local-token-user')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `${randomBytes(32).toString('base64url')}\n`, { mode: 0o600 })
  }
  return { token: fs.readFileSync(file, 'utf8').trim(), file }
}

type Server = ChildProcessByStdio<null, Readable, Readable>

async function listening(child: Server, log: fs.WriteStream): Promise<string> {
  let output = ''
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`the private Seti did not start within ${String(START_MS / 1000)} s`))
    }, START_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      log.write(chunk)
      output += chunk.toString('utf8')
      const origin = LISTENING.exec(output)?.[1]
      if (origin !== undefined) {
        clearTimeout(timer)
        resolve(origin)
      }
    })
    child.stderr.pipe(log)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`the private Seti exited with ${String(code)}; see ${log.path.toString()}`))
    })
  })
}

async function stop(child: Server, pid: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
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

/** An agent's proxy socket below the run folder, and the longest path a Unix socket takes. */
const SOCKET_TAIL = 'seti/sandbox/00000000-0000-0000-0000-000000000000/run/proxy.sock'
const SOCKET_MAX = 107

/** Where a run's own folders live; each run's folder sits one level below it. */
const proveBase = () => path.resolve(process.env.SETI_PROVE_ROOT ?? path.join(os.tmpdir(), 'seti-prove'))

/** Makes the read-only program folders Codex and Gemini install writable again, so they can go. */
function writablePrograms(root: string): void {
  for (const runtime of ['codex', 'gemini']) {
    const dir = path.join(root, 'seti', runtime)
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      fs.chmodSync(path.join(dir, name), 0o700)
    }
  }
}

/** Removes a run's folder through Seti's own guarded removal, and says whether it is gone. */
async function removeRun(root: string): Promise<string> {
  process.env.SETI_SCRATCH_ROOT = proveBase()
  process.env.SETI_HOME = path.join(proveBase(), '.runner')
  const { removeOwnedDir } = await import('../owned-dirs.js')
  writablePrograms(root)
  const refusal = await removeOwnedDir(root, 'scratch', [])
  return refusal ?? (fs.existsSync(root) ? `${root} is still there` : `${root} removed`)
}

/** A private Seti that holds nothing of the user's but the model token its proxy adds. */
export interface Sealed {
  /** Fills the run's own folders before Seti starts. */
  seed: (root: string) => void
  /** Folders first on its PATH, such as one with a stand-in for gh. */
  programs: readonly string[]
  env: Readonly<Record<string, string>>
}

export interface InstanceOptions {
  /** A folder to keep between runs, so a key connection added there by hand stays. */
  root?: string | undefined
  keep: boolean
  port: number
  /** Key files the private Seti reads itself and stores as connections. */
  keys: readonly KeySource[]
  /** A Claude home of the run's own in place of the user's, with a typical user's overhead. */
  ownClaude?: boolean
  /** Makes the folder and environment from this alone, in place of the user's Claude home. */
  sealed?: (root: string) => Sealed
}

/**
 * Starts a private Seti in a new folder of the run's own, removed with its database at the end
 * unless kept; a named folder is always kept. A run handed keys is never kept.
 */
export async function startInstance(options: InstanceOptions): Promise<Instance> {
  if (options.keys.length > 0 && (options.root !== undefined || options.keep)) {
    throw new Error('A run with keys always removes its private Seti; leave out --root and --keep')
  }
  fs.mkdirSync(proveBase(), { recursive: true, mode: 0o700 })
  const root = options.root ?? path.join(proveBase(), `p-${randomBytes(4).toString('hex')}`)
  if (path.join(root, SOCKET_TAIL).length > SOCKET_MAX) {
    throw new Error(`${root} is too long a folder for the sandbox's proxy socket; set SETI_PROVE_ROOT shorter`)
  }
  fs.mkdirSync(path.join(root, 'home'), { recursive: true })
  fs.mkdirSync(path.join(root, 'claude', '.claude'), { recursive: true })
  if (options.ownClaude === true) {
    seedTypicalOverhead(path.join(root, 'claude', '.claude'))
  }
  const sealed = options.sealed?.(root)
  sealed?.seed(root)
  const database = `seti_prove_${createHash('sha256').update(root).digest('hex').slice(0, 12)}`
  const { token, file } = seedToken(root)
  const log = fs.createWriteStream(path.join(root, 'server.log'), { flags: 'a' })
  const preload = options.keys.length > 0 ? ['--import', './src/prove/key-preload.ts'] : []
  const keyEnv = options.keys.length > 0 ? { [KEY_SOURCES_ENV]: JSON.stringify(options.keys) } : {}
  const env =
    sealed === undefined
      ? instanceEnv(root, database, options.port, options.ownClaude === true)
      : sealedEnv(root, database, options.port, sealed)
  const child = spawn(process.execPath, ['--import', 'tsx', ...preload, 'src/index.ts'], {
    cwd: SERVER_DIR,
    env: { ...env, ...keyEnv },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const { pid } = child
  if (pid === undefined) {
    throw new Error('the private Seti started without a process id')
  }
  const remove = async () => {
    await stop(child, pid)
    log.end()
    const logged = fs.readFileSync(path.join(root, 'server.log'), 'utf8')
    process.stdout.write(`Private Seti: ${String(keyShapes(logged))} key-shaped strings in its log\n`)
    if (!options.keep && options.root === undefined) {
      await dropDatabase(socketUrl(database))
      process.stdout.write(`Private Seti: database ${database} dropped; ${await removeRun(root)}\n`)
    }
  }
  try {
    return { origin: await listening(child, log), token, root, tokenFile: file, close: remove }
  } catch (e) {
    await remove()
    throw e
  }
}
