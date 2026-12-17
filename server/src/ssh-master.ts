import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { findBinary } from './binaries.js'
import { bridgeScript } from './sandbox-bridge.js'
import { SANDBOX_SSH_AGENT, SANDBOX_SSH_MUX } from './sandbox-home.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'
import { SSH_AGENT_SOCKET } from './ssh-agent.js'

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
/** What askpass writes to ssh's stderr once it handed the password over. */
const SENT = 'seti: the password was handed to ssh'
/** What ssh at LogLevel VERBOSE writes once the host took the login. */
const AUTHENTICATED = 'Authenticated to '
/** Lines ssh writes that say nothing about why it stopped. */
const NOISE = [SENT, AUTHENTICATED, 'Transferred: ', 'Bytes per second: ', 'Warning: Permanently added']

const READY_TIMEOUT_MS = 30_000
const STDERR_CAP = 4096

/** A master's folder name: short and fixed, whatever the alias, to fit a socket path. */
const muxName = (alias: string) => createHash('sha256').update(alias).digest('hex').slice(0, 16)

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

/** Hands ssh the password once, then empties the file, so it lives only through the login. */
const ASKPASS = [
  '#!/bin/sh',
  `f=${ASKPASS_DIR}/password`,
  '[ -s "$f" ] || exit 1',
  'cat "$f"',
  ': > "$f"',
  `echo '${SENT}' >&2`,
  '',
].join('\n')

/** What every run of ssh here holds to whatever its config says: pinned keys and no key login. */
const PINNED = ['StrictHostKeyChecking=yes', 'UpdateHostKeys=no', 'PubkeyAuthentication=no', 'ForwardAgent=no']

/** The probe asks the host which login methods it offers and sends nothing. */
const PROBE = [...PINNED, 'BatchMode=yes', 'PreferredAuthentications=password,keyboard-interactive']

type Method = 'password' | 'keyboard-interactive'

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
  'LogLevel=VERBOSE',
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

/** The last line ssh wrote that says why it stopped, without notes on added keys or askpass's. */
const failureOf = (stderr: string) =>
  stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !NOISE.some((noise) => line.startsWith(noise)))
    .at(-1)
    ?.slice(0, 300) ?? 'ssh stopped without saying why'

const HOST_KEY_REFUSED = /Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/

/** ssh in the master's sandbox, its stderr kept to its last few kilobytes. */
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
  err.on('data', (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-STDERR_CAP)
  })
  return { child, askpass, secret, stderr: () => stderr }
}

const exitOf = async (child: ChildProcess) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        child.once('exit', () => {
          resolve()
        })
      })

/** Why a login cannot start, with `final` when no retry fixes it; or the one method to use. */
type Probe = { method: Method } | { failure: string; final: boolean }

/** Asks the host for its login methods in batch mode, so nothing is sent; checks the pinned key. */
async function probe(alias: string, dirs: MasterDirs): Promise<Probe> {
  const ssh = [findBinary('ssh'), '-F', `${MASTER_DIR}/${MASTER_CONFIG}`, ...flags(PROBE)]
  const run = sandboxedSsh(dirs, null, [...ssh, '-o', 'ControlPath=none', '--', alias, 'true'])
  run.askpass.end()
  run.secret.end()
  const timer = setTimeout(() => {
    run.child.kill('SIGTERM')
  }, READY_TIMEOUT_MS)
  await exitOf(run.child)
  clearTimeout(timer)
  const said = run.stderr()
  if (HOST_KEY_REFUSED.test(said)) {
    return { failure: failureOf(said), final: true }
  }
  const offered = /Permission denied \(([^)]*)\)/.exec(said)?.[1]?.split(',') ?? null
  if (offered === null) {
    return { failure: failureOf(said), final: false }
  }
  if (offered.includes('password')) {
    return { method: 'password' }
  }
  if (offered.includes('keyboard-interactive')) {
    return { method: 'keyboard-interactive' }
  }
  return { failure: `The host does not take a password; it offers ${offered.join(', ')}`, final: true }
}

/**
 * How a start ended: logged in, or why not. `final` marks what no retry fixes: ssh took the
 * password and the host refused it, or the host key or the login methods refuse it first.
 */
interface MasterResult {
  ok: boolean
  detail: string
  final: boolean
  /** The host took the login, though the master stopped before Seti saw its socket. */
  loggedIn: boolean
}

export interface StartedMaster {
  result: MasterResult
  /** The running master once logged in; null otherwise. */
  child: ChildProcess | null
  /** Why it stopped, from the last line ssh wrote. */
  failure: () => string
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
 * Logs in to `alias` once from a sandbox of its own: a probe without the password learns the one
 * method to use, then ssh gets the password through askpass, which empties its file.
 */
export async function startMaster(alias: string, password: string, dirs: MasterDirs): Promise<StartedMaster> {
  const own = muxName(alias)
  fs.mkdirSync(path.join(dirs.mux, own), { recursive: true, mode: 0o700 })
  const socket = masterSocket(dirs.mux, alias)
  fs.rmSync(socket, { force: true })
  const found = await probe(alias, dirs)
  if ('failure' in found) {
    const result = { ok: false, detail: found.failure, final: found.final, loggedIn: false }
    return { result, child: null, failure: () => '' }
  }
  const ssh = [findBinary('ssh'), '-F', `${MASTER_DIR}/${MASTER_CONFIG}`, '-M', '-N']
  const options = [...masterOptions(found.method), `ControlPath=${SANDBOX_SSH_MUX}/${own}/${SOCKET}`]
  const run = sandboxedSsh(dirs, own, [...ssh, ...flags(options), '--', alias])
  run.askpass.end(ASKPASS)
  run.secret.end(`${password}\n`)
  const failure = () => failureOf(run.stderr())
  if (await untilReady(run.child, socket, run.stderr)) {
    return {
      result: { ok: true, detail: `Logged in with its ${found.method}`, final: false, loggedIn: true },
      child: run.child,
      failure,
    }
  }
  run.child.kill('SIGTERM')
  await exitOf(run.child)
  fs.rmSync(socket, { force: true })
  const said = run.stderr()
  const loggedIn = said.includes(AUTHENTICATED)
  const final = !loggedIn && (said.includes(SENT) || HOST_KEY_REFUSED.test(said))
  return { result: { ok: false, detail: failure(), final, loggedIn }, child: null, failure }
}

/** Stops a master and waits until its sandbox is gone, so no old socket outlives it. */
export async function stopMaster(child: ChildProcess): Promise<void> {
  const exited = exitOf(child)
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(timer)
}
