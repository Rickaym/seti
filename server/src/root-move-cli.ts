import type { RootMoveCheck, RootMoveResult, RootUndoResult, RootVerifyCheck } from '@seti/shared'
import { callSeti, sayCanary } from './local-api.js'

const STAGING_FLAG = '--before-any-agent-is-verified'

const USAGE = `Usage: seti roots <command>

Moves agents made before roots into one root each, through the running Seti, as the user.

Commands:
  plan [<agent id>]    dry run: what each agent's move would rename, with sizes, or why not
  move <agent id>      move one idle agent now, after writing a manifest of its old layout,
                       then start its sandbox with its runtime (the launch canary)
  verify <agent id>    check a moved agent without running a turn; prints a table
  move-all             move every ready agent one after another, stopping at the first failure;
                       refused until a moved agent passed verify, unless given
                       ${STAGING_FLAG}
  undo <agent id>      take one agent's move back to its old layout
`

const say = (line: string) => process.stdout.write(`${line}\n`)

/** One call to the roots routes of the running Seti. */
const call = async <T>(method: 'GET' | 'POST', route: string): Promise<T> => callSeti<T>(method, `/root-moves${route}`)

const mb = (bytes: number, capped: boolean) => `${(bytes / 1024 ** 2).toFixed(1)} MB${capped ? ' or more' : ''}`

const yes = (on: boolean) => (on ? 'yes' : 'no')

function printCheck(check: RootMoveCheck): void {
  const why = check.reason === null ? '' : `: ${check.reason}`
  say(`${check.state.toUpperCase()} ${check.task_id} "${check.title}"${why}`)
  say(
    `  runtime ${check.runtime}, sandboxed ${yes(check.sandboxed)}, docker ${yes(check.docker)}, keeps its working directory ` +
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

type Moved = 'moved' | 'left' | 'failed'

/** Moves one agent: moved, left as it was, or tried and failed. */
async function move(id: string): Promise<Moved> {
  const result = await call<RootMoveResult>('POST', `/${encodeURIComponent(id)}/move`)
  if (result.moved) {
    say(`MOVED ${id}`)
    result.changes.forEach((change) => say(`  ${change}`))
    return 'moved'
  }
  say(`${result.failed ? 'FAILED' : 'LEFT'} ${id}: ${result.reason ?? ''}`)
  return result.failed ? 'failed' : 'left'
}

/** Starts each moved agent's sandbox with its runtime, as its next turn would; false on a failure. */
async function canary(moved: readonly string[]): Promise<boolean> {
  return moved.length === 0 || (await sayCanary('move', moved, say)).state !== 'failed'
}

async function moveOne(id: string): Promise<number> {
  const outcome = await move(id)
  if (outcome === 'failed') {
    return 1
  }
  const started = await canary(outcome === 'moved' ? [id] : [])
  return started ? 0 : 1
}

/**
 * Moves every ready agent in turn, after naming each skipped one with its reason; one refused now
 * is left, and the first failure stops the run. Refused until a moved agent passed verify, unless
 * the operator types the flag that overrides it. The agents it moved then get the launch canary.
 */
async function moveAll(flags: readonly string[]): Promise<number> {
  const checks = await call<RootMoveCheck[]>('GET', '')
  if (!checks.some((check) => check.state === 'moved' && check.verified) && !flags.includes(STAGING_FLAG)) {
    say(`No moved agent has passed verify yet. Move one, verify it, or pass ${STAGING_FLAG}.`)
    return 1
  }
  const ready = checks.filter((check) => check.state === 'ready')
  for (const check of checks.filter((each) => each.state === 'skipped')) {
    say(`SKIPPED ${check.task_id}: ${check.reason ?? ''}`)
  }
  const moved: string[] = []
  for (const check of ready) {
    const outcome = await move(check.task_id)
    if (outcome === 'failed') {
      say('Stopped at the first failure; no later agent was touched.')
      await canary(moved)
      return 1
    }
    if (outcome === 'moved') {
      moved.push(check.task_id)
    }
  }
  say(`Done: ${String(ready.length)} ready agent(s) gone through.`)
  return (await canary(moved)) ? 0 : 1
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
      return moveOne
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
