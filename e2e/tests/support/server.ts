import { execFileSync, spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { createFromTemplate } from '../../../server/src/test-db.js'
import { markerEnv } from '../../../server/src/test-leaks.js'
import { SOURCE_HISTORY, SOURCE_RELEASE, UPSTREAM_HISTORY } from './changelog.js'
import { dropDatabases } from './db.js'
import { DATABASE_URL, DEMO_DATABASE_URL, LOCAL_TOKENS, paths, PLUGIN, serverEnv, SPLIT_NODE } from './env.js'
import { seedSessions } from './sessions.js'

const SERVER_DIR = path.join(import.meta.dirname, '../../../server')
const START_TIMEOUT_MS = 60_000
const STOP_TIMEOUT_MS = 10_000
const GROUP_GRACE_MS = 2_000
const GROUP_POLL_MS = 20
const REMOVE_RETRIES = 5
const REMOVE_RETRY_MS = 100
const LISTENING = /seti (?:demo )?listening on (http:\/\/\S+)/
const NODE_LISTENING = /seti node listening on (\S+)/

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Seti E2E',
  GIT_AUTHOR_EMAIL: 'e2e@seti.invalid',
  GIT_COMMITTER_NAME: 'Seti E2E',
  GIT_COMMITTER_EMAIL: 'e2e@seti.invalid',
}

function git(cwd: string, ...args: string[]): void {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- uses the git on the runner PATH
  execFileSync('git', args, { cwd, env: GIT_ENV, stdio: 'pipe' })
}

function seedRepo(checkout: string, origin: string): void {
  fs.mkdirSync(checkout, { recursive: true })
  git(paths.root, 'init', '--bare', '--initial-branch=main', origin)
  git(checkout, 'init', '--initial-branch=main')
  fs.writeFileSync(path.join(checkout, 'README.md'), '# Scratch repo for the Seti e2e suite\n')
  git(checkout, 'add', 'README.md')
  git(checkout, 'commit', '--message', 'chore: seed scratch repo')
  git(checkout, 'remote', 'add', 'origin', origin)
  git(checkout, 'push', '--set-upstream', 'origin', 'main')
}

function commitHistory(dir: string, history: readonly { date: string; message: string }[]): void {
  for (const change of history) {
    fs.appendFileSync(path.join(dir, 'CHANGES'), `${change.message}\n`)
    git(dir, 'add', 'CHANGES')
    const env = { ...GIT_ENV, GIT_AUTHOR_DATE: change.date, GIT_COMMITTER_DATE: change.date }
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- uses the git on the runner PATH
    execFileSync('git', ['commit', '--message', change.message], { cwd: dir, env, stdio: 'pipe' })
  }
}

/** The checkout Seti reads its changelog from, one update behind its origin's main. */
function seedSource(dir: string, origin: string): void {
  if (fs.existsSync(dir)) {
    return
  }
  fs.mkdirSync(dir, { recursive: true })
  git(dir, 'init', '--initial-branch=main')
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: SOURCE_RELEASE }))
  commitHistory(dir, SOURCE_HISTORY)
  git(paths.root, 'init', '--bare', '--initial-branch=main', origin)
  git(dir, 'remote', 'add', 'origin', origin)
  commitHistory(dir, UPSTREAM_HISTORY)
  git(dir, 'push', 'origin', 'main')
  git(dir, 'reset', '--hard', `HEAD~${String(UPSTREAM_HISTORY.length)}`)
}

function seedPlugin(): void {
  const skillDir = path.join(paths.plugin, 'skills', PLUGIN.skill)
  fs.mkdirSync(path.join(paths.plugin, '.claude-plugin'), { recursive: true })
  fs.mkdirSync(skillDir, { recursive: true })
  const manifest = { name: PLUGIN.name, version: '0.1.0', description: 'Fixture plugin for the Seti e2e suite' }
  fs.writeFileSync(path.join(paths.plugin, '.claude-plugin', 'plugin.json'), JSON.stringify(manifest))
  const skill = `---\nname: ${PLUGIN.skill}\ndescription: Greets from the e2e fixture plugin\n---\n\nSay hello.\n`
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skill)
}

/** The server makes its own store key; the tokens come from here so the tests know them. */
function seedCredentials(): void {
  fs.mkdirSync(paths.credentials, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(paths.credentials, 'local-token-user'), `${LOCAL_TOKENS.user}\n`, { mode: 0o600 })
  fs.writeFileSync(path.join(paths.credentials, 'local-token-ea'), `${LOCAL_TOKENS.ea}\n`, { mode: 0o600 })
}

type ServerProcess = ChildProcessByStdio<null, Readable, null>

/** Resolves with where the process says it listens; rejects if it stops first. */
async function listeningOrigin(child: ServerProcess, listening: RegExp): Promise<string> {
  let output = ''
  return new Promise((resolve, reject) => {
    const fail = (why: string) => {
      clearTimeout(timer)
      reject(new Error(`Seti ${why}:\n${output}`))
    }
    const timer = setTimeout(() => {
      fail(`did not start within ${String(START_TIMEOUT_MS)} ms`)
    }, START_TIMEOUT_MS)
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
      const origin = listening.exec(output)?.[1]
      if (origin !== undefined) {
        clearTimeout(timer)
        child.stdout.removeAllListeners('data').resume()
        resolve(origin)
      }
    })
    child.once('error', (e) => {
      fail(`could not start: ${e.message}`)
    })
    child.once('exit', (code) => {
      fail(`exited with ${String(code)} before listening`)
    })
  })
}

