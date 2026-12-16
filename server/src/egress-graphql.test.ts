import { describe, expect, it } from 'vitest'
import { readGraphql, UNNAMED_MERGE } from './egress-graphql.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'

const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const read = (query: string, variables: unknown = null) => readGraphql(json({ query, variables }))

const MERGE = 'mergePullRequest(input: $input) { clientMutationId }'
const own = { input: { pullRequestId: 'PR_own' } }

describe('the pull request a GraphQL merge names, as GitHub reads it', () => {
  it('takes the variable the document passes, not another key in the variables', () => {
    const query = 'mutation($x: MergePullRequestInput!) { mergePullRequest(input: $x) { clientMutationId } }'
    const variables = { x: { pullRequestId: 'PR_victim' }, input: { pullRequestId: 'PR_own' }, pullRequestId: 'PR_own' }
    expect(read(query, variables)).toMatchObject({ merge: { node: 'PR_victim' } })
    const inline = 'mutation($id: ID!) { mergePullRequest(input: {pullRequestId: $id, mergeMethod: SQUASH}) { a } }'
    expect(read(inline, { id: 'PR_one', input: own.input })).toMatchObject({
      merge: { node: 'PR_one', method: 'squash' },
    })
  })

  it("uses a variable's default only where the request gives none, and never an undeclared one", () => {
    const query = `mutation($input: MergePullRequestInput = {pullRequestId: "PR_default"}) { ${MERGE} }`
    expect(read(query)).toMatchObject({ merge: { node: 'PR_default' } })
    expect(read(query, own)).toMatchObject({ merge: { node: 'PR_own' } })
    expect(read(`mutation { ${MERGE} }`, own)).toMatchObject({ merge: UNNAMED_MERGE })
  })

  it('names no pull request when a request runs two merges, or a merge and another write', () => {
    const two =
      'mutation { a: mergePullRequest(input: {pullRequestId: "PR_own"}) { b } ' +
      'b: mergePullRequest(input: {pullRequestId: "PR_victim"}) { b } }'
    expect(read(two)).toEqual({
      reads: false,
      mutations: ['mergePullRequest', 'mergePullRequest'],
      merge: UNNAMED_MERGE,
      commit: null,
    })
    const mixed = `mutation($input: MergePullRequestInput!) { addComment(input: {}) { a } ${MERGE} }`
    expect(read(mixed, own)).toMatchObject({ mutations: ['addComment', 'mergePullRequest'], merge: UNNAMED_MERGE })
    const batch = readGraphql(json([{ query: `mutation($input: X!) { ${MERGE} }`, variables: own }, { query: two }]))
    expect(batch).toMatchObject({ merge: UNNAMED_MERGE })
  })

  it('names no pull request it cannot read: a number, a multi-line block string, or an escape it does not decode', () => {
    const at = (value: string) => read(`mutation { mergePullRequest(input: {pullRequestId: ${value}}) { a } }`)
    expect(at('12')).toMatchObject({ merge: UNNAMED_MERGE })
    expect(at('"""PR_\nx"""')).toMatchObject({ merge: UNNAMED_MERGE })
    expect(at('"PR_\\u{41}"')).toMatchObject({ merge: UNNAMED_MERGE })
    expect(at('"PR_\\u0041"')).toMatchObject({ merge: { node: 'PR_A' } })
    expect(at('"PR_x\\" }) { a } } mutation { y"')).toMatchObject({ merge: { node: 'PR_x" }) { a } } mutation { y' } })
  })

  it('reads the method only as GitHub spells it', () => {
    const query = 'mutation { mergePullRequest(input: {pullRequestId: "PR_a", mergeMethod: squash}) { a } }'
    expect(read(query)).toMatchObject({ merge: { node: 'PR_a', method: null } })
  })
})

