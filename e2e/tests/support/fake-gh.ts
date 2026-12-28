import fs from 'node:fs'

/** What the fake gh answers, as the spec last wrote it to SETI_E2E_GH_STATE. */
interface FakeGhState {
  viewer: string
  /** GraphQL PullRequest nodes by PR URL. */
  prs: Record<string, unknown>
  /** The open PR nodes the search for the login's own PRs returns. */
  authored?: unknown[]
  /** How long a PR lookup takes to answer, as a slow GitHub would. */
  delayMs?: number
  /** The branches each repository has; one not listed cannot be read. */
  branches?: Record<string, string[]>
}

function readState(): FakeGhState {
  try {
    return JSON.parse(fs.readFileSync(process.env.SETI_E2E_GH_STATE ?? '', 'utf8')) as FakeGhState
  } catch {
    return { viewer: 'e2e', prs: {} }
  }
}

/** The `-f name=value` fields of a gh call. */
function fields(args: readonly string[]): Map<string, string> {
  const found = new Map<string, string>()
  args.forEach((arg, index) => {
    const value = args[index + 1]
    if (arg === '-f' && value !== undefined) {
      const at = value.indexOf('=')
      found.set(value.slice(0, at), value.slice(at + 1))
    }
  })
  return found
}

function answer(args: readonly string[]): string | null {
  const state = readState()
  if (args[0] !== 'api') {
    return null
  }
  if (args[1] === 'user') {
    return `${state.viewer}\n`
  }
  if (args[1] === 'rate_limit') {
    return JSON.stringify({ remaining: 5000, reset: Math.floor(Date.now() / 1000) + 3600 })
  }
  const named = /^repos\/([^/]+\/[^/]+)\/branches\/(.+)$/.exec(args[1] ?? '')
  if (named !== null) {
    const branch = decodeURIComponent(named[2] ?? '')
    const branches = state.branches?.[named[1] ?? ''] ?? null
    return branches?.includes(branch) === true ? `${branch}\n` : null
  }
  if (args[1] !== 'graphql') {
    return null
  }
  const given = fields(args)
  if (given.has('q')) {
    const nodes = state.authored ?? []
    return JSON.stringify({
      data: { search: { issueCount: nodes.length, pageInfo: { hasNextPage: false, endCursor: null }, nodes } },
    })
  }
  const urls = [...given].filter(([name]) => /^u\d+$/.test(name))
  const data = Object.fromEntries(urls.map(([name, url]) => [`p${name.slice(1)}`, state.prs[url] ?? null]))
  return JSON.stringify({ data })
}

const args = process.argv.slice(2)
const output = answer(args)
if (output === null) {
  const missing = (args[1] ?? '').includes('/branches/')
    ? 'gh: Branch not found (HTTP 404)'
    : 'the fake gh cannot answer'
  process.stderr.write(`${missing}: gh ${args.join(' ')}\n`)
  process.exitCode = 1
} else {
  setTimeout(() => process.stdout.write(output), args[1] === 'graphql' ? (readState().delayMs ?? 0) : 0)
}