const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null

/** Signals every process of the group; false once none is left. Signal 0 only asks. */
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-pid, signal)
  } catch {
    return false
  }
}

/** Resolves once the group is empty, or after the wait a group that was killed never needs. */
async function groupGone(pid: number): Promise<void> {
  const deadline = Date.now() + STOP_TIMEOUT_MS + GROUP_GRACE_MS
  while (signalGroup(pid, 0) && Date.now() < deadline) {
    await delay(GROUP_POLL_MS)
  }
}

/**
 * Ends the server's process group and waits for all of it. The Claude Code probes in the group
 * outlive the server by a moment and write to the worker's home as they exit.
 */
async function stop(child: ChildProcess, pid: number): Promise<void> {
  const exited = running(child) ? once(child, 'exit') : Promise.resolve()
  signalGroup(pid, 'SIGTERM')
  const timer = setTimeout(() => {
    signalGroup(pid, 'SIGKILL')
  }, STOP_TIMEOUT_MS)
  await exited
  await groupGone(pid)
  clearTimeout(timer)
}

export interface WorkerServer {
  baseURL: string
  close: () => Promise<void>
  /** Stops the server as a deploy does and starts it again on the same port, home and database. */
  restart: () => Promise<void>
}

interface Started {
  child: ServerProcess
  pid: number
  origin: string
}

async function start(args: string[], env: NodeJS.ProcessEnv, listening = LISTENING): Promise<Started> {
  const child = spawn(process.execPath, args, {
    cwd: SERVER_DIR,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const started = listeningOrigin(child, listening)
  const { pid } = child
  if (pid === undefined) {
    await started
    throw new Error('Seti started without a process id')
  }
  try {
    return { child, pid, origin: await started }
  } catch (e) {
    await stop(child, pid)
    throw e
  }
}

/** The worker's node process in split mode, started before its server and stopped after it. */
async function startNode(env: NodeJS.ProcessEnv): Promise<Started | null> {
  return SPLIT_NODE ? start(['--import', 'tsx', 'src/node/main.ts'], env, NODE_LISTENING) : null
}

/** Makes the read-only Codex folders a failed spec left in this worker's Seti removable. */
function writableCodex(): void {
  const root = path.join(paths.setiHome, 'codex')
  for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    fs.chmodSync(path.join(root, name), 0o700)
  }
}

/** Starts Node in the server folder and resolves once it listens; `drop` names its database. */
async function launch(args: string[], given: NodeJS.ProcessEnv, drop: 'worker' | 'demo'): Promise<WorkerServer> {
  const env = drop === 'worker' && SPLIT_NODE ? { ...given, SETI_NODE: 'split' } : given
  const cleanUp = async () => {
    await dropDatabases(drop)
    writableCodex()
    fs.rmSync(paths.root, { recursive: true, force: true, maxRetries: REMOVE_RETRIES, retryDelay: REMOVE_RETRY_MS })
  }
  const node = drop === 'worker' ? await startNode(env) : null
  const stopNode = async () => (node === null ? undefined : stop(node.child, node.pid))
  let current = await start(args, env).catch(async (e: unknown) => {
    await stopNode()
    await cleanUp()
    throw e
  })
  /** A worker that exits without its teardown still takes its server and node along. */
  const orphaned = () => {
    for (const each of [current, node]) {
      if (each !== null && running(each.child)) {
        process.kill(-each.pid, 'SIGKILL')
      }
    }
  }
  process.once('exit', orphaned)
  const baseURL = current.origin
  return {
    baseURL,
    close: async () => {
      process.off('exit', orphaned)
      await stop(current.child, current.pid)
      await stopNode()
      await cleanUp()
    },
    restart: async () => {
      await stop(current.child, current.pid)
      current = await start(args, { ...env, SETI_PORT: new URL(baseURL).port })
    },
  }
}

/** Seti finds a newuidmap that is not setuid root first, so no agent starts a real Docker engine. */
function withoutEngine(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const dir = path.join(paths.root, 'no-engine')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'newuidmap'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  return { ...env, PATH: `${dir}${path.delimiter}${env.PATH ?? ''}` }
}

/** Seeds this worker's scratch files and starts its own Seti on a port the OS picks. */
export async function startWorkerServer(extraEnv: NodeJS.ProcessEnv = {}): Promise<WorkerServer> {
  fs.mkdirSync(paths.home, { recursive: true })
  seedRepo(paths.checkout, paths.origin)
  seedRepo(paths.secondCheckout, paths.secondOrigin)
  seedSource(paths.source, paths.sourceOrigin)
  seedSessions()
  seedPlugin()
  seedCredentials()
  await createFromTemplate(DATABASE_URL)
  return launch(['--import', 'tsx', 'src/index.ts'], withoutEngine({ ...serverEnv(), ...extraEnv }), 'worker')
}

/** Builds the demo's bundle and starts it with nothing but what its container gives it. */
export async function startDemoServer(): Promise<WorkerServer> {
  execFileSync(process.execPath, ['scripts/build-demo.mjs'], { cwd: path.join(SERVER_DIR, '..'), stdio: 'pipe' })
  const env = {
    PATH: process.env.PATH ?? '',
    TZ: 'Europe/Berlin',
    ...markerEnv(),
    SETI_DEMO: '1',
    SETI_HOME: path.join(paths.root, 'demo'),
    SETI_HOST: '127.0.0.1',
    SETI_PORT: '0',
    SETI_DATABASE_URL: DEMO_DATABASE_URL,
  }
  return launch(['dist/main.js'], env, 'demo')
}
