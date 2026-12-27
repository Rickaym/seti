import { addPermissionRuleInput, githubRule, githubRuleCovers, githubRuleWords, type EgressWrite } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { UNNAMED_MERGE } from './egress-graphql.js'
import { writeKinds } from './egress-kinds.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'

const json = (value: unknown) => Buffer.from(JSON.stringify(value))

function written(method: string, path: string, body?: unknown, host = 'api.github.com'): EgressWrite {
  const classified = classifyGitHub(host, method, path)
  if (classified.read) {
    throw new Error(`${method} ${path} read as a read`)
  }
  const read = body === undefined ? null : json(body)
  return (
    (classified.need === null ? classified.write : settleWithBody(classified.write, classified.need, read)) ??
    classified.write
  )
}

/** Its kinds, its destructive change taken as confirmed. */
const kindsOf = (write: EgressWrite, toBase = false) =>
  writeKinds(write, toBase, write.danger === null ? [] : [write.danger])

const mutation = (name: string) => ({
  query: `mutation M($input: X!) { ${name}(input: $input) { clientMutationId } }`,
  variables: { input: {} },
})

describe('the GitHub kind of each write, as rules name it', () => {
  it.each([
    ['POST', '/repos/acme/web/issues/1/comments', undefined, 'comment'],
    ['POST', '/repos/acme/web/pulls/1/comments/2/replies', undefined, 'comment'],
    ['PATCH', '/repos/acme/web/issues/comments/9', undefined, 'comment'],
    ['POST', '/repos/acme/web/pulls/1/reviews', undefined, 'review'],
    ['POST', '/repos/acme/web/pulls/1/requested_reviewers', undefined, 'review'],
    ['POST', '/repos/acme/web/issues/1/labels', undefined, 'label'],
    ['DELETE', '/repos/acme/web/issues/1/labels/no-changelog', undefined, 'label'],
    ['POST', '/repos/acme/web/issues/1/assignees', undefined, 'label'],
    ['POST', '/repos/acme/web/pulls', undefined, 'pr'],
    ['PATCH', '/repos/acme/web/pulls/3', undefined, 'pr'],
    ['PUT', '/repos/acme/web/pulls/3/update-branch', undefined, 'pr'],
    ['POST', '/repos/acme/web/issues', undefined, 'issue'],
    ['POST', '/repos/acme/web/actions/runs/5/rerun-failed-jobs', undefined, 'rerun'],
    ['POST', '/repos/acme/web/actions/runs/5/cancel', undefined, 'rerun'],
    ['POST', '/repos/acme/web/actions/workflows/ci.yml/dispatches', undefined, 'workflow'],
    ['POST', '/repos/acme/web/releases', { tag_name: 'v2', draft: true }, 'release'],
    ['POST', '/repos/acme/web/git/refs', undefined, 'push'],
    ['PUT', '/repos/acme/web/pulls/3/merge', {}, 'merge'],
    ['POST', '/repos/acme/web/statuses/abc', undefined, 'write'],
    ['DELETE', '/repos/acme/web', undefined, 'repo_delete'],
  ])('%s %s is %s', (method, path, body, kind) => {
    expect(kindsOf(written(method, path, body))).toEqual([kind])
  })

  it.each([
    ['addComment', 'comment'],
    ['addPullRequestReviewThreadReply', 'comment'],
    ['createPullRequest', 'pr'],
    ['markPullRequestReadyForReview', 'pr'],
    ['resolveReviewThread', 'review'],
    ['addLabelsToLabelable', 'label'],
    ['createIssue', 'issue'],
    ['mergePullRequest', 'merge'],
    ['enablePullRequestAutoMerge', 'merge'],
    ['deleteRef', 'branch_delete'],
    ['updateRepositoryWebCommitSignoffSetting', 'write'],
  ])('GraphQL %s is %s', (name, kind) => {
    expect(kindsOf(written('POST', '/graphql', mutation(name)))).toEqual([kind])
  })

  it('reads a push as a push, and one that updates the default branch as a merge', () => {
    const push = {
      ...written('POST', '/acme/web.git/git-receive-pack', undefined, 'github.com'),
      merge: null,
      danger: null,
    }
    const unread = written('POST', '/acme/web.git/git-receive-pack', undefined, 'github.com')
    expect(kindsOf(unread)).toEqual(['branch_delete', 'tag_delete', 'merge', 'push'])
    expect(kindsOf(push)).toEqual(['push'])
    expect(kindsOf(push, true)).toEqual(['merge', 'push'])
  })

  it('reads a merge beside a destructive change as both, so a rule for one does not cover the other', () => {
    const both = { ...written('DELETE', '/repos/acme/web'), merge: UNNAMED_MERGE }
    expect(kindsOf(both)).toEqual(['repo_delete', 'merge'])
    expect(kindsOf(written('DELETE', '/repos/acme/web'))).toEqual(['repo_delete'])
  })

  it('reads every kind in one request: a comment beside a deleted ref, a release beside its publishing', () => {
    const mutations = ['addComment', 'deleteRef', 'createRepositoryRuleset', 'createProject']
    const fields = mutations.map((name) => `${name}(input: {}) { clientMutationId }`)
    const query = `mutation { ${fields.join(' ')} }`
    expect(new Set(kindsOf(written('POST', '/graphql', { query })))).toEqual(
      new Set(['comment', 'branch_delete', 'protection', 'write']),
    )
    expect(kindsOf(written('POST', '/repos/acme/web/releases', { tag_name: 'v2' }))).toEqual([
      'release_publish',
      'release',
    ])
  })

  it.each(['mergeBranch', 'updateRef', 'updateRefs'])('reads GraphQL %s as a merge', (name) => {
    expect(kindsOf(written('POST', '/graphql', mutation(name)))).toEqual(['merge'])
  })
})