describe('the mutations a GraphQL write runs, fragments expanded', () => {
  it('reads fields through fragments and inline fragments, never by the names the sender chose', () => {
    const spread =
      'mutation { ...addComment } fragment addComment on Mutation { mergePullRequest(input: {pullRequestId: "PR_f"}) { a } }'
    expect(read(spread)).toMatchObject({ mutations: ['mergePullRequest'], merge: { node: 'PR_f' } })
    const inline = 'mutation { ... on Mutation { deleteRef(input: {refId: "R"}) { a } } }'
    expect(read(inline)).toMatchObject({ mutations: ['deleteRef'], merge: null })
    const nested =
      'mutation { ...A } fragment A on Mutation { ...B } fragment B on Mutation { updateRefs(input: {}) { a } }'
    expect(read(nested)).toMatchObject({ mutations: ['updateRefs'] })
  })

  it('makes a hidden destructive change the danger it is', () => {
    const write = classifyGitHub('api.github.com', 'POST', '/graphql')
    if (write.read) {
      throw new Error('graphql read as a read')
    }
    const hidden =
      'mutation { ...addComment } fragment addComment on Mutation { deleteBranchProtectionRule(input: {}) { a } }'
    expect(settleWithBody(write.write, 'graphql', json({ query: hidden }))).toMatchObject({
      mutations: ['deleteBranchProtectionRule'],
      danger: { kind: 'protection' },
    })
  })

  it('asks as a merge it cannot name when it cannot read the document in full', () => {
    const unread = { reads: false, mutations: [], merge: UNNAMED_MERGE, commit: null }
    expect(read('mutation { ...Missing }')).toEqual(unread)
    expect(read('mutation { ...A } fragment A on Mutation { ...A }')).toEqual(unread)
    expect(read('mutation { a(x: 1, x: 2) { b } }')).toEqual(unread)
    expect(read('mutation { a(x: {y: 1, y: 2}) { b } }')).toEqual(unread)
    expect(read('mutation { a } fragment F on M { b } fragment F on M { c }')).toEqual(unread)
    expect(read(`mutation { a(x: ${'['.repeat(100)}${']'.repeat(100)}) { b } }`)).toEqual(unread)
    expect(read('mutation { a(x: "open) { b } }')).toEqual(unread)
    expect(read('mutation { a } type Query { b }')).toEqual(unread)
    expect(readGraphql(json([{ query: 'mutation { a }' }, { id: 'persisted' }]))).toEqual(unread)
  })

  it('asks as a merge when a request runs more mutations than a write carries, and still finds a danger', () => {
    const many = Array.from({ length: 21 }, (_, i) => `c${String(i)}: addComment(input: {}) { a }`)
    const query = `mutation { ${many.join(' ')} deleteRef(input: {}) { a } }`
    expect(read(query)).toMatchObject({ merge: UNNAMED_MERGE })
    const write = classifyGitHub('api.github.com', 'POST', '/graphql')
    if (write.read) {
      throw new Error('graphql read as a read')
    }
    const settled = settleWithBody(write.write, 'graphql', json({ query }))
    expect(settled?.mutations).toHaveLength(20)
    expect(settled?.danger?.kind).toBe('branch_delete')
  })

  it('ends a comment at a carriage return as GitHub does, so a mutation after one still writes', () => {
    const hidden = '# note\rmutation { mergePullRequest(input: {pullRequestId: "PR_r"}) { a } }'
    expect(read(hidden)).toMatchObject({ reads: false, merge: { node: 'PR_r' } })
    expect(read('# note\r\nquery { viewer { login } }')).toEqual({ reads: true })
  })

  it('skips comments and reads directives, variables and nested selections', () => {
    const query =
      '# mergePullRequest\nmutation M($i: AddCommentInput!, $n: [String!]! = ["a"]) @x(y: 1) {\n' +
      '  c: addComment(input: $i) @include(if: true) { commentEdge { node { ... on IssueComment { url } } } }\n}'
    expect(read(query, { i: {} })).toEqual({ reads: false, mutations: ['addComment'], merge: null, commit: null })
  })
})

describe('a commit GraphQL makes straight onto a branch', () => {
  const commit = (branch: string) =>
    `mutation { createCommitOnBranch(input: {branch: ${branch}, message: {headline: "x"}, expectedHeadOid: "a"}) { a } }`

  it('names the repository and branch it reaches', () => {
    const named = commit('{repositoryNameWithOwner: "acme/web", branchName: "refs/heads/main"}')
    expect(read(named)).toMatchObject({ merge: null, commit: { repo: 'acme/web', branch: 'main' } })
    const write = classifyGitHub('api.github.com', 'POST', '/graphql')
    if (write.read) {
      throw new Error('graphql read as a read')
    }
    expect(settleWithBody(write.write, 'graphql', json({ query: named }))).toMatchObject({
      repo: 'acme/web',
      refs: ['main'],
      mutations: ['createCommitOnBranch'],
    })
  })

  it('asks as a merge when it cannot place the commit, or runs it beside another write', () => {
    expect(read(commit('{id: "REF_x"}'))).toMatchObject({ merge: UNNAMED_MERGE, commit: null })
    expect(read(commit('{repositoryNameWithOwner: "web", branchName: "main"}'))).toMatchObject({ merge: UNNAMED_MERGE })
    const two =
      'mutation { addComment(input: {}) { a } ' +
      'createCommitOnBranch(input: {branch: {repositoryNameWithOwner: "acme/web", branchName: "feat"}}) { a } }'
    expect(read(two)).toMatchObject({ merge: UNNAMED_MERGE, commit: null })
  })
})

describe('the commit words a GraphQL merge sets', () => {
  it('reads its subject and body from the variable the document passes, and leaves them out when unset', () => {
    const query =
      'mutation($h: String, $b: String) { mergePullRequest(input: {pullRequestId: "PR_1", commitHeadline: $h, commitBody: $b}) { a } }'
    const words = readGraphql(json({ query, variables: { h: 'Ship it', b: 'Line one\nLine two' } }))
    expect(words).toMatchObject({ merge: { node: 'PR_1', subject: 'Ship it', body: 'Line one\nLine two' } })
    const bare = readGraphql(json({ query: 'mutation { mergePullRequest(input: {pullRequestId: "PR_1"}) { a } }' }))
    expect(bare).toMatchObject({ merge: { node: 'PR_1' } })
    expect(bare.reads ? null : bare.merge).not.toHaveProperty('subject')
  })
})
