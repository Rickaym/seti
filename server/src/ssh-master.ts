import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { LoginReason } from '@seti/shared'
import { findBinary } from './binaries.js'
import { bridgeScript } from './sandbox-bridge.js'
import { SANDBOX_SSH_AGENT, SANDBOX_SSH_MUX } from './sandbox-home.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'
import { SSH_AGENT_SOCKET } from './ssh-agent.js'
import {
  launchVerdict,
  probeVerdict,
  sentLine,
  type Method,
  type ProbeVerdict,
  type Target,
} from './ssh-master-signals.js'
import { AFTER_LOGIN, freshUsage, observe, type MasterUsage } from './ssh-master-usage.js'

/** Where a master's sandbox shows the task's public keys and known_hosts. */
export const MASTER_FILES = '/run/seti-ssh-files'
/** Where a master's sandbox shows its own config. */
const MASTER_DIR = '/run/seti-ssh-master'
/** Where the password waits for ssh's one prompt inside the master's sandbox, which no agent sees. */
const ASKPASS_DIR = '/run/seti-askpass'

export const MASTER_CONFIG = 'config'
/** The password hosts of a task's masters, a line each: alias and chain digest, jumps first. */
export const MASTER_HOSTS = 'hosts'

/** The file name of a master's control socket in its own folder. */
const SOCKET = 's'
const READY_TIMEOUT_MS = 30_000
/** Enough for a login's whole stderr at DEBUG1, which the verdict reads. */
const STDERR_CAP = 65_536

/** A master's folder name: short and fixed, whatever the alias, to fit a socket path. */
export const muxName = (alias: string) => createHash('sha256').update(alias).digest('hex').slice(0, 16)

/** Where ssh finds the master of `alias`, under the folder of masters' folders. */
export const masterSocket = (muxDir: string, alias: string) => path.join(muxDir, muxName(alias), SOCKET)

/** The host folders a master's sandbox mounts. */
export interface MasterDirs {
  /** The task's public keys and known_hosts, read-only. */
  files: string
  /** The masters' config, read-only. */
  master: string
  /** The masters' folders, read-only; each master gets only its own folder writable. */
  mux: string
  /** The task's ssh-agent socket folder, for a jump host that logs in with a key. */
  agent: string
  /** The folder of the task's proxy socket; null connects directly, as a host check does. */
  run: string | null
}

/** Hands ssh the password once, then empties the file and says so with this launch's nonce. */
const askpassScript = (nonce: string) =>
  [
    '#!/bin/sh',
    `f=${ASKPASS_DIR}/password`,
    '[ -s "$f" ] || exit 1',
    'cat "$f"',
    ': > "$f"',
    `echo '${sentLine(nonce)}' >&2`,
    '',
  ].join('\n')

/** What every run of ssh here holds to whatever its config says: pinned keys and no key login. */
const PINNED = ['StrictHostKeyChecking=yes', 'UpdateHostKeys=no', 'PubkeyAuthentication=no', 'ForwardAgent=no']

/** The probe asks the host which login methods it offers and sends nothing. */
const PROBE = [...PINNED, 'BatchMode=yes', 'PreferredAuthentications=password,keyboard-interactive', 'LogLevel=ERROR']

/** One login attempt by the one method chosen, then a socket for the agent's ssh. */
const masterOptions = (method: Method) => [
  ...PINNED,
  'BatchMode=no',
  `PreferredAuthentications=${method}`,
  `PasswordAuthentication=${method === 'password' ? 'yes' : 'no'}`,
  `KbdInteractiveAuthentication=${method === 'password' ? 'no' : 'yes'}`,
  'NumberOfPasswordPrompts=1',
  'ControlMaster=yes',
  'ControlPersist=no',
  'PermitLocalCommand=no',
  'ClearAllForwardings=yes',
  'LogLevel=DEBUG1',
]

const flags = (options: readonly string[]) => options.flatMap((option) => ['-o', option])

/**
 * Every namespace of its own: a mux client's forward can reach only this sandbox's loopback,
 * which holds nothing but the bridge to the task's proxy, and land only in its own folder.
 */
