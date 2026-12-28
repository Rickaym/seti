import { isGitHubOwner, isRecord, type EgressWrite } from '@seti/shared'
import { dangerWithBody, graphqlDanger, restDanger } from './egress-danger.js'
import { commitWords, parsed, readGraphql, UNNAMED_MERGE } from './egress-graphql.js'
import { decodedRoute, refOf, routePath, sentPath } from './egress-path.js'
import { repoPathOf, repoTail } from './egress-repo-path.js'
import { READ_METHODS } from './read-kinds.js'

/** What the proxy reads of a request's body before it can tell a GitHub read from a write. */
export type BodyNeed = 'graphql' | 'lfs' | 'pack' | 'merge' | 'visibility' | 'release' | 'contents' | 'base'

/** A GitHub request as the proxy classifies it from its head: a read, or a write. */
export type Classified = { read: true } | Write

/** A request the proxy classifies as a write, and what it reads of the body to settle it. */
interface Write {
  read: false
  write: EgressWrite
  need: BodyNeed | null
}

const READ: Classified = { read: true }

/** What follows `owner/repo` on github.com in a path git itself sends. */
const GIT_PARTS = new Set(['info', 'git-upload-pack', 'git-receive-pack', 'HEAD', 'objects'])

/** `owner/repo` of a git path on github.com such as /acme/web.git/info/refs, or null. */
function gitRepoOf(pathname: string): string | null {
  const [owner = '', repo = '', next = ''] = pathname.split('/').filter((part) => part !== '')
  const name = repo.replace(/\.git$/, '')
  const git = repo.endsWith('.git') || GIT_PARTS.has(next)
  return git && isGitHubOwner(owner) && /^[\w.-]+$/.test(name) && name !== '' ? `${owner}/${name}` : null
}

/** `owner/repo` of an API path such as /repos/acme/web/pulls/1/merge, its id form, or null. */
function apiRepoOf(pathname: string): string | null {
  const [, owner = '', repo = '', id] = repoPathOf(pathname) ?? []
  if (id !== undefined) {
    return `repository ${id}`
  }
  return isGitHubOwner(owner) && /^[\w.-]+$/.test(repo) ? `${owner}/${repo}` : null
}

const writeOf = (
  base: Omit<EgressWrite, 'refs' | 'mutations' | 'merge' | 'danger'>,
  need: BodyNeed | null = null,
): Write => ({
  read: false,
  write: { ...base, refs: [], mutations: [], merge: null, danger: null },
  need,
})

/** A pull request edited, whose body may name another base; GitHub takes POST for PATCH here. */
const PULL_EDIT = /^\/pulls\/\d+$/

/** A branch renamed, which moves the base of every pull request into it. */
const BRANCH_RENAME = /^\/branches\/.+\/rename$/

const REST_MERGE = /^\/pulls\/(\d+)\/merge$/

/** Merging one branch into another through the API, which merges a pull request's head too. */
const BRANCH_MERGE = /^\/merges$/

/** A ref the API moves or deletes by name, in any spelling GitHub reads. */
const REF_ROUTE = /^\/git\/refs\/(.+)$/

/** A commit through the contents API, onto the branch its body names or the default one. */
const CONTENTS = /^\/contents\/./

/** The branch a contents commit reaches when its body names none, or Seti cannot read it. */
export const DEFAULT_REF = 'HEAD'

/** A push's refs advertisement is a read; the push itself, with the refs it updates, writes. */
function gitClass(method: string, pathname: string): Classified {
  const repo = gitRepoOf(pathname)
  const base = { host: 'github.com', method, path: pathname, kind: 'push' as const, repo }
  if (pathname.endsWith('/info/refs') && READ_METHODS.has(method)) {
    return READ
  }
  if (method === 'POST' && pathname.endsWith('/git-upload-pack')) {
    return READ
  }
  if (method === 'POST' && pathname.endsWith('/git-receive-pack')) {
    return writeOf(base, 'pack')
  }
  if (method === 'POST' && pathname.endsWith('/info/lfs/objects/batch')) {
    return writeOf(base, 'lfs')
  }
  return READ_METHODS.has(method) ? READ : writeOf(base)
}

/** A write Seti cannot tie to what it does, which asks as a merge does; it reads no body. */
function unnamed(host: string, method: string, path: string, shaped: Classified): Classified {
  const kind = host === 'github.com' ? 'push' : 'api'
  const write = shaped.read ? writeOf({ host, method, path, kind, repo: null }).write : shaped.write
  return { read: false, write: { ...write, merge: UNNAMED_MERGE }, need: null }
}

/** Whether two readings of a write agree on what it does: merge, destroy, body read. */
const sameShape = (one: Classified, other: Classified) =>
  !one.read &&
  !other.read &&
  one.need === other.need &&
  (one.write.merge === null) === (other.write.merge === null) &&
  one.write.danger?.kind === other.write.danger?.kind &&
  one.write.retargets === other.write.retargets

