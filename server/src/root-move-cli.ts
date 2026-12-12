import type { RootMoveCheck, RootMoveResult, RootUndoResult, RootVerifyCheck } from '@seti/shared'
import { callSeti, sayCanary } from './local-api.js'

const USAGE = `Usage: seti roots <command>

Moves agents made before roots into one root each, through the running Seti, as the user.

Commands:
  plan [<agent id>]    dry run: what each agent's move would rename, with sizes, or why not
  plan --all           the dry run for every agent with detail: extra folders kept, home folders
                       it loses, and folders its recent sessions worked in outside its own
  move <agent id> [--recreate-containers]
                       move one idle agent now, after writing a manifest of its old layout, then
                       start its sandbox with its runtime (the launch canary); the flag accepts
                       that containers of its own Docker engine the plan names need recreating,
                       or that Seti cannot read some of its engine's records;
                       seti roots move --help prints the checklist to follow first
  verify <agent id>    check a moved agent without running a turn; prints a table
  move-all             move every ready agent of a kind a verified move vouches for, verifying
                       each right after its move; the first failure is undone and stops the run
  undo <agent id>      take one agent's move back to its old layout
`

const MOVE_HELP = `Usage: seti roots move <agent id> [--recreate-containers]

Checklist before moving agents by hand:

Before you start
  1. Pause anything that restarts Seti, such as deploys, until the moves are done.
  2. Run df -h on the disk that holds ~/.seti and the work folders, and leave room for the
     backups below.

Right before each move, back up
  1. The Seti database with pg_dump, once per session.
  2. With tar --numeric-owner -cpf: the agent's working folder or worktree, for a worktree
     the repository's .git/worktrees/<name>, its sandbox and workspace folders, and its
     folders under ~/.claude/projects.
  3. For a worktree, save git worktree list --porcelain and
     git log --branches --not --remotes --oneline from the repository, and
     git status --porcelain=v2 and git stash list from the worktree.
  4. For a Docker agent, its engine storage in the sandbox's home/.local/share/seti-containers
     holds files of its subordinate ids that you cannot read; back it up as root with
     sudo tar --numeric-owner -cpf.

Before each move
  1. Run seti roots plan <agent id> and read the folders it keeps, the home folders it loses
     and the folders its recent sessions worked in.
  2. For a home-access agent, turn Home folders off right before its move, not earlier.
  3. For a relocated session kind, the plan renames the project folder named after its working
     directory although its transcripts began in another folder; check that the session it
     resumes is in that folder.
  4. For an agent with Docker on, read each container line of the plan. Stop every running
     container first; the move stops its idle engine and keeps its storage. A container whose
     line says needs recreating, or an engine whose records Seti cannot read, moves only with
     --recreate-containers; such containers must be made again by the agent afterwards; Seti never removes a container, volume or image. A container that
     starts with its engine keeps verify from starting the engine, so that check fails; set its
     restart policy to no first, or check the engine with one real turn.

Order
  1. Move one agent of each kind first with seti roots move, then seti roots verify, then
     one real turn. Confirm that the turn resumed its session, and check pwd, git status, a
     build or test command, and its shared memory line.
  2. Only then let seti roots move-all take more agents of that kind.

After each move, check
  1. verify passes every check.
  2. readlink <old path> names the new path.
  3. For a Docker agent, run docker ps -a in one real turn and start one container whose
     paths the plan listed.
  4. In the repository of a worktree, git worktree list --porcelain shows the new path, no
     prunable entry but those the plan listed as lost before the move, and not the old path.
  5. Needs you is empty, and the audit log shows no root move failure or refusal you did not
     expect.

Undo
  1. Undo carries what the agent wrote into rw/home, rw/tmp, run or ssh back to its old
     sandbox folder, and refuses while rw/work holds anything beside what the move put there.
  2. Undo stops an idle Docker engine of the agent and refuses while one of its containers runs.

Afterwards
  1. Run git worktree prune --dry-run in each repository and confirm it lists nothing of a
     moved agent but the worktrees the plan listed as lost before the move.
`

const say = (line: string) => process.stdout.write(`${line}\n`)

/** One call to the roots routes of the running Seti. */
const call = async <T>(method: 'GET' | 'POST', route: string): Promise<T> => callSeti<T>(method, `/root-moves${route}`)

const mb = (bytes: number, capped: boolean) => `${(bytes / 1024 ** 2).toFixed(1)} MB${capped ? ' or more' : ''}`

const yes = (on: boolean) => (on ? 'yes' : 'no')

/** The agent's kind of move, and whether a move of that kind passed verify. */
function kindLine(check: RootMoveCheck): string {
  if (check.kind === null) {
    return check.state === 'moved' ? '  kind not recorded: moved before kinds were' : '  kind none: it has no plan'
  }
  return `  kind ${check.kind}, a verified move of this kind ${yes(check.kind_verified)}`
}

function printDetail(check: RootMoveCheck): void {
  for (const dir of check.kept_folders) {
    say(`  kept as a mount: ${dir}`)
  }
  for (const dir of check.home_folders) {
    say(`  home folder it loses: ${dir}`)
  }
  for (const dir of check.outside_paths ?? []) {
    say(`  recent sessions worked in: ${dir}`)
  }
  for (const line of check.containers) {
    say(`  ${line}`)
  }
  for (const { checkout, worktrees } of check.lost_worktrees ?? []) {
    say(`  worktrees of ${checkout} git lost before the move, left as they are: ${worktrees.join(', ')}`)
  }
}