function bwrapArgs(dirs: MasterDirs, own: string | null): string[] {
  const system = ['/usr', '/etc'].flatMap((dir) => ['--ro-bind', dir, dir])
  const links = ['/bin', '/sbin', '/lib', '/lib64', '/lib32'].flatMap((dir) => ['--ro-bind-try', dir, dir])
  const run = dirs.run === null ? ['--share-net'] : ['--ro-bind', dirs.run, SANDBOX_RUN]
  const mine = own === null ? [] : ['--bind', path.join(dirs.mux, own), `${SANDBOX_SSH_MUX}/${own}`]
  const secret =
    own === null
      ? []
      : [
          ...['--perms', '0500', '--ro-bind-data', '3', `${ASKPASS_DIR}/askpass`],
          ...['--perms', '0600', '--bind-data', '4', `${ASKPASS_DIR}/password`],
        ]
  return [
    '--unshare-all',
    ...run,
    '--die-with-parent',
    '--new-session',
    '--cap-drop',
    'ALL',
    ...system,
    ...links,
    ...['--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp'],
    ...['--ro-bind', dirs.files, MASTER_FILES, '--ro-bind', dirs.master, MASTER_DIR],
    ...['--ro-bind', dirs.mux, SANDBOX_SSH_MUX, ...mine, '--ro-bind-try', dirs.agent, SANDBOX_SSH_AGENT],
    ...secret,
    ...['--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp'],
    ...['--setenv', 'SSH_ASKPASS', `${ASKPASS_DIR}/askpass`, '--setenv', 'SSH_ASKPASS_REQUIRE', 'force'],
    ...['--setenv', 'SSH_AUTH_SOCK', `${SANDBOX_SSH_AGENT}/${SSH_AGENT_SOCKET}`, '--chdir', '/'],
  ]
}

/** ssh in the master's sandbox: its stderr kept to its last kilobytes, and each line heard. */
function sandboxedSsh(dirs: MasterDirs, own: string | null, ssh: readonly string[]) {
  const script = bridgeScript(findBinary('setpriv'), findBinary('socat'), dirs.run !== null)
  const child = spawn(findBinary('bwrap'), [...bwrapArgs(dirs, own), '--', '/bin/sh', '-c', script, 'seti', ...ssh], {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    env: {},
  })
  const [, , err, askpass, secret] = child.stdio as [null, null, Readable, Writable, Writable]
  askpass.on('error', () => undefined)
  secret.on('error', () => undefined)
  let stderr = ''
  let partial = ''
  const listeners: ((line: string) => void)[] = []
  err.on('data', (chunk: Buffer) => {
    const text = chunk.toString()
    stderr = `${stderr}${text}`.slice(-STDERR_CAP)
    const lines = `${partial}${text}`.split('\n')
    partial = lines.pop() ?? ''
    for (const line of lines) {
      for (const listener of listeners) {
        listener(line.trim())
      }
    }
  })
  return {
    child,
    askpass,
    secret,
    stderr: () => stderr,
    onLine: (listener: (line: string) => void) => listeners.push(listener),
  }
}

const exitOf = async (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        child.once('exit', () => {
          resolve()
        })
      })

/** Asks the host for its login methods in batch mode, so nothing is sent; checks the pinned key. */
async function probe(target: MasterTarget, dirs: MasterDirs): Promise<ProbeVerdict> {
  const ssh = [findBinary('ssh'), '-F', `${MASTER_DIR}/${MASTER_CONFIG}`, ...flags(PROBE)]
  const run = sandboxedSsh(dirs, null, [...ssh, '-o', 'ControlPath=none', '--', target.alias, 'true'])
  run.askpass.end()
  run.secret.end()
  const timer = setTimeout(() => {
    run.child.kill('SIGTERM')
  }, READY_TIMEOUT_MS)
  await exitOf(run.child)
  clearTimeout(timer)
  return probeVerdict(run.stderr(), target)
}

/** The host a master logs in to: its alias, and the user and host name ssh names it by. */
export interface MasterTarget extends Target {
  alias: string
}

/** How a start ended: logged in, or Seti's reason why not, `final` when no retry fixes it. */
interface MasterResult {
  ok: boolean
  reason: LoginReason | null
  final: boolean
  /** The host took the login, though the master stopped before Seti saw its socket. */
  loggedIn: boolean
}

