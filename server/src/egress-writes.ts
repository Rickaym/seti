import { isGitHubOwner, type EgressWrite } from '@seti/shared'
import { dangerWithBody, graphqlDanger, restDanger } from './egress-danger.js'
import { parsed, readGraphql } from './egress-graphql.js'
import { repoPathOf, repoTail } from './egress-repo-path.js'
import { READ_METHODS } from './read-kinds.js'

/** What the proxy reads of a request's body before it can tell a GitHub read from a write. */
export type BodyNeed = 'graphql' | 'lfs' | 'pack' | 'merge' | 'visibility' | 'release' | 'contents'

/** A GitHub request as the proxy classifies it from its head: a read, or a write. */
export type Classified = { read: true } | { read: false; write: EgressWrite; need: BodyNeed | null }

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
): Classified => ({
  read: false,
  write: { ...base, refs: [], mutations: [], merge: null, danger: null },
  need,
})

const REST_MERGE = /^\/pulls\/(\d+)\/merge$/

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

/**
 * How a request to one of GitHub's hosts reads: a read the proxy lets through, or a write with
 * its repository where the path names one. Anything the proxy cannot tell is a write.
 */
export function classifyGitHub(host: string, method: string, requestPath: string): Classified {
  const verb = method.toUpperCase()
  const url = URL.canParse(requestPath, 'https://x') ? new URL(requestPath, 'https://x') : null
  if (url === null) {
    return writeOf({ host, method: verb, path: '', kind: host === 'github.com' ? 'push' : 'api', repo: null })
  }
  if (host === 'github.com') {
    return gitClass(verb, url.pathname)
  }
  return READ_METHODS.has(verb) ? READ : apiClass(host, verb, url.pathname)
}

/** A write to GitHub's API: GraphQL, a merge, a destructive change, or an ordinary write. */
function apiClass(host: string, verb: string, pathname: string): Classified {
  const base = { host, method: verb, path: pathname, kind: 'api' as const, repo: apiRepoOf(pathname) }
  const write = { ...base, refs: [], mutations: [], merge: null, danger: null }
  if (host === 'api.github.com' && verb === 'POST' && pathname === '/graphql') {
    return { read: false, write, need: 'graphql' }
  }
  const tail = repoTail(pathname) ?? ''
  const merged = verb === 'PUT' ? REST_MERGE.exec(tail) : null
  if (host === 'api.github.com' && merged !== null) {
    const merge = { number: Number(merged[1]), node: null, method: null, auto: false }
    return { read: false, write: { ...write, merge }, need: 'merge' }
  }
  if ((verb === 'PUT' || verb === 'DELETE') && CONTENTS.test(tail)) {
    return { read: false, write, need: 'contents' }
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
  const settled = { ...write, mutations, merge: read.merge, danger }
  return read.commit === null ? settled : { ...settled, repo: read.commit.repo, refs: [read.commit.branch] }
}

const MERGE_METHODS = new Set(['merge', 'squash', 'rebase'])

/** A REST merge's method from its body, `merge` when it names none, as GitHub reads it. */
function restMethod(body: Buffer): 'merge' | 'squash' | 'rebase' {
  const json = parsed(body)
  const method = typeof json === 'object' && json !== null && 'merge_method' in json ? json.merge_method : 'merge'
  return typeof method === 'string' && MERGE_METHODS.has(method) ? (method as 'merge' | 'squash' | 'rebase') : 'merge'
}

/** The write once its body is read: a GraphQL query or LFS download is a read after all. */
export function settleWithBody(write: EgressWrite, need: BodyNeed, body: Buffer | null): EgressWrite | null {
  if (need === 'contents') {
    return { ...write, refs: [contentsBranch(body)] }
  }
  if (body === null) {
    return write
  }
  if (need === 'graphql') {
    return withGraphql(write, body)
  }
  if (need === 'lfs') {
    return lfsDownloads(body) ? null : write
  }
  if (need === 'visibility' || need === 'release') {
    return { ...write, danger: write.danger === null ? null : dangerWithBody(write.danger, need, body) }
  }
  if (need === 'merge') {
    return write.merge === null ? write : { ...write, merge: { ...write.merge, method: restMethod(body) } }
  }
  return { ...write, refs: (pushedRefs(body) ?? []).slice(0, 50) }
}
