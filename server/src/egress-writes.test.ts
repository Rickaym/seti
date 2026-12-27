import type { EgressWrite } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { onlyQueries, readGraphql, UNNAMED_MERGE } from './egress-graphql.js'
import { writeHeadline } from './egress-write-words.js'
import { classifyGitHub, pushedRefs, settleWithBody } from './egress-writes.js'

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
        mutations: [],
        merge: null,
        danger: null,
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

  it("reads gh's GraphQL queries as reads and its mutations by name, a merge with its pull request", () => {
    const view =
      'query PullRequestByNumber($owner: String!, $repo: String!, $pr_number: Int!) {\n' +
      '  repository(owner: $owner, name: $repo) { pullRequest(number: $pr_number) { id title body } }\n}'
    const merge =
      'mutation PullRequestMerge($input: MergePullRequestInput!) { mergePullRequest(input: $input) { clientMutationId } }'
    const auto =
      'mutation PullRequestAutoMerge($input: EnablePullRequestAutoMergeInput!) {\n' +
      '  enablePullRequestAutoMerge(input: $input) { clientMutationId }\n}'
    const comment =
      'mutation CommentCreate($input: AddCommentInput!) { addComment(input: $input) { commentEdge { node { url } } } }'
    const create =
      'mutation PullRequestCreate($input: CreatePullRequestInput!) { createPullRequest(input: $input) { pullRequest { id url } } }'
    expect(readGraphql(json({ query: view, variables: { owner: 'acme', repo: 'web', pr_number: 1 } }))).toEqual({
      reads: true,
    })
    expect(readGraphql(json({ query: '{ viewer { login } }' }))).toEqual({ reads: true })
    expect(readGraphql(json({ query: comment, variables: { input: { subjectId: 'PR_x', body: 'hi' } } }))).toEqual({
      reads: false,
      mutations: ['addComment'],
      merge: null,
      commit: null,
    })
    expect(readGraphql(json({ query: create, variables: { input: {} } }))).toMatchObject({
      mutations: ['createPullRequest'],
    })
    expect(
      readGraphql(json({ query: merge, variables: { input: { pullRequestId: 'PR_kwDO1', mergeMethod: 'SQUASH' } } })),
    ).toEqual({
      reads: false,
      mutations: ['mergePullRequest'],
      merge: { number: null, node: 'PR_kwDO1', method: 'squash', auto: false },
      commit: null,
    })
    expect(readGraphql(json({ query: auto, variables: { input: { pullRequestId: 'PR_kwDO2' } } }))).toMatchObject({
      merge: { node: 'PR_kwDO2', method: null, auto: true },
    })
    const inline =
      'mutation { a: mergePullRequest(input: {pullRequestId: "PR_kwDO3", mergeMethod: REBASE}) { clientMutationId } }'
    expect(readGraphql(json({ query: inline }))).toMatchObject({ merge: { node: 'PR_kwDO3', method: 'rebase' } })
    expect(readGraphql(json([{ query: view }, { query: merge }]))).toMatchObject({ reads: false })
    expect(readGraphql(json({ extensions: { persistedQuery: { sha256Hash: 'abc' } } }))).toEqual({
      reads: false,
      mutations: [],
      merge: UNNAMED_MERGE,
      commit: null,
    })
    expect(readGraphql(Buffer.from('{not json'))).toMatchObject({ reads: false, merge: UNNAMED_MERGE })
    const write = writeOf('api.github.com', 'POST', '/graphql')
    expect(write).toMatchObject({ kind: 'api', repo: null, mutations: [] })
    expect(settleWithBody(write, 'graphql', null), 'a body Seti did not read').toEqual({
      ...write,
      merge: UNNAMED_MERGE,
    })
    expect(settleWithBody(write, 'graphql', json({ query: view }))).toBeNull()
  })

  it('names the root fields of a mutation, past aliases, arguments and nested selections', () => {
    const both =
      'mutation M($i: X!) { r: resolveReviewThread(input: $i) { thread { id } } addLabelsToLabelable(input: {}) { clientMutationId } }'
    expect(readGraphql(json({ query: both }))).toMatchObject({
      mutations: ['resolveReviewThread', 'addLabelsToLabelable'],
      merge: null,
    })
  })

  it('reads a repository the API names by id by the same rules as one it names by owner', () => {
    const merged = classifyGitHub('api.github.com', 'PUT', '/repositories/123/pulls/12/merge')
    expect(merged).toMatchObject({ need: 'merge', write: { repo: 'repository 123', merge: { number: 12 } } })
    expect(writeOf('api.github.com', 'DELETE', '/repositories/123')).toMatchObject({ danger: { kind: 'repo_delete' } })
    expect(classifyGitHub('api.github.com', 'PATCH', '/repositories/123')).toMatchObject({ need: 'visibility' })
    expect(writeOf('api.github.com', 'PUT', '/repositories/123/branches/main/protection')).toMatchObject({
      danger: { kind: 'protection', target: 'main' },
    })
    expect(classifyGitHub('api.github.com', 'GET', '/repositories/123/pulls')).toEqual({ read: true })
  })

  it('reads a contents commit onto the branch its body names, or the default one', () => {
    const put = classifyGitHub('api.github.com', 'PUT', '/repos/acme/web/contents/docs/a.md')
    expect(put).toMatchObject({ need: 'contents', write: { repo: 'acme/web' } })
    const write = writeOf('api.github.com', 'PUT', '/repos/acme/web/contents/docs/a.md')
    expect(settleWithBody(write, 'contents', json({ branch: 'refs/heads/feat', content: '' }))?.refs).toEqual(['feat'])
    expect(settleWithBody(write, 'contents', json({ content: '' }))?.refs).toEqual(['HEAD'])
    expect(settleWithBody(write, 'contents', json({ branch: 7 }))?.refs).toEqual(['HEAD'])
    expect(settleWithBody(write, 'contents', null)?.refs).toEqual(['HEAD'])
    expect(classifyGitHub('api.github.com', 'DELETE', '/repositories/9/contents/a.md')).toMatchObject({
      need: 'contents',
    })
    expect(writeHeadline({ ...write, refs: ['HEAD'] })).toBe('Commit docs/a.md on the default branch of acme/web')
    expect(writeHeadline({ ...write, method: 'DELETE', refs: ['feat'] })).toBe('Delete docs/a.md on feat of acme/web')
  })

  it('reads a REST merge with the method its body names', () => {
    const write = writeOf('api.github.com', 'PUT', '/repos/acme/web/pulls/12/merge')
    expect(write).toMatchObject({ repo: 'acme/web', merge: { number: 12, node: null, method: null, auto: false } })
    expect(settleWithBody(write, 'merge', json({ merge_method: 'squash' }))?.merge?.method).toBe('squash')
    expect(settleWithBody(write, 'merge', json({}))?.merge?.method).toBe('merge')
    expect(writeOf('api.github.com', 'PUT', '/repos/acme/web/pulls/12')).toMatchObject({ merge: null })
  })

  it('marks a write that may change the branch a pull request merges into', () => {
    const settled = (method: string, path: string, body: Buffer | null) => {
      const read = classifyGitHub('api.github.com', method, path)
      if (read.read) {
        throw new Error('a read')
      }
      return read.need === null ? read.write : settleWithBody(read.write, read.need, body)
    }
    const moves = (method: string, path: string, body: unknown) =>
      settled(method, path, body === null ? null : json(body))?.retargets === true
    expect(moves('PATCH', '/repos/acme/web/pulls/1', { base: 'main' })).toBe(true)
    expect(moves('POST', '/repositories/9/pulls/1', { base: 'main' })).toBe(true)
    expect(moves('PATCH', '/repos/acme/web/pulls/1', null), 'a body Seti did not read').toBe(true)
    expect(moves('PATCH', '/repos/acme/web/pulls/1', { title: 'Fix' })).toBe(false)
    expect(moves('POST', '/repos/acme/web/branches/main/rename', { new_name: 'old' })).toBe(true)
    expect(moves('POST', '/repos/acme/web/branches/feat/x/rename', { new_name: 'main' })).toBe(true)
    expect(moves('PATCH', '/repos/acme/web', { default_branch: 'develop' })).toBe(true)
    expect(moves('PATCH', '/repos/acme/web', null)).toBe(true)
    expect(moves('PATCH', '/repos/acme/web', { description: 'x' })).toBe(false)
    const edit =
      'mutation PullRequestUpdate($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { x } }'
    const graphql = (query: string, input?: unknown) =>
      settled('POST', '/graphql', json({ query, variables: input === undefined ? {} : { input } }))
    expect(graphql(edit, { pullRequestId: 'PR_1', baseRefName: 'main' })).toMatchObject({
      retargets: true,
      edits: 'PR_1',
    })
    expect(graphql(edit)?.retargets, 'an input Seti cannot read').toBe(true)
    expect(graphql(edit, { pullRequestId: 'PR_1', title: 'Fix' })).not.toHaveProperty('retargets')
    const inline = 'mutation { a: updatePullRequest(input: {pullRequestId: "PR_1", baseRefName: "main"}) { x } }'
    expect(graphql(inline)?.retargets).toBe(true)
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
    const graphql = writeOf('api.github.com', 'POST', '/graphql')
    expect(writeHeadline({ ...graphql, mutations: ['resolveReviewThread'] })).toBe('Resolve review thread on GitHub')
    expect(writeHeadline({ ...graphql, mutations: ['addComment', 'addReaction'] })).toBe(
      'Add comment, add reaction on GitHub',
    )
  })
})