/** A request by its route path: a git path on github.com, or one of the API's. */
function byRoute(host: string, verb: string, route: string, query: string): Classified {
  if (host === 'github.com') {
    return gitClass(verb, route)
  }
  if (route.toLowerCase() === '/graphql' && query !== '') {
    return unnamed(host, verb, route, READ)
  }
  return READ_METHODS.has(verb) ? READ : apiClass(host, verb, route)
}

/**
 * How a request to one of GitHub's hosts reads: a read the proxy lets through, or a write with
 * its repository where the path names one. It reads the path as GitHub's router would; a write
 * spelled otherwise than plainly, or that reads otherwise in another case, asks as a merge.
 */
export function classifyGitHub(host: string, method: string, requestPath: string): Classified {
  const verb = method.toUpperCase()
  const name = host.toLowerCase()
  const url = URL.canParse(requestPath, 'https://x') ? new URL(requestPath, 'https://x') : null
  if (url === null || !requestPath.startsWith('/')) {
    return unnamed(name, verb, '', READ)
  }
  const route = routePath(url.pathname)
  const shaped = byRoute(name, verb, route, url.search)
  const lower = byRoute(name, verb, route.toLowerCase(), url.search)
  if (shaped.read && lower.read) {
    return shaped
  }
  const decoded = decodedRoute(route)
  const plain =
    route === sentPath(requestPath) &&
    !route.includes(';') &&
    sameShape(shaped, lower) &&
    decoded !== null &&
    sameShape(shaped, byRoute(name, verb, decoded, url.search))
  return plain ? shaped : unnamed(name, verb, route, shaped)
}

/** A write to a repository's API route that merges or moves a branch; null for any other. */
function branchWrite(verb: string, tail: string, write: EgressWrite): Write | null {
  const merged = verb === 'PUT' ? REST_MERGE.exec(tail) : null
  if (write.host === 'api.github.com' && merged !== null) {
    const merge = { number: Number(merged[1]), node: null, method: null, auto: false }
    return { read: false, write: { ...write, merge }, need: 'merge' }
  }
  if ((verb === 'PUT' || verb === 'DELETE') && CONTENTS.test(tail)) {
    return { read: false, write, need: 'contents' }
  }
  if (verb === 'POST' && BRANCH_MERGE.test(tail)) {
    return { read: false, write: { ...write, merge: UNNAMED_MERGE }, need: null }
  }
  const named = verb === 'PATCH' || verb === 'DELETE' ? REF_ROUTE.exec(tail) : null
  return named === null ? retargetWrite(verb, tail, write) : refWrite(verb, named[1] ?? '', write)
}

/** A write that changes a pull request, whose base its body may set, or renames a branch. */
function retargetWrite(verb: string, tail: string, write: EgressWrite): Write | null {
  if ((verb === 'PATCH' || verb === 'POST') && PULL_EDIT.test(tail)) {
    return { read: false, write, need: 'base' }
  }
  return BRANCH_RENAME.test(tail) ? { read: false, write: { ...write, retargets: true }, need: null } : null
}

/**
 * A ref moved or deleted through the API: a branch moved updates it as a push does, a branch or
 * tag deleted is destructive, and a ref Seti cannot read as one asks as a merge.
 */
function refWrite(verb: string, encoded: string, write: EgressWrite): Write {
  const ref = refOf(encoded)
  if (ref === null) {
    return { read: false, write: { ...write, merge: UNNAMED_MERGE }, need: null }
  }
  if (verb === 'PATCH') {
    return { read: false, write: { ...write, refs: [ref.tag ? `tag ${ref.name}` : ref.name] }, need: null }
  }
  const danger = {
    kind: ref.tag ? ('tag_delete' as const) : ('branch_delete' as const),
    target: ref.name,
    detail: null,
  }
  return { read: false, write: { ...write, danger }, need: null }
}

/** A write to GitHub's API: GraphQL, a merge, a destructive change, or an ordinary write. */
function apiClass(host: string, verb: string, pathname: string): Classified {
  const base = { host, method: verb, path: pathname, kind: 'api' as const, repo: apiRepoOf(pathname) }
  const write = { ...base, refs: [], mutations: [], merge: null, danger: null }
  if (host === 'api.github.com' && verb === 'POST' && pathname === '/graphql') {
    return { read: false, write, need: 'graphql' }
  }
  const branching = branchWrite(verb, repoTail(pathname) ?? '', write)
  if (branching !== null) {
    return branching
  }
  const danger = restDanger(verb, pathname)
  return danger === null
    ? { read: false, write, need: null }
    : { read: false, write: { ...write, danger: danger.danger }, need: danger.body }
}

/** Whether an LFS batch body asks only to download. */
function lfsDownloads(body: Buffer): boolean {
  const json = parsed(body)
  return typeof json === 'object' && json !== null && 'operation' in json && json.operation === 'download'
}

const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
const ZERO = /^0+$/

/**
 * The refs a receive-pack request updates, from the pkt-lines before its pack: `feat/x`,
 * `tag v1` or `delete feat/x`. Null when the head does not read as those up to a flush packet.
 */
