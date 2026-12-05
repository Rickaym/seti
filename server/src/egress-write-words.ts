import type { EgressWrite, RequestPlain } from '@seti/shared'

/** API writes Seti names, by method and path after /repos/<owner>/<repo>, worded as in PERM-19. */
const API_WRITES: readonly [string, RegExp, (repo: string, n: string) => string][] = [
  ['PUT', /^\/pulls\/(\d+)\/merge$/, (repo, n) => `Merge ${repo}#${n}`],
  ['POST', /^\/issues\/(\d+)\/comments$/, (repo, n) => `Comment on ${repo}#${n}`],
  ['POST', /^\/pulls\/(\d+)\/(?:comments|reviews)$/, (repo, n) => `Review ${repo}#${n}`],
  ['PATCH', /^\/(?:pulls|issues)\/(\d+)$/, (repo, n) => `Edit ${repo}#${n}`],
  ['POST', /^\/pulls$/, (repo) => `Open a PR in ${repo}`],
  ['POST', /^\/issues$/, (repo) => `Open an issue in ${repo}`],
  ['POST', /^\/releases$/, (repo) => `Publish a release in ${repo}`],
  ['POST', /^\/forks$/, (repo) => `Fork ${repo}`],
]

function apiHeadline(write: EgressWrite, repo: string): string {
  if (write.host === 'uploads.github.com') {
    return `Upload a release asset to ${repo}`
  }
  if (write.path === '/graphql') {
    return 'Write to GitHub through GraphQL'
  }
  const rest = write.repo === null ? write.path : write.path.slice(`/repos/${write.repo}`.length)
  for (const [method, shape, words] of API_WRITES) {
    const match = write.method === method ? shape.exec(rest) : null
    if (match !== null) {
      return words(repo, match[1] ?? '')
    }
  }
  return write.method === 'DELETE' ? `Delete through the API in ${repo}` : `Write to ${repo} through the API`
}

function pushHeadline(refs: readonly string[], repo: string): string {
  const [only] = refs
  if (refs.length > 1) {
    return `Push ${String(refs.length)} branches and tags to ${repo}`
  }
  if (only === undefined) {
    return `Push to ${repo}`
  }
  if (only.startsWith('delete ')) {
    return `Delete ${only.slice('delete '.length)} on ${repo}`
  }
  return `Push ${only} to ${repo}`
}

/** The write in plain words, as the request's headline reads: "Push feat/x to acme/web". */
export function writeHeadline(write: EgressWrite): string {
  const repo = write.repo ?? 'a repository on GitHub'
  return write.kind === 'push' ? pushHeadline(write.refs, repo) : apiHeadline(write, repo)
}

const SENT_BY = 'Sent by a process this agent started, not by one of its own commands'

/** The request's words: the headline, never answerable from a notification, Allow and Deny. */
export function writePlain(write: EgressWrite): RequestPlain {
  return {
    actions: [{ text: writeHeadline(write), title: null, quoted: false }],
    note: SENT_BY,
    warn: false,
    quick: false,
    message: null,
    sends: false,
    edit: null,
    email: null,
    others: 0,
    steps: null,
    accounted: false,
  }
}

const NOUN = { push: 'push', api: 'write' } as const

/** What the client reads in place of GitHub's answer: Seti held the write and asked the user. */
export function heldAnswer(write: EgressWrite) {
  const noun = NOUN[write.kind]
  return {
    allow: false as const,
    status: 403,
    reason: `Seti asked the user about this ${noun}`,
    body:
      `Seti sandbox proxy: held "${writeHeadline(write)}" and sent nothing. A process you started made it, ` +
      'not one of your own commands, so Seti asked the user. Do not retry now: Seti tells you when they ' +
      `answer. To ${noun} without asking, run the ${noun} as a command of its own.`,
  }
}
