import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { replaceFile } from './mcp-oauth.js'
import { muxName } from './ssh-master.js'

/**
 * Where ssh in the agent's sandbox asks Seti for a host's master: a socket in the masters'
 * folder, which the sandbox mounts read-only and no master can write, named no longer than the
 * ssh-agent's socket path so it fits wherever that does; beside it, the line ssh shows when it
 * finds no master.
 */
export const wakeName = (alias: string) => `${muxName(alias).slice(0, 10)}.w`
const wakeFile = (muxDir: string, alias: string) => path.join(muxDir, wakeName(alias))
export const stateFile = (muxDir: string, alias: string) => path.join(muxDir, `${muxName(alias)}.state`)

/** The line ssh shows the agent when it finds no master for the host. */
export function writeState(muxDir: string, alias: string, text: string): void {
  try {
    replaceFile(stateFile(muxDir, alias), `${text}\n`, 0o644)
  } catch {
    // A folder removed with its task needs no state line.
  }
}

/**
 * Listens where ssh asks for the host's master; each connection waits until `wake` settled,
 * whether a master runs or not, then closes. Null when the socket cannot be made.
 */
/** At most this many uses wait on one host's wake socket; more are closed, as a finished wake is. */
export const WAKE_CONNECTIONS = 16
/** A use waits on the wake socket no longer than this, whatever Seti is doing. */
const WAKE_HOLD_MS = 120_000

export function listenWake(muxDir: string, alias: string, wake: () => Promise<boolean>): net.Server | null {
  const file = wakeFile(muxDir, alias)
  fs.rmSync(file, { force: true })
  const server = net.createServer((socket) => {
    socket.on('error', () => undefined)
    socket.setTimeout(WAKE_HOLD_MS, () => socket.destroy())
    void wake().then(
      (ready) => {
        socket.end(ready ? 'ready' : '')
      },
      () => {
        socket.end()
      },
    )
  })
  server.maxConnections = WAKE_CONNECTIONS
  server.on('error', (e) => {
    process.stderr.write(`ssh: no wake socket for ${alias}: ${e.message}\n`)
  })
  server.listen(file)
  return server
}

export function closeWake(server: net.Server, muxDir: string, alias: string): void {
  server.close()
  fs.rmSync(wakeFile(muxDir, alias), { force: true })
}

/** Why a host the sandbox was built with has no password now: stopped, changed or taken away. */
export const GONE =
  "it stopped logging in after a refusal, or the host changed or is no longer this agent's. The user can check " +
  'the host in Settings, SSH.'

/** The lines ssh shows the agent when it finds no master for a host. */
export const say = {
  loggingIn: (alias: string) => `Seti is logging in to ${alias}; try again in a few seconds.`,
  later: (alias: string, at: number) =>
    `Seti logs in to ${alias} again at ${new Date(at).toISOString().slice(11, 19)} UTC, which its login ` +
    'limit allows; try again then.',
  blocked: (alias: string, why: string) => `Seti will not log in to ${alias}: ${why}`,
  laterForAll: (alias: string, at: number) =>
    `Seti logs in to ${alias} again at ${new Date(at).toISOString().slice(11, 19)} UTC, which the login limit for ` +
    'all agents on this host allows; try again then.',
  busy: (alias: string) =>
    `${alias} takes one session per connection and Seti's connection is still busy with another; try again ` +
    'when that one ends.',
  backoff: (alias: string, at: number) =>
    `Seti waits until ${new Date(at).toISOString().slice(11, 19)} UTC before it logs in to ${alias} again, as its ` +
    'last logins ended at once without a session; try again then.',
  restarting: (alias: string) => `Seti is restarting and logs in to ${alias} again after; try again in a few seconds.`,
  through: (alias: string, jump: string) =>
    `Seti reaches ${alias} through ${jump}, which it cannot log in to now; run ssh ${jump} to see why.`,
  ready: (alias: string) => `Seti is logged in to ${alias} now; run the command again.`,
}
