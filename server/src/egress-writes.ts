import { isGitHubOwner, type EgressWrite } from '@seti/shared'

/** What the proxy reads of a request's body before it can tell a GitHub read from a write. */
export type BodyNeed = 'graphql' | 'lfs' | 'pack'

/** A GitHub request as the proxy classifies it from its head: a read, or a write. */
export type Classified = { read: true } | { read: false; write: EgressWrite; need: BodyNeed | null }

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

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

/** `owner/repo` of an API path such as /repos/acme/web/pulls/1/merge, or null. */
function apiRepoOf(pathname: string): string | null {
  const [root, owner = '', repo = ''] = pathname.split('/').filter((part) => part !== '')
  return root === 'repos' && isGitHubOwner(owner) && /^[\w.-]+$/.test(repo) ? `${owner}/${repo}` : null
}

const writeOf = (base: Omit<EgressWrite, 'refs'>, need: BodyNeed | null = null): Classified => ({
  read: false,
  write: { ...base, refs: [] },
  need,
})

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
  const base = { host, method: verb, path: url.pathname, kind: 'api' as const, repo: apiRepoOf(url.pathname) }
  if (host === 'api.github.com' && verb === 'POST' && url.pathname === '/graphql') {
    return writeOf(base, 'graphql')
  }
  return READ_METHODS.has(verb) ? READ : writeOf(base)
}

/** Skips a GraphQL string at `at`, block or plain: the index after it, or -1 if it never ends. */
function skipString(doc: string, at: number): number {
  if (doc.startsWith('"""', at)) {
    let end = doc.indexOf('"""', at + 3)
    while (end !== -1 && doc[end - 1] === '\\') {
      end = doc.indexOf('"""', end + 3)
    }
    return end === -1 ? -1 : end + 3
  }
  for (let i = at + 1; i < doc.length; i++) {
    const c = doc[i]
    if (c === '\\') {
      i++
    } else if (c === '"') {
      return i + 1
    } else if (c === '\n' || c === '\r') {
      return -1
    }
  }
  return -1
}

const OPENS = new Set(['{', '(', '['])
const CLOSES = new Set(['}', ')', ']'])
const WRITE_OPERATIONS = new Set(['mutation', 'subscription'])

/** One token on: where the next one starts and the nesting there, or null to stop reading. */
function step(doc: string, at: number, depth: number): { at: number; depth: number } | null {
  const c = doc.charAt(at)
  if (c === '#') {
    const end = doc.indexOf('\n', at)
    return { at: end === -1 ? doc.length : end, depth }
  }
  if (c === '"') {
    const end = skipString(doc, at)
    return end === -1 ? null : { at: end, depth }
  }
  if (/[A-Za-z_]/.test(c)) {
    const name = /^[A-Za-z_]\w*/.exec(doc.slice(at))?.[0] ?? c
    return depth === 0 && WRITE_OPERATIONS.has(name) ? null : { at: at + name.length, depth }
  }
  const change = OPENS.has(c) ? 1 : 0
  const next = depth + change - (CLOSES.has(c) ? 1 : 0)
  return next < 0 ? null : { at: at + 1, depth: next }
}

/** Whether a GraphQL document only queries: no operation at its top level is a mutation. */
export function onlyQueries(doc: string): boolean {
  let place: { at: number; depth: number } | null = { at: 0, depth: 0 }
  while (place !== null && place.at < doc.length) {
    place = step(doc, place.at, place.depth)
  }
  return place?.depth === 0
}

const parsed = (body: Buffer): unknown => {
  try {
    return JSON.parse(body.toString('utf8')) as unknown
  } catch {
    return null
  }
}

const queryOf = (each: unknown): string | null =>
  typeof each === 'object' && each !== null && 'query' in each && typeof each.query === 'string' ? each.query : null

/** Whether a GraphQL request body holds only queries, one or a batch; anything else writes. */
export function graphqlReads(body: Buffer): boolean {
  const json = parsed(body)
  const all = Array.isArray(json) ? json : [json]
  return all.length > 0 && all.every((each) => queryOf(each) !== null && onlyQueries(queryOf(each) ?? ''))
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

/** The write once its body is read: a GraphQL query or LFS download is a read after all. */
export function settleWithBody(write: EgressWrite, need: BodyNeed, body: Buffer | null): EgressWrite | null {
  if (body === null) {
    return write
  }
  if (need === 'graphql') {
    return graphqlReads(body) ? null : write
  }
  if (need === 'lfs') {
    return lfsDownloads(body) ? null : write
  }
  return { ...write, refs: (pushedRefs(body) ?? []).slice(0, 50) }
}
