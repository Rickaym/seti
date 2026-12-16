import type { EgressWrite, RequestPlain } from '@seti/shared'

/** API writes Seti names, by method and path after /repos/<owner>/<repo>, worded as in PERM-19. */
const API_WRITES: readonly [string, RegExp, (repo: string, n: string) => string][] = [
  ['PUT', /^\/pulls\/(\d+)\/merge$/, (repo, n) => `Merge ${repo}#${n}`],
  ['POST', /^\/merges$/, (repo) => `Merge one branch into another in ${repo}`],
  ['PATCH', /^\/git\/refs\/heads\/(.+)$/, (repo, branch) => `Move branch ${branch} in ${repo}`],
  ['POST', /^\/issues\/(\d+)\/comments$/, (repo, n) => `Comment on ${repo}#${n}`],
  ['POST', /^\/pulls\/(\d+)\/(?:comments|reviews)$/, (repo, n) => `Review ${repo}#${n}`],
  ['PATCH', /^\/(?:pulls|issues)\/(\d+)$/, (repo, n) => `Edit ${repo}#${n}`],
  ['POST', /^\/pulls$/, (repo) => `Open a PR in ${repo}`],
  ['POST', /^\/issues$/, (repo) => `Open an issue in ${repo}`],
  ['POST', /^\/releases$/, (repo) => `Publish a release in ${repo}`],
  ['POST', /^\/forks$/, (repo) => `Fork ${repo}`],
]

/** A mutation's name in words: `updatePullRequestBranch` reads "Update pull request branch". */
const mutationWords = (name: string): string => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** What a GraphQL write does, by its mutations: "Resolve review thread on GitHub". */
function graphqlHeadline(mutations: readonly string[], unread: boolean): string {
  const [first] = mutations
  if (first === undefined) {
    return unread ? 'Write to GitHub through GraphQL that Seti could not read' : 'Write to GitHub through GraphQL'
  }
  const more = mutations.length > 1 ? ` and ${String(mutations.length - 1)} more` : ''
  return `${mutationWords(first)}${more} on GitHub`
}

function apiHeadline(write: EgressWrite, repo: string): string {
  if (write.host === 'uploads.github.com') {
    return `Upload a release asset to ${repo}`
  }
  if (write.path === '/graphql') {
    return graphqlHeadline(write.mutations, write.merge !== null)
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

function pushHeadline(refs: readonly string[], repo: string, unread: boolean): string {
  const [only] = refs
  if (refs.length > 1) {
    return `Push ${String(refs.length)} branches and tags to ${repo}`
  }
  if (only === undefined) {
    return unread ? `Push to ${repo}, to branches Seti could not read` : `Push to ${repo}`
  }
  if (only.startsWith('delete ')) {
    return `Delete ${only.slice('delete '.length)} on ${repo}`
  }
  return `Push ${only} to ${repo}`
}

/** The write in plain words, as the request's headline reads: "Push feat/x to acme/web". */
export function writeHeadline(write: EgressWrite): string {
  const repo = write.repo ?? 'a repository on GitHub'
  return write.kind === 'push' ? pushHeadline(write.refs, repo, write.merge !== null) : apiHeadline(write, repo)
}

/** The request's words: the headline and who sent it, never answerable from a notification. */
export function writePlain(write: EgressWrite, from: string): RequestPlain {
  return {
    actions: [{ text: writeHeadline(write), title: null, quoted: false }],
    note: from,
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

/** What the client reads in place of GitHub's answer when the user denied the write. */
export function deniedAnswer(write: EgressWrite, message: string) {
  return {
    allow: false as const,
    status: 403,
    reason: 'The user denied this write',
    body: `Seti sandbox proxy: the user denied "${writeHeadline(write)}", so nothing was sent. ${message}`,
  }
}

/** What the client reads when nobody answered in time: nothing was sent, and it may try again. */
export function unansweredAnswer(write: EgressWrite) {
  return {
    allow: false as const,
    status: 503,
    reason: 'Nobody answered in time',
    body:
      `Seti sandbox proxy: held "${writeHeadline(write)}" while Seti asked the user, and nobody answered in ` +
      'time, so nothing was sent. It is no judgement on the write: try again later, or tell the user.',
  }
}