describe('GitHub rules', () => {
  it('parse a kind and an optional repository or owner scope', () => {
    expect(githubRule('GitHub(*)')).toEqual({ kind: '*', scope: null })
    expect(githubRule('GitHub(pr: Acme/*)')).toEqual({ kind: 'pr', scope: 'acme/*' })
    expect(githubRule('GitHub(comment: acme/web)')).toEqual({ kind: 'comment', scope: 'acme/web' })
    expect(githubRule('GitHub(everything)')).toBeNull()
    expect(githubRule('Bash(gh pr merge:*)')).toBeNull()
  })

  it.each([
    ['GitHub(*)', 'comment', 'acme/web', true],
    ['GitHub(*)', 'merge', 'acme/web', false],
    ['GitHub(*)', 'repo_delete', 'acme/web', false],
    ['GitHub(merge)', 'merge', 'acme/web', true],
    ['GitHub(pr: acme/*)', 'pr', 'ACME/web', true],
    ['GitHub(pr: acme/*)', 'pr', 'other/web', false],
    ['GitHub(pr: acme/web)', 'pr', 'acme/api', false],
    ['GitHub(pr: acme/web)', 'pr', null, false],
    ['GitHub(comment)', 'comment', null, true],
    ['GitHub(visibility: acme/web)', 'visibility', 'acme/web', true],
  ] as const)('%s covers %s on %s: %s', (text, kind, repo, covers) => {
    const rule = githubRule(text)
    expect(rule !== null && githubRuleCovers(rule, kind, repo)).toBe(covers)
  })

  it('are accepted as Allow, Ask or Deny rules only when they name a kind Seti knows', () => {
    expect(addPermissionRuleInput.safeParse({ behavior: 'allow', rule: 'GitHub(*)' }).success).toBe(true)
    expect(addPermissionRuleInput.safeParse({ behavior: 'ask', rule: 'GitHub(merge: acme/*)' }).success).toBe(true)
    expect(addPermissionRuleInput.safeParse({ behavior: 'allow', rule: 'GitHub(everything)' }).success).toBe(false)
    expect(addPermissionRuleInput.safeParse({ behavior: 'review', rule: 'GitHub(merge)' }).success).toBe(false)
  })

  it('read in words, saying what GitHub(*) leaves out', () => {
    expect(githubRuleWords('allow', 'GitHub(comment: acme/web)')).toBe('Always allow comments on acme/web')
    expect(githubRuleWords('ask', 'GitHub(merge)')).toBe('Always ask before merges on every repository')
    expect(githubRuleWords('allow', 'GitHub(*)')).toBe(
      'Always allow GitHub writes on every repository, except merges and destructive changes',
    )
  })
})