function printCheck(check: RootMoveCheck): void {
  const why = check.reason === null ? '' : `: ${check.reason}`
  say(`${check.state.toUpperCase()} ${check.task_id} "${check.title}"${why}`)
  say(
    `  runtime ${check.runtime}, sandboxed ${yes(check.sandboxed)}, docker ${yes(check.docker)}, keeps its working directory ` +
      `${yes(check.keeps_cwd)}, moves ${check.shape ?? 'nothing'} into rw/work, verified ${yes(check.verified)}, ` +
      `${mb(check.bytes, check.capped)} in all`,
  )
  say(kindLine(check))
  if (check.root !== '') {
    say(`  root ${check.root}`)
  }
  if (check.cwd_after !== null) {
    say(`  cwd  ${check.cwd} -> ${check.cwd_after}`)
  }
  for (const folder of check.folders) {
    say(`  ${folder.from} -> ${folder.to} (${mb(folder.bytes, folder.capped)})`)
  }
  printDetail(check)
}

/** The dry query: every agent in summary, or with detail one agent or, with `--all`, every one. */
function planQuery(id: string | undefined): string {
  if (id === undefined) {
    return ''
  }
  return id === '--all' ? '?detail=true' : `?task_id=${encodeURIComponent(id)}&detail=true`
}

async function plan(id: string | undefined): Promise<number> {
  const query = planQuery(id)
  const checks = await call<RootMoveCheck[]>('GET', query)
  checks.forEach(printCheck)
  const ready = checks.filter((check) => check.state === 'ready').length
  say(`${String(ready)} ready, ${String(checks.length - ready)} not, of ${String(checks.length)} agents`)
  return 0
}

type Moved = 'moved' | 'left' | 'failed'

/** Moves one agent: moved, left where it is for now, or tried and failed. */
async function move(id: string, recreate = false): Promise<Moved> {
  const query = recreate ? '?recreate_containers=true' : ''
  const result = await call<RootMoveResult>('POST', `/${encodeURIComponent(id)}/move${query}`)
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

async function moveOne(id: string, recreate: boolean): Promise<number> {
  const outcome = await move(id, recreate)
  if (outcome === 'failed') {
    return 1
  }
  const started = await canary(outcome === 'moved' ? [id] : [])
  return started ? 0 : 1
}

async function verify(id: string): Promise<number> {
  const checks = await call<RootVerifyCheck[]>('POST', `/${encodeURIComponent(id)}/verify`)
  const width = Math.max(...checks.map((check) => check.check.length), 5)
  for (const check of checks) {
    const passed = check.note === undefined ? 'pass' : `skip ${check.note}`
    const verdict = check.problem === null ? passed : `FAIL ${check.problem}`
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

/** Moves one agent and verifies it; a failed verify undoes it and counts as failed. */
async function moveVerified(id: string): Promise<Moved> {
  const outcome = await move(id)
  if (outcome !== 'moved') {
    return outcome
  }
  if ((await verify(id)) === 0) {
    say(`VERIFIED ${id}`)
    return 'moved'
  }
  say(`FAILED VERIFY ${id}; taking its move back`)
  if ((await undo(id)) !== 0) {
    say(`Could not take the move of ${id} back; run seti roots undo ${id} once you have looked`)
  }
  return 'failed'
}

/**
 * Moves every ready agent in turn, after naming each skipped one with its reason, and verifies
 * each right after its move. An agent waits, HELD, until a move of its kind made since kinds
 * were recorded passed verify. The first failed move, or failed verify, which is undone, stops
 * the run. The agents it moved then get the launch canary.
 */
async function moveAll(flags: readonly string[]): Promise<number> {
  if (flags.length > 0) {
    process.stdout.write(USAGE)
    return 2
  }
  const checks = await call<RootMoveCheck[]>('GET', '')
  for (const check of checks.filter((each) => each.state === 'skipped')) {
    say(`SKIPPED ${check.task_id}: ${check.reason ?? ''}`)
  }
  const ready = checks.filter((check) => check.state === 'ready')
  for (const check of ready.filter((each) => !each.kind_verified)) {
    const kind = check.kind ?? 'none'
    say(`HELD ${check.task_id}: no move of its kind (${kind}) passed verify yet; move and verify one by hand first`)
  }
  for (const check of ready.filter((each) => each.kind_verified && each.held !== null)) {
    say(`HELD ${check.task_id}: ${check.held ?? ''}`)
  }
  const vouched = ready.filter((check) => check.kind_verified && check.held === null)
  const moved: string[] = []
  for (const check of vouched) {
    const outcome = await moveVerified(check.task_id)
    if (outcome === 'failed') {
      say('Stopped at the first failure; no later agent was touched.')
      await canary(moved)
      return 1
    }
    if (outcome === 'moved') {
      moved.push(check.task_id)
    }
  }
  say(`Done: ${String(vouched.length)} ready agent(s) moved and verified.`)
  return (await canary(moved)) ? 0 : 1
}

/** `move <id>`, with no flag but `--recreate-containers`, which only that agent's move takes. */
async function moveCommand(rest: readonly string[]): Promise<number> {
  const [id, ...flags] = rest
  const recreate = flags.length === 1 && flags[0] === '--recreate-containers'
  if (id === undefined || id.startsWith('-') || (flags.length > 0 && !recreate)) {
    process.stdout.write(USAGE)
    return 2
  }
  return moveOne(id, recreate)
}

/** The command for one agent, or null for one this command line does not name. */
function forAgent(command: string): ((id: string) => Promise<number>) | null {
  switch (command) {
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
  if (command === 'move' && (id === undefined || id === '--help')) {
    process.stdout.write(MOVE_HELP)
    return id === undefined ? 2 : 0
  }
  if (command === 'move-all') {
    return moveAll(args.slice(1))
  }
  if (command === 'move') {
    return moveCommand(args.slice(1))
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
