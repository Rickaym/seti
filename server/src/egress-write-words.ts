import { EGRESS_REFS_MAX, type EgressWrite, type RequestPlain } from '@seti/shared'
import { refOf } from './egress-path.js'
import { repoTail } from './egress-repo-path.js'
import { DEFAULT_REF } from './egress-writes.js'

/** A ref moved through the API: "Move branch main in acme/web". */
function moveWords(encoded: string, repo: string): string {
  const ref = refOf(encoded)
  if (ref === null) {
    return `Move a ref in ${repo}`
  }
  return `Move ${ref.tag ? 'tag' : 'branch'} ${ref.name} in ${repo}`
}

/** API writes Seti names, by method and path after /repos/<owner>/<repo>, worded as in PERM-19. */
const API_WRITES: readonly [string, RegExp, (repo: string, n: string) => string][] = [
  ['PUT', /^\/pulls\/(\d+)\/merge$/, (repo, n) => `Merge ${repo}#${n}`],
  ['POST', /^\/merges$/, (repo) => `Merge one branch into another in ${repo}`],
  ['PATCH', /^\/git\/refs\/(.+)$/, (repo, ref) => moveWords(ref, repo)],
  ['POST', /^\/issues\/(\d+)\/comments$/, (repo, n) => `Comment on ${repo}#${n}`],
  ['POST', /^\/pulls\/(\d+)\/(?:comments|reviews)$/, (repo, n) => `Review ${repo}#${n}`],
  ['PATCH', /^\/(?:pulls|issues)\/(\d+)$/, (repo, n) => `Edit ${repo}#${n}`],
  ['POST', /^\/pulls$/, (repo) => `Open a PR in ${repo}`],
  ['POST', /^\/issues$/, (repo) => `Open an issue in ${repo}`],
  ['POST', /^\/releases$/, (repo) => `Publish a release in ${repo}`],
  ['POST', /^\/forks$/, (repo) => `Fork ${repo}`],
]

/** A mutation's name in words: `updatePullRequestBranch` reads "update pull request branch". */
const mutationWords = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** Every mutation a GraphQL write runs, in words: "Resolve review thread, add comment on GitHub". */
function graphqlHeadline(write: EgressWrite, repo: string): string {
  const [branch] = write.refs
  if (branch !== undefined && write.mutations.length === 1) {
    return `Commit to ${branch} in ${repo}`
  }
  if (write.mutations.length === 0) {
    const unread = write.merge !== null ? ' that Seti could not read' : ''
    return `Write to GitHub through GraphQL${unread}`
  }
  return `${capital(write.mutations.map(mutationWords).join(', '))} on GitHub`
}

/** A commit through the contents API: "Commit docs/a.md on main of acme/web". */
function contentsHeadline(write: EgressWrite, rest: string, repo: string): string | null {
  const file = /^\/contents\/(.+)$/.exec(rest)?.[1]
  if (file === undefined || (write.method !== 'PUT' && write.method !== 'DELETE')) {
    return null
  }
  const [ref = DEFAULT_REF] = write.refs
  const branch = ref === DEFAULT_REF ? 'the default branch' : ref
  return `${write.method === 'PUT' ? 'Commit' : 'Delete'} ${file} on ${branch} of ${repo}`
}

function apiHeadline(write: EgressWrite, repo: string): string {
  if (write.host === 'uploads.github.com') {
    return `Upload a release asset to ${repo}`
  }
  if (write.path === '/graphql') {
    return graphqlHeadline(write, repo)
  }
  const rest = repoTail(write.path) ?? write.path
  const contents = contentsHeadline(write, rest, repo)
  if (contents !== null) {
    return contents
  }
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
  if (unread && refs.length > 0) {
    return `Push more than ${String(EGRESS_REFS_MAX)} branches and tags to ${repo}`
  }
  if (refs.length > 1) {
    return `Push ${String(refs.length)} branches and tags to ${repo}`
  }
  if (only === undefined) {
    return unread ? `Push to ${repo}, to branches Seti could not read, and it may delete them` : `Push to ${repo}`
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
