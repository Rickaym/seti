import type { EgressWrite } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { writeHeadline } from './egress-write-words.js'
import { classifyGitHub, graphqlReads, onlyQueries, pushedRefs, settleWithBody } from './egress-writes.js'

const OLD = 'a'.repeat(40)
const NEW = 'b'.repeat(40)
const ZERO = '0'.repeat(40)

/** One pkt-line as git writes it: four hex digits of length, then the payload. */
const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`

/** The head of a receive-pack request as git 2.43 sends it: commands, a flush, then the pack. */
const receivePack = (...commands: string[]) => {
  const [first = '', ...rest] = commands
  const lines = [pkt(`${first}\0 report-status side-band-64k agent=git/2.43.0\n`), ...rest.map((c) => pkt(`${c}\n`))]
  return Buffer.concat([Buffer.from(`${lines.join('')}0000`), Buffer.from('PACK\0\0\0\x02')])
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value))

const writeOf = (host: string, method: string, path: string): EgressWrite => {
  const classified = classifyGitHub(host, method, path)
  if (classified.read) {
    throw new Error(`${method} ${host}${path} read as a read`)
  }
  return classified.write
}

describe('the GitHub request classifier', () => {
  it('reads a clone, a fetch and the refs advertisement before a push as reads', () => {
    expect(classifyGitHub('github.com', 'GET', '/acme/web.git/info/refs?service=git-upload-pack')).toEqual({
      read: true,
    })
    expect(classifyGitHub('github.com', 'POST', '/acme/web.git/git-upload-pack')).toEqual({ read: true })
    expect(classifyGitHub('github.com', 'GET', '/acme/web.git/HEAD')).toEqual({ read: true })
    expect(classifyGitHub('github.com', 'GET', '/acme/web.git/info/refs?service=git-receive-pack')).toEqual({
      read: true,
    })
  })

  it('reads the refs a receive-pack request updates before its pack', () => {
    const classified = classifyGitHub('github.com', 'POST', '/acme/web.git/git-receive-pack')
    expect(classified).toEqual({
      read: false,
      need: 'pack',
      write: {
        host: 'github.com',
        method: 'POST',
        path: '/acme/web.git/git-receive-pack',
        kind: 'push',
        repo: 'acme/web',
        refs: [],
      },
    })
    const head = receivePack(
      `${OLD} ${NEW} refs/heads/feat/x`,
      `${ZERO} ${NEW} refs/tags/v1`,
      `${OLD} ${ZERO} refs/heads/old`,
    )
    expect(pushedRefs(head)).toEqual(['feat/x', 'tag v1', 'delete old'])
    const write = writeOf('github.com', 'POST', '/acme/web.git/git-receive-pack')
    expect(settleWithBody(write, 'pack', head)?.refs).toEqual(['feat/x', 'tag v1', 'delete old'])
  })

  it('keeps a push whose commands it cannot read as a write with no refs', () => {
    expect(pushedRefs(Buffer.from('PACK\0\0\0\x02'))).toBeNull()
    expect(pushedRefs(Buffer.from(pkt(`${OLD} ${NEW} refs/heads/a\n`)))).toBeNull()
    const write = writeOf('github.com', 'POST', '/acme/web/git-receive-pack')
    expect(settleWithBody(write, 'pack', Buffer.from('\x1f\x8b'))).toMatchObject({
      kind: 'push',
      repo: 'acme/web',
      refs: [],
    })
  })

  it('reads a WebDAV push and any other write method on github.com as a push', () => {
    for (const method of ['PROPFIND', 'MKCOL', 'PUT', 'LOCK', 'MOVE', 'DELETE']) {
      expect(writeOf('github.com', method, '/acme/web.git/')).toMatchObject({ kind: 'push', repo: 'acme/web' })
    }
    expect(writeOf('github.com', 'POST', '/login/oauth/access_token')).toMatchObject({ kind: 'push', repo: null })
  })

  it('reads an LFS download as a read and an upload as a push', () => {
    const write = writeOf('github.com', 'POST', '/acme/web.git/info/lfs/objects/batch')
    expect(settleWithBody(write, 'lfs', json({ operation: 'download', objects: [] }))).toBeNull()
    expect(settleWithBody(write, 'lfs', json({ operation: 'upload', objects: [] }))).toMatchObject({ kind: 'push' })
    expect(settleWithBody(write, 'lfs', null)).toMatchObject({ kind: 'push' })
  })

  it('reads API calls by method, with the repository the path names', () => {
    expect(classifyGitHub('api.github.com', 'GET', '/repos/acme/web/pulls/1')).toEqual({ read: true })
    expect(classifyGitHub('api.github.com', 'HEAD', '/user')).toEqual({ read: true })
    expect(writeOf('api.github.com', 'PUT', '/repos/acme/web/pulls/1/merge')).toMatchObject({
      kind: 'api',
      repo: 'acme/web',
    })
    expect(writeOf('api.github.com', 'POST', '/repos/acme/web/issues/1/comments?x=1')).toMatchObject({
      path: '/repos/acme/web/issues/1/comments',
    })
    expect(writeOf('api.github.com', 'DELETE', '/user/keys/1')).toMatchObject({ kind: 'api', repo: null })
    expect(writeOf('uploads.github.com', 'POST', '/repos/acme/web/releases/1/assets?name=a')).toMatchObject({
      kind: 'api',
      repo: 'acme/web',
    })
  })

  it('reads a GraphQL query as a read and a mutation, or anything it cannot read, as a write', () => {
    const view =
      'query PullRequestByNumber($owner: String!, $repo: String!, $pr_number: Int!) {\n' +
      '  repository(owner: $owner, name: $repo) { pullRequest(number: $pr_number) { id title body } }\n}'
    const merge =
      'mutation PullRequestMerge($input: MergePullRequestInput!) { mergePullRequest(input: $input) { clientMutationId } }'
    expect(graphqlReads(json({ query: view, variables: { owner: 'acme', repo: 'web', pr_number: 1 } }))).toBe(true)
    expect(graphqlReads(json({ query: '{ viewer { login } }' }))).toBe(true)
    expect(graphqlReads(json({ query: merge, variables: {} }))).toBe(false)
    expect(graphqlReads(json([{ query: view }, { query: merge }]))).toBe(false)
    expect(graphqlReads(json({ extensions: { persistedQuery: { sha256Hash: 'abc' } } }))).toBe(false)
    expect(graphqlReads(Buffer.from('{not json'))).toBe(false)
    expect(graphqlReads(json([]))).toBe(false)
    const write = writeOf('api.github.com', 'POST', '/graphql')
    expect(write).toMatchObject({ kind: 'api', repo: null })
    expect(settleWithBody(write, 'graphql', null)).toEqual(write)
  })

  it('finds a mutation past strings, comments and nesting, and refuses what does not close', () => {
    expect(onlyQueries('query { search(query: "mutation { x }") { n } } # mutation')).toBe(true)
    expect(onlyQueries('query { a(t: """ mutation \\""" still """) { n } }')).toBe(true)
    expect(onlyQueries('fragment F on User { login } query { viewer { ...F } }')).toBe(true)
    expect(onlyQueries('query { a } mutation { b }')).toBe(false)
    expect(onlyQueries('subscription { a }')).toBe(false)
    expect(onlyQueries('query { a(t: "open) }')).toBe(false)
    expect(onlyQueries('query { a }}')).toBe(false)
    expect(onlyQueries('query { a')).toBe(false)
  })
})

describe('the words of a held write', () => {
  const push = (refs: string[]): EgressWrite => ({
    ...writeOf('github.com', 'POST', '/acme/web.git/git-receive-pack'),
    refs,
  })

  it('names a push by its refs and repository', () => {
    expect(writeHeadline(push(['feat/x']))).toBe('Push feat/x to acme/web')
    expect(writeHeadline(push(['tag v1']))).toBe('Push tag v1 to acme/web')
    expect(writeHeadline(push(['delete old']))).toBe('Delete old on acme/web')
    expect(writeHeadline(push(['a', 'b']))).toBe('Push 2 branches and tags to acme/web')
    expect(writeHeadline(push([]))).toBe('Push to acme/web')
  })

  it('names known API writes and falls back to the repository', () => {
    expect(writeHeadline(writeOf('api.github.com', 'PUT', '/repos/acme/web/pulls/1/merge'))).toBe('Merge acme/web#1')
    expect(writeHeadline(writeOf('api.github.com', 'POST', '/repos/acme/web/issues/7/comments'))).toBe(
      'Comment on acme/web#7',
    )
    expect(writeHeadline(writeOf('api.github.com', 'POST', '/repos/acme/web/pulls'))).toBe('Open a PR in acme/web')
    expect(writeHeadline(writeOf('api.github.com', 'POST', '/repos/acme/web/statuses/abc'))).toBe(
      'Write to acme/web through the API',
    )
    expect(writeHeadline(writeOf('api.github.com', 'POST', '/graphql'))).toBe('Write to GitHub through GraphQL')
  })
})
