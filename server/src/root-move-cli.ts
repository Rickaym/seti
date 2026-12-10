import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { RootMoveCheck, RootMoveResult, RootUndoResult, RootVerifyCheck } from '@seti/shared'

const STAGING_FLAG = '--before-any-agent-is-verified'

const USAGE = `Usage: seti roots <command>

Moves agents made before roots into one root each, through the running Seti, as the user.

Commands:
  plan [<agent id>]    dry run: what each agent's move would rename, with sizes, or why not
  move <agent id>      move one idle agent now, after writing a manifest of its old layout
  verify <agent id>    check a moved agent without running a turn; prints a table
  move-all             move every ready agent without Docker, one after another, stopping at the
                       first failure; refused until a moved agent passed verify, unless given
                       ${STAGING_FLAG}
  undo <agent id>      take one agent's move back to its old layout
`

const home = process.env.SETI_HOME ?? path.join(os.homedir(), '.seti')
const envFile = path.join(home, 'seti.env')
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile)
}
const port = Number(process.env.SETI_PORT ?? '3006')
const tokenFile =
  process.env.SETI_TOKEN_FILE ??
  path.join(process.env.SETI_CREDENTIALS_DIR ?? path.join(home, 'credentials'), 'local-token-user')

const say = (line: string) => process.stdout.write(`${line}\n`)

/** One call to the running Seti on loopback with the user's local token; its data or a throw. */
async function call<T>(method: 'GET' | 'POST', route: string): Promise<T> {
  const token = fs.readFileSync(tokenFile, 'utf8').trim()
  const body = method === 'POST' ? '{}' : null
  const headers = {
    Authorization: `Bearer ${token}`,
    Host: `seti.localhost:${String(port)}`,
    ...(body === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': String(body.length) }),
  }
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const options = { host: '127.0.0.1', port, method, path: `/api/root-moves${route}`, headers }
    const request = http.request(options, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') })
      })
    })
    request.on('error', reject)
    request.end(body ?? undefined)
  })
  const parsed = JSON.parse(answer.text) as { data?: T; error?: { detail?: string } }
  if (answer.status !== 200 || parsed.data === undefined) {
    throw new Error(`Seti answered ${String(answer.status)}: ${parsed.error?.detail ?? answer.text}`)
  }
  return parsed.data
}

const mb = (bytes: number, capped: boolean) => `${(bytes / 1024 ** 2).toFixed(1)} MB${capped ? ' or more' : ''}`

const yes = (on: boolean) => (on ? 'yes' : 'no')

function printCheck(check: RootMoveCheck): void {
  const why = check.reason === null ? '' : `: ${check.reason}`
  say(`${check.state.toUpperCase()} ${check.task_id} "${check.title}"${why}`)
  say(
    `  sandboxed ${yes(check.sandboxed)}, docker ${yes(check.docker)}, keeps its working directory ` +
      `${yes(check.keeps_cwd)}, verified ${yes(check.verified)}, ${mb(check.bytes, check.capped)} in all`,
  )
  if (check.root !== '') {
    say(`  root ${check.root}`)
  }
  if (check.cwd_after !== null) {
    say(`  cwd  ${check.cwd} -> ${check.cwd_after}`)
  }
  for (const folder of check.folders) {
    say(`  ${folder.from} -> ${folder.to} (${mb(folder.bytes, folder.capped)})`)
  }
}

async function plan(id: string | undefined): Promise<number> {
  const checks = await call<RootMoveCheck[]>('GET', id === undefined ? '' : `?task_id=${encodeURIComponent(id)}`)
  checks.forEach(printCheck)
  const ready = checks.filter((check) => check.state === 'ready').length
  say(`${String(ready)} ready, ${String(checks.length - ready)} not, of ${String(checks.length)} agents`)
  return 0
}

/** Moves one agent; false when the move was tried and failed. */
async function move(id: string): Promise<boolean> {
  const result = await call<RootMoveResult>('POST', `/${encodeURIComponent(id)}/move`)
  if (result.moved) {
    say(`MOVED ${id}`)
    result.changes.forEach((change) => say(`  ${change}`))
  } else {
    say(`${result.failed ? 'FAILED' : 'LEFT'} ${id}: ${result.reason ?? ''}`)
  }
  return !result.failed
}

/**
 * Moves every ready agent without Docker in turn; one refused now is left, one with Docker is
 * named for a move of its own, and the first failure stops the run. Refused until a moved agent
 * passed verify, unless the operator types the flag that overrides it.
 */
async function moveAll(flags: readonly string[]): Promise<number> {
  const checks = await call<RootMoveCheck[]>('GET', '')
  if (!checks.some((check) => check.state === 'moved' && check.verified) && !flags.includes(STAGING_FLAG)) {
    say(`No moved agent has passed verify yet. Move one, verify it, or pass ${STAGING_FLAG}.`)
    return 1
  }
  const ready = checks.filter((check) => check.state === 'ready')
  for (const check of ready) {
    if (check.docker) {
      say(`SKIPPED ${check.task_id}: Docker is on; move it with seti roots move ${check.task_id} once you decide`)
    } else if (!(await move(check.task_id))) {
      say('Stopped at the first failure; no later agent was touched.')
      return 1
    }
  }
  say(`Done: ${String(ready.length)} ready agent(s) gone through.`)
  return 0
}

async function verify(id: string): Promise<number> {
  const checks = await call<RootVerifyCheck[]>('POST', `/${encodeURIComponent(id)}/verify`)
  const width = Math.max(...checks.map((check) => check.check.length), 5)
  for (const check of checks) {
    const verdict = check.problem === null ? 'pass' : `FAIL ${check.problem}`
    say(`${check.check.padEnd(width)}  ${verdict}`)
  }
  return checks.every((check) => check.problem === null) ? 0 : 1
}

async function undo(id: string): Promise<number> {
  const result = await call<RootUndoResult>('POST', `/${encodeURIComponent(id)}/undo`)
  say(result.undone ? `UNDONE ${id}` : `LEFT ${id}: ${result.reason ?? ''}`)
  result.changes.forEach((change) => say(`  ${change}`))
  return result.undone ? 0 : 1
}

/** The command for one agent, or null for one this command line does not name. */
function forAgent(command: string): ((id: string) => Promise<number>) | null {
  switch (command) {
    case 'move':
      return async (id) => ((await move(id)) ? 0 : 1)
    case 'verify':
      return verify
    case 'undo':
      return undo
    default:
      return null
  }
}

async function main(args: readonly string[]): Promise<number> {
  const [command, id] = args
  if (command === 'plan') {
    return plan(id)
  }
  if (command === 'move-all') {
    return moveAll(args.slice(1))
  }
  const run = forAgent(command ?? '')
  if (run === null || id === undefined) {
    process.stdout.write(USAGE)
    return command === undefined || command === 'help' ? 0 : 2
  }
  return run(id)
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
  process.exitCode = 1
}
