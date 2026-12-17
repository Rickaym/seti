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
/** The only place the password exists inside the master's sandbox, which no agent sees. */
const ASKPASS_DIR = '/run/seti-askpass'

export const MASTER_CONFIG = 'config'
/** The password hosts a task's masters log in to, one alias a line, jump hosts first. */
export const MASTER_HOSTS = 'hosts'

const READY_TIMEOUT_MS = 30_000
const STDERR_CAP = 4096

/** A master's socket name: short and fixed, whatever the alias, to fit a socket path. */
export const muxName = (alias: string) => createHash('sha256').update(alias).digest('hex').slice(0, 16)

/** The host folders a master's sandbox mounts. */
export interface MasterDirs {
  /** The task's public keys and known_hosts, read-only. */
  files: string
  /** The masters' config, read-only. */
  master: string
  /** Where the master puts its socket; the agent's sandbox mounts it read-only. */
  mux: string
  /** The task's ssh-agent socket folder, for a jump host that logs in with a key. */
  agent: string
  /** The folder of the task's proxy socket; null connects directly, as a host check does. */
  run: string | null
}

/** Answers ssh's one prompt with the one password the master's sandbox holds. */
const ASKPASS = `#!/bin/sh\nexec cat ${ASKPASS_DIR}/password\n`

/** What the master holds to whatever its config says: pinned host keys, the password, one try. */
const MASTER_OPTIONS = [
  'BatchMode=no',
  'StrictHostKeyChecking=yes',
  'UpdateHostKeys=no',
  'PubkeyAuthentication=no',
  'PreferredAuthentications=keyboard-interactive,password',
  'NumberOfPasswordPrompts=1',
  'ControlMaster=yes',
  'ControlPersist=no',
  'ForwardAgent=no',
  'PermitLocalCommand=no',
  'ClearAllForwardings=yes',
].flatMap((option) => ['-o', option])

/**
 * Every namespace of its own: a mux client's forward can reach only this sandbox's loopback,
 * which holds nothing but the bridge to the task's proxy. The password arrives on fd 4.
 */
function bwrapArgs(dirs: MasterDirs): string[] {
  const system = ['/usr', '/etc'].flatMap((dir) => ['--ro-bind', dir, dir])
  const links = ['/bin', '/sbin', '/lib', '/lib64', '/lib32'].flatMap((dir) => ['--ro-bind-try', dir, dir])
  const run = dirs.run === null ? ['--share-net'] : ['--ro-bind', dirs.run, SANDBOX_RUN]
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
    ...['--bind', dirs.mux, SANDBOX_SSH_MUX, '--ro-bind-try', dirs.agent, SANDBOX_SSH_AGENT],
    ...['--perms', '0500', '--ro-bind-data', '3', `${ASKPASS_DIR}/askpass`],
    ...['--perms', '0400', '--ro-bind-data', '4', `${ASKPASS_DIR}/password`],
    ...['--clearenv', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'HOME', '/tmp'],
    ...['--setenv', 'SSH_ASKPASS', `${ASKPASS_DIR}/askpass`, '--setenv', 'SSH_ASKPASS_REQUIRE', 'force'],
    ...['--setenv', 'SSH_AUTH_SOCK', `${SANDBOX_SSH_AGENT}/${SSH_AGENT_SOCKET}`, '--chdir', '/'],
  ]
}

/** The last line ssh wrote that says why it stopped, without notes on added host keys. */
const failureOf = (stderr: string) =>
  stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('Warning: Permanently added'))
    .at(-1)
    ?.slice(0, 300) ?? 'ssh stopped without saying why'

export interface RunningMaster {
  child: ChildProcess
  /** Null once its socket is up, else why it is not. */
  ready: Promise<string | null>
  /** Why it stopped, from the last line ssh wrote. */
  failure: () => string
}

async function untilReady(child: ChildProcess, socket: string, failure: () => string): Promise<string | null> {
  const started = Date.now()
  while (!fs.existsSync(socket)) {
    if (child.exitCode !== null || child.signalCode !== null) {
      return failure()
    }
    if (Date.now() - started > READY_TIMEOUT_MS) {
      child.kill('SIGTERM')
      return 'Timed out'
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return null
}

/** Starts the master of `alias` in its own sandbox; it logs in once and serves its socket. */
export function startMaster(alias: string, password: string, dirs: MasterDirs): RunningMaster {
  const socket = path.join(dirs.mux, muxName(alias))
  fs.rmSync(socket, { force: true })
  const ssh = [findBinary('ssh'), '-F', `${MASTER_DIR}/${MASTER_CONFIG}`, '-M', '-N', ...MASTER_OPTIONS, '--', alias]
  const script = bridgeScript(findBinary('setpriv'), findBinary('socat'), dirs.run !== null)
  const child = spawn(findBinary('bwrap'), [...bwrapArgs(dirs), '--', '/bin/sh', '-c', script, 'seti', ...ssh], {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
    env: {},
  })
  const [, , err, askpass, secret] = child.stdio as [null, null, Readable, Writable, Writable]
  let stderr = ''
  err.on('data', (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-STDERR_CAP)
  })
  askpass.on('error', () => undefined)
  secret.on('error', () => undefined)
  askpass.end(ASKPASS)
  secret.end(`${password}\n`)
  const failure = () => failureOf(stderr)
  return { child, ready: untilReady(child, socket, failure), failure }
}
