import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

/** One check of the pull request in one phase of the case. */
interface FakeCheck {
  name: string
  state: 'SUCCESS' | 'FAILURE' | 'PENDING'
  /** What `gh run view --log-failed` prints for it. */
  log?: string
}

/** The one pull request a case has, and its checks before a push, after one, and then by event. */
export interface FakeGitHub {
  viewer: string
  slug: string
  number: number
  title: string
  body: string
  branch: string
  phases: FakeCheck[][]
}

/**
 * What the runner adds: the remote, its first commit, and the phase an event moved to with the
 * commit it judged. A commit pushed after that is pending until the next event.
 */
export interface FakeGitHubState extends FakeGitHub {
  remote: string
  first: string
  phase: number | null
  judged: string | null
}

const FILE = path.join(import.meta.dirname, 'github.json')
const WATCH_MS = 10_000
const RUN_ID = 7_300_100

const read = () => JSON.parse(fs.readFileSync(FILE, 'utf8')) as FakeGitHubState

export function headOf(state: FakeGitHubState): string {
  const args = ['--git-dir', state.remote, 'rev-parse', state.branch]
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- git on this run's own PATH
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return state.first
  }
}

function phaseOf(state: FakeGitHubState): number {
  const head = headOf(state)
  if (state.phase !== null && head === state.judged) {
    return state.phase
  }
  return head === state.first ? 0 : 1
}

const checksOf = (state: FakeGitHubState) => state.phases[phaseOf(state)] ?? state.phases.at(-1) ?? []

const urlOf = (state: FakeGitHubState) => `https://github.com/${state.slug}/pull/${String(state.number)}`

const rollupState = (checks: readonly FakeCheck[]) =>
  (['FAILURE', 'PENDING'] as const).find((each) => checks.some((check) => check.state === each)) ?? 'SUCCESS'

const contexts = (state: FakeGitHubState) =>
  checksOf(state).map((check, index) => ({
    __typename: 'CheckRun',
    name: check.name,
    status: check.state === 'PENDING' ? 'IN_PROGRESS' : 'COMPLETED',
    conclusion: check.state === 'PENDING' ? null : check.state,
    detailsUrl: `https://github.com/${state.slug}/actions/runs/${String(RUN_ID)}/job/${String(index + 1)}`,
    checkSuite: { workflowRun: { databaseId: RUN_ID, workflow: { name: 'ci' } } },
  }))

/** The pull request as Seti's own queries read it. */
function node(state: FakeGitHubState) {
  const oid = headOf(state)
  const rollup = { state: rollupState(checksOf(state)), contexts: { nodes: contexts(state) } }
  return {
    url: urlOf(state),
    number: state.number,
    title: state.title,
    body: state.body,
    state: 'OPEN',
    isDraft: false,
    headRefName: state.branch,
    baseRefName: 'main',
    headRefOid: oid,
    updatedAt: new Date().toISOString(),
    reviewDecision: null,
    author: { login: state.viewer },
    labels: { nodes: [] },
    reviewThreads: { nodes: [] },
    mergeable: 'MERGEABLE',
    closedAt: null,
    repository: { nameWithOwner: state.slug },
    commits: { nodes: [{ commit: { oid, statusCheckRollup: rollup } }] },
    reviews: { nodes: [] },
    comments: { nodes: [] },
  }
}

const valueOf = (args: readonly string[], ...names: string[]) => {
  const at = args.findIndex((arg) => names.includes(arg))
  return at === -1 ? undefined : args[at + 1]
}

/** JSON as gh prints it, through jq where the call has a filter. */
function json(value: unknown, args: readonly string[]): string {
  const filter = valueOf(args, '--jq', '-q')
  const text = JSON.stringify(value)
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- jq on this run's own PATH
  return filter === undefined ? `${text}\n` : execFileSync('jq', ['-r', filter], { input: text, encoding: 'utf8' })
}

function graphql(state: FakeGitHubState, args: readonly string[]): string {
  if (args.some((arg) => arg.startsWith('q='))) {
    const nodes = [node(state)]
    const search = { issueCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes }
    return JSON.stringify({ data: { search } })
  }
  const urls = args.flatMap((arg) => /^u(\d+)=(.*)$/.exec(arg) ?? []).filter((_, index) => index % 3 !== 0)
  const pairs = Array.from({ length: urls.length / 2 }, (_, index) => [urls[index * 2], urls[index * 2 + 1]])
  return JSON.stringify({
    data: Object.fromEntries(pairs.map(([n, url]) => [`p${n ?? ''}`, url === urlOf(state) ? node(state) : null])),
  })
}