export function pushedRefs(head: Buffer): string[] | null {
  const refs: string[] = []
  let at = 0
  while (at + 4 <= head.length) {
    const size = Number.parseInt(head.subarray(at, at + 4).toString('latin1'), 16)
    if (size === 0) {
      return refs
    }
    if (!Number.isInteger(size) || size < 4 || at + size > head.length) {
      return null
    }
    const line =
      head
        .subarray(at + 4, at + size)
        .toString('utf8')
        .split('\0')[0] ?? ''
    const [from = '', to = '', ref = ''] = line.trim().split(' ')
    if (OID.test(from) && OID.test(to) && ref.startsWith('refs/')) {
      const name = ref.replace(/^refs\/heads\//, '').replace(/^refs\/tags\//, 'tag ')
      refs.push(ZERO.test(to) ? `delete ${name}` : name)
    } else if (!line.startsWith('shallow ')) {
      return null
    }
    at += size
  }
  return null
}

/** The branch a contents commit names, without refs/heads/; the default one where it names none. */
function contentsBranch(body: Buffer | null): string {
  const json = body === null ? null : parsed(body)
  const branch = typeof json === 'object' && json !== null && 'branch' in json ? json.branch : undefined
  return typeof branch === 'string' && branch !== '' ? branch.replace(/^refs\/heads\//, '') : DEFAULT_REF
}

/** A GraphQL write once read: its mutations, what they merge or destroy, the branch it commits to. */
function withGraphql(write: EgressWrite, body: Buffer): EgressWrite | null {
  const read = readGraphql(body)
  if (read.reads) {
    return null
  }
  const danger = graphqlDanger(read.mutations)
  const mutations = read.mutations.slice(0, 20)
  const settled = { ...write, ...read.retargets, mutations, merge: read.merge, danger }
  return read.commit === null ? settled : { ...settled, repo: read.commit.repo, refs: [read.commit.branch] }
}

const MERGE_METHODS = new Set(['merge', 'squash', 'rebase'])

/** A REST merge's method from its body, `merge` when it names none, as GitHub reads it. */
function restMethod(body: Buffer): 'merge' | 'squash' | 'rebase' {
  const json = parsed(body)
  const method = typeof json === 'object' && json !== null && 'merge_method' in json ? json.merge_method : 'merge'
  return typeof method === 'string' && MERGE_METHODS.has(method) ? (method as 'merge' | 'squash' | 'rebase') : 'merge'
}

/** A push with the refs it updates; one whose refs Seti cannot read may move any branch. */
function withRefs(write: EgressWrite, body: Buffer | null): EgressWrite {
  const refs = body === null ? null : pushedRefs(body)
  return refs === null ? { ...write, merge: UNNAMED_MERGE } : { ...write, refs: refs.slice(0, 50) }
}

/** The write with the destructive change its body confirms; as it was with no body to read. */
const withDanger = (write: EgressWrite, need: 'visibility' | 'release', body: Buffer | null): EgressWrite =>
  write.danger === null || body === null ? write : { ...write, danger: dangerWithBody(write.danger, need, body) }

/** The write, marked when its body sets the field, or may since Seti cannot read it. */
function withBase(write: EgressWrite, body: Buffer | null, field: 'base' | 'default_branch'): EgressWrite {
  const json = body === null ? null : parsed(body)
  return isRecord(json) && !Object.hasOwn(json, field) ? write : { ...write, retargets: true }
}

/**
 * The write once its body is read: a GraphQL query or LFS download is a read after all. A GraphQL
 * write or push whose body Seti did not read in full (too large, compressed) asks as a merge.
 */
export function settleWithBody(write: EgressWrite, need: BodyNeed, body: Buffer | null): EgressWrite | null {
  if (need === 'contents') {
    return { ...write, refs: [contentsBranch(body)] }
  }
  if (need === 'pack') {
    return withRefs(write, body)
  }
  if (need === 'base') {
    return withBase(write, body, 'base')
  }
  if (need === 'visibility') {
    return withBase(withDanger(write, need, body), body, 'default_branch')
  }
  if (body === null) {
    return need === 'graphql' ? { ...write, merge: UNNAMED_MERGE } : write
  }
  if (need === 'graphql') {
    return withGraphql(write, body)
  }
  if (need === 'lfs') {
    return lfsDownloads(body) ? null : write
  }
  if (need === 'release') {
    return withDanger(write, need, body)
  }
  if (write.merge === null) {
    return write
  }
  const json = parsed(body)
  const words = isRecord(json) ? commitWords(json.commit_title, json.commit_message) : {}
  return { ...write, merge: { ...write.merge, method: restMethod(body), ...words } }
}

/** A REST merge's body held to the head commit the user approved; null when Seti cannot read it. */
export function bindRestMerge(body: Buffer | null, head: string): Buffer | null {
  if (body === null) {
    return null
  }
  const json = body.length === 0 ? {} : parsed(body)
  return isRecord(json) ? Buffer.from(JSON.stringify({ ...json, sha: head })) : null
}