export interface StartedMaster {
  result: MasterResult
  /** The running master once logged in; null otherwise. */
  child: ChildProcess | null
  /** Its sessions, kept up to date while it runs. */
  usage: MasterUsage
  /** The method it logged in with, to skip the probe next time; null when it did not. */
  method: Method | null
}

/** Whether the master's own socket came up: in its fresh folder, and ssh did not find one there. */
async function untilReady(child: ChildProcess, socket: string, stderr: () => string): Promise<boolean> {
  const started = Date.now()
  while (!fs.existsSync(socket)) {
    if (child.exitCode !== null || child.signalCode !== null || Date.now() - started > READY_TIMEOUT_MS) {
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return !stderr().includes('already exists')
}

/**
 * Logs in once from a sandbox of its own: a probe without the password learns the one method to
 * use, unless the last login's is known, then ssh gets the password through askpass, which
 * empties its file.
 */
export async function startMaster(
  target: MasterTarget,
  password: string,
  dirs: MasterDirs,
  known: Method | null = null,
): Promise<StartedMaster> {
  const own = muxName(target.alias)
  fs.mkdirSync(path.join(dirs.mux, own), { recursive: true, mode: 0o700 })
  const socket = masterSocket(dirs.mux, target.alias)
  fs.rmSync(socket, { force: true })
  const found = known === null ? await probe(target, dirs) : { method: known }
  if ('reason' in found) {
    return {
      result: { ok: false, reason: found.reason, final: found.final, loggedIn: false },
      child: null,
      usage: freshUsage(),
      method: null,
    }
  }
  const nonce = randomBytes(16).toString('hex')
  const ssh = [findBinary('ssh'), '-F', `${MASTER_DIR}/${MASTER_CONFIG}`, '-M', '-N']
  const options = [...masterOptions(found.method), `ControlPath=${SANDBOX_SSH_MUX}/${own}/${SOCKET}`]
  const run = sandboxedSsh(dirs, own, [...ssh, ...flags(options), '--', target.alias])
  run.askpass.end(askpassScript(nonce))
  run.secret.end(`${password}\n`)
  const usage = freshUsage()
  let afterLogin = false
  run.onLine((line) => {
    if (afterLogin) {
      Object.assign(usage, observe(usage, line))
    }
    afterLogin ||= AFTER_LOGIN.test(line)
  })
  if (await untilReady(run.child, socket, run.stderr)) {
    const result = { ok: true, reason: null, final: false, loggedIn: true }
    return { result, child: run.child, usage, method: found.method }
  }
  run.child.kill('SIGTERM')
  await exitOf(run.child)
  fs.rmSync(socket, { force: true })
  return { result: { ok: false, ...launchVerdict(run.stderr(), nonce) }, child: null, usage, method: null }
}

/** Stops a master and waits until its sandbox is gone, so no old socket outlives it. */
export async function stopMaster(child: ChildProcess): Promise<void> {
  const exited = exitOf(child)
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(timer)
}

/** A master slower than this to greet still counts as serving; only a closed connection ends it. */
const GREETING_MS = 5000

/**
 * Whether a master serves the socket: it greets every connection first. One told to exit leaves
 * its socket a moment longer, but closes the connection without a word.
 */
export async function greets(socket: string): Promise<boolean> {
  return new Promise((resolve) => {
    const client = net.connect(socket)
    const settle = (serves: boolean) => {
      client.destroy()
      resolve(serves)
    }
    client.setTimeout(GREETING_MS, () => {
      settle(true)
    })
    client.once('data', () => {
      settle(true)
    })
    client.once('error', () => {
      settle(false)
    })
    client.once('end', () => {
      settle(false)
    })
  })
}

/** Waits, a little at most, until every line the master wrote has been read. */
export const linesRead = async (child: ChildProcess) =>
  child.stderr === null || child.stderr.readableEnded
    ? Promise.resolve()
    : Promise.race([
        new Promise<void>((resolve) => {
          child.stderr?.once('close', () => {
            resolve()
          })
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ])