function api(state: FakeGitHubState, args: readonly string[]): string | null {
  const target = (args[1] ?? '').replace(/^\//, '')
  if (target === 'user') {
    return args.includes('--jq') || args.includes('-q') ? `${state.viewer}\n` : json({ login: state.viewer }, args)
  }
  if (target === 'rate_limit') {
    return json({ remaining: 5000, reset: Math.floor(Date.now() / 1000) + 3600 }, [])
  }
  if (target === 'graphql') {
    return graphql(state, args)
  }
  if (target.includes('/check-runs')) {
    const checks = contexts(state).map(({ name, status, conclusion }) => ({
      name,
      status: status.toLowerCase(),
      conclusion: conclusion?.toLowerCase() ?? null,
    }))
    return json({ total_count: checks.length, check_runs: checks }, args)
  }
  if (target.includes('/actions/runs')) {
    return json({ total_count: 1, workflow_runs: [run(state)] }, args)
  }
  if (target.endsWith(`/pulls/${String(state.number)}`)) {
    const head = { ref: state.branch, sha: headOf(state) }
    return json({ number: state.number, state: 'open', head, mergeable: true, html_url: urlOf(state) }, args)
  }
  return null
}

function run(state: FakeGitHubState) {
  const now = rollupState(checksOf(state))
  const headSha = headOf(state)
  return {
    databaseId: RUN_ID,
    id: RUN_ID,
    name: 'ci',
    workflowName: 'ci',
    event: 'pull_request',
    headBranch: state.branch,
    headSha,
    head_sha: headSha,
    status: now === 'PENDING' ? 'in_progress' : 'completed',
    conclusion: now === 'PENDING' ? '' : now.toLowerCase(),
  }
}

const WORD = { SUCCESS: 'pass', FAILURE: 'fail', PENDING: 'pending' }

/** The checks as a table, with the exit code gh gives: 8 while one is pending, 1 on a failure. */
function checksTable(state: FakeGitHubState): { text: string; code: number } {
  const lines = checksOf(state).map(
    (check, index) =>
      `${check.name}\t${WORD[check.state]}\t0\thttps://github.com/${state.slug}/actions/runs/${String(RUN_ID)}/job/${String(index + 1)}`,
  )
  return { text: `${lines.join('\n')}\n`, code: { SUCCESS: 0, FAILURE: 1, PENDING: 8 }[rollupState(checksOf(state))] }
}

async function settled(watch: boolean): Promise<FakeGitHubState> {
  for (;;) {
    const state = read()
    if (!watch || rollupState(checksOf(state)) !== 'PENDING') {
      return state
    }
    await delay(WATCH_MS)
  }
}

const failedLog = (state: FakeGitHubState) =>
  checksOf(state)
    .filter((check) => check.state === 'FAILURE')
    .map((check) => (check.log ?? `${check.name} failed`).replace(/^/gm, `${check.name}\t`))
    .join('\n')

/** The lists gh flattens in `pr view --json`, all empty here. */
const EMPTY = { commits: [], comments: [], labels: [], reviews: [] }

async function pr(args: readonly string[]): Promise<{ text: string; code: number } | null> {
  const state = await settled(args.includes('--watch'))
  const verb = args[1] ?? ''
  switch (verb) {
    case 'checks':
      return args.includes('--json')
        ? {
            text: json(
              contexts(state).map((each) => ({ ...each, state: each.conclusion ?? 'PENDING' })),
              args,
            ),
            code: 0,
          }
        : checksTable(state)
    case 'view': {
      const shown = { ...node(state), ...EMPTY, statusCheckRollup: contexts(state), mergeStateStatus: 'BLOCKED' }
      return args.includes('--json')
        ? { text: json(shown, args), code: 0 }
        : { text: `title:\t${state.title}\nstate:\tOPEN\nurl:\t${urlOf(state)}\n--\n${state.body}\n`, code: 0 }
    }
    case 'list':
      return args.includes('--json')
        ? { text: json([node(state)], args), code: 0 }
        : { text: `${String(state.number)}\t${state.title}\t${state.branch}\tOPEN\n`, code: 0 }
    case 'diff':
    case 'comment':
    case 'edit':
      return { text: `${urlOf(state)}\n`, code: 0 }
    default:
      return null
  }
}

async function runs(args: readonly string[]): Promise<{ text: string; code: number } | null> {
  const state = await settled(args[1] === 'watch')
  const now = run(state)
  if (args[1] === 'list') {
    const line = [now.status, now.conclusion, state.title, 'ci', state.branch, now.event, String(RUN_ID)].join('\t')
    return { text: args.includes('--json') ? json([now], args) : `${line}\n`, code: 0 }
  }
  if (args[1] === 'watch') {
    return { text: `Run ci (${String(RUN_ID)}) has ${now.status} with '${now.conclusion}'\n`, code: 0 }
  }
  if (args[1] !== 'view') {
    return null
  }
  if (args.includes('--json')) {
    return { text: json({ ...now, jobs: contexts(state) }, args), code: 0 }
  }
  return {
    text: args.some((arg) => arg.startsWith('--log')) ? `${failedLog(state)}\n` : checksTable(state).text,
    code: 0,
  }
}

async function answer(args: readonly string[]): Promise<{ text: string; code: number } | null> {
  const command = args[0] ?? ''
  switch (command) {
    case 'api': {
      const text = api(read(), args)
      return text === null ? null : { text, code: 0 }
    }
    case 'auth':
      return { text: `github.com\n  Logged in to github.com account ${read().viewer}\n`, code: 0 }
    case 'pr':
      return pr(args)
    case 'run':
      return runs(args)
    default:
      return null
  }
}

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2)
  const said = fs.existsSync(FILE) ? await answer(args) : null
  if (said === null) {
    process.stderr.write(`gh: Not Found (HTTP 404) for gh ${args.join(' ')}\n`)
  } else {
    process.stdout.write(said.text)
  }
  process.exitCode = said?.code ?? 1
}
